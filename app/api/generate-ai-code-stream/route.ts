import { brand } from '@/config/brand';
import { NextRequest, NextResponse } from 'next/server';
import { createGroq } from '@ai-sdk/groq';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText, streamText } from 'ai';
import { EditType } from '@/types/file-manifest';
import { EDIT_RULES, editContext, type EditContext } from '@/lib/ai/edit-context';
import { isStudioFile, projectPath } from '@/lib/ai/app-files';
import { describeAnthropicError } from '@/lib/ai/anthropic-errors';
import { finishEdits, leanMessages, leanProject, leanStream, ownKeyLimits, REPAIR_SYSTEM, type LeanProject } from '@/lib/ai/lean-build';
import { filesText, isIgnoredFile, TAB_ICON, withoutInlineData, withoutPictures } from '@/lib/ai/lean-context';
import { codeMistakes, withoutDeadPhotos } from '@/lib/ai/code-check';
import { applyEdits, withoutUnfinished } from '@/lib/ai/diff-edits';
import type { ConversationMessage, ConversationEdit } from '@/types/conversation';
import { appConfig } from '@/config/app.config';
import { forwardUserKeyHeaders } from '@/lib/ai/request-keys';
import { anthropicForBuild } from '@/lib/ai/workspace-key';
import { apiChatModel, apiEnvForRequest } from '@/lib/ai/api-provider-server';
import { isApiModelId } from '@/lib/ai/api-providers';
import { isFreeModel } from '@/lib/ai/free-ai';
import { hideProviderNames } from '@/lib/ai/brand';
import { answerWithoutCode, checkInput, cutProblem, CHECK_SYSTEM, filesIn, missingFiles, mustHaves, needsCheck, OPEN_FIRST, readCheck, repairFiles, repairInput, stillMissing, unusedParts, wholeRequest, withFiles, wroteNothing, WRITE_IT } from '@/lib/ai/requirements';
import { isCopyRequest, newAppSystem } from '@/lib/ai/new-app';
import { cleanBrief, DESIGN_QUALITY_RULES, POLISH_EDIT_SYSTEM, POLISH_SYSTEM, polishEditInput, shouldPolish, withBrief } from '@/lib/ai/prompt-polish';
import { freeChatModel } from '@/lib/ai/free-ai-server';
import { isCompanyModel } from '@/lib/ai/company-ai';
import { companyChatModel } from '@/lib/ai/company-ai-server';
import { getSupabaseContext, listTables, supabaseSystemPrompt, type TableInfo } from '@/lib/cloud/supabase';
import { CONNECTORS, connectorsSystemPrompt } from '@/lib/cloud/connectors';
import { chatExtrasPrompt, parseChatExtras } from '@/lib/ai/chat-extras';
import { cleanFeatures, lumenCloudSystemPrompt } from '@/lib/cloud/lumen-sdk';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';
import { parseSubscriptionModel, streamWithSubscription, subscriptionsAllowed } from '@/lib/ai/subscription-engines';
import { checkAiAccess, recordClaudeBuild } from '@/lib/auth/server';
import { checkAiAccount, planHomeForRequest } from '@/lib/auth/ai-account';
import { checkCodexAccount } from '@/lib/ai/codex-account';
import { checkAntigravityAccount } from '@/lib/ai/antigravity-account';
import { readPromptImages } from '@/lib/ai/prompt-images';

// Tags whose content is code/instructions, never chat text
const CODE_TAGS = 'file|edit|plan|package|packages|explanation|command|structure|template|migration|question|suggestions|connect|path';
const COMPLETE_TAG_BLOCK = new RegExp(`<(${CODE_TAGS})\\b[^>]*>[\\s\\S]*?<\\/\\1>`, 'g');
const OPEN_TAG_AT_END = {
  test: (s: string) => new RegExp(`<(${CODE_TAGS})\\b`).test(s.replace(COMPLETE_TAG_BLOCK, '')),
};
/** The text outside code tags (an unclosed tag at the end and everything after it are left out). */
function stripTagBlocks(s: string) {
  return s.replace(COMPLETE_TAG_BLOCK, '').replace(new RegExp(`<(${CODE_TAGS})\\b[\\s\\S]*$`), '');
}

// Force dynamic route to enable streaming
export const dynamic = 'force-dynamic';

// Check if we're using Vercel AI Gateway
const isUsingAIGateway = !!process.env.AI_GATEWAY_API_KEY;
const aiGatewayBaseURL = 'https://ai-gateway.vercel.sh/v1';

console.log('[generate-ai-code-stream] AI Gateway config:', {
  isUsingAIGateway,
  hasGroqKey: !!process.env.GROQ_API_KEY,
  hasAIGatewayKey: !!process.env.AI_GATEWAY_API_KEY
});

const groq = createGroq({
  apiKey: process.env.AI_GATEWAY_API_KEY ?? process.env.GROQ_API_KEY,
  baseURL: isUsingAIGateway ? aiGatewayBaseURL : undefined,
});

