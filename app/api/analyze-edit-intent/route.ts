import { NextRequest, NextResponse } from 'next/server';
import { createGroq } from '@ai-sdk/groq';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { APICallError, generateObject, generateText, NoObjectGeneratedError, type LanguageModel, type ModelMessage } from 'ai';
import { apiChatModel, apiEnvForRequest, type ApiChatModelReady } from '@/lib/ai/api-provider-server';
import { isApiModelId } from '@/lib/ai/api-providers';
import { isFreeModel } from '@/lib/ai/free-ai';
import { freeChatModel } from '@/lib/ai/free-ai-server';
import { isCompanyModel } from '@/lib/ai/company-ai';
import { companyChatModel } from '@/lib/ai/company-ai-server';
import { isInternalCall } from '@/lib/ai/request-keys';
import { anthropicForBuild } from '@/lib/ai/workspace-key';
import { generateWithSubscription, parseSubscriptionModel, subscriptionsAllowed } from '@/lib/ai/subscription-engines';
import { checkAiAccount, planHomeForRequest } from '@/lib/auth/ai-account';
import { checkAiAccess } from '@/lib/auth/server';
import { z } from 'zod';
// import type { FileManifest } from '@/types/file-manifest'; // Type is used implicitly through manifest parameter

// Check if we're using Vercel AI Gateway
const isUsingAIGateway = !!process.env.AI_GATEWAY_API_KEY;
const aiGatewayBaseURL = 'https://ai-gateway.vercel.sh/v1';

const groq = createGroq({
  apiKey: process.env.AI_GATEWAY_API_KEY ?? process.env.GROQ_API_KEY,
  baseURL: isUsingAIGateway ? aiGatewayBaseURL : undefined,
});

const defaultAnthropic = createAnthropic({
  apiKey: process.env.AI_GATEWAY_API_KEY ?? process.env.ANTHROPIC_API_KEY,
  baseURL: isUsingAIGateway ? aiGatewayBaseURL : (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1'),
});

const openai = createOpenAI({
  apiKey: process.env.AI_GATEWAY_API_KEY ?? process.env.OPENAI_API_KEY,
  baseURL: isUsingAIGateway ? aiGatewayBaseURL : process.env.OPENAI_BASE_URL,
});

const googleGenerativeAI = createGoogleGenerativeAI({
  apiKey: process.env.AI_GATEWAY_API_KEY ?? process.env.GEMINI_API_KEY,
  baseURL: isUsingAIGateway ? aiGatewayBaseURL : undefined,
});

// Schema for the AI's search plan - not file selection!
const searchPlanSchema = z.object({
  editType: z.enum([
    'UPDATE_COMPONENT',
    'ADD_FEATURE', 
    'FIX_ISSUE',
    'UPDATE_STYLE',
    'REFACTOR',
    'ADD_DEPENDENCY',
    'REMOVE_ELEMENT'
  ]).describe('The type of edit being requested'),
  
  reasoning: z.string().describe('Explanation of the search strategy'),
  
  searchTerms: z.array(z.string()).describe('Specific text to search for (case-insensitive). Be VERY specific - exact button text, class names, etc.'),
  
  regexPatterns: z.array(z.string()).optional().describe('Regex patterns for finding code structures (e.g., "className=[\\"\\\'].*header.*[\\"\\\']")'),
  
  fileTypesToSearch: z.array(z.string()).default(['.jsx', '.tsx', '.js', '.ts']).describe('File extensions to search'),
  
  expectedMatches: z.number().min(1).max(10).default(1).describe('Expected number of matches (helps validate search worked)'),
  
  fallbackSearch: z.object({
    terms: z.array(z.string()),
    patterns: z.array(z.string()).optional()
  }).optional().describe('Backup search if primary fails')
});

const JSON_PLAN_INSTRUCTION = 'Reply with ONLY a JSON object (no prose, no code fences) with keys: editType (one of UPDATE_COMPONENT, ADD_FEATURE, FIX_ISSUE, UPDATE_STYLE, REFACTOR, ADD_DEPENDENCY, REMOVE_ELEMENT), reasoning (string), searchTerms (string[]), regexPatterns (string[], optional), fileTypesToSearch (string[]), expectedMatches (integer 1-10), fallbackSearch ({ terms: string[], patterns?: string[] }, optional).';

function parsePlan(text: string) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('The AI did not return a JSON search plan');
  return { object: searchPlanSchema.parse(JSON.parse(text.slice(start, end + 1))) };
}

async function claudeSearchPlan(aiModel: LanguageModel, messages: ModelMessage[]) {
  const { text } = await generateText({
    model: aiModel,
    maxOutputTokens: 8000,
    messages: [
      ...messages,
      {
        role: 'user',
        content: JSON_PLAN_INSTRUCTION
      }
    ]
  });
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('The AI did not return a JSON search plan');
  return { object: searchPlanSchema.parse(JSON.parse(text.slice(start, end + 1))) };
}

/**
 * OpenAI-compatible providers ("api:..."): many can't take a JSON schema, so first JSON mode (the schema is in
 * the instructions), then, if the provider refuses JSON mode or the reply doesn't fit the schema, plain text read
 * by the same schema. A provider error ends it with a plain message that never shows the key.
 */
async function apiSearchPlan(api: ApiChatModelReady, messages: ModelMessage[]) {
  const asked: ModelMessage[] = [...messages, { role: 'user', content: JSON_PLAN_INSTRUCTION }];
  try {
    return await generateObject({
      model: api.model,
      schema: searchPlanSchema,
      messages: asked,
      maxOutputTokens: 8000,
      providerOptions: { openai: { structuredOutputs: false } },
      abortSignal: AbortSignal.timeout(120_000),
    });
  } catch (error) {
    // Only a refused request (400, 422) or a reply that isn't the plan is worth asking again as plain text
    const status = APICallError.isInstance(error) ? error.statusCode : undefined;
    const refused = status === 400 || status === 422;
    if (!refused && !NoObjectGeneratedError.isInstance(error)) throw new Error(api.explain(error));
    console.warn(`[analyze-edit-intent] JSON mode didn't work with ${api.label}${status ? ` (${status})` : ''}; asking for plain text`);
  }
  let text: string;
  try {
    ({ text } = await generateText({ model: api.model, maxOutputTokens: 8000, messages: asked, abortSignal: AbortSignal.timeout(120_000) }));
  } catch (error) {
    throw new Error(api.explain(error));
  }
  return parsePlan(text);
}