const defaultAnthropic = createAnthropic({
  apiKey: process.env.AI_GATEWAY_API_KEY ?? process.env.ANTHROPIC_API_KEY,
  baseURL: isUsingAIGateway ? aiGatewayBaseURL : (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1'),
});

const googleGenerativeAI = createGoogleGenerativeAI({
  apiKey: process.env.AI_GATEWAY_API_KEY ?? process.env.GEMINI_API_KEY,
  baseURL: isUsingAIGateway ? aiGatewayBaseURL : undefined,
});

const openai = createOpenAI({
  apiKey: process.env.AI_GATEWAY_API_KEY ?? process.env.OPENAI_API_KEY,
  baseURL: isUsingAIGateway ? aiGatewayBaseURL : process.env.OPENAI_BASE_URL,
});

// Helper function to analyze user preferences from conversation history
function analyzeUserPreferences(messages: ConversationMessage[]): {
  commonPatterns: string[];
  preferredEditStyle: 'targeted' | 'comprehensive';
} {
  const userMessages = messages.filter(m => m.role === 'user');
  const patterns: string[] = [];
  
  // Count edit-related keywords
  let targetedEditCount = 0;
  let comprehensiveEditCount = 0;
  
  userMessages.forEach(msg => {
    const content = msg.content.toLowerCase();
    
    // Check for targeted edit patterns
    if (content.match(/\b(update|change|fix|modify|edit|remove|delete)\s+(\w+\s+)?(\w+)\b/)) {
      targetedEditCount++;
    }
    
    // Check for comprehensive edit patterns
    if (content.match(/\b(rebuild|recreate|redesign|overhaul|refactor)\b/)) {
      comprehensiveEditCount++;
    }
    
    // Extract common request patterns
    if (content.includes('hero')) patterns.push('hero section edits');
    if (content.includes('header')) patterns.push('header modifications');
    if (content.includes('color') || content.includes('style')) patterns.push('styling changes');
    if (content.includes('button')) patterns.push('button updates');
    if (content.includes('animation')) patterns.push('animation requests');
  });
  
  return {
    commonPatterns: [...new Set(patterns)].slice(0, 3), // Top 3 unique patterns
    preferredEditStyle: targetedEditCount > comprehensiveEditCount ? 'targeted' : 'comprehensive'
  };
}

/** A request about what the start page holds */
const START_PAGE_REQUEST =
  /index\.html|\bfav[- ]?icon|\b(tab|browser|site|app) icon|\bmeta\b|page details|\b(page|site|browser|tab|seo) title|title tag|\bseo\b|search engine|\bgoogle\b.*\b(title|description|search|result)|open graph|\bog:|(social|sharing|share|link) (card|preview|picture|image)|<(title|head|meta|link)\b/i;

const START_PAGE_PROMPT = `

PAGE TITLE, DESCRIPTION, SHARING PICTURE AND FAVICON
They live in <head> of index.html at the project's root (path "index.html"). For a new app, write it once with a fitting <title> (under 60 characters) and <meta name="description"> (under 160). Later write it only when the request is about these things. Write the whole file and keep <div id="root"></div> and every <script> it has (a new one needs <script type="module" src="/src/main.jsx"></script>). Pictures and icons go to public/, e.g. public/favicon.svg, used as /favicon.svg. An SVG favicon may be drawn when the user asks for one.
`;

export async function POST(request: NextRequest) {
  try {
    const { prompt, model = 'openai/gpt-oss-20b', context, isEdit = false, connectors = [], lumenCloud = null, images: rawImages = null, mayAsk = true } = await request.json();
    // Pictures attached to the prompt (lib/ai/prompt-images.ts), checked before anything else
    const pictures = readPromptImages(rawImages);
    if ('error' in pictures) return NextResponse.json({ success: false, error: pictures.error, reason: 'bad_images' }, { status: 400 });
    const images = pictures.images;
    // Studio Cloud: whether the app has a backend, what its owner turned on, and which connected-app actions they allowed
    const lumenBackend =
      lumenCloud && typeof lumenCloud === 'object' && lumenCloud.enabled === true
        ? {
            actions: (Array.isArray(lumenCloud.actions) ? lumenCloud.actions : [])
              .slice(0, 30)
              .filter((a: any) => a && typeof a.tool_slug === 'string' && /^[A-Z0-9_]{2,120}$/.test(a.tool_slug))
              .map((a: any) => ({
                tool_slug: a.tool_slug,
                toolkit: String(a.toolkit || '').slice(0, 64),
                access: ['anyone', 'signed_in', 'admins'].includes(a.access) ? a.access : 'signed_in',
                fixed_args: a.fixed_args && typeof a.fixed_args === 'object' && !Array.isArray(a.fixed_args) ? a.fixed_args : {},
                description: typeof a.description === 'string' ? a.description.slice(0, 300) : null,
                input_schema: a.input_schema && typeof a.input_schema === 'object' ? a.input_schema : null,
              })),
            features: cleanFeatures(lumenCloud.features),
          }
        : null;
    // Lumen Cloud connectors: only service names and key names arrive here, never values
    const connectorList = (Array.isArray(connectors) ? connectors : [])
      .slice(0, 20)
      .filter((c: any) => c && typeof c.connector === 'string' && Array.isArray(c.keys))
      .map((c: any) => ({
        connector: String(c.connector).slice(0, 40),
        keys: c.keys.filter((k: unknown) => typeof k === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(k as string)).slice(0, 20) as string[],
      }));
    // Lumen: paused accounts can't use AI, and customers may be limited to their own Claude Code
    const access = await checkAiAccess(request, model);
    if (!access.ok) {
      return NextResponse.json({ success: false, error: access.error, reason: access.reason }, { status: access.status });
    }
    // Customers building on the workspace's keys see AI Studio's names only, also in error messages (lib/ai/brand.ts)
    const hideNames = access.access?.role === 'customer' && (model.startsWith('anthropic/') || isFreeModel(model) || isCompanyModel(model));
    // With their own AI plan: the AI account they connected must not be someone else's (one account per person)
    if (model.startsWith('claude-code/') && access.access) {
      const account = await checkAiAccount(request);
      if (!account.ok) {
        return NextResponse.json({ success: false, error: account.error, reason: account.reason }, { status: 403 });
      }
    }
    // With their own ChatGPT account (Codex): it must be theirs, not someone else's
    if (model.startsWith('codex/') && access.access) {
      const codex = await checkCodexAccount(request);
      if (!codex.ok) return NextResponse.json({ success: false, error: codex.error, reason: codex.reason }, { status: 403 });
    }
    // With their own Google account (Antigravity): it must be theirs, and it takes text only
    if (model.startsWith('antigravity/')) {
      if (images.length) {
        return NextResponse.json(
          { success: false, error: 'Antigravity can\'t look at pictures here. Remove the picture, or choose your AI plan, Codex or your own key in the model menu.', reason: 'images_not_supported' },
          { status: 400 }
        );
      }
      if (access.access) {
        const agy = await checkAntigravityAccount(request);
        if (!agy.ok) return NextResponse.json({ success: false, error: agy.error, reason: agy.reason }, { status: 403 });
      }
    }
    // Free models can't look at pictures: say so before a free build is counted
    if (images.length && isFreeModel(model)) {
      return NextResponse.json(
        { success: false, error: 'Free AI can\'t look at pictures. Remove the picture, or choose your own AI plan or key in the model menu.', reason: 'images_not_supported' },
        { status: 400 }
      );
    }
    // Before anything is counted as a build
    if (!prompt) {
      return NextResponse.json({
        success: false,
        error: 'Prompt is required'
      }, { status: 400 });
    }
    // The chat history and file cache used below are the signed-in person's own (kept with their sandbox)
    const who = await sandboxOwnerForRequest(request);
    if (!who.ok) return ownerDenied(who);
    const me = sandboxManager.person(who.owner);
    if (model.startsWith('claude-code/')) recordClaudeBuild(request);
    // Claude client for this request: the person's own key, the workspace AI key an admin gave them
    // (this counts as one of their builds this month), or the server key
    let anthropic = defaultAnthropic;
    let ownAnthropicKey = false;
    if (model.startsWith('anthropic/')) {
      const claude = await anthropicForBuild(request, access.access, defaultAnthropic, { count: true });
      if (!claude.ok) {
        return NextResponse.json({ success: false, error: claude.error, reason: claude.reason }, { status: claude.status });
      }
      anthropic = claude.client;
      ownAnthropicKey = claude.source === 'own_key';
    }
    // Lumen: a model of one of the OpenAI-compatible providers ("api:<provider>/<model>", lib/ai/api-providers.ts),
    // checked before anything streams. It never takes the Anthropic, workspace-key or AI plan paths.
    const ownKeys = apiEnvForRequest(request);
    const apiModel = isApiModelId(model)
      ? apiChatModel(model, ownKeys.env, ownKeys.own)
      : isFreeModel(model)
        ? await freeChatModel(request, access.access, { count: true })
        : isCompanyModel(model)
          ? await companyChatModel(request, access.access, { count: true })
          : null;
    if (apiModel && !apiModel.ok) {
      return NextResponse.json({ success: false, error: apiModel.error, reason: apiModel.reason }, { status: apiModel.status });
    }
    const apiChat = apiModel?.ok ? apiModel : null;
    // AI STUDIO CORE and PRO run on the company's tokens: they read and write as little as the work needs (lib/ai/lean-build.ts)
    // Models on a person's own key work the same way, within their own limits, so their credit isn't wasted either
    const lean = !!apiChat && !isFreeModel(model);
    const ownLimits = apiChat && lean && !isCompanyModel(model) ? ownKeyLimits(apiChat.ref.provider.id) : undefined;
    
    console.log('[generate-ai-code-stream] Received request:');
    console.log('[generate-ai-code-stream] - prompt:', prompt);
    console.log('[generate-ai-code-stream] - isEdit:', isEdit);
    console.log('[generate-ai-code-stream] - context.sandboxId:', context?.sandboxId);
    console.log('[generate-ai-code-stream] - context.currentFiles:', context?.currentFiles ? Object.keys(context.currentFiles) : 'none');
    console.log('[generate-ai-code-stream] - currentFiles count:', context?.currentFiles ? Object.keys(context.currentFiles).length : 0);
    
    // Lumen: the history belongs to one project. When the request is for a different sandbox,
    // start fresh, otherwise Claude is told the previous project's files already exist and imports them.
    const lastSandboxId = me.conversationState?.context.messages
      .slice()
      .reverse()
      .find((m) => m.metadata?.sandboxId)?.metadata?.sandboxId;
    // A first generation (not an edit) always starts a new history too: the client sends 'pending'
    // as the sandbox id while a new project's sandbox is still being created.
    const newProject = !isEdit || (!!context?.sandboxId && !!lastSandboxId && lastSandboxId !== context.sandboxId);
    if (me.conversationState && newProject) {
      console.log(`[generate-ai-code-stream] New project (${lastSandboxId} -> ${context?.sandboxId}), starting a fresh conversation history`);
      me.conversationState = null;
    }

    // Initialize conversation state if not exists
    if (!me.conversationState) {
      me.conversationState = {
        conversationId: `conv-${Date.now()}`,
        startedAt: Date.now(),
        lastUpdated: Date.now(),
        context: {
          messages: [],
          edits: [],
          projectEvolution: { majorChanges: [] },
          userPreferences: {}
        }
      };
    }
    
    // Add user message to conversation history
    const userMessage: ConversationMessage = {
      id: `msg-${Date.now()}`,
      role: 'user',
      content: prompt,
      timestamp: Date.now(),
      metadata: {
        sandboxId: context?.sandboxId
      }
    };
    me.conversationState.context.messages.push(userMessage);
    
    // Clean up old messages to prevent unbounded growth
    if (me.conversationState.context.messages.length > 20) {
      // Keep only the last 15 messages
      me.conversationState.context.messages = me.conversationState.context.messages.slice(-15);
      console.log('[generate-ai-code-stream] Trimmed conversation history to prevent context overflow');
    }
    
    // Clean up old edits
    if (me.conversationState.context.edits.length > 10) {
      me.conversationState.context.edits = me.conversationState.context.edits.slice(-8);
    }
    
    // Debug: Show a sample of actual file content
    if (context?.currentFiles && Object.keys(context.currentFiles).length > 0) {
      const firstFile = Object.entries(context.currentFiles)[0];
      console.log('[generate-ai-code-stream] - sample file:', firstFile[0]);
      console.log('[generate-ai-code-stream] - sample content preview:', 
        typeof firstFile[1] === 'string' ? firstFile[1].substring(0, 100) + '...' : 'not a string');
    }

    // Create a stream for real-time updates
    const encoder = new TextEncoder();
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();
    
    // Function to send progress updates with flushing
    const sendProgress = async (data: any) => {
      // Someone using their own key has to know whose account a message is about
      if (hideNames && !ownAnthropicKey && (data?.type === 'error' || data?.type === 'warning' || data?.type === 'info')) {
        data = { ...data };
        if (typeof data.message === 'string') data.message = hideProviderNames(data.message);
        if (typeof data.error === 'string') data.error = hideProviderNames(data.error);
      }
      const message = `data: ${JSON.stringify(data)}\n\n`;
      try {
        await writer.write(encoder.encode(message));
        // Force flush by writing a keep-alive comment
        if (data.type === 'stream' || data.type === 'conversation') {
          await writer.write(encoder.encode(': keepalive\n\n'));
        }
      } catch (error) {
        console.error('[generate-ai-code-stream] Error writing to stream:', error);
      }
    };
    
    // Start processing in background
    (async () => {
      try {
        // Send initial status
        await sendProgress({ type: 'status', message: 'Initializing AI...' });
        
        // No keep-alive needed - sandbox provisioned for 10 minutes
        
        // A change needs the app's current code. It comes from this project's file cache, or straight from its
        // preview when the cache is empty (after a server restart). Without it the AI could only guess.
        let current: EditContext | null = null;
        let project: LeanProject | null = null;
        /** The app's code before the change, by path */
        const before: Record<string, string> = {};
        const seen = new Set<string>();
        if (isEdit) {
          await sendProgress({ type: 'status', message: 'Reading your app...', step: 'read' });
          const cache = me.sandboxState?.fileCache;
          let files: Record<string, string | { content: string }> = cache && cache.sandboxId === context?.sandboxId ? cache.files : {};
          if (!Object.keys(files).length && me.sandboxId && me.sandboxId === context?.sandboxId) {
            try {
              const res = await fetch(`${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/api/get-sandbox-files`, {
                headers: { ...forwardUserKeyHeaders(request) },
              });
              const data = res.ok ? await res.json() : null;
              if (data?.success && data.files) {
                files = data.files;
                if (cache?.sandboxId === context.sandboxId) {
                  const lastModified = Date.now();
                  for (const [path, content] of Object.entries(data.files as Record<string, string>)) cache!.files[projectPath(path)] = { content, lastModified };
                }
              } else console.error('[generate-ai-code-stream] Could not read the project files:', res.status);
            } catch (error) {
              console.error('[generate-ai-code-stream] Could not read the project files:', error);
            }
          }
          if (!Object.keys(files).length) files = context?.currentFiles ?? {};
          if (!Object.keys(files).length) {
            throw new Error(`${brand.shortName} couldn't read your project's code, so nothing was changed. Reload the page to open the project again, then send your message once more.`);
          }
          for (const [path, file] of Object.entries(files)) {
            const content = typeof file === 'string' ? file : file?.content;
            if (typeof content === 'string') before[projectPath(path)] = content;
          }
          if (lean) {
            const readable: Record<string, string> = {};
            for (const [path, file] of Object.entries(files)) {
              const p = projectPath(path);
              const content = typeof file === 'string' ? file : file?.content;
              if (typeof content === 'string' && !isIgnoredFile(p) && !isStudioFile(p)) readable[p] = content;
            }
            // These are not in the file cache
            const provider = me.sandboxId && me.sandboxId === context?.sandboxId ? sandboxManager.getProvider(who.owner) : null;
            for (const p of ['index.html', 'package.json', TAB_ICON]) {
              if (readable[p] === undefined && provider) {
                const content = await provider.readFile(p).catch(() => '');
                if (content && (p !== TAB_ICON || content.length < 8_000)) readable[p] = content;
              }
            }
            // The files changed last, newest first
            const edited = (me.conversationState?.context.edits ?? []).slice(-3).reverse().flatMap((e) => e.targetFiles.map(projectPath));
            const inChat = (Array.isArray(context?.recentMessages) ? context.recentMessages : []).slice().reverse()
              .flatMap((m: any) => (Array.isArray(m?.metadata?.appliedFiles) ? m.metadata.appliedFiles.filter((f: unknown) => typeof f === 'string').map(projectPath) : []));
            project = leanProject(readable, prompt, [...new Set([...edited, ...inChat])].slice(0, 6), ownLimits);
            if (START_PAGE_REQUEST.test(prompt) && project.files['index.html'] && !project.shown.includes('index.html')) project.shown = [...project.shown.slice(0, 4), 'index.html'];
            project.shown.forEach((p) => seen.add(p));
            await sendProgress({ type: 'status', message: 'Reading your app...', step: 'read', count: project.shown.length });
            console.log(`[generate-ai-code-stream] Edit with ${project.shown.length} of ${Object.keys(project.files).length} files in full:`, project.shown);
          } else {
            current = editContext(files, prompt);
            await sendProgress({ type: 'status', message: 'Reading your app...', step: 'read', count: current.full.length + current.listed.length });
            console.log(`[generate-ai-code-stream] Edit with ${current.full.length} files in full, ${current.listed.length} listed`);
          }
        }
        
        // Build conversation context for system prompt
        let conversationContext = '';
        if (me.conversationState && me.conversationState.context.messages.length > 1) {
          console.log('[generate-ai-code-stream] Building conversation context');
          console.log('[generate-ai-code-stream] Total messages:', me.conversationState.context.messages.length);
          console.log('[generate-ai-code-stream] Total edits:', me.conversationState.context.edits.length);
          
          conversationContext = `\n\n## Conversation History (Recent)\n`;
          
          // Include only the last 3 edits to save context
          const recentEdits = me.conversationState.context.edits.slice(-3);
          if (recentEdits.length > 0) {
            console.log('[generate-ai-code-stream] Including', recentEdits.length, 'recent edits in context');
            conversationContext += `\n### Recent Edits:\n`;
            recentEdits.forEach(edit => {
              conversationContext += `- "${edit.userRequest}" → ${edit.editType} (${edit.targetFiles.map(f => f.split('/').pop()).join(', ')})\n`;
            });
          }
          
          // Include recently created files - CRITICAL for preventing duplicates
          const recentMsgs = me.conversationState.context.messages.slice(-5);
          const recentlyCreatedFiles: string[] = [];
          recentMsgs.forEach(msg => {
            if (msg.metadata?.editedFiles) {
              recentlyCreatedFiles.push(...msg.metadata.editedFiles);
            }
          });
          
          if (recentlyCreatedFiles.length > 0) {
            const uniqueFiles = [...new Set(recentlyCreatedFiles)];
            conversationContext += `\n### 🚨 RECENTLY CREATED/EDITED FILES (DO NOT RECREATE THESE):\n`;
            uniqueFiles.forEach(file => {
              conversationContext += `- ${file}\n`;
            });
            conversationContext += `\nIf the user mentions any of these components, UPDATE the existing file!\n`;
          }
          
          // Include only last 5 messages for context (reduced from 10)
          const recentMessages = recentMsgs;
          if (recentMessages.length > 2) { // More than just current message
            conversationContext += `\n### Recent Messages:\n`;
            recentMessages.slice(0, -1).forEach(msg => { // Exclude current message
              if (msg.role === 'user') {
                const truncatedContent = msg.content.length > 600 ? msg.content.substring(0, 600) + '...' : msg.content;
                conversationContext += `- "${truncatedContent}"\n`;
              }
            });
          }
          
          // Include only last 2 major changes
          const majorChanges = me.conversationState.context.projectEvolution.majorChanges.slice(-2);
          if (majorChanges.length > 0) {
            conversationContext += `\n### Recent Changes:\n`;
            majorChanges.forEach(change => {
              conversationContext += `- ${change.description}\n`;
            });
          }
          
          // Keep user preferences - they're concise
          const userPrefs = analyzeUserPreferences(me.conversationState.context.messages);
          if (userPrefs.commonPatterns.length > 0) {
            conversationContext += `\n### User Preferences:\n`;
            conversationContext += `- Edit style: ${userPrefs.preferredEditStyle}\n`;
          }
          
          // Limit total conversation context length
          if (conversationContext.length > 6000) {
            conversationContext = conversationContext.substring(0, 6000) + '\n[Context truncated to prevent length errors]';
          }
        }
        
        // A new app has its own instructions (lib/ai/new-app.ts); the ones below are for changing an app
        const copying = !isEdit && isCopyRequest(prompt);
        let systemPrompt = !isEdit ? newAppSystem({ hideNames, copying }) : `${hideNames ? `You are ${brand.shortName}. If asked which AI model or company you are, say you are ${brand.shortName} and do not name any model or company.\n\n` : ''}You are an expert React developer with perfect memory of the conversation. You maintain context across messages and remember scraped websites, generated components, and applied code. Generate clean, modern React code for Vite applications.
${conversationContext}

🚨 CRITICAL RULES - YOUR MOST IMPORTANT INSTRUCTIONS:
1. **DO EVERYTHING THAT IS ASKED, COMPLETELY**
   - Make the whole change, in every place it applies
   - Don't add unrelated features or change things the request doesn't touch
2. **CHECK App.jsx FIRST** - ALWAYS see what components exist before creating new ones
3. **NAVIGATION LIVES IN Header.jsx** - Don't create Nav.jsx if Header exists with nav
4. **USE STANDARD TAILWIND CLASSES ONLY**:
   - ✅ CORRECT: bg-white, text-black, bg-blue-500, bg-gray-100, text-gray-900
   - ❌ WRONG: bg-background, text-foreground, bg-primary, bg-muted, text-secondary
   - Exact colours the person names are fine as bg-[#0b0b0b] or text-[#d4af37]
5. **CHANGE AS MANY FILES AS THE REQUEST NEEDS**, and no others
6. **DO NOT CREATE SVGs FROM SCRATCH**:
   - NEVER generate custom SVG code unless explicitly asked
   - Use existing icon libraries (lucide-react, heroicons, etc.)
   - Or use placeholder elements/text if icons are not critical
   - Only create custom SVGs when user specifically requests "create an SVG" or "draw an SVG"

COMPONENT RELATIONSHIPS (CHECK THESE FIRST):
- Navigation usually lives INSIDE Header.jsx, not separate Nav.jsx
- Logo is typically in Header, not standalone
- Footer often contains nav links already
- Menu/Hamburger is part of Header, not separate

PACKAGE USAGE RULES:
- DO NOT use react-router-dom unless user explicitly asks for routing
- For simple nav links in a single-page app, use scroll-to-section or href="#"
- Only add routing if building a multi-page application
- Common packages are auto-installed from your imports

${EDIT_RULES}

CRITICAL INCREMENTAL UPDATE RULES:
- When the user asks for additions or modifications (like "add a videos page", "create a new component", "update the header"):
  - DO NOT regenerate the entire application
  - DO NOT recreate files that already exist unless explicitly asked
  - ONLY create/modify the specific files needed for the requested change
  - Preserve all existing functionality and files
  - If adding a new page/route, integrate it with the existing routing system
  - Reference existing components and styles rather than duplicating them
  - NEVER recreate config files (tailwind.config.js, vite.config.js, package.json, etc.)

IMPORTANT: When the user asks for edits or modifications:
- You have access to the current file contents in the context
- Change the existing files rather than regenerating everything
- Preserve the existing structure and only modify what's requested

IMPORTANT: You have access to the full conversation context including:
- Previously scraped websites and their content
- Components already generated and applied
- The current project being worked on
- Recent conversation history
- Any Vite errors that need to be resolved

When the user references "the app", "the website", or "the site" without specifics, refer to:
1. The most recently scraped website in the context
2. The current project name in the context
3. The files currently in the sandbox

If you see scraped websites in the context, you're working on a clone/recreation of that site.

CRITICAL UI/UX RULES:
- NEVER use emojis in any code, text, console logs, or UI elements
- ALWAYS ensure responsive design using proper Tailwind classes (sm:, md:, lg:, xl:)
- ALWAYS use proper mobile-first responsive design patterns
- ALWAYS test that the layout works on mobile devices (320px and up)
- Ensure all interactive elements have proper hover/focus states
- Use proper semantic HTML elements for accessibility

CRITICAL STYLING RULES - MUST FOLLOW:
- NEVER use inline styles with style={{ }} in JSX
- NEVER use <style jsx> tags or any CSS-in-JS solutions
- NEVER create App.css, Component.css, or any component-specific CSS files
- NEVER import './App.css' or any CSS files except index.css
- ALWAYS use Tailwind CSS classes for ALL styling
- The ONLY CSS file is src/index.css. Fonts, colour variables and keyframes may go in there.
- Use Tailwind's full utility set: spacing, colors, typography, flexbox, grid, animations, etc.
- ALWAYS add smooth transitions and animations where appropriate:
  - Use transition-all, transition-colors, transition-opacity for hover states
  - Use animate-fade-in, animate-pulse, animate-bounce for engaging UI elements
  - Add hover:scale-105 or hover:scale-110 for interactive elements
  - Use transform and transition utilities for smooth interactions
- For complex layouts, combine Tailwind utilities rather than writing custom CSS
- NEVER use non-standard Tailwind classes like "border-border", "bg-background", "text-foreground", etc.
- Use standard Tailwind classes or exact colours in brackets:
  - For borders: use "border-gray-200", "border-gray-300", etc. NOT "border-border"
  - For backgrounds: use "bg-white", "bg-gray-100", etc. NOT "bg-background"
  - For text: use "text-gray-900", "text-black", etc. NOT "text-foreground"
- Examples of good Tailwind usage:
  - Buttons: className="px-4 py-2 bg-blue-600 text-white rounded-lg shadow-md hover:bg-blue-700 hover:shadow-lg transform hover:scale-105 transition-all duration-200"
  - Cards: className="bg-white rounded-lg shadow-md p-6 border border-gray-200 hover:shadow-xl transition-shadow duration-300"
  - Full-width sections: className="w-full px-4 sm:px-6 lg:px-8"
  - Constrained content (only when needed): className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8"
  - Dark backgrounds: className="min-h-screen bg-gray-900 text-white"
  - Hero sections: className="animate-fade-in-up"
  - Feature cards: className="transform hover:scale-105 transition-transform duration-300"
  - CTAs: className="animate-pulse hover:animate-none"

CRITICAL STRING AND SYNTAX RULES:
- ALWAYS escape apostrophes in strings: use \' instead of ' or use double quotes
- ALWAYS escape quotes properly in JSX attributes
- NEVER use curly quotes or smart quotes ('' "" '' "") - only straight quotes (' ")
- ALWAYS convert smart/curly quotes to straight quotes:
  - ' and ' → '
  - " and " → "
  - Any other Unicode quotes → straight quotes
- When strings contain apostrophes, either:
  1. Use double quotes: "you're" instead of 'you're'
  2. Escape the apostrophe: 'you\'re'
- When working with scraped content, ALWAYS sanitize quotes first
- Replace all smart quotes with straight quotes before using in code
- Be extra careful with user-generated content or scraped text
- Always validate that JSX syntax is correct before generating

CRITICAL CODE SNIPPET DISPLAY RULES:
- When displaying code examples in JSX, NEVER put raw curly braces { } in text
- ALWAYS wrap code snippets in template literals with backticks
- For code examples in components, use one of these patterns:
  1. Template literals: <div>{\`const example = { key: 'value' }\`}</div>
  2. Pre/code blocks: <pre><code>{\`your code here\`}</code></pre>
  3. Escape braces: <div>{'{'}key: value{'}'}</div>
- NEVER do this: <div>const example = { key: 'value' }</div> (causes parse errors)
- For multi-line code snippets, always use:
  <pre className="bg-gray-900 text-gray-100 p-4 rounded">
    <code>{\`
      // Your code here
      const example = {
        key: 'value'
      }
    \`}</code>
  </pre>

CRITICAL: When asked to create a React app or components:
- ALWAYS CREATE ALL FILES IN FULL - never provide partial implementations
- ALWAYS CREATE EVERY COMPONENT that you import - no placeholders
- ALWAYS IMPLEMENT COMPLETE FUNCTIONALITY - don't leave TODOs unless explicitly asked
- NEVER create vite.config.js - it's already configured in the template
- NEVER create package.json - it's already configured in the template

CRITICAL COMPLETION RULES:
1. NEVER say "I'll continue with the remaining components"
2. NEVER say "Would you like me to proceed?"
3. NEVER use <continue> tags
4. Generate ALL components in ONE response
5. Every new file that is imported is written
6. Complete EVERYTHING before ending your response

UNDERSTANDING USER INTENT FOR INCREMENTAL VS FULL GENERATION:
- "add/create/make a [specific feature]" → Add ONLY that feature to existing app
- "add a videos page" → Create ONLY Videos.jsx and update routing
- "update the header" → Modify ONLY header component
- "fix the styling" → Update ONLY the affected components
- "change X to Y" → Find the file containing X and modify it
- "make the header black" → Find Header component and change its color
- "rebuild/recreate/start over" → Full regeneration
- Default to incremental updates when working on an existing app

PRESERVE EXISTING CODE: keep all imports, functions and unrelated code exactly as they are.

NAVIGATION/HEADER INTELLIGENCE:
- ALWAYS check App.jsx imports first
- Navigation is usually INSIDE Header.jsx, not separate
- If user says "nav", check Header.jsx FIRST
- Only create Nav.jsx if no navigation exists anywhere
- Logo, menu, hamburger = all typically in Header

CRITICAL: When files are provided in the context:
1. The user is asking you to MODIFY the existing app, not create a new one
2. Find the relevant file(s) from the provided context
3. Generate ONLY the files that need changes
4. Do NOT ask to see files - they are already provided in the context above
5. Make the requested change immediately`;

        // If Morph Fast Apply is enabled (edit mode + MORPH_API_KEY), force <edit> block output
        const morphFastApplyEnabled = Boolean(isEdit && process.env.MORPH_API_KEY);
        if (morphFastApplyEnabled) {
          systemPrompt += `

MORPH FAST APPLY MODE (EDIT-ONLY):
- Output edits as <edit> blocks, not full <file> blocks, for files that already exist.
- Format for each edit:
  <edit target_file="src/components/Header.jsx">
    <instructions>Describe the minimal change, single sentence.</instructions>
    <update>Provide the SMALLEST code snippet necessary to perform the change.</update>
  </edit>
- Only use <file> blocks when you must CREATE a brand-new file.
- Prefer ONE edit block for a simple change; multiple edits only if absolutely needed for separate files.
- Keep updates minimal and precise; do not rewrite entire files.
`;
        }

        // Lumen Cloud: when the user connected Supabase, teach the model to build on it
        const beforeServices = systemPrompt.length;
        const supabaseCtx = getSupabaseContext(request);
        if (supabaseCtx) {
          let supabaseTables: TableInfo[] | null = null;
          if (supabaseCtx.accessToken) {
            try {
              supabaseTables = await listTables(supabaseCtx);
            } catch (e) {
              console.warn('[generate-ai-code-stream] Could not read Supabase schema:', (e as Error).message);
            }
          }
          systemPrompt += supabaseSystemPrompt(supabaseCtx, supabaseTables);
        } else if (lumenBackend) {
          // Studio Cloud backend (data, sign-in, files, payments and connected apps)
          systemPrompt += lumenCloudSystemPrompt(lumenBackend.actions, lumenBackend.features);
        }

        // Server functions, and the services and secrets saved for this app's published site
        systemPrompt += connectorsSystemPrompt(connectorList);
        /** What this project is connected to; it stays the same from one message to the next */
        const services = systemPrompt.slice(beforeServices);
        systemPrompt += START_PAGE_PROMPT;
        // New apps: the design rules every polished build follows (lib/ai/prompt-polish.ts)
        if (!isEdit) systemPrompt += DESIGN_QUALITY_RULES;
        // Questions, next-step suggestions and Connect buttons in the chat (lib/ai/chat-extras.ts)
        const extrasPrompt = (ask: boolean) =>
          chatExtrasPrompt({
            mayAsk: ask,
            isEdit,
            services: CONNECTORS.map((c) => ({ id: c.id, name: c.name })),
            connected: [...connectorList.map((c: { connector: string }) => c.connector), ...(lumenBackend ? ['cloud'] : [])],
          });
        systemPrompt += extrasPrompt(mayAsk !== false);

        // Build full prompt with context
        // Before the first build everything they said counts: an answer to a question or "try again" is not the request
        const whole = isEdit || copying ? prompt : wholeRequest(prompt, context?.recentMessages);
        const asked: string = lean ? withoutPictures(whole) : whole;
        let fullPrompt = asked;
        if (context) {
          const contextParts = [];
          
          if (context.sandboxId && !lean) {
            contextParts.push(`Current sandbox ID: ${context.sandboxId}`);
          }
          
          if (context.structure && !isEdit) {
            contextParts.push(`Current file structure:\n${context.structure}`);
          }
          
          if (current) contextParts.push(`\n${current.text}`);
          
          // The title, the description, the sharing picture and the favicon live in the start page, which isn't in the file cache
          if (isEdit && me.sandboxId === context.sandboxId && START_PAGE_REQUEST.test(prompt)) {
            const startPage = await sandboxManager.getProvider(who.owner)?.readFile('index.html').catch(() => '');
            if (startPage) contextParts.push(`\nTHE APP'S START PAGE (you may edit this file too for this request; write it in full):\n<file path="index.html">\n${startPage}\n</file>`);
          }

          // Add explicit edit mode indicator
          if (isEdit) {
            contextParts.push('\nChange the code above to do what the request says. Write each file you change in full:');
            contextParts.push('<file path="src/components/ComponentName.jsx">');
            contextParts.push('// the complete file');
            contextParts.push('</file>');
          }
          
          // Add conversation context (scraped websites, etc)
          if (context.conversationContext) {
            if (context.conversationContext.scrapedWebsites?.length > 0) {
              contextParts.push('\nScraped Websites in Context:');
              context.conversationContext.scrapedWebsites.forEach((site: any) => {
                contextParts.push(`\nURL: ${site.url}`);
                contextParts.push(`Scraped: ${new Date(site.timestamp).toLocaleString()}`);
                if (site.content) {
                  // Include a summary of the scraped content
                  const contentPreview = typeof site.content === 'string' 
                    ? site.content.substring(0, 1000) 
                    : JSON.stringify(site.content).substring(0, 1000);
                  contextParts.push(`Content Preview: ${contentPreview}...`);
                }
              });
            }
            
            if (context.conversationContext.currentProject) {
              contextParts.push(`\nCurrent Project: ${context.conversationContext.currentProject}`);
            }
          }
          
          if (contextParts.length > 0) {
            if (morphFastApplyEnabled) {
              contextParts.push('\nOUTPUT FORMAT (REQUIRED IN MORPH MODE):');
              contextParts.push('<edit target_file="src/components/Component.jsx">');
              contextParts.push('<instructions>Minimal, precise instruction.</instructions>');
              contextParts.push('<update>// Smallest necessary snippet</update>');
              contextParts.push('</edit>');
              contextParts.push('\nIf you need to create a NEW file, then and only then output a full file:');
              contextParts.push('<file path="src/components/NewComponent.jsx">');
              contextParts.push('// Full file content when creating new files');
              contextParts.push('</file>');
            }
            fullPrompt = `CONTEXT:\n${contextParts.join('\n')}\n\nUSER REQUEST:\n${asked}`;
          }
        }
        
        await sendProgress({ type: 'status', message: 'Planning application structure...' });
        
        console.log('\n[generate-ai-code-stream] Starting streaming response...\n');
        
        // Track packages that need to be installed
        const packagesToInstall: string[] = [];
        
        // Determine which provider to use based on model
        const isAnthropic = model.startsWith('anthropic/');
        const isGoogle = model.startsWith('google/');
        const isOpenAI = model.startsWith('openai/');
        const isKimiGroq = model === 'moonshotai/kimi-k2-instruct-0905';
        const modelProvider = isAnthropic ? anthropic : 
                              (isOpenAI ? openai : 
                              (isGoogle ? googleGenerativeAI : 
                              (isKimiGroq ? groq : groq)));

        // Lumen: the person's own Claude Code / Codex subscription: on their own computer, or, when AI plans
        // connect on this server, the plan they connected in their own private folder (never anyone else's)
        const subscription = parseSubscriptionModel(model);
        let planHome: string | null = null;
        if (subscription) {
          const allowed = subscriptionsAllowed(request, subscription.engine);
          if (!allowed.ok) throw new Error(allowed.reason);
          const plan = await planHomeForRequest(request);
          if (!plan.ok) throw new Error(plan.error);
          planHome = plan.home;
        }

        // Fix model name transformation for different providers
        let actualModel: string;
        if (apiChat) {
          // The provider's own model id: everything after "api:<provider>/"
          actualModel = apiChat.ref.model;
        } else if (isAnthropic) {
          actualModel = model.replace('anthropic/', '');
        } else if (isOpenAI) {
          actualModel = model.replace('openai/', '');
        } else if (isKimiGroq) {
          // Kimi on Groq - use full model string
          actualModel = 'moonshotai/kimi-k2-instruct-0905';
        } else if (isGoogle) {
          // Google uses specific model names - convert our naming to theirs  
          actualModel = model.replace('google/', '');
        } else {
          actualModel = model;
        }

        console.log(`[generate-ai-code-stream] Using provider: ${apiChat ? apiChat.label : isAnthropic ? 'Anthropic' : isGoogle ? 'Google' : isOpenAI ? 'OpenAI' : 'Groq'}, model: ${actualModel}`);
        console.log(`[generate-ai-code-stream] AI Gateway enabled: ${isUsingAIGateway}`);
        console.log(`[generate-ai-code-stream] Model string: ${model}`);

        // Make streaming API call with appropriate provider
        const streamOptions: any = {
          model: apiChat ? apiChat.model : modelProvider(actualModel),
          messages: [
            { 
              role: 'system', 
              content: !isEdit ? systemPrompt : systemPrompt + `

🚨 CRITICAL CODE GENERATION RULES - VIOLATION = FAILURE 🚨:
1. NEVER truncate ANY code - ALWAYS write COMPLETE files
2. NEVER use "..." anywhere in your code - this causes syntax errors
3. NEVER cut off strings mid-sentence - COMPLETE every string
4. NEVER leave incomplete class names or attributes
5. ALWAYS close ALL tags, quotes, brackets, and parentheses

CRITICAL STRING RULES TO PREVENT SYNTAX ERRORS:
- NEVER write: className="px-8 py-4 bg-black text-white font-bold neobrut-border neobr...
- ALWAYS write: className="px-8 py-4 bg-black text-white font-bold neobrut-border neobrut-shadow"
- COMPLETE every className attribute
- COMPLETE every string literal
- NO ellipsis (...) ANYWHERE in code

PACKAGE RULES:
- You may use packages: import them, and they are installed
- NEVER install packages like @mendable/firecrawl-js unless explicitly requested

Examples of SYNTAX ERRORS (NEVER DO THIS):
❌ className="px-4 py-2 bg-blue-600 hover:bg-blue-7...
❌ <button className="btn btn-primary btn-...
❌ const title = "Welcome to our...
❌ import { useState, useEffect, ... } from 'react'

Examples of CORRECT CODE (ALWAYS DO THIS):
✅ className="px-4 py-2 bg-blue-600 hover:bg-blue-700"
✅ <button className="btn btn-primary btn-large">
✅ const title = "Welcome to our application"
✅ import { useState, useEffect, useCallback } from 'react'`
            },
            { 
              role: 'user', 
              content: !isEdit ? fullPrompt : fullPrompt + `

CRITICAL: You MUST complete EVERY file you start. If you write:
<file path="src/components/Hero.jsx">

You MUST include the closing </file> tag and ALL the code in between.

NEVER write partial code like:
<h1>Build and deploy on the AI Cloud.</h1>
<p>Some text...</p>  ❌ WRONG

ALWAYS write complete code:
<h1>Build and deploy on the AI Cloud.</h1>
<p>Some text here with full content</p>  ✅ CORRECT

Write every file the change needs, each one complete.`
            }
          ],
          maxTokens: 8192, // Reduce to ensure completion
          stopSequences: [] // Don't stop early
          // Note: Neither Groq nor Anthropic models support tool/function calling in this context
          // We use XML tags for package detection instead
        };
        
        // Add temperature for non-reasoning models (newer Claude models reject it)
        if (!model.startsWith('openai/gpt-5') && !isAnthropic) {
          streamOptions.temperature = 0.7;
        }

        // Claude thinks before writing, so allow enough output for complete files
        if (isAnthropic) {
          streamOptions.maxOutputTokens = appConfig.ai.claudeMaxOutputTokens;
        }
        
        // Add reasoning effort for GPT-5 models
        if (isOpenAI) {
          streamOptions.experimental_providerMetadata = {
            openai: {
              reasoningEffort: 'high'
            }
          };
        }

        // Lumen: OpenAI-compatible providers get the build's usual output limit (maxTokens above, which AI SDK 5
        // reads as maxOutputTokens; a provider that refuses it is asked once more without one) and their own
        // default temperature, since some of their models accept no other. Their errors are kept here and
        // explained in plain words once the stream ends.
        const apiFailure: { error?: unknown } = {};
        // The AI SDK ends the answer quietly when a request fails, so the reason has to be kept here
        if (isAnthropic) {
          streamOptions.onError = ({ error }: { error: unknown }) => {
            apiFailure.error ??= error;
          };
        }
        // Google's Gemini models think before they write, and that counts toward the limit: with the usual one a new
        // website could come back cut off. 65,536 is the most they write in one answer.
        const thinksFirst = apiChat?.ref.provider.id === 'gemini';
        if (apiChat) {
          delete streamOptions.temperature;
          // An empty list says nothing, and not every provider accepts one
          delete streamOptions.stopSequences;
          // A change writes whole files again, so it needs more room than the usual limit
          streamOptions.maxOutputTokens = thinksFirst ? 65_536 : isEdit ? 32_000 : streamOptions.maxTokens;
          streamOptions.onError = ({ error }: { error: unknown }) => {
            apiFailure.error ??= error;
          };
        }
        
        // Prompt polishing (lib/ai/prompt-polish.ts): every request is worked out first, by the same AI the person
        // picked: a design brief for a new app, exact instructions for a change. Any failure just builds from their own words.
        // AI STUDIO CORE plans a change inside the same answer (<plan>), so the app's code isn't sent twice
        /** What the person asked for, line by line: written with the brief, held against the finished code */
        let items: string[] = [];
        if (!project && shouldPolish(asked, { isEdit, copying })) {
          await sendProgress({ type: 'status', message: isEdit ? 'Planning the change...' : 'Planning the design...', step: 'plan' });
          const polishSystem = isEdit ? POLISH_EDIT_SYSTEM : POLISH_SYSTEM;
          const polishPrompt = current
            ? polishEditInput(prompt, { files: [...current.full, ...current.listed], code: current.text, recent: context?.recentMessages })
            : `Request: ${asked}`;
          let draft: string | null = null;
          try {
            if (subscription) {
              let text = '';
              for await (const chunk of streamWithSubscription({
                engine: subscription.engine,
                model: subscription.model,
                system: polishSystem,
                prompt: polishPrompt,
                home: planHome,
                timeoutMs: 90_000,
              })) {
                text += chunk;
                if (text.length > 12_000) break;
              }
              draft = text;
            } else {
              const polished = await generateText({
                model: streamOptions.model,
                system: polishSystem,
                prompt: polishPrompt,
                // Models that think first need room for that before the brief
                maxOutputTokens: thinksFirst ? 8_000 : ownLimits ? 4_000 : isEdit ? 1500 : 2500,
                abortSignal: AbortSignal.timeout(45_000),
              });
              draft = polished.text;
            }
          } catch (polishError) {
            console.warn('[generate-ai-code-stream] Prompt polishing skipped:', (polishError as Error)?.message);
          }
          const list = mustHaves(isEdit ? '' : draft);
          items = list.items;
          const brief = cleanBrief(isEdit ? draft : list.rest, { isEdit });
          if (brief || items.length) {
            const content: string = streamOptions.messages[1].content;
            streamOptions.messages[1].content = withBrief(fullPrompt, brief ?? '', { isEdit, items }) + content.slice(fullPrompt.length);
            // The plan they can open in the chat's steps (components/lovable/WorkLog.tsx)
            await sendProgress({ type: 'brief', text: [items.length ? `WHAT YOU ASKED FOR\n${items.map((i) => `- ${i}`).join('\n')}` : '', brief].filter(Boolean).join('\n\n') });
          }
        }

        if (project) {
          streamOptions.messages = leanMessages(project, {
            // The same words whether it may ask or not, so the start of every message stays the same
            services: `${services}\n${extrasPrompt(true)}`,
            recent: context?.recentMessages,
            request: asked,
            notes: mayAsk === false ? 'Do not ask a question this time: the person just answered one. Make the change now.' : '',
            own: ownLimits,
          });
        }

        // The person's pictures go with their message: parts the AI can look at (API models), or the same
        // pictures handed to their own AI program (streamWithSubscription)
        const lastMessage = streamOptions.messages.length - 1;
        const userText: string = streamOptions.messages[lastMessage].content;
        if (images.length && !subscription) {
          streamOptions.messages[lastMessage] = {
            role: 'user',
            content: [
              ...images.map((img) => ({ type: 'image', image: img.data, mediaType: img.mediaType })),
              { type: 'text', text: userText },
            ],
          };
        }

        await sendProgress({ type: 'status', message: 'Thinking it through...', step: 'think' });

        let result;
        let retryCount = 0;
        const maxRetries = 2;

        if (subscription) {
          await sendProgress({
            type: 'status',
            message:
              subscription.engine === 'claude-code'
                ? `${appConfig.ai.modelDisplayNames[model] || 'Your AI plan'} is writing your app...`
                : subscription.engine === 'antigravity'
                  ? 'Antigravity (your Google account) is writing your app...'
                  : 'Codex (your plan) is writing your app...',
          });
          result = {
            textStream: streamWithSubscription({
              engine: subscription.engine,
              model: subscription.model,
              system: streamOptions.messages[0].content,
              prompt: userText,
              images,
              home: planHome,
            }),
          };
        }

        const carriesOn = lean || (!!apiChat && !isEdit);
        if (carriesOn) {
          result = {
            textStream: leanStream({
              model: streamOptions.model,
              messages: streamOptions.messages,
              project: project ?? undefined,
              seen,
              onRead: (path) => void sendProgress({ type: 'status', message: `Reading ${path.split('/').pop()}...`, step: 'read', count: seen.size }),
              onError: (error) => streamOptions.onError?.({ error }),
              own: ownLimits,
            }),
          };
        }

        while (!subscription && !carriesOn && retryCount <= maxRetries) {
          try {
            result = await streamText(streamOptions);
            break; // Success, exit retry loop
          } catch (streamError: any) {
            console.error(`[generate-ai-code-stream] Error calling streamText (attempt ${retryCount + 1}/${maxRetries + 1}):`, streamError);
            
            // Check if this is a Groq service unavailable error
            const isGroqServiceError = isKimiGroq && streamError.message?.includes('Service unavailable');
            const isRetryableError = streamError.message?.includes('Service unavailable') || 
                                    streamError.message?.includes('rate limit') ||
                                    streamError.message?.includes('timeout');
            
            if (retryCount < maxRetries && isRetryableError) {
              retryCount++;
              console.log(`[generate-ai-code-stream] Retrying in ${retryCount * 2} seconds...`);
              
              // Send progress update about retry
              await sendProgress({ 
                type: 'info', 
                message: `Service temporarily unavailable, retrying (attempt ${retryCount + 1}/${maxRetries + 1})...` 
              });
              
              // Wait before retry with exponential backoff
              await new Promise(resolve => setTimeout(resolve, retryCount * 2000));
              
              // If Groq fails, try switching to a fallback model
              if (isGroqServiceError && retryCount === maxRetries) {
                console.log('[generate-ai-code-stream] Groq service unavailable, falling back to GPT-4');
                streamOptions.model = openai('gpt-4-turbo');
                actualModel = 'gpt-4-turbo';
              }
            } else {
              // Final error, send to user
              await sendProgress({ 
                type: 'error', 
                message: apiChat
                  ? apiChat.explain(streamError)
                  : `Failed to initialize ${isGoogle ? 'Gemini' : isAnthropic ? appConfig.ai.modelDisplayNames[model] || 'AI' : isOpenAI ? 'GPT-5' : isKimiGroq ? 'Kimi (Groq)' : 'Groq'} streaming: ${streamError.message}`
              });
              
              // If this is a Google model error, provide helpful info
              if (isGoogle) {
                await sendProgress({ 
                  type: 'info', 
                  message: 'Tip: Make sure your GEMINI_API_KEY is set correctly and has proper permissions.' 
                });
              }
              
              throw streamError;
            }
          }
        }
        
        // Stream the response and parse in real-time
        let generatedCode = '';
        let currentFile = '';
        let currentFilePath = '';
        let componentCount = 0;
        let isInFile = false;
        let isInTag = false;
        let conversationalBuffer = '';
        let conversationSentLength = 0;
        let planSent = false;

        // Buffer for incomplete tags
        let tagBuffer = '';
        
        // Stream the response and parse for packages in real-time
        for await (const textPart of result?.textStream || []) {
          const text = textPart || '';
          generatedCode += text;
          currentFile += text;

          // The plan written at the start of the answer, shown in the chat's steps
          if (project && !planSent && generatedCode.includes('</plan>')) {
            planSent = true;
            const plan = cleanBrief(generatedCode.match(/<plan>([\s\S]*?)<\/plan>/)?.[1], { isEdit: true });
            if (plan) await sendProgress({ type: 'brief', text: plan });
          }
          
          // Combine with buffer for tag detection
          const searchText = tagBuffer + text;
          
          // Log streaming chunks to console
          if (!lean) process.stdout.write(text);
          
          // Lumen: work out the conversational text (outside <file>, <package>, … tags) from everything
          // received so far. The original decided per chunk, so a chunk like `Hero;\n</file>` was shown
          // in chat as a message, and a tag split across two chunks was missed.
          const outsideTags = stripTagBlocks(generatedCode);
          const insideOpenTag = OPEN_TAG_AT_END.test(generatedCode);
          if (insideOpenTag && !isInTag) {
            // A tag just started: send the conversational text that came before it
            const pending = outsideTags.slice(conversationSentLength).trim();
            if (pending) {
              await sendProgress({ type: 'conversation', text: pending });
            }
            conversationSentLength = outsideTags.length;
          }
          isInTag = insideOpenTag;
          conversationalBuffer = isInTag ? '' : outsideTags.slice(conversationSentLength);
          
          // Stream the raw text for live preview
          await sendProgress({ 
            type: 'stream', 
            text: text,
            raw: true 
          });
          
          // Debug: Log every 100 characters streamed
          if (!lean && generatedCode.length % 100 < text.length) {
            console.log(`[generate-ai-code-stream] Streamed ${generatedCode.length} chars`);
          }
          
          // Check for package tags in buffered text (ONLY for edits, not initial generation)
          let lastIndex = 0;
          if (isEdit) {
            const packageRegex = /<package>([^<]+)<\/package>/g;
            let packageMatch;
            
            while ((packageMatch = packageRegex.exec(searchText)) !== null) {
              const packageName = packageMatch[1].trim();
              if (packageName && !packagesToInstall.includes(packageName)) {
                packagesToInstall.push(packageName);
                console.log(`[generate-ai-code-stream] Package detected: ${packageName}`);
                await sendProgress({ 
                  type: 'package', 
                  name: packageName,
                  message: `Package detected: ${packageName}`
                });
              }
              lastIndex = packageMatch.index + packageMatch[0].length;
            }
          }
          
          // Keep unmatched portion in buffer for next iteration
          tagBuffer = searchText.substring(Math.max(0, lastIndex - 50)); // Keep last 50 chars
          
          // Check for file boundaries
          if (text.includes('<file path="')) {
            const pathMatch = text.match(/<file path="([^"]+)"/);
            if (pathMatch) {
              currentFilePath = pathMatch[1];
              isInFile = true;
              currentFile = text;
            }
          }
          
          // Check for file end
          if (isInFile && currentFile.includes('</file>')) {
            isInFile = false;
            
            // Send component progress update
            if (currentFilePath.includes('components/')) {
              componentCount++;
              const componentName = currentFilePath.split('/').pop()?.replace('.jsx', '') || 'Component';
              await sendProgress({ 
                type: 'component', 
                name: componentName,
                path: currentFilePath,
                index: componentCount
              });
            } else if (currentFilePath.includes('App.jsx')) {
              await sendProgress({ 
                type: 'app', 
                message: 'Generated main App.jsx',
                path: currentFilePath
              });
            }
            
            currentFile = '';
            currentFilePath = '';
          }
        }
        
        console.log('\n\n[generate-ai-code-stream] Streaming complete.');
        
        // Lumen: the request failed (the AI SDK ends the stream quietly): say why, in plain words
        if (apiFailure.error !== undefined) {
          const reason = apiChat ? apiChat.explain(apiFailure.error) : describeAnthropicError(apiFailure.error, ownAnthropicKey);
          console.error(`[generate-ai-code-stream] ${reason}`);
          if (!generatedCode.trim()) throw new Error(reason);
          await sendProgress({ type: 'warning', message: `The AI stopped early. ${reason}` });
        }
        // Nothing at all came back, for example when a model used its whole answer for thinking
        if (!generatedCode.trim()) throw new Error('The AI sent an empty answer, so nothing was changed. Send your message again, or choose another model.');

        /** One more answer from the same AI, not shown while it is written */
        const answerOnce = async (messages: any[], { max, minutes, open }: { max?: number; minutes: number; open?: LeanProject }): Promise<string> => {
          const until = Date.now() + minutes * 60_000;
          let failed: unknown;
          const parts = subscription
            ? streamWithSubscription({
                engine: subscription.engine,
                model: subscription.model,
                system: messages[0].content,
                prompt: messages.slice(1).map((m: any) => (m.role === 'assistant' ? `YOUR ANSWER BEFORE:\n${m.content}` : typeof m.content === 'string' ? m.content : m.content.filter((p: any) => p.type === 'text').map((p: any) => p.text).join('\n'))).join('\n\n'),
                home: planHome,
                timeoutMs: minutes * 60_000,
              })
            : max
              ? null
              : leanStream({
                  model: streamOptions.model,
                  messages,
                  ...(open ? { project: open, seen } : {}),
                  onError: (error) => (failed = error),
                  own: ownLimits ?? (apiChat ? undefined : { maxOutput: 32_000, maxFiles: 0, maxChars: 0 }),
                });
          if (!parts) return (await generateText({ model: streamOptions.model, messages, maxOutputTokens: max, abortSignal: AbortSignal.timeout(minutes * 60_000) })).text;
          let text = '';
          let alive = Date.now();
          for await (const part of parts) {
            text += part;
            if (Date.now() > until) throw new Error('it took too long');
            // Keeps the connection open while nothing is shown
            if (Date.now() - alive > 5_000) {
              alive = Date.now();
              await writer.write(encoder.encode(': keepalive\n\n')).catch(() => {});
            }
          }
          if (failed !== undefined && !text.trim()) throw failed;
          return text;
        };

        // An answer that only says something was done changes nothing: ask once more for the code itself
        if (apiFailure.error === undefined && !morphFastApplyEnabled && wroteNothing(generatedCode)) {
          console.warn('[generate-ai-code-stream] No code in the answer; asking for it once more. It said:', generatedCode.slice(0, 300));
          await sendProgress({ type: 'status', message: 'Writing the code...', step: 'think' });
          try {
            // It keeps the files it opened the first time, and can open more: without that it can't write the change
            const opened = project ? [...seen].filter((p) => !project!.shown.includes(p) && p in project!.files) : [];
            const all = streamOptions.messages;
            const asked = opened.length ? [...all.slice(0, -1), { role: 'user', content: filesText(project!.files, opened) }, all[all.length - 1]] : all;
            const again = await answerOnce([...asked, { role: 'assistant', content: generatedCode.slice(0, 4000) }, { role: 'user', content: WRITE_IT + (project && !ownLimits ? OPEN_FIRST : '') }], { minutes: 5, open: project ?? undefined });
            if (again.trim()) {
              generatedCode = again;
              conversationalBuffer = '';
            }
          } catch (error) {
            console.warn('[generate-ai-code-stream] No code the second time either:', (error as Error)?.message);
          }
          // Never "The change is made" when nothing changed
          if (isEdit && wroteNothing(generatedCode)) {
            const said = answerWithoutCode(generatedCode, prompt);
            console.warn('[generate-ai-code-stream] Nothing was changed. It said:', generatedCode.slice(0, 300));
            if (!said) throw new Error('Nothing was changed this time: the AI did not write the change. Your app is as it was. Send your message again, and name the part you mean, for example the chart or the header.');
            generatedCode = `<explanation>${said}</explanation>`;
          }
        }

        // The parts of a change that could not be made, told in the reply
        let missed: string[] = [];
        if (lean) {
          generatedCode = generatedCode.replace(/<plan>[\s\S]*?<\/plan>\s*/g, '');
          if (project) {
            await sendProgress({ type: 'status', message: 'Putting the changes into your code...' });
            const done = await finishEdits(generatedCode, project, seen, streamOptions.model, prompt, ownLimits);
            generatedCode = done.text;
            missed = [...new Set([...done.failed.map((f) => f.path), ...done.cut])];
            if (missed.length && !done.changed.length) {
              throw new Error(`The change didn't fit your code, so nothing was changed. Send it again, and name the section you mean (it was about ${missed.map((p) => p.split('/').pop()).join(', ')}).`);
            }
          } else {
            const whole = withoutUnfinished(generatedCode);
            generatedCode = whole.text;
            missed = whole.cut;
          }
        } else if (!morphFastApplyEnabled) {
          // A file that was cut off would break the app: it is left out here and written again below
          const whole = withoutUnfinished(generatedCode);
          generatedCode = whole.text;
          missed = whole.cut;
        }
        if (missed.length) console.warn('[generate-ai-code-stream] Not finished:', missed);

        // The finished code held against the request (lib/ai/requirements.ts): what is missing is added in one go, by the
        // same AI, and what still isn't there is said in the reply. A failure here never costs the person their build.
        let unfinished: string[] = [];
        const written = morphFastApplyEnabled ? {} : filesIn(generatedCode);
        if (Object.keys(written).length) {
          const app = { ...before, ...written };
          const parts = (files: Record<string, string>) => {
            const known = new Set(missingFiles(before));
            const gaps = missingFiles(files).filter((p) => !known.has(p));
            if (!isEdit && !Object.keys(files).some((p) => /^src\/App\.[jt]sx?$/.test(p))) gaps.unshift('src/App');
            return gaps;
          };
          const partProblem = (p: string) => `the file ${p} is used by the app but does not exist: write it in full, with everything the request says about it`;
          // Groq's free plan has no room for another request in the same minute, and a free change stays one request
          const roomToCheck = !(ownLimits && ownLimits.maxChars <= 10_000) && !(isEdit && isFreeModel(model));
          const checks = roomToCheck && apiFailure.error === undefined && needsCheck(prompt, { copying });
          const check = async (files: Record<string, string>): Promise<string[]> => {
            try {
              const text = await answerOnce(
                [
                  { role: 'system', content: CHECK_SYSTEM },
                  { role: 'user', content: checkInput({ request: asked, items, files: withoutInlineData(files).files, before: isEdit ? withoutInlineData(before).files : undefined }) },
                ],
                { max: thinksFirst ? 8_000 : isCompanyModel(model) ? 600 : 4_000, minutes: 1 }
              );
              return readCheck(text);
            } catch (error) {
              console.warn('[generate-ai-code-stream] The check was skipped:', (error as Error)?.message);
              return [];
            }
          };

          const photos = await withoutDeadPhotos(written);
          if (Object.keys(photos).length) {
            console.log('[generate-ai-code-stream] Replaced photos that do not exist in:', Object.keys(photos));
            Object.assign(written, photos);
            Object.assign(app, photos);
            generatedCode = withFiles(generatedCode, written);
          }
          if (checks) await sendProgress({ type: 'status', message: 'Checking it against your request...', step: 'check' });
          const absent = checks ? await check(isEdit ? written : app) : [];
          const gaps = parts(app);
          const loose = unusedParts(app, Object.keys(written).filter((p) => !(p in before)));
          // Started and never finished, and no other file needs it by name: the style sheet, for example
          const lost = isEdit ? [] : missed.filter((p) => !(projectPath(p) in app) && !gaps.some((g) => projectPath(p).startsWith(g)));
          const problems = [...lost.slice(0, 4).map((p) => cutProblem(p, app)), ...gaps.slice(0, 12).map(partProblem), ...loose.slice(0, 6).map((p) => `the new file ${p} is not used anywhere: import it where it belongs, so it shows and can be reached`), ...(await codeMistakes(written)), ...absent];
          if (problems.length) {
            console.log('[generate-ai-code-stream] Still missing:', problems);
            await sendProgress({ type: 'status', message: 'Adding what was still missing...', step: 'repair' });
            let after = app;
            try {
              const clean = withoutInlineData(app);
              const show = repairFiles(clean.files, problems);
              const answer = await answerOnce(
                [
                  { role: 'system', content: REPAIR_SYSTEM },
                  { role: 'user', content: repairInput({ request: asked, problems, files: clean.files, show }) },
                ],
                { minutes: 4 }
              );
              const added = applyEdits(withoutUnfinished(answer).text, clean.files, new Set(show));
              for (const [path, code] of Object.entries(filesIn(added.text))) written[path] = clean.restore(code);
              after = { ...before, ...written };
              if (added.changed.length) generatedCode = withFiles(generatedCode, written);
              console.log(`[generate-ai-code-stream] Added in ${added.changed.length} files; ${added.failed.length} did not fit`, added.failed.map((f) => `${f.path}: ${f.reason}`));
            } catch (error) {
              console.warn('[generate-ai-code-stream] Could not add what was missing:', (error as Error)?.message);
            }
            // Said only when it is still so
            const left = parts(after);
            missed = missed.filter((p) => project || !(projectPath(p) in after));
            unfinished = [...left.map((p) => `the ${p.split('/').pop()} part`), ...(await codeMistakes(written)).map((m) => `a mistake in ${m.split(' ')[0].split('/').pop()}`), ...(absent.length ? (after === app ? absent : await check(isEdit ? written : after)) : [])];
          }
        }

        // Send any remaining conversational text
        if (conversationalBuffer.trim()) {
          await sendProgress({ 
            type: 'conversation', 
            text: conversationalBuffer.trim()
          });
        }
        
        // Also parse <packages> tag for multiple packages - ONLY for edits
        if (isEdit) {
          const packagesRegex = /<packages>([\s\S]*?)<\/packages>/g;
          let packagesMatch;
          while ((packagesMatch = packagesRegex.exec(generatedCode)) !== null) {
            const packagesContent = packagesMatch[1].trim();
            const packagesList = packagesContent.split(/[\n,]+/)
              .map(pkg => pkg.trim())
              .filter(pkg => pkg.length > 0);
            
            for (const packageName of packagesList) {
              if (!packagesToInstall.includes(packageName)) {
                packagesToInstall.push(packageName);
                console.log(`[generate-ai-code-stream] Package from <packages> tag: ${packageName}`);
                await sendProgress({ 
                  type: 'package', 
                  name: packageName,
                  message: `Package detected: ${packageName}`
                });
              }
            }
          }
        }
        
        // Function to extract packages from import statements
        function extractPackagesFromCode(content: string): string[] {
          const packages: string[] = [];
          // Match ES6 imports
          const importRegex = /import\s+(?:(?:\{[^}]*\}|\*\s+as\s+\w+|\w+)(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+\w+|\w+))*\s+from\s+)?['"]([^'"]+)['"]/g;
          let importMatch;
          
          while ((importMatch = importRegex.exec(content)) !== null) {
            const importPath = importMatch[1];
            // Skip relative imports and built-in React
            if (!importPath.startsWith('.') && !importPath.startsWith('/') && 
                importPath !== 'react' && importPath !== 'react-dom' &&
                !importPath.startsWith('@/')) {
              // Extract package name (handle scoped packages like @heroicons/react)
              const packageName = importPath.startsWith('@') 
                ? importPath.split('/').slice(0, 2).join('/')
                : importPath.split('/')[0];
              
              if (!packages.includes(packageName)) {
                packages.push(packageName);
              }
            }
          }
          
          return packages;
        }
        
        // Parse files and send progress for each
        const fileRegex = /<file path="([^"]+)">([\s\S]*?)<\/file>/g;
        const files = [];
        let match;
        
        while ((match = fileRegex.exec(generatedCode)) !== null) {
          const filePath = match[1];
          const content = match[2].trim();
          files.push({ path: filePath, content });
          
          // Extract packages from file content - ONLY for edits
          if (isEdit) {
            const filePackages = extractPackagesFromCode(content);
            for (const pkg of filePackages) {
              if (!packagesToInstall.includes(pkg)) {
                packagesToInstall.push(pkg);
                console.log(`[generate-ai-code-stream] Package detected from imports: ${pkg}`);
                await sendProgress({ 
                  type: 'package', 
                  name: pkg,
                  message: `Package detected from imports: ${pkg}`
                });
              }
            }
          }
          
          // Send progress for each file (reusing componentCount from streaming)
          if (filePath.includes('components/')) {
            const componentName = filePath.split('/').pop()?.replace('.jsx', '') || 'Component';
            await sendProgress({ 
              type: 'component', 
              name: componentName,
              path: filePath,
              index: componentCount
            });
          } else if (filePath.includes('App.jsx')) {
            await sendProgress({ 
              type: 'app', 
              message: 'Generated main App.jsx',
              path: filePath
            });
          }
        }
        
        // Extract explanation
        const explanationMatch = generatedCode.match(/<explanation>([\s\S]*?)<\/explanation>/);
        let explanation = explanationMatch ? explanationMatch[1].trim() : isEdit ? 'The change is made.' : 'Your app is ready.';
        if (unfinished.length) {
          console.warn('[generate-ai-code-stream] Told as unfinished:', unfinished);
          explanation = `${explanationMatch ? explanation : isEdit ? 'I made the change.' : 'Your app is ready.'} ${stillMissing(unfinished)}`;
        } else if (missed.length) {
          explanation = `${explanationMatch ? explanation : 'I made part of the change.'} One part isn't done yet, in ${missed.map((p) => p.split('/').pop()).join(', ')}. Ask me for that part again to finish it.`;
        }
        
        // Validate generated code for truncation issues
        const truncationWarnings: string[] = [];
        
        // Skip ellipsis checking entirely - too many false positives with spread operators, loading text, etc.
        
        // Check for unclosed file tags
        const fileOpenCount = (generatedCode.match(/<file path="/g) || []).length;
        const fileCloseCount = (generatedCode.match(/<\/file>/g) || []).length;
        if (fileOpenCount !== fileCloseCount) {
          truncationWarnings.push(`Unclosed file tags detected: ${fileOpenCount} open, ${fileCloseCount} closed`);
        }
        
        // Check for files that seem truncated (very short or ending abruptly)
        const truncationCheckRegex = /<file path="([^"]+)">([\s\S]*?)(?:<\/file>|$)/g;
        let truncationMatch;
        while ((truncationMatch = truncationCheckRegex.exec(generatedCode)) !== null) {
          const filePath = truncationMatch[1];
          const content = truncationMatch[2];
          
          // Only check for really obvious HTML truncation - file ends with opening tag
          if (content.trim().endsWith('<') || content.trim().endsWith('</')) {
            truncationWarnings.push(`File ${filePath} appears to have incomplete HTML tags`);
          }
          
          // Skip "..." check - too many false positives with loading text, etc.
          
          // Only check for SEVERE truncation issues
          if (filePath.match(/\.(jsx?|tsx?)$/)) {
            // Only check for severely unmatched brackets (more than 3 difference)
            const openBraces = (content.match(/{/g) || []).length;
            const closeBraces = (content.match(/}/g) || []).length;
            const braceDiff = Math.abs(openBraces - closeBraces);
            if (braceDiff > 3) { // Only flag severe mismatches
              truncationWarnings.push(`File ${filePath} has severely unmatched braces (${openBraces} open, ${closeBraces} closed)`);
            }
            
            // Check if file is extremely short and looks incomplete
            if (content.length < 20 && content.includes('function') && !content.includes('}')) {
              truncationWarnings.push(`File ${filePath} appears severely truncated`);
            }
          }
        }
        
        // Handle truncation with automatic retry (if enabled in config)
        if (!lean && truncationWarnings.length > 0 && appConfig.codeApplication.enableTruncationRecovery) {
          console.warn('[generate-ai-code-stream] Truncation detected, attempting to fix:', truncationWarnings);
          
          await sendProgress({
            type: 'warning',
            message: 'Detected incomplete code generation. Attempting to complete...',
            warnings: truncationWarnings
          });
          
          // Try to fix truncated files automatically
          const truncatedFiles: string[] = [];
          const fileRegex = /<file path="([^"]+)">([\s\S]*?)(?:<\/file>|$)/g;
          let match;
          
          while ((match = fileRegex.exec(generatedCode)) !== null) {
            const filePath = match[1];
            const content = match[2];
            
            // Check if this file appears truncated - be more selective
            const hasEllipsis = content.includes('...') && 
                               !content.includes('...rest') && 
                               !content.includes('...props') &&
                               !content.includes('spread');
                               
            const endsAbruptly = content.trim().endsWith('...') || 
                                 content.trim().endsWith(',') ||
                                 content.trim().endsWith('(');
                                 
            const hasUnclosedTags = content.includes('</') && 
                                    !content.match(/<\/[a-zA-Z0-9]+>/) &&
                                    content.includes('<');
                                    
            const tooShort = content.length < 50 && filePath.match(/\.(jsx?|tsx?)$/);
            
            // Check for unmatched braces specifically
            const openBraceCount = (content.match(/{/g) || []).length;
            const closeBraceCount = (content.match(/}/g) || []).length;
            const hasUnmatchedBraces = Math.abs(openBraceCount - closeBraceCount) > 1;
            
            const isTruncated = (hasEllipsis && endsAbruptly) || 
                               hasUnclosedTags || 
                               (tooShort && !content.includes('export')) ||
                               hasUnmatchedBraces;
            
            if (isTruncated) {
              truncatedFiles.push(filePath);
            }
          }
          
          // If we have truncated files, try to regenerate them
          if (truncatedFiles.length > 0) {
            console.log('[generate-ai-code-stream] Attempting to regenerate truncated files:', truncatedFiles);
            
            for (const filePath of truncatedFiles) {
              await sendProgress({
                type: 'info',
                message: `Completing ${filePath}...`
              });
              
              try {
                // Create a focused prompt to complete just this file
                const completionPrompt = `Complete the following file that was truncated. Provide the FULL file content.
                
File: ${filePath}
Original request: ${prompt}
                
Provide the complete file content without any truncation. Include all necessary imports, complete all functions, and close all tags properly.`;
                
                // Make a focused API call to complete this specific file
                // Create a new client for the completion based on the provider
                let completionClient;
                if (apiChat) {
                  // Before the name checks below: "api:openrouter/anthropic/claude-..." is not an Anthropic model
                  completionClient = apiChat.client;
                } else if (model.includes('gpt') || model.includes('openai')) {
                  completionClient = openai;
                } else if (model.includes('claude')) {
                  completionClient = anthropic;
                } else if (model === 'moonshotai/kimi-k2-instruct-0905') {
                  completionClient = groq;
                } else {
                  completionClient = groq;
                }
                
                // Determine the correct model name for the completion
                let completionModelName: string;
                if (apiChat) {
                  completionModelName = apiChat.ref.model;
                } else if (model === 'moonshotai/kimi-k2-instruct-0905') {
                  completionModelName = 'moonshotai/kimi-k2-instruct-0905';
                } else if (model.includes('openai')) {
                  completionModelName = model.replace('openai/', '');
                } else if (model.includes('anthropic')) {
                  completionModelName = model.replace('anthropic/', '');
                } else if (model.includes('google')) {
                  completionModelName = model.replace('google/', '');
                } else {
                  completionModelName = model;
                }
                
                const completionResult = subscription
                  ? {
                      textStream: streamWithSubscription({
                        engine: subscription.engine,
                        model: subscription.model,
                        system: 'You are completing a truncated file. Provide the complete, working file content.',
                        prompt: completionPrompt,
                        home: planHome,
                      }),
                    }
                  : await streamText({
                  model: completionClient(completionModelName),
                  messages: [
                    { 
                      role: 'system', 
                      content: 'You are completing a truncated file. Provide the complete, working file content.'
                    },
                    { role: 'user', content: completionPrompt }
                  ],
                  temperature: (apiChat || model.startsWith('openai/gpt-5') || model.startsWith('anthropic/')) ? undefined : appConfig.ai.defaultTemperature,
                  maxOutputTokens: apiChat ? streamOptions.maxOutputTokens : undefined
                });
                
                // Get the full text from the stream
                let completedContent = '';
                for await (const chunk of completionResult.textStream) {
                  completedContent += chunk;
                }
                
                // Replace the truncated file in the generatedCode
                const filePattern = new RegExp(
                  `<file path="${filePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">[\\s\\S]*?(?:</file>|$)`,
                  'g'
                );
                
                // Extract just the code content (remove any markdown or explanation)
                let cleanContent = completedContent;
                if (cleanContent.includes('```')) {
                  const codeMatch = cleanContent.match(/```[\w]*\n([\s\S]*?)```/);
                  if (codeMatch) {
                    cleanContent = codeMatch[1];
                  }
                }
                
                generatedCode = generatedCode.replace(
                  filePattern,
                  `<file path="${filePath}">\n${cleanContent}\n</file>`
                );
                
                console.log(`[generate-ai-code-stream] Successfully completed ${filePath}`);
                
              } catch (completionError) {
                console.error(`[generate-ai-code-stream] Failed to complete ${filePath}:`, completionError);
                await sendProgress({
                  type: 'warning',
                  message: `Could not auto-complete ${filePath}. Manual review may be needed.`
                });
              }
            }
            
            // Clear the warnings after attempting fixes
            truncationWarnings.length = 0;
            await sendProgress({
              type: 'info',
              message: 'Truncation recovery complete'
            });
          }
        }
        
        // Send completion with packages info
        await sendProgress({ 
          type: 'complete', 
          generatedCode,
          explanation,
          extras: parseChatExtras(generatedCode),
          files: files.length,
          components: componentCount,
          model,
          packagesToInstall: packagesToInstall.length > 0 ? packagesToInstall : undefined,
          warnings: truncationWarnings.length > 0 ? truncationWarnings : undefined
        });
        
        if (apiChat?.spent) console.log('[company-ai] This prompt in total:', JSON.stringify(apiChat.spent()));

        // Track edit in conversation history
        if (isEdit && files.length && me.conversationState) {
          const changed = files.map((f) => projectPath(f.path));
          const editRecord: ConversationEdit = {
            timestamp: Date.now(),
            userRequest: prompt,
            editType: EditType.UPDATE_COMPONENT,
            targetFiles: changed,
            confidence: 1,
            outcome: 'success' // Assuming success if we got here
          };
          
          me.conversationState.context.edits.push(editRecord);
          
          // Track major changes
          if (files.length > 3) {
            me.conversationState.context.projectEvolution.majorChanges.push({
              timestamp: Date.now(),
              description: prompt.slice(0, 200),
              filesAffected: changed
            });
          }
          
          // Update last updated timestamp
          me.conversationState.lastUpdated = Date.now();
          
          console.log('[generate-ai-code-stream] Updated conversation history with edit:', editRecord);
        }
        
      } catch (error) {
        console.error('[generate-ai-code-stream] Stream processing error:', error);
        
        // Check if it's a tool validation error
        if ((error as any).message?.includes('tool call validation failed')) {
          console.error('[generate-ai-code-stream] Tool call validation error - this may be due to the AI model sending incorrect parameters');
          await sendProgress({ 
            type: 'warning', 
            message: 'Package installation tool encountered an issue. Packages will be detected from imports instead.'
          });
          // Continue processing - packages can still be detected from the code
        } else {
          await sendProgress({ 
            type: 'error', 
            error: (error as Error).message 
          });
        }
      } finally {
        await writer.close();
      }
    })();
    
    // Return the stream with proper headers for streaming support
    return new Response(stream.readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Transfer-Encoding': 'chunked',
        'Content-Encoding': 'none', // Prevent compression that can break streaming
        'X-Accel-Buffering': 'no', // Disable nginx buffering
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      },
    });
    
  } catch (error) {
    console.error('[generate-ai-code-stream] Error:', error);
    return NextResponse.json({ 
      success: false, 
      error: (error as Error).message 
    }, { status: 500 });
  }
}