export async function POST(request: NextRequest) {
  try {
    const { prompt, manifest, model = 'openai/gpt-oss-20b' } = await request.json();
    const access = await checkAiAccess(request, model);
    if (!access.ok) {
      return NextResponse.json({ success: false, error: access.error, reason: access.reason }, { status: access.status });
    }
    // Lumen: a model of one of the OpenAI-compatible providers ("api:<provider>/<model>"), checked before it is
    // used. It never takes the Anthropic, workspace-key or AI plan paths below.
    const ownKeys = apiEnvForRequest(request);
    const apiModel = isApiModelId(model)
      ? apiChatModel(model, ownKeys.env, ownKeys.own)
      : isFreeModel(model)
        ? await freeChatModel(request, access.access, { count: false })
        : isCompanyModel(model)
          ? await companyChatModel(request, access.access, { count: false })
          : null;
    if (apiModel && !apiModel.ok) {
      return NextResponse.json({ success: false, error: apiModel.error, reason: apiModel.reason }, { status: apiModel.status });
    }
    const apiChat = apiModel?.ok ? apiModel : null;

    console.log('[analyze-edit-intent] Request received');
    console.log('[analyze-edit-intent] Prompt:', prompt);
    console.log('[analyze-edit-intent] Model:', model);
    console.log('[analyze-edit-intent] Manifest files count:', manifest?.files ? Object.keys(manifest.files).length : 0);
    
    if (!prompt || !manifest) {
      return NextResponse.json({
        error: 'prompt and manifest are required'
      }, { status: 400 });
    }
    
    // Create a summary of available files for the AI
    const validFiles = Object.entries(manifest.files as Record<string, any>)
      .filter(([path]) => {
        // Filter out invalid paths
        return path.includes('.') && !path.match(/\/\d+$/);
      });
    
    const fileSummary = validFiles
      .map(([path, info]: [string, any]) => {
        const componentName = info.componentInfo?.name || path.split('/').pop();
        // const hasImports = info.imports?.length > 0; // Kept for future use
        const childComponents = info.componentInfo?.childComponents?.join(', ') || 'none';
        return `- ${path} (${componentName}, renders: ${childComponents})`;
      })
      .join('\n');
    
    console.log('[analyze-edit-intent] Valid files found:', validFiles.length);
    
    if (validFiles.length === 0) {
      console.error('[analyze-edit-intent] No valid files found in manifest');
      return NextResponse.json({
        success: false,
        error: 'No valid files found in manifest'
      }, { status: 400 });
    }
    
    console.log('[analyze-edit-intent] Analyzing prompt:', prompt);
    console.log('[analyze-edit-intent] File summary preview:', fileSummary.split('\n').slice(0, 5).join('\n'));
    
    // Select the appropriate AI model based on the request
    // Lumen: the person's own Claude Code / Codex subscription: on their own computer, or the plan they
    // connected in their own private folder when AI plans connect on this server
    const subscription = parseSubscriptionModel(model);
    let planHome: string | null = null;
    if (subscription) {
      const allowed = subscriptionsAllowed(request, subscription.engine);
      if (!allowed.ok) return NextResponse.json({ success: false, error: allowed.reason }, { status: 403 });
      const plan = await planHomeForRequest(request);
      if (!plan.ok) return NextResponse.json({ success: false, error: plan.error }, { status: 401 });
      planHome = plan.home;
      // A build already checked the AI account; called on its own, it is checked here
      if (subscription.engine === 'claude-code' && access.access && !isInternalCall(request)) {
        const account = await checkAiAccount(request);
        if (!account.ok) return NextResponse.json({ success: false, error: account.error, reason: account.reason }, { status: 403 });
      }
    }

    let aiModel;
    if (subscription) {
      aiModel = undefined;
    } else if (apiChat) {
      aiModel = apiChat.model;
    } else if (model.startsWith('anthropic/')) {
      // Part of a build this server is already handling: that build was counted. Called on its own, it counts as one.
      const claude = await anthropicForBuild(request, access.access, defaultAnthropic, { count: !isInternalCall(request) });
      if (!claude.ok) {
        return NextResponse.json({ success: false, error: claude.error, reason: claude.reason }, { status: claude.status });
      }
      aiModel = claude.client(model.replace('anthropic/', ''));
    } else if (model.startsWith('openai/')) {
      if (model.includes('gpt-oss')) {
        aiModel = groq(model);
      } else {
        aiModel = openai(model.replace('openai/', ''));
      }
    } else if (model.startsWith('google/')) {
      aiModel = googleGenerativeAI(model.replace('google/', ''));
    } else {
      // Default to groq if model format is unclear
      aiModel = groq(model);
    }
    
    console.log('[analyze-edit-intent] Using AI model:', model);
    
    // Use AI to create a search plan
    const planMessages: ModelMessage[] = [
        {
          role: 'system',
          content: `You are an expert at planning code searches. Your job is to create a search strategy to find the exact code that needs to be edited.

DO NOT GUESS which files to edit. Instead, provide specific search terms that will locate the code.

SEARCH STRATEGY RULES:
1. For text changes (e.g., "change 'Start Deploying' to 'Go Now'"):
   - Search for the EXACT text: "Start Deploying"
   
2. For style changes (e.g., "make header black"):
   - Search for component names: "Header", "<header"
   - Search for class names: "header", "navbar"
   - Search for className attributes containing relevant words
   
3. For removing elements (e.g., "remove the deploy button"):
   - Search for the button text or aria-label
   - Search for relevant IDs or data-testids
   
4. For navigation/header issues:
   - Search for: "navigation", "nav", "Header", "navbar"
   - Look for Link components or href attributes
   
5. Be SPECIFIC:
   - Use exact capitalization for user-visible text
   - Include multiple search terms for redundancy
   - Add regex patterns for structural searches

Current project structure for context:
${fileSummary}`
        },
        {
          role: 'user',
          content: `User request: "${prompt}"

Create a search plan to find the exact code that needs to be modified. Include specific search terms and patterns.`
        }
      ];

    // Newer Claude models reject the forced tool call generateObject relies on,
    // so Claude returns the same plan as JSON text, validated by the same schema.
    const result = subscription
      ? parsePlan(await generateWithSubscription({
          engine: subscription.engine,
          model: subscription.model,
          system: String(planMessages[0].content),
          prompt: `${String(planMessages[1].content)}\n\n${JSON_PLAN_INSTRUCTION}`,
          timeoutMs: 5 * 60_000,
          home: planHome,
        }))
      : apiChat
      ? await apiSearchPlan(apiChat, planMessages)
      : model.startsWith('anthropic/')
      ? await claudeSearchPlan(aiModel!, planMessages)
      : await generateObject({ model: aiModel!, schema: searchPlanSchema, messages: planMessages });
    
    console.log('[analyze-edit-intent] Search plan created:', {
      editType: result.object.editType,
      searchTerms: result.object.searchTerms,
      patterns: result.object.regexPatterns?.length || 0,
      reasoning: result.object.reasoning
    });
    
    // Return the search plan, not file matches
    return NextResponse.json({
      success: true,
      searchPlan: result.object
    });
    
  } catch (error) {
    console.error('[analyze-edit-intent] Error:', error);
    return NextResponse.json({
      success: false,
      error: (error as Error).message
    }, { status: 500 });
  }
}