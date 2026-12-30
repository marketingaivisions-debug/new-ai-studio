'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { brand } from '@/config/brand';
import { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Image from 'next/image';
import { appConfig, modelAccessKey, modelAccessName, normalizeModel } from '@/config/app.config';
import SidebarInput from '@/components/app/generation/SidebarInput';
import Link from 'next/link';
import { LogoMark } from '@/components/lovable/Logo';
import PromptComposer from '@/components/lovable/PromptComposer';
import { openPlanPopup } from '@/lib/billing-client';
import { planProblem } from '@/lib/plans';
import { MAX_AUTO_FIX_RETRIES, chatErrorFixPrompt, errorKind, isConnectionError, previewFixPrompt, shortError } from '@/lib/ai/error-fix';
import { ConnectCard, MessageActions, PromptActions, PublishedCard, QuestionCard, QueueList, SuggestionChips, VisualEditsPanel, type QueuedPrompt } from '@/components/lovable/ChatExtras';
import type { ChatConnect, ChatExtras, ChatQuestion } from '@/lib/ai/chat-extras';
import { ANTIGRAVITY_LIMIT } from '@/lib/ai/antigravity-limit';
import { askToSwitchGoogle, onModelPicked } from '@/components/lovable/aiConnection';
import { buildsWithWorkspaceKey, coreByDefault, connectedSubscriptionModel, fitModelToAccess, isSubscriptionModel, loadAiAccess, missingClaudeKey, modelAllowed, pausedMessage, rememberModel, rememberedModel, useAiAccess, workspaceBuildsLeft, workspaceLimitMessage } from '@/components/lovable/useAiConfig';
import { useStoredAnthropicKey } from '@/components/lovable/ApiKeySettings';
import { extractMigrations, getSupabaseConnection, projectRef, useSupabaseConnection } from '@/lib/cloud/client-supabase';
import { COMPANY_MODEL_ID } from '@/lib/ai/company-ai';
import { ArrowLeft, Box, Code2, ExternalLink, Globe, History, Monitor, MessageSquare, PanelLeft, Plus, RefreshCw, RotateCcw, Smartphone, Tablet, AlertTriangle, ChevronDown as LmChevronDown, Terminal, FileCode2, Wrench, X as LmX } from 'lucide-react';
import PreviewToolbar from '@/components/lovable/PreviewToolbar';
import PublishDialog from '@/components/lovable/PublishDialog';
import PublishPopover from '@/components/lovable/PublishPopover';
import MorePanel from '@/components/lovable/more/MorePanel';
import type { MoreApi } from '@/components/lovable/more/context';
import { setAddress, useWorkspaceView } from '@/components/lovable/more/useWorkspaceView';
import CodeExplorer from '@/components/lovable/CodeExplorer';
import { BuildSummary, LiveBuildSteps, partName, PreviewBuildStage } from '@/components/lovable/BuildSteps';
import { LiveWork, WorkSummary } from '@/components/lovable/WorkLog';
import { beginWork, endWork, workFromStream, workStep, type WorkLog } from '@/lib/ai/work-log';
import { bringPublicValues, hostOf, primaryUrl, rememberSiteForSandbox, useSandboxSite } from '@/lib/cloud/sites-client';
import { imageDataUrl, type PromptImage } from '@/lib/ai/prompt-images';
import { linkProjectSite, loadProjectChat, lookUpProject, nameFromPrompt, newProjectRefusal, notifyProjectsChanged, peekProject, renameProject, restoreProject, saveProject, saveProjectChat, type SavedChatMessage } from '@/lib/projects/client';
import ProjectMenu from '@/components/lovable/ProjectMenu';
import OpeningProject, { type OpenStep } from '@/components/lovable/OpeningProject';
import { toast } from 'sonner';
import { createBackend, linkProjectBackend, ownerCall, writeSdkToSandbox, type BackendInfo } from '@/lib/cloud/backend-client';
import { notifyGitChanged, useUnreadChats, type GitLink, type GitSync } from '@/lib/cloud/more-client';
import { authClient, useLumenProfile } from '@/lib/auth/browser';
import { announce } from '@/lib/a11y/announce';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
// Import icons from centralized module to avoid Turbopack chunk issues
import { 
  FiFile, 
  FiChevronRight, 
  FiChevronDown,
  FiGithub,
  BsFolderFill, 
  BsFolder2Open,
  SiJavascript, 
  SiReact, 
  SiCss3, 
  SiJson 
} from '@/lib/icons';
import { motion } from 'framer-motion';
import CodeApplicationProgress, { type CodeApplicationState } from '@/components/CodeApplicationProgress';

interface SandboxData {
  sandboxId: string;
  url: string;
  [key: string]: any;
}

interface ChatMessage {
  content: string;
  type: 'user' | 'ai' | 'system' | 'file-update' | 'command' | 'error';
  timestamp: Date;
  metadata?: {
    scrapedUrl?: string;
    scrapedContent?: any;
    generatedCode?: string;
    appliedFiles?: string[];
    /** Pictures the person attached to this message */
    images?: PromptImage[];
    /** The files came from an edit, not a new build */
    isEdit?: boolean;
    commandType?: 'input' | 'output' | 'error' | 'success';
    brandingData?: any;
    sourceUrl?: string;
    /** The AI asked before building (lib/ai/chat-extras.ts); answered holds the reply once given */
    question?: ChatQuestion;
    answered?: string;
    /** Next steps to send with one click */
    suggestions?: string[];
    /** Services the app needs, with a Connect button */
    connects?: ChatConnect[];
    /** The website went live at this address */
    published?: string;
    /** What AI Studio did for this reply, step by step */
    work?: WorkLog;
    /** A fix AI Studio sent by itself, or from a Fix error button: shown as a short chip */
    autoFix?: boolean;
  };
}

/** What a project keeps of its chat: the person's messages, AI Studio's answers and the files it changed */
const KEPT_TYPES = new Set<ChatMessage['type']>(['user', 'ai', 'file-update']);
function chatToSave(messages: ChatMessage[]): SavedChatMessage[] {
  return messages
    .filter((m) => KEPT_TYPES.has(m.type) && m.content.trim())
    .map((m) => {
      const md = m.metadata;
      const meta: SavedChatMessage['meta'] = {};
      if (md?.appliedFiles?.length) meta.appliedFiles = md.appliedFiles;
      if (md?.isEdit) meta.isEdit = true;
      if (md?.suggestions?.length) meta.suggestions = md.suggestions;
      if (md?.published) meta.published = md.published;
      if (md?.question) meta.question = md.question;
      if (md?.answered) meta.answered = md.answered;
      if (md?.images?.length) meta.pictures = md.images.length;
      return { type: m.type, content: m.content, at: new Date(m.timestamp).toISOString(), ...(Object.keys(meta).length ? { meta } : {}) };
    });
}
function chatFromSaved(saved: SavedChatMessage[]): ChatMessage[] {
  return saved.map((s) => {
    const { pictures, ...rest } = s.meta ?? {};
    const note = pictures ? `\n\n(${pictures === 1 ? 'A picture was' : `${pictures} pictures were`} attached)` : '';
    return { type: s.type, content: s.content + (s.type === 'user' ? note : ''), timestamp: new Date(s.at), metadata: Object.keys(rest).length ? rest : undefined };
  });
}

/** The first line of every new chat */
const welcomeMessage = (): ChatMessage => ({
  content: `Describe what you want to build. ${brand.shortName} writes the code and shows a live preview on the right. Ask for changes any time.`,
  type: 'system',
  timestamp: new Date(),
});

interface ScrapeData {
  success: boolean;
  content?: string;
  url?: string;
  title?: string;
  source?: string;
  screenshot?: string;
  structured?: any;
  metadata?: any;
  message?: string;
  error?: string;
}

// Same width as the md-max: Tailwind screen (tailwind.config.ts)
const PHONE_QUERY = '(max-width: 767px)';

function AISandboxPage() {
  const [sandboxData, setSandboxData] = useState<SandboxData | null>(null);
  const [loading, setLoading] = useState(false);
  // Lumen Cloud: the published site for this sandbox, and the services connected to it
  const { site: cloudSite } = useSandboxSite(sandboxData?.sandboxId);
  const siteConnectors = (cloudSite?.site_connectors ?? []).map((c) => ({
    connector: c.connector,
    keys: [...Object.keys(c.public_values ?? {}), ...Object.keys(c.secret_hints ?? {})],
  }));
  const liveSiteUrl = cloudSite ? primaryUrl(cloudSite) : '';
  const sandboxIdRef = useRef<string | null>(null);
  sandboxIdRef.current = sandboxData?.sandboxId ?? null;
  const [status, setStatus] = useState({ text: 'Not connected', active: false });
  const [responseArea, setResponseArea] = useState<string[]>([]);
  const [structureContent, setStructureContent] = useState('');
  const [promptInput, setPromptInput] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(() => [welcomeMessage()]);
  const [aiChatInput, setAiChatInput] = useState('');
  // Pictures attached to the next message (a screenshot, sketch or design)
  const [chatImages, setChatImages] = useState<PromptImage[]>([]);
  const [aiEnabled] = useState(true);
  const searchParams = useSearchParams();
  // Lumen: every build is saved to the person's projects (listed on the home page) and can be reopened
  const [projectId, setProjectId] = useState<string | null>(() => {
    const p = searchParams.get('project');
    return p && /^[0-9a-f-]{36}$/i.test(p) ? p : null;
  });
  const [projectName, setProjectName] = useState('');
  const [projectSave, setProjectSave] = useState<{ state: 'idle' | 'saving' | 'saved' | 'error'; error?: string }>({ state: 'idle' });
  const savedProjectRef = useRef<{ id: string | null; prompt: string | null; /** The save that is running, and the one that waits for it */ saving: Promise<boolean> | null; next: Promise<boolean> | null; linkedSite: string | null; /** The preview that has the whole project in it */ openIn: string | null }>({
    id: projectId,
    prompt: null,
    saving: null,
    next: null,
    linkedSite: null,
    openIn: null,
  });
  // A saved project is on its way into the preview. From the first moment, so the empty start screen never shows
  const [opening, setOpening] = useState(!!projectId);
  const [openStep, setOpenStep] = useState<OpenStep | null>(projectId ? 'preparing' : null);
  const [openError, setOpenError] = useState<{ text: string; gone: boolean } | null>(null);
  const [projectPicture, setProjectPicture] = useState<string | null>(null);
  // The preview of the open project has ended on the server
  const [previewEnded, setPreviewEnded] = useState(false);
  // A message sent while the project was opening; it goes out when that is done
  const [sendWhenOpen, setSendWhenOpen] = useState(false);
  const openRunRef = useRef<Promise<SandboxData | null> | null>(null);
  // What a saved project belongs to is looked up first, so More has its data before the preview runs
  const [lookedUp, setLookedUp] = useState(false);
  const [projectSite, setProjectSite] = useState<string | null>(null);
  const [aiModel, setAiModel] = useState(() => {
    // Older links name a model the old way (e.g. claude-code/opus); normalizeModel upgrades them
    return normalizeModel(searchParams.get('model')) || COMPANY_MODEL_ID;
  });
  const [urlOverlayVisible, setUrlOverlayVisible] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlStatus, setUrlStatus] = useState<string[]>([]);
  const [showHomeScreen, setShowHomeScreen] = useState(true);
  /** A website address from the link, waiting for the person to click Start */
  const [linkedSite, setLinkedSite] = useState<string | null>(null);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set(['app', 'src', 'src/components']));
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [homeScreenFading, setHomeScreenFading] = useState(false);
  const [homeUrlInput, setHomeUrlInput] = useState('');
  const [homeContextInput, setHomeContextInput] = useState('');
  const [activeTab, setActiveTab] = useState<'generation' | 'preview'>('preview');
  const [showStyleSelector, setShowStyleSelector] = useState(false);
  const [selectedStyle, setSelectedStyle] = useState<string | null>(null);
  const [showLoadingBackground, setShowLoadingBackground] = useState(false);
  const [urlScreenshot, setUrlScreenshot] = useState<string | null>(null);
  const [isScreenshotLoaded, setIsScreenshotLoaded] = useState(false);
  const [isCapturingScreenshot, setIsCapturingScreenshot] = useState(false);
  const [screenshotError, setScreenshotError] = useState<string | null>(null);
  const [isPreparingDesign, setIsPreparingDesign] = useState(false);
  const [targetUrl, setTargetUrl] = useState<string>('');
  const [sidebarScrolled, setSidebarScrolled] = useState(false);
  const [screenshotCollapsed, setScreenshotCollapsed] = useState(false);
  const [loadingStage, setLoadingStage] = useState<'gathering' | 'planning' | 'generating' | null>(null);
  const [isStartingNewGeneration, setIsStartingNewGeneration] = useState(false);
  const [sandboxFiles, setSandboxFiles] = useState<Record<string, string>>({});
  const [hasInitialSubmission, setHasInitialSubmission] = useState<boolean>(!!projectId);
  const [fileStructure, setFileStructure] = useState<string>('');
  
  const [conversationContext, setConversationContext] = useState<{
    scrapedWebsites: Array<{ url: string; content: any; timestamp: Date }>;
    generatedComponents: Array<{ name: string; path: string; content: string }>;
    appliedCode: Array<{ files: string[]; timestamp: Date }>;
    currentProject: string;
    lastGeneratedCode?: string;
  }>({
    scrapedWebsites: [],
    generatedComponents: [],
    appliedCode: [],
    currentProject: '',
    lastGeneratedCode: undefined
  });
  
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const chatMessagesRef = useRef<HTMLDivElement>(null);
  const codeDisplayRef = useRef<HTMLDivElement>(null);
  
  const [codeApplicationState, setCodeApplicationState] = useState<CodeApplicationState>({
    stage: null
  });
  
  // What AI Studio is doing for the message it works on, shown live in the chat and kept with the reply
  const [work, setWork] = useState<WorkLog | null>(null);
  const workRef = useRef<{ log: WorkLog; raw: string; shownAt: number } | null>(null);
  const showWork = (change: (log: WorkLog) => WorkLog) => {
    const w = workRef.current;
    if (!w) return;
    w.log = change(w.log);
    w.shownAt = Date.now();
    setWork(w.log);
  };
  const startWork = (edit: boolean) => {
    workRef.current = { log: beginWork(edit, Date.now()), raw: '', shownAt: 0 };
    setWork(workRef.current.log);
  };
  /** One event from the server's stream (app/api/generate-ai-code-stream) */
  const trackWork = (data: any) => {
    const w = workRef.current;
    if (!w) return;
    if (data.type === 'status' && data.step) showWork((l) => workStep(l, { kind: data.step, ...(data.count ? { count: data.count } : {}) }, Date.now()));
    else if (data.type === 'brief' && typeof data.text === 'string') showWork((l) => workStep(l, { kind: 'plan', text: data.text }, Date.now()));
    else if (data.type === 'stream' && data.raw) {
      w.raw += data.text;
      // Words arrive many times a second; a few updates a second are smooth enough
      if (Date.now() - w.shownAt > 120) showWork((l) => workFromStream(l, w.raw, Date.now()));
    } else if (data.type === 'complete') showWork((l) => workFromStream(l, data.generatedCode || w.raw, Date.now()));
  };
  /** The work is over: its steps stay with the reply it led to */
  const finishWork = () => {
    const w = workRef.current;
    if (!w) return;
    workRef.current = null;
    setWork(null);
    const log = endWork(w.log, Date.now());
    setChatMessages((prev) => {
      const mine = prev.map((m, i) => ({ m, i })).filter(({ m }) => m.type === 'ai' && m.timestamp.getTime() >= log.start);
      const at = (mine.find(({ m }) => m.metadata?.appliedFiles) ?? mine[mine.length - 1])?.i;
      return at === undefined ? prev : prev.map((m, i) => (i === at ? { ...m, metadata: { ...m.metadata, work: log } } : m));
    });
  };
  const [generationProgress, setGenerationProgress] = useState<{
    isGenerating: boolean;
    status: string;
    components: Array<{ name: string; path: string; completed: boolean }>;
    currentComponent: number;
    streamedCode: string;
    isStreaming: boolean;
    isThinking: boolean;
    thinkingText?: string;
    thinkingDuration?: number;
    currentFile?: { path: string; content: string; type: string };
    files: Array<{ path: string; content: string; type: string; completed: boolean; edited?: boolean }>;
    lastProcessedPosition: number;
    isEdit?: boolean;
  }>({
    isGenerating: false,
    status: '',
    components: [],
    currentComponent: 0,
    streamedCode: '',
    isStreaming: false,
    isThinking: false,
    files: [],
    lastProcessedPosition: 0
  });

  // Store flag to trigger generation after component mounts
  const [shouldAutoGenerate, setShouldAutoGenerate] = useState(false);

  // Lumen UI: which workspace surface is showing, and prompt-first start from the home page
  const { view: workspaceView, setView: setWorkspaceView, more, openMore } = useWorkspaceView(searchParams);
  // Phones (under 768px) show the chat or the app full screen, never both squeezed side by side.
  // The layout itself is done in CSS (md-max: classes) so there is no flash; isPhone only drives
  // which tab is marked as current.
  const [mobilePane, setMobilePane] = useState<'chat' | 'app'>('chat');
  const [isPhone, setIsPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const sync = () => setIsPhone(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  const showingChatOnPhone = isPhone && mobilePane === 'chat';
  // Preview bar: which page of the app to show, and at what screen size
  const [previewPath, setPreviewPath] = useState('/');
  const [previewPathDraft, setPreviewPathDraft] = useState('/');
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [publishOpen, setPublishOpen] = useState(false);
  // Which tab the full Publish window opens on (the Publish panel's "Add domain" opens Domains)
  const [publishTab, setPublishTab] = useState<'publish' | 'domains' | 'hosting'>('publish');
  const [pendingInitialPrompt, setPendingInitialPrompt] = useState(false);
  const [initDone, setInitDone] = useState(false);
  const [showStream, setShowStream] = useState(false);

  // The project whose chat is on screen and may be saved: set once a project's saved chat is loaded,
  // or when a project is made from this chat. Until then nothing is saved, so a chat never wipes another.
  const chatReadyRef = useRef<string | null>(null);
  const savedChatRef = useRef('');
  useEffect(() => {
    if (!projectId || opening || chatReadyRef.current !== projectId) return;
    const chat = chatToSave(chatMessages);
    const stamp = `${projectId}:${JSON.stringify(chat)}`;
    if (stamp === savedChatRef.current) return;
    const t = setTimeout(() => {
      if (chatReadyRef.current !== projectId) return;
      savedChatRef.current = stamp;
      void saveProjectChat(projectId, chat);
    }, 1500);
    return () => clearTimeout(t);
  }, [chatMessages, projectId, opening]);

  // Latest values for the project save, which runs from inside long-lived callbacks
  const projectInfoRef = useRef({ chatMessages, homeUrlInput, projectName });
  projectInfoRef.current = { chatMessages, homeUrlInput, projectName };

  /** Saves the app as it is now. Answers whether that worked, once it is done. */
  const saveProjectNow = (): Promise<boolean> => {
    const st = savedProjectRef.current;
    // While a save runs, one more waits for it and takes along what changed meanwhile
    if (st.saving) {
      return (st.next ??= st.saving.then(() => {
        st.next = null;
        return saveProjectNow();
      }));
    }
    const run = saveOnce(st).finally(() => {
      st.saving = null;
    });
    st.saving = run;
    return run;
  };

  const saveOnce = async (st: typeof savedProjectRef.current) => {
    const sandboxId = sandboxIdRef.current;
    // Until a saved project is completely in this preview, saving would replace it with something else
    if (st.id && st.openIn !== sandboxId) {
      setProjectSave({ state: 'error', error: 'The project is not open in the preview. Open it again first.' });
      return false;
    }
    setProjectSave({ state: 'saving' });
    try {
      const info = projectInfoRef.current;
      const firstAsk = info.chatMessages.find((m) => m.type === 'user')?.content || '';
      let name = info.projectName;
      if (!name && info.homeUrlInput) {
        try {
          name = new URL(/^https?:\/\//i.test(info.homeUrlInput) ? info.homeUrlInput : `https://${info.homeUrlInput}`).hostname.replace(/^www\./, '');
        } catch {}
      }
      if (!name) name = firstAsk ? nameFromPrompt(firstAsk) : 'Untitled project';
      const result = await saveProject({ projectId: st.id, name, prompt: st.prompt ?? (firstAsk || info.homeUrlInput || null), sandboxId });
      st.openIn = sandboxId;
      // Another project was started meanwhile: this save was still the old one's
      if (savedProjectRef.current !== st) return true;
      if (result.id !== st.id) {
        // A project made from this chat: the chat on screen is its own, so it is kept from now on
        if (!st.id) chatReadyRef.current = result.id;
        st.id = result.id;
        setProjectId(result.id);
        setProjectName(name);
        setAddress({ project: result.id });
      }
      setProjectSave({ state: 'saved' });
      return true;
    } catch (e) {
      console.warn('[project] save failed:', e);
      if (savedProjectRef.current === st) setProjectSave({ state: 'error', error: (e as Error).message });
      return false;
    }
  };

  /** After a change by the AI: the project's repository gets it too, when the person wants that (More, Git) */
  const sendToGitHub = async (files: string[]) => {
    const id = savedProjectRef.current.id;
    if (!id) return;
    const link = await ownerCall<{ link: GitLink | null }>('git_link', { projectId: id }).then(
      (r) => r.link,
      () => null
    );
    if (!link?.autoSync) return;
    const names = files.map((f) => f.split('/').pop());
    try {
      const r = await ownerCall<GitSync>('git_sync', {
        projectId: id,
        auto: true,
        message: `${brand.shortName}: update ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`,
      });
      if (r.conflicts.length) throw new Error(`${r.conflicts.slice(0, 3).join(', ')}${r.conflicts.length > 3 ? '…' : ''}: changed here and on GitHub. Choose which version stays.`);
    } catch (e) {
      toast.error('Not everything was sent to GitHub', { description: (e as Error).message, action: { label: 'Open Git', onClick: () => openMore('github') } });
    }
    notifyGitChanged();
  };

  /** Puts a saved project into this preview. Throws when that fails. */
  const loadSavedProject = async (id: string, sandbox: { sandboxId: string; url: string; reused?: boolean }) => {
    const st = savedProjectRef.current;
    chatReadyRef.current = null;
    const [p, chat] = await Promise.all([
      restoreProject(id, { sandboxId: sandbox.sandboxId, replace: !!sandbox.reused }),
      loadProjectChat(id).catch(() => null),
    ]);
    if (savedProjectRef.current !== st) return;
    // The conversation comes back with the code; only a chat that failed to load is never written over
    if (chat?.length) setChatMessages((now) => [...now.filter((m) => !KEPT_TYPES.has(m.type)), ...chatFromSaved(chat), ...now.filter((m) => KEPT_TYPES.has(m.type))].slice(-400));
    if (chat) chatReadyRef.current = id;
    st.prompt = p.prompt;
    st.linkedSite = p.siteId;
    setProjectName(p.name);
    if (p.siteId) {
      rememberSiteForSandbox(sandbox.sandboxId, p.siteId);
      void bringPublicValues(p.siteId);
    }
    if (p.backendId) await openBackend(p.backendId, sandbox.sandboxId);
    if (savedProjectRef.current !== st) return;
    st.openIn = sandbox.sandboxId;
    setConversationContext((prev) => ({
      ...prev,
      appliedCode: p.files.length ? [{ files: p.files, timestamp: new Date() }] : prev.appliedCode,
      currentProject: p.name,
    }));
    setProjectSave({ state: 'saved' });
  };

  /** Shows the app in the preview and waits for it, for a few seconds at most */
  const showInPreview = (url: string) =>
    new Promise<void>((resolve) => {
      // The frame is there one render after the preview's address is known
      setTimeout(() => {
        const frame = iframeRef.current;
        if (!frame) return resolve();
        const done = () => {
          clearTimeout(timer);
          frame.removeEventListener('load', done);
          resolve();
        };
        const timer = setTimeout(done, 8000);
        frame.addEventListener('load', done);
        frame.src = `${url}?t=${Date.now()}`;
      }, 150);
    });

  /**
   * Opens a saved project: a preview server, the project in it, and the app on the screen. Asked again
   * while that runs, it answers with the same one. Null when it didn't work; the screen then says why, and
   * the project stays chosen, so "Try again" can be all it takes.
   */
  const openProject = (id: string): Promise<SandboxData | null> => {
    if (openRunRef.current) return openRunRef.current;
    const st = savedProjectRef.current;
    const left = () => savedProjectRef.current !== st;
    setOpening(true);
    setOpenStep('preparing');
    setOpenError(null);
    setPreviewEnded(false);
    updateStatus('Opening your project…', false);
    // Its name, code and picture don't have to wait for the preview
    void peekProject(id).then(
      (p) => {
        if (!p || left()) return;
        setProjectName((name) => name || p.name);
        setProjectPicture(p.picture);
        setSandboxFiles((now) => (Object.keys(now).length ? now : p.files));
      },
      () => {}
    );
    const run = (async () => {
      try {
        const made: SandboxData | null = await createSandbox(true, id);
        if (left()) return null;
        if (!made) throw new Error('Another preview is still starting.');
        setOpenStep('loading');
        await loadSavedProject(id, made);
        if (left()) return null;
        setOpenStep('showing');
        void fetchSandboxFiles();
        setPreviewPath('/');
        setPreviewPathDraft('/');
        await showInPreview(made.url);
        if (left()) return null;
        updateStatus('Sandbox active', true);
        addChatMessage(`Opened "${projectInfoRef.current.projectName || 'your project'}". Tell me what you want to change next.`, 'system');
        return made;
      } catch (e) {
        if (left()) return null;
        console.warn('[project] open failed:', e);
        setOpenError({ text: (e as Error).message, gone: (e as { status?: number }).status === 404 });
        setSendWhenOpen(false);
        updateStatus('Project not open', false);
        return null;
      } finally {
        if (!left()) {
          openRunRef.current = null;
          setOpenStep(null);
          setOpening(false);
        }
      }
    })();
    openRunRef.current = run;
    return run;
  };

  /** Whether this page's preview still runs. Previews end after a while, or when another project is opened. */
  const previewRuns = async () => {
    const id = sandboxIdRef.current;
    if (!id) return false;
    try {
      const res = await fetch('/api/sandbox-status', { cache: 'no-store' });
      const data = await res.json();
      // Only a clear answer counts; a hiccup of the connection doesn't
      return !res.ok || !data.success || (data.active && data.sandboxData?.sandboxId === id);
    } catch {
      return true;
    }
  };

  /** The saved project changed outside the preview (a sync with GitHub): brings the open app up to date */
  const reloadSavedProject = async () => {
    const id = savedProjectRef.current.id;
    if (!id || !sandboxIdRef.current) return;
    setOpening(true);
    try {
      await restoreProject(id, { replace: true, sandboxId: sandboxIdRef.current });
      if (backendRef.current) {
        backendRef.current.sdkFor = null;
        await ensureLumenBackend(false);
      }
      await fetchSandboxFiles();
    } finally {
      setOpening(false);
    }
  };

  /** A new preview server, with the saved project in it again */
  const newPreview = async () => {
    const id = savedProjectRef.current.id;
    if (id) await openProject(id);
    else await createSandbox(true).catch(() => null);
  };

  // Spoken progress for screen reader users: building started / finished, and the save state
  const wasGenerating = useRef(false);
  useEffect(() => {
    const now = generationProgress.isGenerating;
    if (now && !wasGenerating.current) announce(generationProgress.isEdit ? `${brand.shortName} is changing your app…` : `${brand.shortName} is writing your app…`);
    if (!now && wasGenerating.current) {
      announce(`${brand.shortName} finished writing. Applying the changes.`);
      // Applying the changes reloads the preview at the app's home page
      setPreviewPath('/');
      setPreviewPathDraft('/');
    }
    wasGenerating.current = now;
  }, [generationProgress.isGenerating, generationProgress.isEdit]);
  useEffect(() => {
    if (projectSave.state === 'saved') announce('Project saved.');
    else if (projectSave.state === 'error') announce(`Project not saved: ${projectSave.error || 'unknown error'}`, 'assertive');
  }, [projectSave.state, projectSave.error]);

  // A project remembers the site it was published to, so the home page can show "Published"
  useEffect(() => {
    const st = savedProjectRef.current;
    if (!projectId || !cloudSite?.id || st.linkedSite === cloudSite.id) return;
    st.linkedSite = cloudSite.id;
    linkProjectSite(projectId, cloudSite.id).catch((e) => console.warn('[project] link site:', e));
  }, [projectId, cloudSite?.id]);

  // Studio Cloud backend (database, visitor sign-in, files, payments, chat, visits, connected apps).
  // Created the first time the AI builds, unless the app uses the person's own Supabase project.
  const [backendId, setBackendId] = useState<string | null>(null);
  const [backendBusy, setBackendBusy] = useState(false);
  const backendRef = useRef<{ id: string; key: string; sdkFor: string | null; linked: string | null } | null>(null);
  const backendPending = useRef<Promise<BackendInfo | null> | null>(null);

  const adoptBackend = (id: string, key: string) => {
    backendRef.current = { id, key, sdkFor: null, linked: backendRef.current?.id === id ? backendRef.current.linked : null };
    setBackendId(id);
  };

  /** Takes up the backend a saved project already has. Answers whether there is one. */
  const findBackend = async (): Promise<boolean> => {
    const st = savedProjectRef.current;
    const p = st.id ? await lookUpProject(st.id) : null;
    if (!p || savedProjectRef.current !== st) return false;
    setProjectName((name) => name || p.name);
    setProjectSite(p.site_id);
    if (!p.backend_id) return false;
    if (backendRef.current) return true;
    const { backend } = await ownerCall<BackendInfo>('backend', { appId: p.backend_id });
    if (savedProjectRef.current !== st) return false;
    if (!backendRef.current) {
      adoptBackend(backend.id, backend.public_key);
      backendRef.current!.linked = backend.id;
    }
    return true;
  };
  useEffect(() => {
    if (savedProjectRef.current.id && authClient()) {
      findBackend().then(
        () => setLookedUp(true),
        (e) => console.warn('[project] look up:', e)
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Makes sure the app has its backend (new when `create` is set) and carries what it needs to use it */
  const prepareBackend = async (create: boolean, forSandbox?: string | null): Promise<BackendInfo | null> => {
    if (!authClient()) return null;
    if (backendPending.current) {
      const info = await backendPending.current.catch(() => null);
      return info || !create ? info : prepareBackend(create, forSandbox);
    }
    const sandboxId = forSandbox ?? sandboxIdRef.current;
    const run = (async () => {
      // The project may have one that could not be reached when it was opened: never make a second one
      if (!backendRef.current && !(await findBackend())) {
        if (!create) return null;
        setBackendBusy(true);
        const name = projectInfoRef.current.projectName || nameFromPrompt(projectInfoRef.current.chatMessages.find((m) => m.type === 'user')?.content || '') || 'App';
        const b = await createBackend(name);
        adoptBackend(b.id, b.public_key);
      }
      const b = backendRef.current!;
      // An app with its own database only gets the script for visits and chat
      const scriptOnly = !!getSupabaseConnection();
      const carried = `${sandboxId}${scriptOnly ? ' script' : ''}`;
      // Writes go to the active sandbox; an unknown id means "write anyway"
      if (!sandboxId || b.sdkFor !== carried) {
        await writeSdkToSandbox(b.key, scriptOnly);
        b.sdkFor = sandboxId && sandboxId !== 'pending' ? carried : null;
      }
      return ownerCall<BackendInfo>('backend', { appId: b.id });
    })().finally(() => {
      setBackendBusy(false);
      backendPending.current = null;
    });
    backendPending.current = run;
    return run;
  };

  /** What the AI is told about the app's backend; null when the app keeps its data somewhere else */
  const ensureLumenBackend = async (create = true, forSandbox?: string | null): Promise<{ enabled: true; actions: any[]; features?: BackendInfo['features'] } | null> => {
    const own = !!getSupabaseConnection();
    try {
      const info = await prepareBackend(create && !own, forSandbox);
      return info && !own ? { enabled: true, actions: info.actions, features: info.features } : null;
    } catch (e) {
      console.warn('[lumen cloud] backend unavailable:', e);
      if (create && !own && (e as { code?: string }).code !== 'not_included') addChatMessage(`Studio Cloud backend unavailable: ${(e as Error).message}. Building without it.`, 'system');
      return null;
    }
  };

  // Reopened projects bring back their backend
  const openBackend = async (id: string, sandboxId: string) => {
    try {
      const info = await ownerCall<BackendInfo>('backend', { appId: id });
      adoptBackend(info.backend.id, info.backend.public_key);
      backendRef.current!.linked = id;
      await ensureLumenBackend(false, sandboxId);
    } catch (e) {
      console.warn('[lumen cloud] could not reopen backend:', e);
    }
  };

  // A project remembers its backend
  useEffect(() => {
    const b = backendRef.current;
    if (!projectId || !backendId || !b || b.linked === backendId) return;
    b.linked = backendId;
    linkProjectBackend(projectId, backendId).catch((e) => console.warn('[project] link backend:', e));
  }, [projectId, backendId]);

  const startNewProject = () => {
    savedProjectRef.current = { id: null, prompt: null, saving: null, next: null, linkedSite: null, openIn: null };
    setWorkspaceView('app');
    setProjectId(null);
    setProjectSite(null);
    setProjectName('');
    setProjectSave({ state: 'idle' });
    openRunRef.current = null;
    setOpening(false);
    setOpenStep(null);
    setOpenError(null);
    setPreviewEnded(false);
    setSendWhenOpen(false);
    setProjectPicture(null);
    setSandboxFiles({});
    setConversationContext((prev) => ({ ...prev, appliedCode: [], currentProject: '', lastGeneratedCode: undefined }));
    backendRef.current = null;
    setBackendId(null);
    // Nothing of the old project may stay: not its preview (it leads to its website), chat or address
    setSandboxData(null);
    sandboxIdRef.current = null;
    setChatMessages([welcomeMessage()]);
    setHomeUrlInput('');
    workRef.current = null;
    setWork(null);
    setGenerationProgress((prev) => ({ ...prev, status: '', components: [], currentComponent: 0, streamedCode: '', currentFile: undefined, files: [], lastProcessedPosition: 0, isEdit: false }));
    fetch('/api/conversation-state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reset' }),
    }).catch(() => {});
    createSandbox(true).catch(() => null);
  };

  // Clear old conversation data on component mount and create/restore sandbox
  useEffect(() => {
    let isMounted = true;
    let sandboxCreated = false; // Track if sandbox was created in this effect

    const initializePage = async () => {
      // Prevent double execution in React StrictMode
      if (sandboxCreated) return;
      
      // First check URL parameters (from home page navigation)
      // A link to a saved project opens that project, whatever an earlier visit left behind
      const reopenId = savedProjectRef.current.id;
      const urlParam = reopenId ? null : searchParams.get('url');
      const templateParam = searchParams.get('template');
      const detailsParam = searchParams.get('details');
      
      // A website the person sent with a click on the home page starts at once. A website address that only came in
      // the link waits for the person to click Start: opening a link never starts a build on its own.
      const clickedUrl = reopenId ? null : sessionStorage.getItem('targetUrl');
      if (urlParam && !clickedUrl) setLinkedSite(urlParam);
      const storedUrl = clickedUrl;
      const storedStyle = templateParam || sessionStorage.getItem('selectedStyle');
      const storedModel = sessionStorage.getItem('selectedModel');
      const storedInstructions = sessionStorage.getItem('additionalInstructions');
      const initialPrompt = reopenId ? null : sessionStorage.getItem('initialPrompt');

      // Prompt-first start (home page "Build from a prompt"): queue it for the chat
      if (initialPrompt && !storedUrl) {
        sessionStorage.removeItem('initialPrompt');
        if (storedModel) {
          sessionStorage.removeItem('selectedModel');
          setAiModel(normalizeModel(storedModel) || appConfig.ai.defaultModel);
        }
        setHasInitialSubmission(true);
        setShowHomeScreen(false);
        setAiChatInput(initialPrompt);
        try {
          const pictures = JSON.parse(sessionStorage.getItem('initialImages') || '[]');
          if (Array.isArray(pictures) && pictures.length) setChatImages(pictures);
        } catch {}
        sessionStorage.removeItem('initialImages');
        setPendingInitialPrompt(true);
      }
      
      if (storedUrl) {
        // Mark that we have an initial submission since we're loading with a URL
        setHasInitialSubmission(true);
        
        // Clear sessionStorage after reading  
        sessionStorage.removeItem('targetUrl');
        sessionStorage.removeItem('selectedStyle');
        sessionStorage.removeItem('selectedModel');
        sessionStorage.removeItem('additionalInstructions');
        // Note: Don't clear siteMarkdown here, it will be cleared when used
        
        // Set the values in the component state
        setHomeUrlInput(storedUrl);
        setSelectedStyle(storedStyle || 'modern');
        
        // Add details to context if provided
        if (detailsParam) {
          setHomeContextInput(detailsParam);
        } else if (storedStyle && !urlParam) {
          // Only apply stored style if no screenshot URL is provided
          // This prevents unwanted style inheritance when using screenshot search
          const styleNames: Record<string, string> = {
            '1': 'Glassmorphism',
            '2': 'Neumorphism',
            '3': 'Brutalism',
            '4': 'Minimalist',
            '5': 'Dark Mode',
            '6': 'Gradient Rich',
            '7': '3D Depth',
            '8': 'Retro Wave',
            'modern': 'Modern clean and minimalist',
            'playful': 'Fun colorful and playful',
            'professional': 'Corporate professional and sleek',
            'artistic': 'Creative artistic and unique'
          };
          const styleName = styleNames[storedStyle] || storedStyle;
          let contextString = `${styleName} style design`;
          
          // Add additional instructions if provided
          if (storedInstructions) {
            contextString += `. ${storedInstructions}`;
          }
          
          setHomeContextInput(contextString);
        } else if (storedInstructions && !urlParam) {
          // Apply only instructions if no style but instructions are provided
          // and no screenshot URL is provided
          setHomeContextInput(storedInstructions);
        }
        
        if (storedModel) {
          setAiModel(normalizeModel(storedModel) || appConfig.ai.defaultModel);
        }
        
        // Skip the home screen and go directly to builder
        setShowHomeScreen(false);
        setHomeScreenFading(false);
        
        // Set flag to auto-trigger generation after component updates
        setShouldAutoGenerate(true);
        
        // Also set autoStart flag for the effect
        sessionStorage.setItem('autoStart', 'true');
      }
      
      // Clear old conversation
      try {
        await fetch('/api/conversation-state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'clear-old' })
        });
        console.log('[home] Cleared old conversation data on mount');
      } catch (error) {
        console.error('[ai-sandbox] Failed to clear old conversation:', error);
        if (isMounted) {
          addChatMessage('Your earlier chat could not be cleared. You can keep building; if something looks odd, reload the page.', 'error');
        }
      }
      
      if (!isMounted) return;

      // Check if sandbox ID is in URL
      const sandboxIdParam = searchParams.get('sandbox');
      
      // Lumen: a saved project to reopen (from the home page, or after a refresh)
      if (reopenId) {
        setHasInitialSubmission(true);
        setShowHomeScreen(false);
        await openProject(reopenId);
        if (isMounted) setInitDone(true);
        return;
      }

      setLoading(true);
      try {
        if (sandboxIdParam) {
          console.log('[home] Attempting to restore sandbox:', sandboxIdParam);
          // For now, just create a new sandbox - you could enhance this to actually restore
          // the specific sandbox if your backend supports it
          sandboxCreated = true;
          await createSandbox(true);
        } else {
          console.log('[home] No sandbox in URL, creating new sandbox automatically...');
          sandboxCreated = true;
          await createSandbox(true);
        }

        // If we have a URL from the home page, mark for automatic start
        if (storedUrl && isMounted) {
          // We'll trigger the generation after the component is fully mounted
          // and the startGeneration function is defined
          sessionStorage.setItem('autoStart', 'true');
        }
      } catch (error) {
        console.error('[ai-sandbox] Failed to create or restore sandbox:', error);
        if (isMounted) {
          addChatMessage('The preview could not be started. Your project is safe. Reload the page, or open More, Cloud, Advanced settings and start a new preview.', 'error');
        }
      } finally {
        if (isMounted) {
          setLoading(false);
          setInitDone(true);
        }
      }
    };
    
    initializePage();

    return () => {
      isMounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Run only on mount
  
  useEffect(() => {
    // Handle Escape key for home screen
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showHomeScreen) {
        setHomeScreenFading(true);
        setTimeout(() => {
          setShowHomeScreen(false);
          setHomeScreenFading(false);
        }, 500);
      }
    };
    
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showHomeScreen]);
  
  // Start capturing screenshot if URL is provided on mount (from home screen)
  useEffect(() => {
    if (!showHomeScreen && homeUrlInput && !urlScreenshot && !isCapturingScreenshot) {
      let screenshotUrl = homeUrlInput.trim();
      if (!screenshotUrl.match(/^https?:\/\//i)) {
        screenshotUrl = 'https://' + screenshotUrl;
      }
      captureUrlScreenshot(screenshotUrl);
    }
  }, [showHomeScreen, homeUrlInput]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-start generation if flagged
  useEffect(() => {
    const autoStart = sessionStorage.getItem('autoStart');
    if (autoStart === 'true' && !showHomeScreen && homeUrlInput) {
      sessionStorage.removeItem('autoStart');
      // Small delay to ensure everything is ready
      setTimeout(() => {
        console.log('[generation] Auto-starting generation for URL:', homeUrlInput);
        startGeneration();
      }, 1000);
    }
  }, [showHomeScreen, homeUrlInput]); // eslint-disable-line react-hooks/exhaustive-deps


  useEffect(() => {
    // Only check sandbox status on mount if we don't already have sandboxData
    // AND we're not auto-starting a new generation (which would create a new sandbox)
    // Lumen: not on mount. This page always creates a fresh sandbox on mount (initializePage), and
    // attaching to the server's previous active sandbox meanwhile sent new prompts to the old project.
    void checkSandboxStatus;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (chatMessagesRef.current) {
      chatMessagesRef.current.scrollTop = chatMessagesRef.current.scrollHeight;
    }
  }, [chatMessages]);

  const streaming = !!generationProgress.streamedCode;
  // New steps stay in view while AI Studio works, unless the person scrolled up to read something
  useEffect(() => {
    const box = chatMessagesRef.current;
    if (work && box && box.scrollHeight - box.scrollTop - box.clientHeight < 160) box.scrollTop = box.scrollHeight;
  }, [work, streaming]);

  // Auto-trigger generation when flag is set (from home page navigation)
  useEffect(() => {
    if (shouldAutoGenerate && homeUrlInput && !showHomeScreen) {
      // Reset the flag
      setShouldAutoGenerate(false);
      
      // Trigger generation after a short delay to ensure everything is set up
      const timer = setTimeout(() => {
        console.log('[generation] Auto-triggering generation from URL params');
        startGeneration();
      }, 1000);
      
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldAutoGenerate, homeUrlInput, showHomeScreen]);

  // Resend a message that was held back for a missing Claude key, once the key is saved
  const waitingForKeyRef = useRef(false);
  const resendWithModelRef = useRef<string | null>(null);

  // Connecting an AI picks a model that works with it
  useEffect(() => onModelPicked(setAiModel), []);

  // Lumen: keep using the model the person picked last (unless the link names one)
  useEffect(() => {
    if (searchParams.get('model')) return;
    const m = rememberedModel();
    if (m) setAiModel(m);
    else void coreByDefault().then((core) => !core && !rememberedModel() && setAiModel((now) => (now === COMPANY_MODEL_ID ? appConfig.ai.defaultModel : now)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lumen: customers who must use their own AI plan are switched to it, and a model the admin
  // turned off for this person's role is swapped for the nearest allowed one
  const { access: aiAccess } = useAiAccess();
  useEffect(() => {
    const fitted = fitModelToAccess(aiAccess, aiModel);
    if (fitted !== aiModel) setAiModel(fitted);
  }, [aiAccess, aiModel]);

  // The message that was held back stays in the box once an AI is connected; the person sends it with Send
  const readyToSend = () => {
    setWorkspaceView('app');
    toast.success('AI connected', { description: 'Your message is still in the box. Click Send when you’re ready.' });
  };
  useEffect(() => {
    const switchedForUs = resendWithModelRef.current === aiModel;
    const pickedSubscription = waitingForKeyRef.current && isSubscriptionModel(aiModel);
    if ((switchedForUs || pickedSubscription) && aiChatInput.trim()) {
      resendWithModelRef.current = null;
      waitingForKeyRef.current = false;
      readyToSend();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiModel]);

  const storedClaudeKey = useStoredAnthropicKey();
  useEffect(() => {
    if (storedClaudeKey && waitingForKeyRef.current && aiChatInput.trim()) {
      waitingForKeyRef.current = false;
      readyToSend();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedClaudeKey]);

  // The prompt the person sent with the Send button on the home page goes out once this page is set up
  useEffect(() => {
    // Wait for this page's own setup (which creates the new project's sandbox); an earlier
    // sandboxData can be the previous project's, and sending then mixes the two projects.
    if (pendingInitialPrompt && initDone && aiChatInput.trim()) {
      setPendingInitialPrompt(false);
      sendChatMessage();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingInitialPrompt, sandboxData, initDone, aiChatInput]);

  // The message the person sent with Send while the project was opening goes out once it is open
  useEffect(() => {
    if (!sendWhenOpen || opening) return;
    setSendWhenOpen(false);
    if (aiChatInput.trim()) sendChatMessage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendWhenOpen, opening]);

  // Back on this page after a while: say so when the project's preview has ended, instead of showing a dead page
  useEffect(() => {
    if (!projectId || !sandboxData?.sandboxId || opening || generationProgress.isGenerating) return;
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      const at = sandboxIdRef.current;
      const runs = await previewRuns();
      if (!runs && !openRunRef.current && sandboxIdRef.current === at) setPreviewEnded(true);
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    const timer = setInterval(check, 5 * 60_000);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      clearInterval(timer);
    };
  }, [projectId, sandboxData?.sandboxId, opening, generationProgress.isGenerating]);

  const updateStatus = (text: string, active: boolean) => {
    setStatus({ text, active });
  };

  const log = (message: string, type: 'info' | 'error' | 'command' = 'info') => {
    setResponseArea(prev => [...prev, `[${type}] ${message}`]);
  };

  const addChatMessage = (content: string, type: ChatMessage['type'], metadata?: ChatMessage['metadata']) => {
    // Screen readers hear new messages (errors right away); the user's own words aren't read back
    if (type === 'error') announce(`Error: ${content}`, 'assertive');
    // Out of tokens, no plan, or not in their plan: the pop-up offers the way on, and can be closed
    const planIssue = type === 'error' ? planProblem(content) : null;
    if (planIssue) openPlanPopup(planIssue);
    else if (type === 'ai' || type === 'system') announce(content);
    setChatMessages(prev => {
      // Skip duplicate consecutive system messages
      if (type === 'system' && prev.length > 0) {
        const lastMessage = prev[prev.length - 1];
        if (lastMessage.type === 'system' && lastMessage.content === content) {
          return prev; // Skip duplicate
        }
      }
      return [...prev, { content, type, timestamp: new Date(), metadata }];
    });
  };
  
  const checkAndInstallPackages = async () => {
    // This function is only called when user explicitly requests it
    // Don't show error if no sandbox - it's likely being created
    if (!sandboxData) {
      console.log('[checkAndInstallPackages] No sandbox data available yet');
      return;
    }
    
    // Vite error checking removed - handled by template setup
    addChatMessage('Your preview is ready. Nothing needs to be installed.', 'system');
  };
  
  const handleSurfaceError = (_errors: any[]) => {
    // Function kept for compatibility but Vite errors are now handled by template
    
    // Focus the input
    const textarea = document.querySelector('textarea') as HTMLTextAreaElement;
    if (textarea) {
      textarea.focus();
    }
  };
  
  const installPackages = async (packages: string[]) => {
    if (!sandboxData) {
      addChatMessage('The preview is not running yet. Wait until it shows your app, then try again.', 'system');
      return;
    }
    
    try {
      const response = await fetch('/api/install-packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packages })
      });
      
      if (!response.ok) {
        throw new Error(`Failed to install packages: ${response.statusText}`);
      }
      
      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        
        const chunk = decoder.decode(value);
        const lines = chunk.split('\n');
        
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const data = JSON.parse(line.slice(6));
              
              switch (data.type) {
                case 'command':
                  // Don't show npm install commands - they're handled by info messages
                  if (!data.command.includes('npm install')) {
                    addChatMessage(data.command, 'command', { commandType: 'input' });
                  }
                  break;
                case 'output':
                  addChatMessage(data.message, 'command', { commandType: 'output' });
                  break;
                case 'error':
                  if (data.message && data.message !== 'undefined') {
                    addChatMessage(data.message, 'command', { commandType: 'error' });
                  }
                  break;
                case 'warning':
                  addChatMessage(data.message, 'command', { commandType: 'output' });
                  break;
                case 'success':
                  addChatMessage(`${data.message}`, 'system');
                  break;
                case 'status':
                  addChatMessage(data.message, 'system');
                  break;
              }
            } catch (e) {
              console.error('Failed to parse SSE data:', e);
            }
          }
        }
      }
    } catch (error: any) {
      addChatMessage(`An add-on your app needs could not be installed, so part of the app may not work yet. Ask me to try again. (${error.message})`, 'system');
    }
  };

  const checkSandboxStatus = async () => {
    try {
      const response = await fetch('/api/sandbox-status');
      const data = await response.json();
      
      if (data.active && data.healthy && data.sandboxData) {
        console.log('[checkSandboxStatus] Setting sandboxData from API:', data.sandboxData);
        setSandboxData(data.sandboxData); sandboxIdRef.current = data.sandboxData?.sandboxId ?? null;
        updateStatus('Sandbox active', true);
      } else if (data.active && !data.healthy) {
        // Sandbox exists but not responding
        updateStatus('Sandbox not responding', false);
        // Keep existing sandboxData if we have it - don't clear it
      } else {
        // Only clear sandboxData if we don't already have it or if we're explicitly checking from a fresh state
        // This prevents clearing sandboxData during normal operation when it should persist
        if (!sandboxData) {
          console.log('[checkSandboxStatus] No existing sandboxData, clearing state');
          setSandboxData(null);
          updateStatus('No sandbox', false);
        } else {
          // Keep existing sandboxData and just update status
          console.log('[checkSandboxStatus] Keeping existing sandboxData, sandbox inactive but data preserved');
          updateStatus('Sandbox status unknown', false);
        }
      }
    } catch (error) {
      console.error('Failed to check sandbox status:', error);
      // Only clear on error if we don't have existing sandboxData
      if (!sandboxData) {
        setSandboxData(null);
        updateStatus('Error', false);
      } else {
        updateStatus('Status check failed', false);
      }
    }
  };

  // The preview being started right now, and the saved project it is for (null: a new one)
  const sandboxCreationRef = useRef<{ forProject: string | null; run: Promise<SandboxData> } | null>(null);
  
  /**
   * A new preview server; with `forProject`, the one still running when it has that project in it. One at a time: whoever asks while the same one is still starting gets that one when it's
   * ready (a first message sent in those seconds used to get nothing, and the app it built was lost).
   */
  const createSandbox = (fromHomeScreen = false, forProject: string | null = null): Promise<SandboxData> => {
    const going = sandboxCreationRef.current;
    if (going?.forProject === forProject) return going.run;
    if (going) return going.run.catch(() => null).then(() => createSandbox(fromHomeScreen, forProject));
    const run = makeSandbox(fromHomeScreen, forProject).finally(() => {
      if (sandboxCreationRef.current?.run === run) sandboxCreationRef.current = null;
    });
    sandboxCreationRef.current = { forProject, run };
    return run;
  };
  const makeSandbox = async (fromHomeScreen: boolean, forProject: string | null): Promise<SandboxData> => {
    console.log('[createSandbox] Starting sandbox creation...');
    setLoading(true);
    setShowLoadingBackground(true);
    updateStatus('Creating sandbox...', false);
    setResponseArea([]);
    setScreenshotError(null);
    
    try {
      const response = await fetch('/api/create-ai-sandbox-v2', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: forProject })
      });
      
      const data = await response.json();
      console.log('[createSandbox] Response data:', data);
      
      if (data.success) {
        console.log('[createSandbox] Setting sandboxData from creation:', data);
        setSandboxData(data); sandboxIdRef.current = data?.sandboxId ?? null;
        updateStatus('Sandbox active', true);
        log('Sandbox created successfully!');
        log(`Sandbox ID: ${data.sandboxId}`);
        log(`URL: ${data.url}`);
        
        // Update URL with sandbox ID
        // Lumen: this runs from the first render, where aiModel is still the default; use the model
        // the link named, else the one the person picked last.
        setAddress({
          sandbox: data.sandboxId,
          model: searchParams.get('model') || rememberedModel() || aiModel,
          project: savedProjectRef.current.id,
        });
        
        // Fade out loading background after sandbox loads
        setTimeout(() => {
          setShowLoadingBackground(false);
        }, 3000);
        
        if (data.structure) {
          displayStructure(data.structure);
        }
        
        // Fetch sandbox files after creation
        if (!forProject) setTimeout(fetchSandboxFiles, 1000);
        
        // For Vercel sandboxes, Vite is already started during setupViteApp
        // No need to restart it immediately after creation
        // Only restart if there's an actual issue later
        console.log('[createSandbox] Sandbox ready with Vite server running');
        
        // Only add welcome message if not coming from home screen
        if (!fromHomeScreen) {
          addChatMessage(`Your preview is ready. Describe the page or app you want below, and it appears here as it is built.

Tip: say who it is for and what visitors should do on it, such as book, buy or call.`, 'system');
        }
        
        if (!forProject) setTimeout(() => {
          if (iframeRef.current) {
            iframeRef.current.src = data.url;
          }
        }, 100);
        
        // Return the sandbox data so it can be used immediately
        return data;
      } else {
        throw new Error(data.error || 'Unknown error');
      }
    } catch (error: any) {
      console.error('[createSandbox] Error:', error);
      updateStatus('Error', false);
      log(`Failed to create sandbox: ${error.message}`, 'error');
      // Opening a project says it on the screen, with a way to try again
      const text = `The live preview could not start: ${error.message}`;
      // (and the chat says it once, not again for every try)
      if (!forProject) setChatMessages((prev) => (prev.some((m) => m.content === text) ? prev : [...prev, { content: text, type: 'system', timestamp: new Date() }]));
      throw error;
    } finally {
      setLoading(false);
    }
  };

  const displayStructure = (structure: any) => {
    if (typeof structure === 'object') {
      setStructureContent(JSON.stringify(structure, null, 2));
    } else {
      setStructureContent(structure || 'No structure available');
    }
  };

  // ---------- Lumen Cloud (Supabase) ----------
  const appliedMigrationsRef = useRef<Set<string>>(new Set());

  // Run Claude's <migration> SQL on the connected Supabase project before the code lands,
  // so tables exist when the app loads. Without an access token, hand the SQL to the user.
  const runMigrations = async (code: string) => {
    const conn = getSupabaseConnection();
    if (!conn) return;
    const migrations = extractMigrations(code).filter((m) => !appliedMigrationsRef.current.has(m.sql));
    if (!migrations.length) return;

    if (!conn.accessToken) {
      const ref = projectRef(conn.url);
      addChatMessage(
        `${brand.shortName} wrote ${migrations.length} database change${migrations.length > 1 ? 's' : ''}. Add a Supabase access token under More, Cloud, Advanced settings to apply them automatically, or paste this into the SQL editor (https://supabase.com/dashboard/project/${ref}/sql/new):\n\n${migrations
          .map((m) => `-- ${m.name}\n${m.sql}`)
          .join('\n\n')}`,
        'system'
      );
      migrations.forEach((m) => appliedMigrationsRef.current.add(m.sql));
      return;
    }

    for (const m of migrations) {
      try {
        const res = await fetch('/api/cloud/supabase/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: m.sql }),
        });
        const data = await res.json();
        if (data.success) {
          appliedMigrationsRef.current.add(m.sql);
          addChatMessage(`Database updated: ${m.name.replace(/_/g, ' ')}`, 'system');
        } else {
          addChatMessage(`Database change "${m.name}" failed: ${data.error}`, 'error');
        }
      } catch (e: any) {
        addChatMessage(`Database change "${m.name}" failed: ${e?.message || 'network error'}`, 'error');
      }
    }
  };

  // Give every new sandbox the Supabase client when a project is connected
  const supabaseConn = useSupabaseConnection();
  const wiredSandboxRef = useRef<string | null>(null);
  const connectSandboxToSupabase = async () => {
    const conn = getSupabaseConnection();
    if (!sandboxData?.sandboxId || !conn) return;
    const key = `${sandboxData.sandboxId}|${conn.url}|${conn.anonKey}`;
    if (wiredSandboxRef.current === key) return;
    wiredSandboxRef.current = key;
    try {
      const res = await fetch('/api/cloud/supabase/connect-sandbox', { method: 'POST' });
      const data = await res.json();
      if (data.success) addChatMessage('Your app is connected to Supabase: database and login are ready to use.', 'system');
      else addChatMessage(`Could not connect the app to Supabase: ${data.error}`, 'error');
    } catch {
      wiredSandboxRef.current = null;
    }
  };
  useEffect(() => {
    if (sandboxData?.sandboxId && supabaseConn) connectSandboxToSupabase();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sandboxData?.sandboxId, supabaseConn?.url, supabaseConn?.anonKey]);

  const applyGeneratedCode = async (code: string, isEdit: boolean = false, overrideSandboxData?: SandboxData, again = false) => {
    if (!again) await runMigrations(code);
    setLoading(true);
    log('Applying AI-generated code...');
    
    try {
      // Show progress component instead of individual messages
      setCodeApplicationState({ stage: 'analyzing' });
      
      // Get pending packages from tool calls
      const pendingPackages = ((window as any).pendingPackages || []).filter((pkg: any) => pkg && typeof pkg === 'string');
      if (pendingPackages.length > 0) {
        console.log('[applyGeneratedCode] Sending packages from tool calls:', pendingPackages);
        // Clear pending packages after use
        (window as any).pendingPackages = [];
      }
      
      // Use streaming endpoint for real-time feedback
      const effectiveSandboxData = overrideSandboxData || sandboxData;
      const response = await fetch('/api/apply-ai-code-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          response: code,
          isEdit: isEdit,
          packages: pendingPackages,
          sandboxId: effectiveSandboxData?.sandboxId // Pass the sandbox ID to ensure proper connection
        })
      });
      
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        // The preview ended while the AI was writing: bring it back, then put the change in
        if (problem?.reason === 'preview_ended' && !again) {
          const id = savedProjectRef.current.id;
          addChatMessage('The preview had stopped. I am starting it again and then adding this.', 'system');
          (window as any).pendingPackages = pendingPackages;
          const made: SandboxData | null = id ? await openProject(id) : await createSandbox(true);
          if (!made) throw new Error('The preview could not be started again, so this change was not added. Send it once more.');
          return await applyGeneratedCode(code, isEdit, made, true);
        }
        throw new Error(problem?.error || `Failed to apply code: ${response.statusText}`);
      }
      
      // Handle streaming response
      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let finalData: any = null;
      
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        
        const chunk = decoder.decode(value);
        const lines = chunk.split('\n');
        
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const data = JSON.parse(line.slice(6));
              
              switch (data.type) {
                case 'start':
                  // Don't add as chat message, just update state
                  setCodeApplicationState({ stage: 'analyzing' });
                  break;
                  
                case 'step':
                  // Update progress state based on step
                  if (data.message.includes('Installing') && data.packages) {
                    showWork((l) => workStep(l, { kind: 'install', names: data.packages }, Date.now()));
                    setCodeApplicationState({ 
                      stage: 'installing', 
                      packages: data.packages 
                    });
                  } else if (/^Creating \d+ files|Applying/.test(data.message)) {
                    showWork((l) => workStep(l, { kind: 'apply' }, Date.now()));
                    setCodeApplicationState({ 
                      stage: 'applying',
                      filesGenerated: [] // Files will be populated when complete
                    });
                  }
                  break;
                  
                case 'package-progress':
                  // Handle package installation progress
                  if (data.installedPackages) {
                    setCodeApplicationState(prev => ({ 
                      ...prev,
                      installedPackages: data.installedPackages 
                    }));
                  }
                  break;
                  
                case 'command':
                  // Terminal commands aren't shown in the chat: the progress line says what is happening
                  break;
                  
                case 'success':
                  if (data.installedPackages) {
                    setCodeApplicationState(prev => ({ 
                      ...prev,
                      installedPackages: data.installedPackages 
                    }));
                  }
                  break;
                  
                case 'file-progress':
                  // Skip file progress messages, they're noisy
                  break;
                  
                case 'file-complete':
                  // Could add individual file completion messages if desired
                  break;
                  
                case 'command-progress':
                case 'command-output':
                  // Setup commands and their output stay out of the chat
                  setCodeApplicationState((prev) => ({ ...prev, stage: prev.stage ?? 'applying' }));
                  break;

                case 'command-complete':
                  if (!data.success) {
                    addChatMessage('One setup step didn’t finish. If the preview looks wrong, ask me to fix it.', 'system');
                  }
                  break;
                  
                case 'complete':
                  finalData = data;
                  setCodeApplicationState({ stage: 'complete' });
                  // Clear the state after a delay
                  setTimeout(() => {
                    setCodeApplicationState({ stage: null });
                  }, 3000);
                  // Reset loading state when complete
                  setLoading(false);
                  break;
                  
                case 'error':
                  addChatMessage(`Error: ${data.message || data.error || 'Something went wrong while saving your changes. Try again.'}`, 'system');
                  // Reset loading state on error
                  setLoading(false);
                  break;
                  
                case 'warning':
                  addChatMessage(`${data.message}`, 'system');
                  break;
                  
                case 'info':
                  // Shown on the progress line ("Adding react-router-dom…"), not as chat messages
                  if (data.message) {
                    setCodeApplicationState((prev) => ({ ...prev, stage: prev.stage ?? 'applying', message: data.message }));
                  }
                  break;
              }
            } catch {
              // Ignore parse errors
            }
          }
        }
      }
      
      // Process final data
      if (finalData && finalData.type === 'complete') {
        const data: any = {
          success: true,
          results: finalData.results,
          explanation: finalData.explanation,
          structure: finalData.structure,
          message: finalData.message,
          autoCompleted: finalData.autoCompleted,
          autoCompletedComponents: finalData.autoCompletedComponents,
          warning: finalData.warning,
          missingImports: finalData.missingImports,
          debug: finalData.debug
        };
        
        if (data.success) {
          const { results } = data;
        
        // Log package installation results without duplicate messages
        if (results.packagesInstalled?.length > 0) {
          log(`Packages installed: ${results.packagesInstalled.join(', ')}`);
        }
        
        if (results.filesCreated?.length > 0) {
          log('Files created:');
          results.filesCreated.forEach((file: string) => {
            log(`  ${file}`, 'command');
          });
          
          // Verify files were actually created by refreshing the sandbox if needed
          if (effectiveSandboxData?.sandboxId && results.filesCreated.length > 0) {
            // Small delay to ensure files are written
            setTimeout(() => {
              // Force refresh the iframe to show new files
              if (iframeRef.current) {
                iframeRef.current.src = iframeRef.current.src;
              }
            }, 1000);
          }
        }
        
        if (results.filesUpdated?.length > 0) {
          log('Files updated:');
          results.filesUpdated.forEach((file: string) => {
            log(`  ${file}`, 'command');
          });
        }
        
        // Update conversation context with applied code
        setConversationContext(prev => ({
          ...prev,
          appliedCode: [...prev.appliedCode, {
            files: [...(results.filesCreated || []), ...(results.filesUpdated || [])],
            timestamp: new Date()
          }]
        }));
        
        if (results.commandsExecuted?.length > 0) {
          log('Commands executed:');
          results.commandsExecuted.forEach((cmd: string) => {
            log(`  $ ${cmd}`, 'command');
          });
        }
        
        if (results.errors?.length > 0) {
          results.errors.forEach((err: string) => {
            log(err, 'error');
          });
        }
        
        if (data.structure) {
          displayStructure(data.structure);
        }
        
        if (data.explanation) {
          log(data.explanation);
        }
        
        if (data.autoCompleted) {
          log('Auto-generating missing components...', 'command');
          
          if (data.autoCompletedComponents) {
            setTimeout(() => {
              log('Auto-generated missing components:', 'info');
              data.autoCompletedComponents.forEach((comp: string) => {
                log(`  ${comp}`, 'command');
              });
            }, 1000);
          }
        } else if (data.warning) {
          log(data.warning, 'error');
          
          if (data.missingImports && data.missingImports.length > 0) {
            const missingList = data.missingImports.join(', ');
            addChatMessage(
              `Ask me to "create the missing components: ${missingList}" to fix these import errors.`,
              'system'
            );
          }
        }
        
        log('Code applied successfully!');
        {
          const n = (results.filesCreated?.length || 0) + (results.filesUpdated?.length || 0);
          // On a phone the chat fills the screen, so show the result: the app with its changes
          const toPreview = n > 0 && window.matchMedia(PHONE_QUERY).matches;
          if (toPreview) {
            setWorkspaceView('app');
            setMobilePane('app');
          }
          announce(
            n
              ? `Changes applied to ${n} file${n === 1 ? '' : 's'}. ${toPreview ? 'Showing the preview. The Chat tab takes you back.' : 'The preview is updating.'}`
              : 'Done. No files changed.'
          );
        }
        // Lumen: keep the person's saved copy of this project up to date
        if ((results.filesCreated?.length || 0) + (results.filesUpdated?.length || 0) > 0) {
          // Put the backend library back if the AI changed it, then save
          const changed: string[] = [...(results.filesCreated ?? []), ...(results.filesUpdated ?? [])];
          const sdkTouched = changed.some((p) => /src\/lib\/lumen\.js$/.test(p));
          let ready: Promise<unknown> = Promise.resolve();
          if (sdkTouched && backendRef.current) {
            backendRef.current.sdkFor = null;
            ready = ensureLumenBackend(false);
          }
          ready.then(saveProjectNow).then((saved) => {
            if (saved) sendToGitHub(changed);
          });
        }
        console.log('[applyGeneratedCode] Response data:', data);
        console.log('[applyGeneratedCode] Debug info:', data.debug);
        console.log('[applyGeneratedCode] Current sandboxData:', sandboxData);
        console.log('[applyGeneratedCode] Current iframe element:', iframeRef.current);
        console.log('[applyGeneratedCode] Current iframe src:', iframeRef.current?.src);
        
        // Set applying code state for edits to show loading overlay
        // Removed overlay - changes apply directly
        
        if (results.filesCreated?.length > 0) {
          setConversationContext(prev => ({
            ...prev,
            appliedCode: [...prev.appliedCode, {
              files: results.filesCreated,
              timestamp: new Date()
            }]
          }));
          
          // Update the chat message to show success
          // Only show file list if not in edit mode
          if (isEdit) {
            addChatMessage('Your change is in the preview.', 'system');
          } else {
            // Check if this is part of a generation flow (has recent AI recreation message)
            const recentMessages = chatMessages.slice(-5);
            const isPartOfGeneration = recentMessages.some(m => 
              m.content.includes('AI recreation generated') || 
              m.content.includes('Code generated')
            );
            
            // Don't show files if part of generation flow to avoid duplication
            // (a message's own steps already list them)
            if (isPartOfGeneration || workRef.current) {
              addChatMessage('Your preview is ready.', 'system');
            } else {
              addChatMessage('Your preview is ready.', 'system', {
                appliedFiles: results.filesCreated
              });
            }
          }
          
          // If there are failed packages, add a message about checking for errors
          if (results.packagesFailed?.length > 0) {
            addChatMessage(`⚠️ Some add-ons could not be installed, so part of your app may not work yet. Ask me to fix it.`, 'system');
          }
          
          // Fetch updated file structure
          await fetchSandboxFiles();
          
          // Skip automatic package check - it's not needed here and can cause false "no sandbox" messages
          // Packages are already installed during the apply-ai-code-stream process
          
          // Test build to ensure everything compiles correctly
          // Skip build test for now - it's causing errors with undefined activeSandbox
          // The build test was trying to access global.activeSandbox from the frontend,
          // but that's only available in the backend API routes
          console.log('[build-test] Skipping build test - would need API endpoint');
          
          // Force iframe refresh after applying code
          const refreshDelay = appConfig.codeApplication.defaultRefreshDelay; // Allow Vite to process changes
          
          setTimeout(() => {
            const currentSandboxData = effectiveSandboxData;
            if (iframeRef.current && currentSandboxData?.url) {
              console.log('[home] Refreshing iframe after code application...');
              
              // Method 1: Change src with timestamp
              const urlWithTimestamp = `${currentSandboxData.url}?t=${Date.now()}&applied=true`;
              iframeRef.current.src = urlWithTimestamp;
              
              // Method 2: Force reload after a short delay
              setTimeout(() => {
                try {
                  if (iframeRef.current?.contentWindow) {
                    iframeRef.current.contentWindow.location.reload();
                    console.log('[home] Force reloaded iframe content');
                  }
                } catch (e) {
                  console.log('[home] Could not reload iframe (cross-origin):', e);
                }
                // Reload completed
              }, 1000);
            }
          }, refreshDelay);
          
          // Vite error checking removed - handled by template setup
        }
        
          // Give Vite HMR a moment to detect changes, then ensure refresh
          const currentSandboxData = effectiveSandboxData;
          if (iframeRef.current && currentSandboxData?.url) {
            // Wait for Vite to process the file changes
            // If packages were installed, wait longer for Vite to restart
            const packagesInstalled = results?.packagesInstalled?.length > 0 || data.results?.packagesInstalled?.length > 0;
            const refreshDelay = packagesInstalled ? appConfig.codeApplication.packageInstallRefreshDelay : appConfig.codeApplication.defaultRefreshDelay;
            console.log(`[applyGeneratedCode] Packages installed: ${packagesInstalled}, refresh delay: ${refreshDelay}ms`);
            
            setTimeout(async () => {
            if (iframeRef.current && currentSandboxData?.url) {
              console.log('[applyGeneratedCode] Starting iframe refresh sequence...');
              console.log('[applyGeneratedCode] Current iframe src:', iframeRef.current.src);
              console.log('[applyGeneratedCode] Sandbox URL:', currentSandboxData.url);
              
              // Method 1: Try direct navigation first
              try {
                const urlWithTimestamp = `${currentSandboxData.url}?t=${Date.now()}&force=true`;
                console.log('[applyGeneratedCode] Attempting direct navigation to:', urlWithTimestamp);
                
                // Remove any existing onload handler
                iframeRef.current.onload = null;
                
                // Navigate directly. The preview is built fresh on every load and is walled off from this
                // page (its content can't be read from here), so one reload is all it takes.
                iframeRef.current.src = urlWithTimestamp;
                return;
              } catch (e) {
                console.error('[applyGeneratedCode] Direct navigation failed:', e);
              }
              
              // Method 2: Force complete iframe recreation if direct navigation failed
              console.log('[applyGeneratedCode] Falling back to iframe recreation...');
              const parent = iframeRef.current.parentElement;
              const newIframe = document.createElement('iframe');
              
              // Copy attributes
              newIframe.className = iframeRef.current.className;
              newIframe.title = iframeRef.current.title;
              newIframe.allow = iframeRef.current.allow;
              // Copy sandbox attributes
              const sandboxValue = iframeRef.current.getAttribute('sandbox');
              if (sandboxValue) {
                newIframe.setAttribute('sandbox', sandboxValue);
              }
              
              // Remove old iframe
              iframeRef.current.remove();
              
              // Add new iframe
              newIframe.src = `${currentSandboxData.url}?t=${Date.now()}&recreated=true`;
              parent?.appendChild(newIframe);
              
              // Update ref
              (iframeRef as any).current = newIframe;
              
              console.log('[applyGeneratedCode] Iframe recreated with new content');
            } else {
              console.error('[applyGeneratedCode] No iframe or sandbox URL available for refresh');
            }
          }, refreshDelay); // Dynamic delay based on whether packages were installed
        }
        
        } else {
          throw new Error(finalData?.error || 'Failed to apply code');
        }
      } else {
        // If no final data was received, still close loading
        addChatMessage('Not every change may have been saved. Look at the preview, and ask again for anything that is missing.', 'system');
      }
    } catch (error: any) {
      log(`Failed to apply code: ${error.message}`, 'error');
      setCodeApplicationState({ stage: null });
      addChatMessage(error.message, 'error');
    } finally {
      setLoading(false);
      // Clear isEdit flag after applying code
      setGenerationProgress(prev => ({
        ...prev,
        isEdit: false
      }));
    }
  };

  const fetchSandboxFiles = async () => {
    // The latest id: this also runs from callbacks older than the preview
    if (!sandboxIdRef.current) return;
    
    try {
      const response = await fetch('/api/get-sandbox-files', {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        }
      });
      
      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          setSandboxFiles(data.files || {});
          setFileStructure(data.structure || '');
          console.log('[fetchSandboxFiles] Updated file list:', Object.keys(data.files || {}).length, 'files');
        }
      }
    } catch (error) {
      console.error('[fetchSandboxFiles] Error fetching files:', error);
    }
  };
  
//   const restartViteServer = async () => {
//     try {
//       addChatMessage('Restarting Vite dev server...', 'system');
//       
//       const response = await fetch('/api/restart-vite', {
//         method: 'POST',
//         headers: { 'Content-Type': 'application/json' }
//       });
//       
//       if (response.ok) {
//         const data = await response.json();
//         if (data.success) {
//           addChatMessage('✓ Vite dev server restarted successfully!', 'system');
//           
//           // Refresh the iframe after a short delay
//           setTimeout(() => {
//             if (iframeRef.current && sandboxData?.url) {
//               iframeRef.current.src = `${sandboxData.url}?t=${Date.now()}`;
//             }
//           }, 2000);
//         } else {
//           addChatMessage(`Failed to restart Vite: ${data.error}`, 'error');
//         }
//       } else {
//         addChatMessage('Failed to restart Vite server', 'error');
//       }
//     } catch (error) {
//       console.error('[restartViteServer] Error:', error);
//       addChatMessage(`Error restarting Vite: ${error instanceof Error ? error.message : 'Unknown error'}`, 'error');
//     }
//   };

//   const applyCode = async () => {
//     const code = promptInput.trim();
//     if (!code) {
//       log('Please enter some code first', 'error');
//       addChatMessage('No code to apply. Please generate code first.', 'system');
//       return;
//     }
//     
//     // Prevent double clicks
//     if (loading) {
//       console.log('[applyCode] Already loading, skipping...');
//       return;
//     }
//     
//     // Determine if this is an edit based on whether we have applied code before
//     const isEdit = conversationContext.appliedCode.length > 0;
//     await applyGeneratedCode(code, isEdit);
//   };

  const renderMainContent = () => {
    if (activeTab === 'generation' && (generationProgress.isGenerating || generationProgress.files.length > 0 || Object.keys(sandboxFiles).length > 0)) {
      // Every file in the project: what's in the sandbox, updated with what the AI just wrote
      const normalizePath = (p: string) => p.replace(/^\.?\//, '');
      const fileContents = new Map<string, string>();
      Object.entries(sandboxFiles).forEach(([p, c]) => fileContents.set(normalizePath(p), c));
      const editedPaths = new Set<string>();
      generationProgress.files.forEach((f) => {
        const p = normalizePath(f.path);
        fileContents.set(p, f.content);
        if (f.edited) editedPaths.add(p);
      });
      const explorerFiles = [...fileContents.keys()].map((path) => ({ path, edited: editedPaths.has(path) }));

      return (
        /* Generation Tab Content */
        <div className="absolute inset-0 flex overflow-hidden">
          {/* File explorer: search, folder tree, download */}
          <CodeExplorer
            files={explorerFiles}
            selected={selectedFile}
            onSelect={handleFileClick}
            onDownload={sandboxData ? downloadZip : undefined}
            downloading={loading}
          />
          
          {/* Code Content */}
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Thinking Mode Display - Only show during active generation */}
            {generationProgress.isGenerating && (generationProgress.isThinking || generationProgress.thinkingText) && (
              <div className="px-6 pb-6">
                <div className="flex items-center gap-2 mb-2">
                  <div className="text-[var(--lm-ink)] font-medium flex items-center gap-2">
                    {generationProgress.isThinking ? (
                      <>
                        <div className="w-3 h-3 bg-[var(--lm-ink-3)] rounded-full animate-pulse" />
                        AI is thinking...
                      </>
                    ) : (
                      <>
                        <span className="text-[var(--lm-ink)]">✓</span>
                        Thought for {generationProgress.thinkingDuration || 0} seconds
                      </>
                    )}
                  </div>
                </div>
                {generationProgress.thinkingText && (
                  <div className="bg-[var(--lm-chip)] border border-[var(--lm-line)] rounded-lg p-4 max-h-48 overflow-y-auto scrollbar-hide">
                    <pre className="text-xs font-mono text-[var(--lm-ink-2)] whitespace-pre-wrap">
                      {generationProgress.thinkingText}
                    </pre>
                  </div>
                )}
              </div>
            )}
            
            {/* Live Code Display */}
            <div className="flex-1 rounded-lg p-6 flex flex-col min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto min-h-0 scrollbar-hide" ref={codeDisplayRef}>
                {/* Show selected file if one is selected */}
                {selectedFile ? (
                  <div className="min-h-full flex flex-col">
                    <div className="min-h-full flex-1 flex flex-col border border-[var(--lm-line)] rounded-10 overflow-hidden bg-[var(--lm-surface)]">
                      <div className="sticky top-0 z-[1] h-38 px-12 border-b border-[var(--lm-line)] bg-[var(--lm-surface)] flex items-center justify-between gap-8">
                        <div className="flex items-center gap-8 min-w-0">
                          {getFileIcon(selectedFile)}
                          <span className="font-mono text-[12px] text-[var(--lm-ink-2)] truncate">{selectedFile}</span>
                        </div>
                        <button
                          onClick={() => setSelectedFile(null)}
                          className="lm-btn lm-btn-ghost lm-icon-btn !w-26 !h-26"
                          aria-label="Close file"
                          title="Close file"
                        >
                          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                      <div className="flex-1">
                        <SyntaxHighlighter
                          language={(() => {
                            const ext = selectedFile.split('.').pop()?.toLowerCase();
                            if (ext === 'css') return 'css';
                            if (ext === 'json') return 'json';
                            if (ext === 'html') return 'html';
                            return 'jsx';
                          })()}
                          style={vscDarkPlus}
                          customStyle={{
                            margin: 0,
                            padding: '1rem',
                            fontSize: '0.875rem',
                            background: 'transparent',
                          }}
                          showLineNumbers={true}
                        >
                          {fileContents.get(selectedFile) ?? '// File content will appear here'}
                        </SyntaxHighlighter>
                      </div>
                    </div>
                  </div>
                ) : !generationProgress.isGenerating ? (
                  /* Nothing selected: same empty state as a code editor */
                  <div className="h-full flex flex-col items-center justify-center gap-10 text-[var(--lm-ink-3)]">
                    <FileCode2 className="w-32 h-32" aria-hidden />
                    <p className="text-[13px]">Select a file to view its contents</p>
                  </div>
                ) : /* If no files parsed yet, show loading or raw stream */
                generationProgress.files.length === 0 && !generationProgress.currentFile ? (
                  generationProgress.isThinking ? (
                    // Beautiful loading state while thinking
                    <div className="flex items-center justify-center h-full">
                      <div className="text-center">
                        <div className="mb-8 relative">
                          <div className="w-48 h-48 mx-auto">
                            <div className="absolute inset-0 border-8 border-[var(--lm-line-2)] rounded-full"></div>
                            <div className="absolute inset-0 border-8 border-[var(--lm-brand)] rounded-full animate-spin border-t-transparent"></div>
                          </div>
                        </div>
                        <h3 className="text-xl font-medium text-[var(--lm-ink)] mb-2">AI is analyzing your request</h3>
                        <p className="text-[var(--lm-ink-3)] text-sm">{generationProgress.status || 'Preparing to generate code...'}</p>
                      </div>
                    </div>
                  ) : (
                    <div className="bg-black border border-[var(--lm-line-2)] rounded-lg overflow-hidden">
                      <div className="px-4 py-2 bg-[#1a1d25] text-white flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-16 h-16 border-2 border-white border-t-transparent rounded-full animate-spin" />
                          <span className="font-mono text-sm">Streaming code...</span>
                        </div>
                      </div>
                      <div className="p-4 bg-gray-900 rounded">
                        <SyntaxHighlighter
                          language="jsx"
                          style={vscDarkPlus}
                          customStyle={{
                            margin: 0,
                            padding: '1rem',
                            fontSize: '0.875rem',
                            background: 'transparent',
                          }}
                          showLineNumbers={true}
                        >
                          {generationProgress.streamedCode || 'Starting code generation...'}
                        </SyntaxHighlighter>
                        <span className="inline-block w-3 h-5 bg-[var(--lm-ink)] ml-1 animate-pulse" />
                      </div>
                    </div>
                  )
                ) : (
                  <div className="space-y-4">
                    {/* Show current file being generated */}
                    {generationProgress.currentFile && (
                      <div className="bg-black border-2 border-[var(--lm-brand)] rounded-lg overflow-hidden shadow-sm">
                        <div className="px-4 py-2 bg-[#1a1d25] text-white flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <div className="w-16 h-16 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            <span className="font-mono text-sm">{generationProgress.currentFile.path}</span>
                            <span className={`px-2 py-0.5 text-xs rounded ${
                              generationProgress.currentFile.type === 'css' ? 'bg-blue-600 text-white' :
                              generationProgress.currentFile.type === 'javascript' ? 'bg-yellow-600 text-white' :
                              generationProgress.currentFile.type === 'json' ? 'bg-green-600 text-white' :
                              'bg-white/15 text-white'
                            }`}>
                              {generationProgress.currentFile.type === 'javascript' ? 'JSX' : generationProgress.currentFile.type.toUpperCase()}
                            </span>
                          </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded">
                          <SyntaxHighlighter
                            language={
                              generationProgress.currentFile.type === 'css' ? 'css' :
                              generationProgress.currentFile.type === 'json' ? 'json' :
                              generationProgress.currentFile.type === 'html' ? 'html' :
                              'jsx'
                            }
                            style={vscDarkPlus}
                            customStyle={{
                              margin: 0,
                              padding: '1rem',
                              fontSize: '0.75rem',
                              background: 'transparent',
                            }}
                            showLineNumbers={true}
                          >
                            {generationProgress.currentFile.content}
                          </SyntaxHighlighter>
                          <span className="inline-block w-3 h-4 bg-[var(--lm-ink)] ml-4 mb-4 animate-pulse" />
                        </div>
                      </div>
                    )}
                    
                    {/* Show remaining raw stream if there's content after the last file */}
                    {!generationProgress.currentFile && generationProgress.streamedCode.length > 0 && (
                      <div className="bg-black border border-[var(--lm-line-2)] rounded-lg overflow-hidden">
                        <div className="px-4 py-2 bg-[#1a1d25] text-white flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <div className="w-16 h-16 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" />
                            <span className="font-mono text-sm">Processing...</span>
                          </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded">
                          <SyntaxHighlighter
                            language="jsx"
                            style={vscDarkPlus}
                            customStyle={{
                              margin: 0,
                              padding: '1rem',
                              fontSize: '0.75rem',
                              background: 'transparent',
                            }}
                            showLineNumbers={false}
                          >
                            {(() => {
                              // Show only the tail of the stream after the last file
                              const lastFileEnd = generationProgress.files.length > 0 
                                ? generationProgress.streamedCode.lastIndexOf('</file>') + 7
                                : 0;
                              let remainingContent = generationProgress.streamedCode.slice(lastFileEnd).trim();
                              
                              // Remove explanation tags and content
                              remainingContent = remainingContent.replace(/<explanation>[\s\S]*?<\/explanation>/g, '').trim();

                              // If only whitespace or nothing left, show loading message
                              // Use "Loading sandbox..." instead of "Waiting for next file..." for better UX
                              return remainingContent || 'Loading sandbox...';
                            })()}
                          </SyntaxHighlighter>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
            
            {/* Progress indicator */}
            {generationProgress.components.length > 0 && (
              <div className="mx-6 mb-6">
                <div className="h-2 bg-[var(--lm-chip)] rounded-full overflow-hidden">
                  <div 
                    className="h-full bg-[var(--lm-ink)] transition-all duration-300"
                    style={{
                      width: `${(generationProgress.currentComponent / Math.max(generationProgress.components.length, 1)) * 100}%`
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      );
    } else if (activeTab === 'preview') {
      // Show loading state for initial generation or when starting a new generation with existing sandbox
      const isInitialGeneration = !sandboxData?.url && (urlScreenshot || isCapturingScreenshot || isPreparingDesign || loadingStage);
      const isNewGenerationWithSandbox = isStartingNewGeneration && sandboxData?.url;
      const shouldShowLoadingOverlay = (isInitialGeneration || isNewGenerationWithSandbox) && 
        (loading || generationProgress.isGenerating || isPreparingDesign || loadingStage || isCapturingScreenshot || isStartingNewGeneration);
      
      if (isInitialGeneration || isNewGenerationWithSandbox) {
        return (
          <div className="relative w-full h-full bg-gray-900">
            {/* Screenshot as background when available */}
            {urlScreenshot && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img 
                src={urlScreenshot} 
                alt="Website preview" 
                className="absolute inset-0 w-full h-full object-cover transition-opacity duration-700"
                style={{ 
                  opacity: isScreenshotLoaded ? 1 : 0,
                  willChange: 'opacity'
                }}
                onLoad={() => setIsScreenshotLoaded(true)}
                loading="eager"
              />
            )}
            
            {/* While code is being written from a prompt, show the page taking shape */}
            {shouldShowLoadingOverlay && generationProgress.isGenerating && !urlScreenshot && !isCapturingScreenshot && !isPreparingDesign ? (
              <PreviewBuildStage
                done={generationProgress.files.map((f) => f.path)}
                current={generationProgress.currentFile?.path ?? null}
                isThinking={generationProgress.isThinking}
              />
            ) : null}

            {/* Loading overlay - only show when actively processing initial generation */}
            {shouldShowLoadingOverlay && !(generationProgress.isGenerating && !urlScreenshot && !isCapturingScreenshot && !isPreparingDesign) && (
              <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center backdrop-blur-sm">
                {/* Loading animation with skeleton */}
                <div className="text-center max-w-md">
                  {/* Animated skeleton lines */}
                  <div className="mb-6 space-y-3">
                    <div className="h-2 bg-gradient-to-r from-transparent via-white/20 to-transparent rounded animate-pulse" 
                         style={{ animationDuration: '1.5s', animationDelay: '0s' }} />
                    <div className="h-2 bg-gradient-to-r from-transparent via-white/20 to-transparent rounded animate-pulse w-4/5 mx-auto" 
                         style={{ animationDuration: '1.5s', animationDelay: '0.2s' }} />
                    <div className="h-2 bg-gradient-to-r from-transparent via-white/20 to-transparent rounded animate-pulse w-3/5 mx-auto" 
                         style={{ animationDuration: '1.5s', animationDelay: '0.4s' }} />
                  </div>
                  
                  {/* Status text */}
                  <p className="text-white text-lg font-medium">
                    {isCapturingScreenshot ? 'Analyzing website...' :
                     isPreparingDesign ? 'Preparing design...' :
                     generationProgress.isGenerating ? 'Generating code...' :
                     'Loading...'}
                  </p>
                  
                  {/* Subtle progress hint */}
                  <p className="text-white/60 text-sm mt-2">
                    {isCapturingScreenshot ? 'Taking a screenshot of the site' :
                     isPreparingDesign ? 'Understanding the layout and structure' :
                     generationProgress.isGenerating ? 'Writing React components' :
                     'Please wait...'}
                  </p>
                </div>
              </div>
            )}
          </div>
        );
      }
      
      // Show sandbox iframe - keep showing during edits, only hide during initial loading
      if (sandboxData?.url) {
        const deviceWidth = previewDevice === 'tablet' ? 768 : previewDevice === 'mobile' ? 390 : undefined;
        return (
          <div className={`w-full h-full flex justify-center ${deviceWidth ? 'bg-[var(--lm-chip)] p-12 overflow-auto' : ''}`}>
          <div
            className={`relative h-full ${deviceWidth ? 'shrink-0 rounded-12 overflow-hidden bg-white border border-[var(--lm-line-2)] shadow-[0_1px_2px_rgba(16,16,16,0.06)]' : 'w-full'}`}
            style={deviceWidth ? { width: deviceWidth, maxWidth: '100%' } : undefined}
          >
            {/* The user's app keeps the browser's normal light defaults inside the dark builder: a white page
                where it sets no background, and its own light/dark styles chosen as they were before */}
            <iframe
              ref={iframeRef}
              src={sandboxData.url}
              className="w-full h-full border-none bg-white [color-scheme:normal]"
              title="App preview"
              allow="clipboard-write"
              // Links and payment pages the app opens get a normal tab of their own
              // No allow-same-origin: the app runs walled off from AI Studio (no access to its sign-in or storage)
              sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
            />

            {/* Select, type over text, draw and comment on the app (components/lovable/PreviewToolbar.tsx) */}
            {activeTab === 'preview' && !opening && (
              <PreviewToolbar
                frame={iframeRef}
                onAsk={askNow}
                onTextEdit={writeTextEdit}
                disabled={generationProgress.isGenerating || (!!codeApplicationState.stage && codeApplicationState.stage !== 'complete')}
                selectOn={visualOn}
                onSelectChange={setVisualOn}
                onPickedChange={setVisualPicked}
              />
            )}
            
            {/* A website address that came in the link: rebuilt only when the person clicks Start */}
            {linkedSite && !generationProgress.isGenerating && (
              <div role="status" className="absolute top-12 left-12 right-12 z-20 flex items-center gap-10 px-12 py-10 rounded-12 border border-[var(--lm-line-2)] bg-[var(--lm-surface)] shadow-[0_6px_24px_rgba(0,0,0,0.12)] text-[13px] leading-[19px]">
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-[var(--lm-ink)]">Rebuild this website? Nothing is built until you click Start.</div>
                  <div className="text-[var(--lm-ink-3)] truncate" title={linkedSite}>{linkedSite}</div>
                </div>
                <button type="button" className="lm-btn lm-btn-accent !h-30 !px-10 shrink-0" onClick={startLinkedSite}>
                  Start
                </button>
                <button type="button" className="lm-ptb-btn !w-26 !h-26 shrink-0" onClick={() => setLinkedSite(null)} aria-label="Not now">
                  <LmX className="w-13 h-13" />
                </button>
              </div>
            )}

            {/* What the preview reported: missing parts or a mistake, with a button that writes the fix request */}
            {previewIssue && !opening && !generationProgress.isGenerating && (!codeApplicationState.stage || codeApplicationState.stage === 'complete') && (
              <div role="status" className="absolute top-12 left-12 right-12 z-20 flex items-start gap-10 px-12 py-10 rounded-12 border border-[var(--lm-line-2)] bg-[var(--lm-surface)] shadow-[0_6px_24px_rgba(0,0,0,0.12)] text-[13px] leading-[19px]">
                <AlertTriangle className="w-16 h-16 mt-2 shrink-0 text-[var(--lm-warn,#d97706)]" />
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-[var(--lm-ink)]">
                    {previewIssue.kind === 'missing' ? 'Some parts of this page aren’t written yet' : 'The preview found a mistake in the code'}
                  </div>
                  <div className="text-[var(--lm-ink-3)] truncate" title={previewIssue.detail}>
                    {previewIssue.kind === 'missing' ? (previewIssue.parts || []).map((p) => p.split('/').pop()).join(', ') : previewIssue.detail.split('\n')[0]}
                  </div>
                </div>
                <button type="button" className="lm-btn lm-btn-accent !h-30 !px-10 shrink-0" onClick={askToFixPreview} title={`${brand.shortName} fixes it now`}>
                  <Wrench className="w-13 h-13" /> Fix error
                </button>
                <button type="button" className="lm-ptb-btn !w-26 !h-26 shrink-0" onClick={() => setPreviewIssue(null)} aria-label="Hide this message">
                  <LmX className="w-13 h-13" />
                </button>
              </div>
            )}

            {/* A new build: the preview shows the page being put together instead of the empty starter app */}
            {!generationProgress.isEdit &&
              (generationProgress.isGenerating || (codeApplicationState.stage && codeApplicationState.stage !== 'complete')) && (
                <PreviewBuildStage
                  done={generationProgress.files.map((f) => f.path)}
                  current={generationProgress.currentFile?.path ?? null}
                  isThinking={generationProgress.isThinking}
                  applying={codeApplicationState.stage && codeApplicationState.stage !== 'complete' ? codeApplicationState.stage : null}
                />
              )}

            {/* Package installation overlay for edits - shows when installing packages or applying code */}
            {generationProgress.isEdit && codeApplicationState.stage && codeApplicationState.stage !== 'complete' && (
              <div className="absolute inset-0 bg-[var(--lm-veil)] backdrop-blur-sm flex items-center justify-center z-10">
                <div className="text-center max-w-md">
                  <div className="mb-6">
                    {/* Animated icon based on stage */}
                    {codeApplicationState.stage === 'installing' ? (
                      <div className="w-16 h-16 mx-auto">
                        <svg className="w-full h-full animate-spin" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                      </div>
                    ) : null}
                  </div>
                  
                  <h3 className="text-[16px] font-semibold text-[var(--lm-ink)] mb-2">
                    {codeApplicationState.stage === 'analyzing' && 'Preparing changes…'}
                    {codeApplicationState.stage === 'installing' && 'Adding libraries…'}
                    {codeApplicationState.stage === 'applying' && 'Updating your app…'}
                  </h3>
                  
                  {/* Package list during installation */}
                  {codeApplicationState.stage === 'installing' && codeApplicationState.packages && (
                    <div className="mb-4">
                      <div className="flex flex-wrap gap-2 justify-center">
                        {codeApplicationState.packages.map((pkg, index) => (
                          <span 
                            key={index}
                            className={`px-2 py-1 text-xs rounded-full transition-all ${
                              codeApplicationState.installedPackages?.includes(pkg)
                                ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]'
                                : 'bg-[var(--lm-chip)] text-[var(--lm-ink-2)]'
                            }`}
                          >
                            {pkg}
                            {codeApplicationState.installedPackages?.includes(pkg) && (
                              <span className="ml-1">✓</span>
                            )}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  
                  {/* Files being generated */}
                  {codeApplicationState.stage === 'applying' && codeApplicationState.filesGenerated && (
                    <div className="text-sm text-[var(--lm-ink-2)]">
                      Writing {codeApplicationState.filesGenerated.length} file{codeApplicationState.filesGenerated.length === 1 ? '' : 's'}…
                    </div>
                  )}
                  
                  <p className="text-sm text-[var(--lm-ink-3)] mt-2">
                    {codeApplicationState.stage === 'analyzing' && 'Checking what the new code needs.'}
                    {codeApplicationState.stage === 'installing' && 'This can take a moment the first time.'}
                    {codeApplicationState.stage === 'applying' && 'The preview reloads when it is done.'}
                  </p>
                </div>
              </div>
            )}
            
            {/* Show a subtle indicator when code is being edited/generated */}
            {generationProgress.isGenerating && generationProgress.isEdit && !codeApplicationState.stage && (
              <div className="absolute top-12 right-12 inline-flex items-center gap-8 h-28 px-10 bg-[var(--lm-raised)] border border-[var(--lm-line-2)] rounded-8 shadow-[0_1px_2px_rgba(16,16,16,0.06)]" role="status">
                <span className="w-6 h-6 bg-[var(--lm-ink-3)] rounded-full animate-pulse" />
                <span className="text-[12px] font-medium text-[var(--lm-ink-2)]">
                  {generationProgress.isThinking
                    ? 'Working out your change…'
                    : generationProgress.currentFile
                      ? `Changing the ${partName(generationProgress.currentFile.path)}…`
                      : `${brand.shortName} is editing…`}
                </span>
              </div>
            )}
            
          </div>
          </div>
        );
      }
      
      // Default state when no sandbox and no screenshot
      return (
        <div className="flex items-center justify-center h-full bg-[var(--lm-bg)] text-[var(--lm-ink-2)] text-lg">
          {screenshotError ? (
            <div className="text-center">
              <p className="mb-2">Failed to capture screenshot</p>
              <p className="text-sm text-[var(--lm-ink-3)]">{screenshotError}</p>
            </div>
          ) : sandboxData ? (
            <div className="text-[var(--lm-ink-3)]">
              <div className="w-16 h-16 border-2 border-[var(--lm-ink-3)] border-t-transparent rounded-full animate-spin mx-auto mb-2" />
              <p className="text-sm">Loading preview...</p>
            </div>
          ) : linkedSite ? (
            <div className="text-center flex flex-col items-center gap-10 max-w-[420px]">
              <LogoMark size={40} />
              <p className="text-[16px] font-medium text-[var(--lm-ink)]">Rebuild this website?</p>
              <p className="text-[13px] text-[var(--lm-ink-3)] break-all">{linkedSite}</p>
              <div className="flex gap-8">
                <button type="button" className="lm-btn lm-btn-accent !h-34 !px-14" onClick={startLinkedSite}>
                  Start
                </button>
                <button type="button" className="lm-btn !h-34 !px-14" onClick={() => setLinkedSite(null)}>
                  Not now
                </button>
              </div>
              <p className="text-[12px] text-[var(--lm-ink-3)]">Nothing is built until you click Start.</p>
            </div>
          ) : (
            <div className="text-center flex flex-col items-center gap-10">
              <LogoMark size={40} />
              <p className="text-[16px] font-medium text-[var(--lm-ink)]">Your app will appear here</p>
              <p className="text-[13px] text-[var(--lm-ink-3)]">Describe what you want in the chat to get started.</p>
            </div>
          )}
        </div>
      );
    }
    return null;
  };

  // A second press of Enter while the checks below run must not send the same message twice. Sending it
  // again with another model (after switching to the person's own plan) is not a repeat.
  const sendingRef = useRef<string | null>(null);
  // Automatic fixes (lib/ai/error-fix.ts): the next prompt sent is a fix, and how many ran for the last prompt. It starts at the most allowed:
  // opening a project spends no tokens, only a prompt from the person does
  const fixNextRef = useRef(false);
  const autoFixCountRef = useRef(MAX_AUTO_FIX_RETRIES);
  const promptedRef = useRef(false);
  const sendChatMessage = async () => {
    const key = `${aiModel}\n${aiChatInput}`;
    if (sendingRef.current === key) return;
    sendingRef.current = key;
    try {
      await sendMessageNow();
    } finally {
      if (sendingRef.current === key) sendingRef.current = null;
    }
  };
  const sendMessageNow = async () => {
    const message = aiChatInput.trim();
    if (!message) return;


    // Lumen: an admin paused AI for this account
    const latestAccess = await loadAiAccess(true);
    if (latestAccess?.ai_paused) {
      addChatMessage(pausedMessage(latestAccess), 'system');
      return;
    }

    // A new project that couldn't be saved afterwards isn't built
    const full = savedProjectRef.current.id ? null : await newProjectRefusal();
    if (full) {
      addChatMessage(full, 'system');
      return;
    }

    // Lumen: the admin's rules changed since the page loaded (a model turned off, or customers moved to
    // their own plan): switch to the nearest allowed model and send the message with it
    const allowedModel = fitModelToAccess(latestAccess, aiModel);
    if (allowedModel !== aiModel) {
      const shownName = (m: string) => appConfig.ai.modelDisplayNames[m] || m;
      addChatMessage(
        modelAllowed(latestAccess, aiModel)
          ? `${brand.shortName} builds with your own AI plan, so this uses ${shownName(allowedModel)}.`
          : `Your admin has turned off ${modelAccessName(modelAccessKey(aiModel))} for your account, so this uses ${shownName(allowedModel)}.`,
        'system'
      );
      resendWithModelRef.current = allowedModel;
      changeModel(allowedModel);
      return;
    }

    // Lumen: building with the workspace AI key, and the builds an admin gave them this month are used up
    if (aiModel.startsWith('anthropic/') && buildsWithWorkspaceKey(latestAccess) && workspaceBuildsLeft(latestAccess) === 0) {
      addChatMessage(workspaceLimitMessage(latestAccess), 'system');
      return;
    }

    // Lumen: no Claude key anywhere → explain and open the AI page (under More) instead of failing
    if (await missingClaudeKey(aiModel, latestAccess)) {
      // No API key, but Claude Code / Codex is signed in on this computer: use the plan instead
      const subscriptionModel = await connectedSubscriptionModel(aiModel);
      if (subscriptionModel) {
        addChatMessage(
          `No API key is set, so this uses your own plan: ${appConfig.ai.modelDisplayNames[subscriptionModel] || subscriptionModel}.`,
          'system'
        );
        resendWithModelRef.current = subscriptionModel;
        changeModel(subscriptionModel);
        return;
      }
      waitingForKeyRef.current = true;
      addChatMessage(
        `${brand.shortName} needs a way to pay before it can build. Under More, in AI (now open), either connect your own AI plan, choose one of its models and send your message again, or paste your Anthropic API key and press Save — your message will then be sent automatically.`,
        'system'
      );
      openMore('ai');
      return;
    }

    if (!aiEnabled) {
      addChatMessage('AI is disabled. Please enable it first.', 'system');
      return;
    }
    
    // A change needs the project in the preview: wait until it is open, or open it again when its preview
    // has ended. The message stays in the box and goes out then (see sendWhenOpen).
    const openId = savedProjectRef.current.id;
    if (openRunRef.current || (openId && (openError || !(await previewRuns())))) {
      if (!openRunRef.current) {
        addChatMessage(`${openError ? '' : 'The preview had gone to sleep. '}I am opening your project again and start on this right after.`, 'system');
        void openProject(openId!);
      }
      setSendWhenOpen(true);
      return;
    }

    const images = chatImages;
    const isFix = fixNextRef.current;
    fixNextRef.current = false;
    if (!isFix) autoFixCountRef.current = 0;
    promptedRef.current = true;
    addChatMessage(message, 'user', images.length || isFix ? { ...(images.length ? { images } : {}), ...(isFix ? { autoFix: true } : {}) } : undefined);
    setAiChatInput('');
    setChatImages([]);
    sendingRef.current = null;
    
    // Check for special commands
    const lowerMessage = message.toLowerCase().trim();
    if (lowerMessage === 'check packages' || lowerMessage === 'install packages' || lowerMessage === 'npm install') {
      if (!sandboxData) {
        // More helpful message - user might be trying to run this too early
        addChatMessage('Your preview is still starting. Wait until your app shows, then try again.', 'system');
        return;
      }
      await checkAndInstallPackages();
      return;
    }
    
    // Start sandbox creation in parallel if needed
    let sandboxPromise: Promise<SandboxData | null> | null = null;
    let sandboxCreating = false;
    
    if (!sandboxData) {
      sandboxCreating = true;
      addChatMessage('Getting your live preview ready while I plan the app.', 'system');
      // It says in the chat when it fails; it is tried once more when the code is ready
      sandboxPromise = createSandbox(true).catch(() => null);
    }
    
    // Determine if this is an edit
    const isEdit = conversationContext.appliedCode.length > 0;
    startWork(isEdit);
    
    try {
      // Generation tab is already active from scraping phase
      setGenerationProgress(prev => ({
        ...prev,  // Preserve all existing state
        isGenerating: true,
        status: 'Starting AI generation...',
        components: [],
        currentComponent: 0,
        streamedCode: '',
        isStreaming: false,
        isThinking: true,
        thinkingText: 'Analyzing your request...',
        thinkingDuration: undefined,
        currentFile: undefined,
        lastProcessedPosition: 0,
        // Add isEdit flag to generation progress
        isEdit: isEdit,
        // Keep existing files for edits - we'll mark edited ones differently
        files: prev.files
      }));
      
      // Backend now manages file state - no need to fetch from frontend
      console.log('[chat] Using backend file cache for context');
      
      const fullContext = {
        sandboxId: sandboxData?.sandboxId || (sandboxCreating ? 'pending' : null),
        structure: structureContent,
        recentMessages: chatMessages.slice(-20),
        conversationContext: conversationContext,
        currentCode: promptInput,
        sandboxUrl: sandboxData?.url,
        sandboxCreating: sandboxCreating
      };
      
      // Debug what we're sending
      console.log('[chat] Sending context to AI:');
      console.log('[chat] - sandboxId:', fullContext.sandboxId);
      console.log('[chat] - isEdit:', conversationContext.appliedCode.length > 0);
      
      const lumenCloud = await ensureLumenBackend(true, fullContext.sandboxId);
      const response = await fetch('/api/generate-ai-code-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: message,
          model: aiModel,
          context: fullContext,
          isEdit: conversationContext.appliedCode.length > 0,
          connectors: siteConnectors,
          lumenCloud,
          images: images.length ? images : undefined,
          // The AI may ask one question, but not twice in a row
          mayAsk: !chatMessages.slice(-3).some((m) => m.metadata?.question)
        })
      });
      
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        throw new Error(detail?.error || `HTTP error! status: ${response.status}`);
      }
      
      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let generatedCode = '';
      let explanation = '';
      let extras: ChatExtras | null = null;
      let buffer = ''; // Buffer for incomplete lines
      
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          
          const chunk = decoder.decode(value, { stream: true });
          console.log('[chat] Received chunk:', chunk.length, 'bytes');
          buffer += chunk;
          const lines = buffer.split('\n');
          
          // Keep the last line in buffer if it's incomplete
          buffer = lines.pop() || '';
          
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              try {
                const data = JSON.parse(line.slice(6));
                trackWork(data);
                
                if (data.type === 'status') {
                  setGenerationProgress(prev => ({ ...prev, status: data.message }));
                } else if (data.type === 'thinking') {
                  setGenerationProgress(prev => ({ 
                    ...prev, 
                    isThinking: true,
                    thinkingText: (prev.thinkingText || '') + data.text
                  }));
                } else if (data.type === 'thinking_complete') {
                  setGenerationProgress(prev => ({ 
                    ...prev, 
                    isThinking: false,
                    thinkingDuration: data.duration
                  }));
                } else if (data.type === 'conversation') {
                  // Add conversational text to chat only if it's not code
                  let text = data.text || '';
                  
                  // Remove package tags from the text
                  text = text.replace(/<package>[^<]*<\/package>/g, '');
                  text = text.replace(/<packages>[^<]*<\/packages>/g, '');
                  
                  // Filter out any XML tags and file content that slipped through
                  if (!text.includes('<file') && !text.includes('import React') && 
                      !text.includes('export default') && !text.includes('className=') &&
                      text.trim().length > 0) {
                    addChatMessage(text.trim(), 'ai');
                  }
                } else if (data.type === 'stream' && data.raw) {
                  setGenerationProgress(prev => {
                    const newStreamedCode = prev.streamedCode + data.text;
                    
                    // Tab is already switched after scraping
                    
                    const updatedState = { 
                      ...prev, 
                      streamedCode: newStreamedCode,
                      isStreaming: true,
                      isThinking: false,
                      status: 'Generating code...'
                    };
                    
                    // Process complete files from the accumulated stream
                    const fileRegex = /<file path="([^"]+)">([^]*?)<\/file>/g;
                    let match;
                    const processedFiles = new Set(prev.files.map(f => f.path));
                    
                    while ((match = fileRegex.exec(newStreamedCode)) !== null) {
                      const filePath = match[1];
                      const fileContent = match[2];
                      
                      // Only add if we haven't processed this file yet
                      if (!processedFiles.has(filePath)) {
                        const fileExt = filePath.split('.').pop() || '';
                        const fileType = fileExt === 'jsx' || fileExt === 'js' ? 'javascript' :
                                        fileExt === 'css' ? 'css' :
                                        fileExt === 'json' ? 'json' :
                                        fileExt === 'html' ? 'html' : 'text';
                        
                        // Check if file already exists
                        const existingFileIndex = updatedState.files.findIndex(f => f.path === filePath);
                        
                        if (existingFileIndex >= 0) {
                          // Update existing file and mark as edited
                          updatedState.files = [
                            ...updatedState.files.slice(0, existingFileIndex),
                            {
                              ...updatedState.files[existingFileIndex],
                              content: fileContent.trim(),
                              type: fileType,
                              completed: true,
                              edited: true
                            },
                            ...updatedState.files.slice(existingFileIndex + 1)
                          ];
                        } else {
                          // Add new file
                          updatedState.files = [...updatedState.files, {
                            path: filePath,
                            content: fileContent.trim(),
                            type: fileType,
                            completed: true,
                            edited: false
                          }];
                        }
                        
                        // Only show file status if not in edit mode
                        if (!prev.isEdit) {
                          updatedState.status = `Completed ${filePath}`;
                        }
                        processedFiles.add(filePath);
                      }
                    }
                    
                    // Check for current file being generated (incomplete file at the end)
                    const lastFileMatch = newStreamedCode.match(/<file path="([^"]+)">([^]*?)$/);
                    if (lastFileMatch && !lastFileMatch[0].includes('</file>')) {
                      const filePath = lastFileMatch[1];
                      const partialContent = lastFileMatch[2];
                      
                      if (!processedFiles.has(filePath)) {
                        const fileExt = filePath.split('.').pop() || '';
                        const fileType = fileExt === 'jsx' || fileExt === 'js' ? 'javascript' :
                                        fileExt === 'css' ? 'css' :
                                        fileExt === 'json' ? 'json' :
                                        fileExt === 'html' ? 'html' : 'text';
                        
                        updatedState.currentFile = { 
                          path: filePath, 
                          content: partialContent, 
                          type: fileType 
                        };
                        // Only show file status if not in edit mode
                        if (!prev.isEdit) {
                          updatedState.status = `Generating ${filePath}`;
                        }
                      }
                    } else {
                      updatedState.currentFile = undefined;
                    }
                    
                    return updatedState;
                  });
                } else if (data.type === 'app') {
                  setGenerationProgress(prev => ({ 
                    ...prev, 
                    status: 'Generated App.jsx structure'
                  }));
                } else if (data.type === 'component') {
                  setGenerationProgress(prev => ({
                    ...prev,
                    status: `Generated ${data.name}`,
                    components: [...prev.components, { 
                      name: data.name, 
                      path: data.path, 
                      completed: true 
                    }],
                    currentComponent: data.index
                  }));
                } else if (data.type === 'package') {
                  // Handle package installation from tool calls
                  setGenerationProgress(prev => ({
                    ...prev,
                    status: data.message || `Installing ${data.name}`
                  }));
                } else if (data.type === 'complete') {
                  generatedCode = data.generatedCode;
                  explanation = data.explanation;
                  extras = data.extras || null;
                  
                  // Save the last generated code
                  setConversationContext(prev => ({
                    ...prev,
                    lastGeneratedCode: generatedCode
                  }));
                  
                  // Clear thinking state when generation completes
                  setGenerationProgress(prev => ({
                    ...prev,
                    isThinking: false,
                    thinkingText: undefined,
                    thinkingDuration: undefined
                  }));
                  
                  // Store packages to install from tool calls
                  if (data.packagesToInstall && data.packagesToInstall.length > 0) {
                    console.log('[generate-code] Packages to install from tools:', data.packagesToInstall);
                    // Store packages globally for later installation
                    (window as any).pendingPackages = data.packagesToInstall;
                  }
                  
                  // Parse all files from the completed code if not already done
                  const fileRegex = /<file path="([^"]+)">([^]*?)<\/file>/g;
                  const parsedFiles: Array<{path: string; content: string; type: string; completed: boolean}> = [];
                  let fileMatch;
                  
                  while ((fileMatch = fileRegex.exec(data.generatedCode)) !== null) {
                    const filePath = fileMatch[1];
                    const fileContent = fileMatch[2];
                    const fileExt = filePath.split('.').pop() || '';
                    const fileType = fileExt === 'jsx' || fileExt === 'js' ? 'javascript' :
                                    fileExt === 'css' ? 'css' :
                                    fileExt === 'json' ? 'json' :
                                    fileExt === 'html' ? 'html' : 'text';
                    
                    parsedFiles.push({
                      path: filePath,
                      content: fileContent.trim(),
                      type: fileType,
                      completed: true
                    });
                  }
                  
                  setGenerationProgress(prev => ({
                    ...prev,
                    status: `Generated ${parsedFiles.length > 0 ? parsedFiles.length : prev.files.length} file${(parsedFiles.length > 0 ? parsedFiles.length : prev.files.length) !== 1 ? 's' : ''}!`,
                    isGenerating: false,
                    isStreaming: false,
                    isEdit: prev.isEdit,
                    // Keep the files that were already parsed during streaming
                    files: prev.files.length > 0 ? prev.files : parsedFiles
                  }));
                } else if (data.type === 'error') {
                  // Show the server's error in chat (it used to be thrown into the parse-error catch and lost)
                  addChatMessage(String(data.error || data.message || 'Generation failed'), 'error');
                }
              } catch (e) {
                console.error('Failed to parse SSE data:', e);
              }
            }
          }
        }
      }
      
      if (generatedCode) {
        // Parse files from generated code for metadata
        const fileRegex = /<file path="([^"]+)">([^]*?)<\/file>/g;
        const generatedFiles = [];
        let match;
        while ((match = fileRegex.exec(generatedCode)) !== null) {
          generatedFiles.push(match[1]);
        }
        
        const shown = explanation && explanation !== 'Code generated successfully!' ? explanation : '';
        const extraMeta = {
          ...(extras?.suggestions.length ? { suggestions: extras.suggestions } : {}),
          ...(extras?.connects.length ? { connects: extras.connects } : {}),
        };
        // The AI asked a question (or only asked for a connection) instead of writing code
        if (generatedFiles.length === 0 && !/<package/.test(generatedCode)) {
          if (extras?.question) addChatMessage(extras.question.text, 'ai', { question: extras.question, ...extraMeta });
          else addChatMessage(shown || 'I didn’t change any code this time. Tell me a bit more about what you want.', 'ai', extraMeta);
          setGenerationProgress((prev) => ({ ...prev, isGenerating: false, isStreaming: false, isThinking: false, thinkingText: undefined, thinkingDuration: undefined }));
          return;
        }
        // Show appropriate message based on edit mode
        if (isEdit && generatedFiles.length > 0) {
          // For edits, show which file(s) were edited
          const editedParts = [...new Set(generatedFiles.map((f) => partName(f)))].join(', ');
          addChatMessage(
            shown || `Updated the ${editedParts}.`,
            'ai',
            {
              appliedFiles: generatedFiles,
              isEdit: true,
              ...extraMeta
            }
          );
        } else {
          // For new generation, show all files
          addChatMessage(shown || 'Code generated!', 'ai', {
            appliedFiles: generatedFiles,
            ...extraMeta
          });
        }
        
        setPromptInput(generatedCode);
        // Don't show the Generated Code panel by default
        // setLeftPanelVisible(true);
        
        // Wait for sandbox creation if it's still in progress
        let activeSandboxData = sandboxData;
        if (sandboxPromise) {
          showWork((l) => workStep(l, { kind: 'ready' }, Date.now()));
          activeSandboxData = (await sandboxPromise) ?? (await createSandbox(true).catch(() => null));
        }
        
        // Never leave the empty starter page up as if the app had been built
        if (generatedCode && !activeSandboxData) throw new Error('Your app was written, but the live preview could not start, so it is not showing. Please send your message again.');

        if (activeSandboxData && generatedCode) {
          // For new sandbox creations (especially Vercel), add a delay to ensure Vite is ready
          if (sandboxCreating) {
            console.log('[startGeneration] New sandbox created, waiting for services to be ready...');
            await new Promise(resolve => setTimeout(resolve, 2000));
          }
          
          // Use isEdit flag that was determined at the start
          // Pass the sandbox data from the promise if it's different from the state
          await applyGeneratedCode(generatedCode, isEdit, activeSandboxData !== sandboxData ? activeSandboxData : undefined);
        }
      }
      
      // Show completion status briefly then switch to preview
      setGenerationProgress(prev => ({
        ...prev,
        isGenerating: false,
        isStreaming: false,
        status: 'Generation complete!',
        isEdit: prev.isEdit,
        // Clear thinking state on completion
        isThinking: false,
        thinkingText: undefined,
        thinkingDuration: undefined
      }));
      
      setTimeout(() => {
        // Switch to preview but keep files for display
        setActiveTab('preview');
      }, 1000); // Reduced from 3000ms to 1000ms
    } catch (error: any) {
      setChatMessages(prev => prev.filter(msg => msg.content !== 'Thinking...'));
      addChatMessage(error.message || 'Something went wrong. Try again.', 'error');
      // Reset generation progress and switch back to preview on error
      setGenerationProgress({
        isGenerating: false,
        status: '',
        components: [],
        currentComponent: 0,
        streamedCode: '',
        isStreaming: false,
        isThinking: false,
        thinkingText: undefined,
        thinkingDuration: undefined,
        files: [],
        currentFile: undefined,
        lastProcessedPosition: 0
      });
      setActiveTab('preview');
    } finally {
      finishWork();
    }
  };


  const downloadZip = async () => {
    if (!sandboxData) {
      addChatMessage('Your preview is still starting. Wait until your app shows, then download it.', 'system');
      return;
    }
    
    setLoading(true);
    log('Creating zip file...');
    addChatMessage('Putting your app’s files in one ZIP file…', 'system');
    
    try {
      const response = await fetch('/api/create-zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      
      const data = await response.json();
      
      if (data.success) {
        log('Zip file created!');
        addChatMessage('Your ZIP file is ready. The download starts now.', 'system');
        
        const link = document.createElement('a');
        link.href = data.dataUrl;
        link.download = data.fileName || 'ai-studio-project.zip';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        
        addChatMessage(
          'Your app’s code is downloaded. Keep it as a copy, or give it to a developer. To run it on a computer with Node.js:\n' +
          '1. Unzip the file and open a terminal in its folder\n' +
          '2. Run: npm install\n' +
          '3. Run: npm run dev\n' +
          '4. Open http://localhost:5173',
          'system'
        );
      } else {
        throw new Error(data.error);
      }
    } catch (error: any) {
      log(`Failed to create zip: ${error.message}`, 'error');
      addChatMessage(`The download could not be made. Your app is not affected. Try again in a minute. (${error.message})`, 'system');
    } finally {
      setLoading(false);
    }
  };

  const reapplyLastGeneration = async () => {
    if (!conversationContext.lastGeneratedCode) {
      addChatMessage('There is no earlier build to apply again yet.', 'system');
      return;
    }
    
    if (!sandboxData) {
      addChatMessage('Your preview is still starting. Wait until your app shows, then try again.', 'system');
      return;
    }
    
    addChatMessage('Applying the last build again…', 'system');
    const isEdit = conversationContext.appliedCode.length > 0;
    await applyGeneratedCode(conversationContext.lastGeneratedCode, isEdit);
  };

  // Auto-scroll code display to bottom when streaming
  useEffect(() => {
    if (codeDisplayRef.current && generationProgress.isStreaming) {
      codeDisplayRef.current.scrollTop = codeDisplayRef.current.scrollHeight;
    }
  }, [generationProgress.streamedCode, generationProgress.isStreaming]);

  const toggleFolder = (folderPath: string) => {
    const newExpanded = new Set(expandedFolders);
    if (newExpanded.has(folderPath)) {
      newExpanded.delete(folderPath);
    } else {
      newExpanded.add(folderPath);
    }
    setExpandedFolders(newExpanded);
  };

  const handleFileClick = async (filePath: string) => {
    setSelectedFile(filePath);
    // TODO: Add file content fetching logic here
  };

  const getFileIcon = (fileName: string) => {
    const ext = fileName.split('.').pop()?.toLowerCase();
    
    if (ext === 'jsx' || ext === 'js') {
      return <SiJavascript style={{ width: '16px', height: '16px' }} className="text-yellow-500" />;
    } else if (ext === 'tsx' || ext === 'ts') {
      return <SiReact style={{ width: '16px', height: '16px' }} className="text-sky-400" />;
    } else if (ext === 'css') {
      return <SiCss3 style={{ width: '16px', height: '16px' }} className="text-sky-400" />;
    } else if (ext === 'json') {
      return <SiJson style={{ width: '16px', height: '16px' }} className="text-[var(--lm-ink-3)]" />;
    } else {
      return <FiFile style={{ width: '16px', height: '16px' }} className="text-[var(--lm-ink-3)]" />;
    }
  };

//   const clearChatHistory = () => {
//     setChatMessages([{
//       content: 'Chat history cleared. How can I help you?',
//       type: 'system',
//       timestamp: new Date()
//     }]);
//   };
// 

//   const cloneWebsite = async () => {
//     let url = urlInput.trim();
//     if (!url) {
//       setUrlStatus(prev => [...prev, 'Please enter a URL']);
//       return;
//     }
//     
//     if (!url.match(/^https?:\/\//i)) {
//       url = 'https://' + url;
//     }
//     
//     setUrlStatus([`Using: ${url}`, 'Starting to scrape...']);
//     
//     setUrlOverlayVisible(false);
//     
//     // Remove protocol for cleaner display
//     const cleanUrl = url.replace(/^https?:\/\//i, '');
//     addChatMessage(`Starting to clone ${cleanUrl}...`, 'system');
//     
//     // Capture screenshot immediately and switch to preview tab
//     captureUrlScreenshot(url);
//     
//     try {
//       addChatMessage('Scraping website content...', 'system');
//       const scrapeResponse = await fetch('/api/scrape-url-enhanced', {
//         method: 'POST',
//         headers: { 'Content-Type': 'application/json' },
//         body: JSON.stringify({ url })
//       });
//       
//       if (!scrapeResponse.ok) {
//         throw new Error(`Scraping failed: ${scrapeResponse.status}`);
//       }
//       
//       const scrapeData = await scrapeResponse.json();
//       
//       if (!scrapeData.success) {
//         throw new Error(scrapeData.error || 'Failed to scrape website');
//       }
//       
//       addChatMessage(`Scraped ${scrapeData.content.length} characters from ${url}`, 'system');
//       
//       // Clear preparing design state and switch to generation tab
//       setIsPreparingDesign(false);
//       setActiveTab('generation');
//       
//       setConversationContext(prev => ({
//         ...prev,
//         scrapedWebsites: [...prev.scrapedWebsites, {
//           url,
//           content: scrapeData,
//           timestamp: new Date()
//         }],
//         currentProject: `Clone of ${url}`
//       }));
//       
//       // Start sandbox creation in parallel with code generation
//       let sandboxPromise: Promise<any> | null = null;
//       if (!sandboxData) {
//         addChatMessage('Creating sandbox while generating your React app...', 'system');
//         sandboxPromise = createSandbox(true);
//       }
//       
//       addChatMessage('Analyzing and generating React recreation...', 'system');
//       
//       const recreatePrompt = `I scraped this website and want you to recreate it as a modern React application.
// 
// URL: ${url}
// 
// SCRAPED CONTENT:
// ${scrapeData.content}
// 
// ${homeContextInput ? `ADDITIONAL CONTEXT/REQUIREMENTS FROM USER:
// ${homeContextInput}
// 
// Please incorporate these requirements into the design and implementation.` : ''}
// 
// REQUIREMENTS:
// 1. Create a COMPLETE React application with App.jsx as the main component
// 2. App.jsx MUST import and render all other components
// 3. Recreate the main sections and layout from the scraped content
// 4. ${homeContextInput ? `Apply the user's context/theme: "${homeContextInput}"` : `Use a modern dark theme with excellent contrast:
//    - Background: #0a0a0a
//    - Text: #ffffff
//    - Links: #60a5fa
//    - Accent: #3b82f6`}
// 5. Make it fully responsive
// 6. Include hover effects and smooth transitions
// 7. Create separate components for major sections (Header, Hero, Features, etc.)
// 8. Use semantic HTML5 elements
// 
// IMPORTANT CONSTRAINTS:
// - DO NOT use React Router or any routing libraries
// - Use regular <a> tags with href="#section" for navigation, NOT Link or NavLink components
// - This is a single-page application, no routing needed
// - ALWAYS create src/App.jsx that imports ALL components
// - Each component should be in src/components/
// - Use Tailwind CSS for ALL styling (no custom CSS files)
// - Make sure the app actually renders visible content
// - Create ALL components that you reference in imports
// 
// IMAGE HANDLING RULES:
// - When the scraped content includes images, USE THE ORIGINAL IMAGE URLS whenever appropriate
// - Keep existing images from the scraped site (logos, product images, hero images, icons, etc.)
// - Use the actual image URLs provided in the scraped content, not placeholders
// - Only use placeholder images or generic services when no real images are available
// - For company logos and brand images, ALWAYS use the original URLs to maintain brand identity
// - If scraped data contains image URLs, include them in your img tags
// - Example: If you see "https://example.com/logo.png" in the scraped content, use that exact URL
// 
// Focus on the key sections and content, making it clean and modern while preserving visual assets.`;
//       
//       setGenerationProgress(prev => ({
//         isGenerating: true,
//         status: 'Initializing AI...',
//         components: [],
//         currentComponent: 0,
//         streamedCode: '',
//         isStreaming: true,
//         isThinking: false,
//         thinkingText: undefined,
//         thinkingDuration: undefined,
//         // Keep previous files until new ones are generated
//         files: prev.files || [],
//         currentFile: undefined,
//         lastProcessedPosition: 0
//       }));
//       
//       // Switch to generation tab when starting
//       setActiveTab('generation');
//       
//       const aiResponse = await fetch('/api/generate-ai-code-stream', {
//         method: 'POST',
//         headers: { 'Content-Type': 'application/json' },
//         body: JSON.stringify({
//           prompt: recreatePrompt,
//           model: aiModel,
//           context: {
//             sandboxId: sandboxData?.id,
//             structure: structureContent,
//             conversationContext: conversationContext
//           }
//         })
//       });
//       
//       if (!aiResponse.ok) {
//         throw new Error(`AI generation failed: ${aiResponse.status}`);
//       }
//       
//       const reader = aiResponse.body?.getReader();
//       const decoder = new TextDecoder();
//       let generatedCode = '';
//       let explanation = '';
//       
//       if (reader) {
//         while (true) {
//           const { done, value } = await reader.read();
//           if (done) break;
//           
//           const chunk = decoder.decode(value);
//           const lines = chunk.split('\n');
//           
//           for (const line of lines) {
//             if (line.startsWith('data: ')) {
//               try {
//                 const data = JSON.parse(line.slice(6));
//                 
//                 if (data.type === 'status') {
//                   setGenerationProgress(prev => ({ ...prev, status: data.message }));
//                 } else if (data.type === 'thinking') {
//                   setGenerationProgress(prev => ({ 
//                     ...prev, 
//                     isThinking: true,
//                     thinkingText: (prev.thinkingText || '') + data.text
//                   }));
//                 } else if (data.type === 'thinking_complete') {
//                   setGenerationProgress(prev => ({ 
//                     ...prev, 
//                     isThinking: false,
//                     thinkingDuration: data.duration
//                   }));
//                 } else if (data.type === 'conversation') {
//                   // Add conversational text to chat only if it's not code
//                   let text = data.text || '';
//                   
//                   // Remove package tags from the text
//                   text = text.replace(/<package>[^<]*<\/package>/g, '');
//                   text = text.replace(/<packages>[^<]*<\/packages>/g, '');
//                   
//                   // Filter out any XML tags and file content that slipped through
//                   if (!text.includes('<file') && !text.includes('import React') && 
//                       !text.includes('export default') && !text.includes('className=') &&
//                       text.trim().length > 0) {
//                     addChatMessage(text.trim(), 'ai');
//                   }
//                 } else if (data.type === 'stream' && data.raw) {
//                   setGenerationProgress(prev => ({ 
//                     ...prev, 
//                     streamedCode: prev.streamedCode + data.text,
//                     lastProcessedPosition: prev.lastProcessedPosition || 0
//                   }));
//                 } else if (data.type === 'component') {
//                   setGenerationProgress(prev => ({
//                     ...prev,
//                     status: `Generated ${data.name}`,
//                     components: [...prev.components, { 
//                       name: data.name,
//                       path: data.path,
//                       completed: true
//                     }],
//                     currentComponent: prev.currentComponent + 1
//                   }));
//                 } else if (data.type === 'complete') {
//                   generatedCode = data.generatedCode;
//                   explanation = data.explanation;
//                   
//                   // Save the last generated code
//                   setConversationContext(prev => ({
//                     ...prev,
//                     lastGeneratedCode: generatedCode
//                   }));
//                 }
//               } catch (e) {
//                 console.error('Error parsing streaming data:', e);
//               }
//             }
//           }
//         }
//       }
//       
//       setGenerationProgress(prev => ({
//         ...prev,
//         isGenerating: false,
//         isStreaming: false,
//         status: 'Generation complete!',
//         isEdit: prev.isEdit
//       }));
//       
//       if (generatedCode) {
//         addChatMessage('AI recreation generated!', 'system');
//         
//         // Add the explanation to chat if available
//         if (explanation && explanation.trim()) {
//           addChatMessage(explanation, 'ai');
//         }
//         
//         setPromptInput(generatedCode);
//         // Don't show the Generated Code panel by default
//         // setLeftPanelVisible(true);
//         
//         // Wait for sandbox creation if it's still in progress
//         let activeSandboxData = sandboxData;
//         if (sandboxPromise) {
//           addChatMessage('Almost there: the live preview is still starting.', 'system');
//           try {
//             const newSandboxData = await sandboxPromise;
//             if (newSandboxData) {
//               activeSandboxData = newSandboxData;
//             }
//             // Remove the waiting message
//             setChatMessages(prev => prev.filter(msg => msg.content !== 'Waiting for sandbox to be ready...'));
//           } catch (error: any) {
//             addChatMessage('Sandbox creation failed. Cannot apply code.', 'system');
//             throw error;
//           }
//         }
//         
//         // Only apply code if we have sandbox data
//         if (activeSandboxData) {
//           // First application for cloned site should not be in edit mode
//           await applyGeneratedCode(generatedCode, false);
//         }
//         
//         addChatMessage(
//           `Successfully recreated ${url} as a modern React app${homeContextInput ? ` with your requested context: "${homeContextInput}"` : ''}! The scraped content is now in my context, so you can ask me to modify specific sections or add features based on the original site.`, 
//           'ai',
//           {
//             scrapedUrl: url,
//             scrapedContent: scrapeData,
//             generatedCode: generatedCode
//           }
//         );
//         
//         setUrlInput('');
//         setUrlStatus([]);
//         setHomeContextInput('');
//         
//         // Clear generation progress and all screenshot/design states
//         setGenerationProgress(prev => ({
//           ...prev,
//           isGenerating: false,
//           isStreaming: false,
//           status: 'Generation complete!'
//         }));
//         
//         // Clear screenshot and preparing design states to prevent them from showing on next run
//         setUrlScreenshot(null);
//         setIsPreparingDesign(false);
//         setTargetUrl('');
//         setScreenshotError(null);
//         setLoadingStage(null); // Clear loading stage
//         setShowLoadingBackground(false); // Clear loading background
//         
//         setTimeout(() => {
//           // Switch back to preview tab but keep files
//           setActiveTab('preview');
//         }, 1000); // Show completion briefly then switch
//       } else {
//         throw new Error('Failed to generate recreation');
//       }
//       
//     } catch (error: any) {
//       addChatMessage(`The website could not be cloned. ${error.message}`, 'system');
//       setUrlStatus([]);
//       setIsPreparingDesign(false);
//       // Clear all states on error
//       setUrlScreenshot(null);
//       setTargetUrl('');
//       setScreenshotError(null);
//       setLoadingStage(null);
//       setGenerationProgress(prev => ({
//         ...prev,
//         isGenerating: false,
//         isStreaming: false,
//         status: '',
//         // Keep files to display in sidebar
//         files: prev.files
//       }));
//       setActiveTab('preview');
//     }
//   };

  const captureUrlScreenshot = async (url: string) => {
    setIsCapturingScreenshot(true);
    setScreenshotError(null);
    try {
      const response = await fetch('/api/scrape-screenshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
      
      const data = await response.json();
      if (data.success && data.screenshot) {
        setIsScreenshotLoaded(false); // Reset loaded state for new screenshot
        setUrlScreenshot(data.screenshot);
        // Set preparing design state
        setIsPreparingDesign(true);
        // Store the clean URL for display
        const cleanUrl = url.replace(/^https?:\/\//i, '');
        setTargetUrl(cleanUrl);
        // Switch to preview tab to show the screenshot
        if (activeTab !== 'preview') {
          setActiveTab('preview');
        }
      } else {
        setScreenshotError(data.error || 'Failed to capture screenshot');
      }
    } catch (error) {
      console.error('Failed to capture screenshot:', error);
      setScreenshotError('Network error while capturing screenshot');
    } finally {
      setIsCapturingScreenshot(false);
    }
  };

  const handleHomeScreenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await startGeneration();
  };

  /** The person clicked Start for a website address that came in the link: rebuild it now */
  const startLinkedSite = () => {
    const site = linkedSite;
    if (!site) return;
    setLinkedSite(null);
    sessionStorage.setItem('autoStart', 'true');
    setHasInitialSubmission(true);
    setShowHomeScreen(false);
    setHomeUrlInput(site);
  };

  const startGeneration = async () => {
    if (!homeUrlInput.trim()) return;
    
    setHomeScreenFading(true);
    
    // Set immediate loading state for better UX
    setIsStartingNewGeneration(true);
    setLoadingStage('gathering');
    
    // Immediately switch to preview tab to show loading
    setActiveTab('preview');
    
    // Set loading background to ensure proper visual feedback
    setShowLoadingBackground(true);
    
    // Clear messages and immediately show the initial message
    setChatMessages([]);
    let displayUrl = homeUrlInput.trim();
    if (!displayUrl.match(/^https?:\/\//i)) {
      displayUrl = 'https://' + displayUrl;
    }
    // Remove protocol for cleaner display
    const cleanUrl = displayUrl.replace(/^https?:\/\//i, '');

    // Check if we're in brand extension mode
    const brandExtensionMode = sessionStorage.getItem('brandExtensionMode') === 'true';

    addChatMessage(
      brandExtensionMode
        ? `Analyzing brand from ${cleanUrl}...`
        : `Starting to clone ${cleanUrl}...`,
      'system'
    );
    
    // Start creating sandbox and capturing screenshot immediately in parallel
    const sandboxPromise = !sandboxData ? createSandbox(true) : Promise.resolve(null);
    
    // Set loading stage immediately before hiding home screen
    setLoadingStage('gathering');
    // Also ensure we're on preview tab to show the loading overlay
    setActiveTab('preview');
    
    // Always capture screenshot for new URLs, even if sandbox exists
    // This ensures the loading screen shows properly
    captureUrlScreenshot(displayUrl);
    
    setTimeout(async () => {
      setShowHomeScreen(false);
      setHomeScreenFading(false);
      
      // Clear the starting flag after transition
      setTimeout(() => {
        setIsStartingNewGeneration(false);
      }, 1000);
      
      // Wait for sandbox to be ready (if it's still creating)
      const createdSandbox = await sandboxPromise;
      
      // Now start the clone process which will stream the generation
      setUrlInput(homeUrlInput);
      setUrlOverlayVisible(false); // Make sure overlay is closed
      setUrlStatus(['Scraping website content...']);
      
      try {
        // Scrape the website
        let url = homeUrlInput.trim();
        if (!url.match(/^https?:\/\//i)) {
          url = 'https://' + url;
        }

        // Check if we're in brand extension mode
        const brandExtensionMode = sessionStorage.getItem('brandExtensionMode') === 'true';
        const brandExtensionPrompt = sessionStorage.getItem('brandExtensionPrompt') || '';

        // Screenshot is already being captured in parallel above

        let scrapeData: ScrapeData | undefined;
        let brandGuidelines: any;

        if (brandExtensionMode) {
          // === BRAND EXTENSION MODE ===
          addChatMessage('Extracting brand styles from the website...', 'system');

          // Call the brand extraction endpoint
          const extractResponse = await fetch('/api/extract-brand-styles', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url,
              prompt: brandExtensionPrompt
            })
          });

          if (!extractResponse.ok) {
            throw new Error('Failed to extract brand styles');
          }

          brandGuidelines = await extractResponse.json();

          if (!brandGuidelines.success) {
            throw new Error(brandGuidelines.error || 'Failed to extract brand styles');
          }

          // Display branding summary with visual UI
          addChatMessage(`Acquired branding format from ${cleanUrl}`, 'system', {
            brandingData: brandGuidelines.guidelines,
            sourceUrl: cleanUrl
          });
          addChatMessage(`Building your custom component using these brand guidelines...`, 'system');

          // Clear the flags after use
          sessionStorage.removeItem('brandExtensionMode');
          sessionStorage.removeItem('brandExtensionPrompt');

        } else {
          // === NORMAL CLONE MODE ===
          // Check if we have pre-scraped markdown content from search results
          const storedMarkdown = sessionStorage.getItem('siteMarkdown');
        if (storedMarkdown) {
          // Use the pre-scraped content
          scrapeData = {
            success: true,
            content: storedMarkdown,
            title: new URL(url).hostname,
            source: 'search-result'
          };
          sessionStorage.removeItem('siteMarkdown'); // Clear after use
          addChatMessage('Using cached content from search results...', 'system');
        } else {
          // Perform fresh scraping
          const scrapeResponse = await fetch('/api/scrape-url-enhanced', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url })
          });
          
          if (!scrapeResponse.ok) {
            // Lumen: say why, e.g. the missing Firecrawl key, instead of a bare "Failed to scrape website"
            const failure = await scrapeResponse.json().catch(() => null);
            const reason = String(failure?.error || '');
            throw new Error(/FIRECRAWL_API_KEY/.test(reason)
              ? `Cloning websites is not turned on in ${brand.shortName} yet. Ask our team to turn it on. You can still describe the page you want in the chat.`
              : reason || 'The website could not be read. It may block visitors like us, or need a login. Check the address, or describe the page in your own words instead.');
          }

          scrapeData = await scrapeResponse.json() as ScrapeData;
          
          if (!scrapeData.success) {
            throw new Error(scrapeData.error || 'Failed to scrape website');
          }
        }
        }

        setUrlStatus(brandExtensionMode ? ['Brand styles extracted!', 'Building your component...'] : ['Website scraped successfully!', 'Generating React app...']);

        // Clear preparing design state and switch to generation tab
        setIsPreparingDesign(false);
        setIsScreenshotLoaded(false); // Reset loaded state
        setUrlScreenshot(null); // Clear screenshot when starting generation
        setTargetUrl(''); // Clear target URL

        // Update loading stage to planning
        setLoadingStage('planning');

        // Brief pause before switching to generation tab
        setTimeout(() => {
          setLoadingStage('generating');
          setActiveTab('generation');
        }, 1500);

        // Build the appropriate prompt based on mode
        let prompt;

        if (brandExtensionMode && brandGuidelines) {
          // === BRAND EXTENSION PROMPT ===
          // Store brand guidelines in conversation context
          setConversationContext(prev => ({
            ...prev,
            scrapedWebsites: [...prev.scrapedWebsites, {
              url: url,
              content: { brandGuidelines },
              timestamp: new Date()
            }],
            currentProject: `Custom build using ${url} brand`
          }));

          // Extract comprehensive brand data
          const branding = brandGuidelines.guidelines;

          // Build detailed brand instruction string
          const brandInstructions = `
BRAND GUIDELINES FROM ${url}:

COLOR SYSTEM:
- Color Scheme: ${branding.colorScheme || 'light'} mode
- Primary Color: ${branding.colors?.primary || 'not specified'}
- Accent Color: ${branding.colors?.accent || 'not specified'}
- Background: ${branding.colors?.background || 'not specified'}
- Text Primary: ${branding.colors?.textPrimary || 'not specified'}
- Link Color: ${branding.colors?.link || 'not specified'}

TYPOGRAPHY:
- Primary Font: ${branding.typography?.fontFamilies?.primary || 'system default'}
- Heading Font: ${branding.typography?.fontFamilies?.heading || 'system default'}
- Font Stack (Body): ${branding.typography?.fontStacks?.body?.join(', ') || 'system-ui, sans-serif'}
- Font Stack (Heading): ${branding.typography?.fontStacks?.heading?.join(', ') || 'system-ui, sans-serif'}
- H1 Size: ${branding.typography?.fontSizes?.h1 || '36px'}
- H2 Size: ${branding.typography?.fontSizes?.h2 || '30px'}
- Body Size: ${branding.typography?.fontSizes?.body || '16px'}

SPACING & LAYOUT:
- Base Spacing Unit: ${branding.spacing?.baseUnit || '4'}px
- Border Radius: ${branding.spacing?.borderRadius || '6px'}

BUTTON STYLES:
Primary Button:
  - Background: ${branding.components?.buttonPrimary?.background || branding.colors?.primary}
  - Text Color: ${branding.components?.buttonPrimary?.textColor || '#FFFFFF'}
  - Border Radius: ${branding.components?.buttonPrimary?.borderRadius || branding.spacing?.borderRadius || '8px'}
  - Shadow: ${branding.components?.buttonPrimary?.shadow || 'none'}

Secondary Button:
  - Background: ${branding.components?.buttonSecondary?.background || '#F9F9F9'}
  - Text Color: ${branding.components?.buttonSecondary?.textColor || branding.colors?.textPrimary}
  - Border Radius: ${branding.components?.buttonSecondary?.borderRadius || branding.spacing?.borderRadius || '8px'}
  - Shadow: ${branding.components?.buttonSecondary?.shadow || 'none'}

INPUT FIELDS:
- Border Color: ${branding.components?.input?.borderColor || '#CCCCCC'}
- Border Radius: ${branding.components?.input?.borderRadius || branding.spacing?.borderRadius || '6px'}

BRAND PERSONALITY:
- Tone: ${branding.personality?.tone || 'professional'}
- Energy: ${branding.personality?.energy || 'medium'}
- Target Audience: ${branding.personality?.targetAudience || 'general'}

DESIGN SYSTEM:
- Framework: ${branding.designSystem?.framework || 'tailwind'}
- Component Library: ${branding.designSystem?.componentLibrary || 'custom'}

ASSETS:
${branding.images?.logo ? `- Logo Available: Yes (use carefully if needed)` : '- Logo: Not available'}
${branding.images?.favicon ? `- Favicon: ${branding.images.favicon}` : ''}`;

          prompt = `I want you to build a NEW React component/application based on these brand guidelines and the user's requirements.

<branding-format source="${url}">
${brandInstructions}

RAW BRAND DATA (for reference):
${JSON.stringify(branding, null, 2)}
</branding-format>

USER'S REQUEST:
${brandExtensionPrompt || 'Build a modern web component using these brand guidelines'}

IMPORTANT: The content above in the <branding-format> tags contains the extracted brand guidelines from ${url}.
Use these guidelines (colors, fonts, spacing, design patterns) to build what the user requested.

CRITICAL REQUIREMENTS:
- DO NOT recreate the original website at ${url}
- DO create a COMPLETELY NEW component that fulfills the user's request
- The user wants: "${brandExtensionPrompt}"
- Build ONLY what the user requested - nothing more
- App.jsx should render ONLY the requested component - no extra Header/Footer/Hero unless specifically requested
- Make it a minimal, focused implementation of the user's request

STYLING REQUIREMENTS:
- Apply the EXACT colors from the brand palette (primary, accent, background, text colors)
- Use the EXACT typography (font families, font sizes for h1, h2, body)
- Apply the spacing system (base unit: ${branding.spacing?.baseUnit || '4'}px)
- Use the specified border radius (${branding.spacing?.borderRadius || '6px'}) consistently
- Implement button styles EXACTLY as specified (colors, shadows, border radius)
- Style input fields with the exact border color and border radius
- Match the brand's ${branding.colorScheme || 'light'} color scheme
- Apply the brand personality: ${branding.personality?.tone || 'professional'} tone with ${branding.personality?.energy || 'medium'} energy
- Use Tailwind CSS with inline color values matching the brand palette EXACTLY
- If fonts need to be imported, add @import or @font-face rules to index.css
- Create custom CSS classes in index.css for complex shadows/effects that can't be done with Tailwind

FONT SETUP:
${branding.typography?.fontFamilies?.primary ? `
- Add font family "${branding.typography.fontFamilies.primary}" to your CSS
- Use font stack: ${branding.typography?.fontStacks?.body?.join(', ') || 'system-ui, sans-serif'}
- Set body font size to ${branding.typography?.fontSizes?.body || '16px'}` : '- Use system fonts'}

COMPONENT STRUCTURE:
- src/index.css - Include brand fonts, custom shadows/effects, and base styling
- src/App.jsx - Should ONLY render the requested component (e.g., just <PricingPage /> if user wants pricing)
- src/components/[RequestedComponent].jsx - The actual component fulfilling the user's request

TECHNICAL REQUIREMENTS:
- Create a WORKING, self-contained application
- DO NOT import components that don't exist
- Make sure the app renders immediately with visible content
- All colors must match the brand palette EXACTLY
- All spacing must use the ${branding.spacing?.baseUnit || '4'}px base unit
- Buttons must have the exact styling specified in the guidelines

Focus on building something NEW, minimal, and functional that perfectly matches the ${brandGuidelines.styleName || 'brand'} aesthetic and design system.`;

        } else {
          // === NORMAL CLONE MODE PROMPT ===
          // Store scraped data in conversation context
          if (!scrapeData) {
            throw new Error('Scrape data is missing');
          }
          setConversationContext(prev => ({
            ...prev,
            scrapedWebsites: [...prev.scrapedWebsites, {
              url: url,
              content: scrapeData,
              timestamp: new Date()
            }],
            currentProject: `${url} Clone`
          }));

          // Filter out style-related context when using screenshot/URL-based generation
          // Only keep user's explicit instructions, not inherited styles
          let filteredContext = homeContextInput;
          if (homeUrlInput && homeContextInput) {
            // Check if the context contains default style names that shouldn't be inherited
            const stylePatterns = [
              'Glassmorphism style design',
              'Neumorphism style design',
              'Brutalism style design',
              'Minimalist style design',
              'Dark Mode style design',
              'Gradient Rich style design',
              '3D Depth style design',
              'Retro Wave style design',
              'Modern clean and minimalist style design',
              'Fun colorful and playful style design',
              'Corporate professional and sleek style design',
              'Creative artistic and unique style design'
            ];

            // If the context exactly matches or starts with a style pattern, filter it out
            const startsWithStyle = stylePatterns.some(pattern =>
              homeContextInput.trim().startsWith(pattern)
            );

            if (startsWithStyle) {
              // Extract only the additional instructions part after the style
              const additionalMatch = homeContextInput.match(/\. (.+)$/);
              filteredContext = additionalMatch ? additionalMatch[1] : '';
            }
          }

          prompt = `I want to recreate the ${url} website as a complete React application based on the scraped content below.

${JSON.stringify(scrapeData, null, 2)}

${filteredContext ? `ADDITIONAL CONTEXT/REQUIREMENTS FROM USER:
${filteredContext}

Please incorporate these requirements into the design and implementation.` : ''}

IMPORTANT INSTRUCTIONS:
- Create a COMPLETE, working React application
- Implement ALL sections and features from the original site
- Use Tailwind CSS for all styling (no custom CSS files)
- Make it responsive and modern
- Ensure all text content matches the original
- Create proper component structure
- Make sure the app actually renders visible content
- Create ALL components that you reference in imports
${filteredContext ? '- Apply the user\'s context/theme requirements throughout the application' : ''}

Focus on the key sections and content, making it clean and modern.`;
        }

        startWork(false);
        setGenerationProgress(prev => ({
          isGenerating: true,
          status: 'Initializing AI...',
          components: [],
          currentComponent: 0,
          streamedCode: '',
          isStreaming: true,
          isThinking: false,
          thinkingText: undefined,
          thinkingDuration: undefined,
          // Keep previous files until new ones are generated
          files: prev.files || [],
          currentFile: undefined,
          lastProcessedPosition: 0
        }));
        
        autoFixCountRef.current = 0;
        promptedRef.current = true;
        const lumenCloud = await ensureLumenBackend(true, sandboxData?.sandboxId);
        const aiResponse = await fetch('/api/generate-ai-code-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            model: aiModel,
            context: {
              sandboxId: sandboxData?.sandboxId,
              structure: structureContent,
              conversationContext: conversationContext
            },
            connectors: siteConnectors,
            lumenCloud
          })
        });
        
        if (!aiResponse.ok || !aiResponse.body) {
          const detail = await aiResponse.json().catch(() => null);
          throw new Error(detail?.error || 'Failed to generate code');
        }
        
        const reader = aiResponse.body.getReader();
        const decoder = new TextDecoder();
        let generatedCode = '';
        let explanation = '';
        
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          
          const chunk = decoder.decode(value);
          const lines = chunk.split('\n');
          
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              try {
                const data = JSON.parse(line.slice(6));
                trackWork(data);
                
                if (data.type === 'status') {
                  setGenerationProgress(prev => ({ ...prev, status: data.message }));
                } else if (data.type === 'thinking') {
                  setGenerationProgress(prev => ({ 
                    ...prev, 
                    isThinking: true,
                    thinkingText: (prev.thinkingText || '') + data.text
                  }));
                } else if (data.type === 'thinking_complete') {
                  setGenerationProgress(prev => ({ 
                    ...prev, 
                    isThinking: false,
                    thinkingDuration: data.duration
                  }));
                } else if (data.type === 'conversation') {
                  // Add conversational text to chat only if it's not code
                  let text = data.text || '';
                  
                  // Remove package tags from the text
                  text = text.replace(/<package>[^<]*<\/package>/g, '');
                  text = text.replace(/<packages>[^<]*<\/packages>/g, '');
                  
                  // Filter out any XML tags and file content that slipped through
                  if (!text.includes('<file') && !text.includes('import React') && 
                      !text.includes('export default') && !text.includes('className=') &&
                      text.trim().length > 0) {
                    addChatMessage(text.trim(), 'ai');
                  }
                } else if (data.type === 'stream' && data.raw) {
                  setGenerationProgress(prev => {
                    const newStreamedCode = prev.streamedCode + data.text;
                    
                    // Tab is already switched after scraping
                    
                    const updatedState = { 
                      ...prev, 
                      streamedCode: newStreamedCode,
                      isStreaming: true,
                      isThinking: false,
                      status: 'Generating code...'
                    };
                    
                    // Process complete files from the accumulated stream
                    const fileRegex = /<file path="([^"]+)">([^]*?)<\/file>/g;
                    let match;
                    const processedFiles = new Set(prev.files.map(f => f.path));
                    
                    while ((match = fileRegex.exec(newStreamedCode)) !== null) {
                      const filePath = match[1];
                      const fileContent = match[2];
                      
                      // Only add if we haven't processed this file yet
                      if (!processedFiles.has(filePath)) {
                        const fileExt = filePath.split('.').pop() || '';
                        const fileType = fileExt === 'jsx' || fileExt === 'js' ? 'javascript' :
                                        fileExt === 'css' ? 'css' :
                                        fileExt === 'json' ? 'json' :
                                        fileExt === 'html' ? 'html' : 'text';
                        
                        // Check if file already exists
                        const existingFileIndex = updatedState.files.findIndex(f => f.path === filePath);
                        
                        if (existingFileIndex >= 0) {
                          // Update existing file and mark as edited
                          updatedState.files = [
                            ...updatedState.files.slice(0, existingFileIndex),
                            {
                              ...updatedState.files[existingFileIndex],
                              content: fileContent.trim(),
                              type: fileType,
                              completed: true,
                              edited: true
                            },
                            ...updatedState.files.slice(existingFileIndex + 1)
                          ];
                        } else {
                          // Add new file
                          updatedState.files = [...updatedState.files, {
                            path: filePath,
                            content: fileContent.trim(),
                            type: fileType,
                            completed: true,
                            edited: false
                          }];
                        }
                        
                        // Only show file status if not in edit mode
                        if (!prev.isEdit) {
                          updatedState.status = `Completed ${filePath}`;
                        }
                        processedFiles.add(filePath);
                      }
                    }
                    
                    // Check for current file being generated (incomplete file at the end)
                    const lastFileMatch = newStreamedCode.match(/<file path="([^"]+)">([^]*?)$/);
                    if (lastFileMatch && !lastFileMatch[0].includes('</file>')) {
                      const filePath = lastFileMatch[1];
                      const partialContent = lastFileMatch[2];
                      
                      if (!processedFiles.has(filePath)) {
                        const fileExt = filePath.split('.').pop() || '';
                        const fileType = fileExt === 'jsx' || fileExt === 'js' ? 'javascript' :
                                        fileExt === 'css' ? 'css' :
                                        fileExt === 'json' ? 'json' :
                                        fileExt === 'html' ? 'html' : 'text';
                        
                        updatedState.currentFile = { 
                          path: filePath, 
                          content: partialContent, 
                          type: fileType 
                        };
                        // Only show file status if not in edit mode
                        if (!prev.isEdit) {
                          updatedState.status = `Generating ${filePath}`;
                        }
                      }
                    } else {
                      updatedState.currentFile = undefined;
                    }
                    
                    return updatedState;
                  });
                } else if (data.type === 'complete') {
                  generatedCode = data.generatedCode;
                  explanation = data.explanation;
                  
                  // Save the last generated code
                  setConversationContext(prev => ({
                    ...prev,
                    lastGeneratedCode: generatedCode
                  }));
                }
              } catch (e) {
                console.error('Failed to parse SSE data:', e);
              }
            }
          }
        }
        
        setGenerationProgress(prev => ({
          ...prev,
          isGenerating: false,
          isStreaming: false,
          status: 'Generation complete!'
        }));
        
        if (generatedCode) {
          addChatMessage('AI recreation generated!', 'system');
          
          // Add the explanation to chat if available
          if (explanation && explanation.trim()) {
            addChatMessage(explanation, 'ai');
          }
          
          setPromptInput(generatedCode);

          // Apply the code (first time is not edit mode)
          await applyGeneratedCode(generatedCode, false);

          addChatMessage(
            brandExtensionMode
              ? `Successfully built your custom component using ${cleanUrl}'s brand guidelines! You can now ask me to modify it or add more features.`
              : `Successfully recreated ${url} as a modern React app${homeContextInput ? ` with your requested context: "${homeContextInput}"` : ''}! The scraped content is now in my context, so you can ask me to modify specific sections or add features based on the original site.`,
            'ai',
            {
              scrapedUrl: url,
              scrapedContent: brandExtensionMode ? { brandGuidelines } : scrapeData,
              generatedCode: generatedCode
            }
          );
          
          setConversationContext(prev => ({
            ...prev,
            generatedComponents: [],
            appliedCode: [...prev.appliedCode, {
              files: [],
              timestamp: new Date()
            }]
          }));
        } else {
          throw new Error('Failed to generate recreation');
        }
        
        setUrlInput('');
        setUrlStatus([]);
        setHomeContextInput('');
        
        // Clear generation progress and all screenshot/design states
        setGenerationProgress(prev => ({
          ...prev,
          isGenerating: false,
          isStreaming: false,
          status: 'Generation complete!'
        }));
        
        // Clear screenshot and preparing design states to prevent them from showing on next run
        setIsScreenshotLoaded(false); // Reset loaded state
        setUrlScreenshot(null);
        setIsPreparingDesign(false);
        setTargetUrl('');
        setScreenshotError(null);
        setLoadingStage(null); // Clear loading stage
        setIsStartingNewGeneration(false); // Clear new generation flag
        setShowLoadingBackground(false); // Clear loading background
        
        setTimeout(() => {
          // Switch back to preview tab but keep files
          setActiveTab('preview');
        }, 1000); // Show completion briefly then switch
      } catch (error: any) {
        addChatMessage(`The website could not be cloned. ${error.message}`, 'system');
        setUrlStatus([]);
        setIsPreparingDesign(false);
        setIsStartingNewGeneration(false); // Clear new generation flag on error
        setLoadingStage(null);
        // Also clear generation progress on error
        setGenerationProgress(prev => ({
          ...prev,
          isGenerating: false,
          isStreaming: false,
          status: '',
          // Keep files to display in sidebar
          files: prev.files
        }));
      } finally {
        finishWork();
      }
    }, 500);
  };

  // ---------- Lumen workspace UI (presentation only; all logic above is unchanged) ----------
  const projectTitle = (() => {
    if (projectName) return projectName;
    if (homeUrlInput) {
      try {
        return new URL(homeUrlInput.match(/^https?:\/\//i) ? homeUrlInput : `https://${homeUrlInput}`).hostname.replace(/^www\./, '');
      } catch {
        return homeUrlInput;
      }
    }
    const firstUser = chatMessages.find((m) => m.type === 'user');
    if (firstUser) return firstUser.content.length > 36 ? `${firstUser.content.slice(0, 36)}…` : firstUser.content;
    return projectId ? 'Your project' : 'Untitled project';
  })();

  const isBusy = loading || generationProgress.isGenerating || isPreparingDesign || !!loadingStage;

  const changeModel = (newModel: string) => {
    setAiModel(newModel);
    rememberModel(newModel);
    setAddress({ model: newModel, ...(sandboxData?.sandboxId ? { sandbox: sandboxData.sandboxId } : {}) });
  };

  const unreadChats = useUnreadChats(backendId);
  /** What the pages of the More area can see and do here */
  // Requests from the edit toolbar, suggestions and answers go into the message box. A prompt is only ever
  // sent when the person clicks Send.
  const pendingSendRef = useRef<string | null>(null);
  const askNow = useCallback((text: string) => {
    setWorkspaceView('app');
    setAiChatInput((now) => (now.trim() && !now.includes(text) ? `${now.trimEnd()}\n${text}` : text));
    if (window.matchMedia(PHONE_QUERY).matches) setMobilePane('chat');
    setTimeout(() => {
      const box = document.querySelector<HTMLTextAreaElement>('.lm-composer textarea');
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    }, 50);
    toast('Added to your message', { description: 'Check it, then click Send when you’re ready.' });
  }, [setWorkspaceView]);
  useEffect(() => {
    if (pendingSendRef.current && aiChatInput === pendingSendRef.current) {
      pendingSendRef.current = null;
      sendChatMessage();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiChatInput]);

  // ---------- What the preview reports about itself: parts that are missing, or a mistake in the code ----------
  const [previewIssue, setPreviewIssue] = useState<{ kind: 'missing' | 'error'; detail: string; parts?: string[] } | null>(null);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const d = e.data;
      if (!d || d.source !== 'ai-studio' || !iframeRef.current || e.source !== iframeRef.current.contentWindow) return;
      if (d.type === 'preview-status') {
        // Every fresh load of the page reports here first, so an earlier problem is cleared
        const parts: string[] = Array.isArray(d.missing) ? d.missing.filter((m: unknown) => typeof m === 'string').slice(0, 12) : [];
        setPreviewIssue(parts.length ? { kind: 'missing', parts, detail: parts.join(', ') } : null);
      } else if (d.type === 'build-error' && typeof d.message === 'string') {
        setPreviewIssue({ kind: 'error', detail: d.message.slice(0, 3000) });
      } else if (d.type === 'runtime-error' && typeof d.message === 'string') {
        setPreviewIssue((now) => (now?.kind === 'error' ? now : { kind: 'error', detail: d.message.slice(0, 1500) }));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  /** The request that fixes what the preview reported; goes into the message box for the person to send */
  /** The preview bar's Fix error: sends the fix at once */
  const askToFixPreview = () => {
    if (!previewIssue) return;
    addChatMessage('Fixing the error in your website…', 'system');
    fixNow(previewFixPrompt(previewIssue), false);
  };

  // ---------- Chat extras: queue, Visual edits, Site published, questions, Connect (components/lovable/ChatExtras.tsx) ----------
  const busyNow = generationProgress.isGenerating || sendWhenOpen || (!!codeApplicationState.stage && codeApplicationState.stage !== 'complete');
  const [queue, setQueue] = useState<QueuedPrompt[]>([]);
  const [flushing, setFlushing] = useState(false);
  const draftRef = useRef<{ text: string; images: PromptImage[] } | null>(null);
  const queueMessage = (text = aiChatInput, images = chatImages) => {
    const clean = text.trim();
    if (!clean) return;
    const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now() + Math.random());
    setQueue((q) => [...q, { id, text: clean, images }]);
    if (text === aiChatInput) {
      setAiChatInput('');
      setChatImages([]);
    }
  };
  /** Puts a queued message in the box and sends it; what was being typed comes back afterwards */
  const sendQueued = (item: QueuedPrompt) => {
    setQueue((q) => q.filter((x) => x.id !== item.id));
    if (aiChatInput.trim() || chatImages.length) draftRef.current = { text: aiChatInput, images: chatImages };
    setFlushing(true);
    pendingSendRef.current = item.text;
    setChatImages(item.images);
    setAiChatInput(item.text);
  };
  // Messages kept for later wait in their list: each one goes out only when the person clicks its Send button
  useEffect(() => {
    if (!flushing) return;
    if (busyNow) {
      setFlushing(false);
      return;
    }
    // A message that couldn't go out (for example AI is paused) stops the queue instead of looping
    const t = setTimeout(() => setFlushing(false), 12_000);
    return () => clearTimeout(t);
  }, [flushing, busyNow]);
  // Give back what was being typed once the queued message has left the box
  useEffect(() => {
    if (draftRef.current && !pendingSendRef.current && aiChatInput === '' && busyNow) {
      const d = draftRef.current;
      draftRef.current = null;
      setAiChatInput(d.text);
      setChatImages(d.images);
    }
  }, [aiChatInput, busyNow]);
  const editQueued = (id: string) => {
    const item = queue.find((x) => x.id === id);
    if (!item) return;
    setQueue((q) => q.filter((x) => x.id !== id));
    setAiChatInput((now) => (now.trim() ? `${now.trimEnd()}\n${item.text}` : item.text));
    if (item.images.length) setChatImages((now) => [...now, ...item.images].slice(0, 4));
  };
  // ---------- Fixing errors: by itself for mistakes in the website, or on one click of Fix error ----------
  /** Sends a fix request now, without Send: the one kind of prompt that goes out by itself */
  const fixNow = (text: string, auto: boolean) => {
    if (busyNow) return;
    // One click is one try: only a new prompt from the person starts automatic fixes again
    if (!auto) {
      autoFixCountRef.current = MAX_AUTO_FIX_RETRIES;
      capNoticeRef.current = null;
    }
    fixNextRef.current = true;
    autoFixWaitRef.current = 'sent';
    sendQueued({ id: `fix-${Date.now()}`, text, images: [] });
  };
  // 'sent': a fix went out; 'checking': its build ended, waiting for the preview to say whether it works
  const autoFixWaitRef = useRef<null | 'sent' | 'checking'>(null);
  const capNoticeRef = useRef<string | null>(null);
  const previewIssueRef = useRef(previewIssue);
  previewIssueRef.current = previewIssue;
  // A new build: what the preview said before no longer counts; it reports again once it reloads
  useEffect(() => {
    if (busyNow) setPreviewIssue(null);
  }, [busyNow]);
  // A mistake in the website that stays for a few seconds while nothing is building: fix it
  useEffect(() => {
    if (!previewIssue || busyNow || opening || flushing) return;
    const t = setTimeout(() => {
      // The internet, not the code: the AI can't fix it, and trying only spends tokens
      if (isConnectionError(previewIssue.detail)) {
        autoFixWaitRef.current = null;
        if (capNoticeRef.current === previewIssue.detail) return;
        capNoticeRef.current = previewIssue.detail;
        addChatMessage('The preview could not load everything it needs from the internet. Check your connection, then refresh the preview.', 'system');
        return;
      }
      if (autoFixCountRef.current >= MAX_AUTO_FIX_RETRIES) {
        if (capNoticeRef.current === previewIssue.detail) return;
        capNoticeRef.current = previewIssue.detail;
        autoFixWaitRef.current = null;
        addChatMessage(
          promptedRef.current
            ? `Your website still has an error: ${shortError(previewIssue.detail)}. I stopped fixing it automatically to save your tokens. Click Fix error above the preview to try once more, or tell me what you see.`
            : `This website has an error: ${shortError(previewIssue.detail)}. Click Fix error above the preview and I’ll fix it.`,
          'system'
        );
        return;
      }
      autoFixCountRef.current += 1;
      capNoticeRef.current = null;
      const what = previewIssue.kind === 'missing' ? 'some parts of the page are missing' : shortError(previewIssue.detail);
      addChatMessage(`I found an error in your website: ${what}. Fixing it now…`, 'system');
      fixNow(previewFixPrompt(previewIssue), true);
    }, 3000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewIssue, busyNow, opening, flushing]);
  // A fix's build ended: if the preview stays clean, say so
  useEffect(() => {
    if (busyNow) {
      if (autoFixWaitRef.current === 'sent') autoFixWaitRef.current = 'checking';
      return;
    }
    if (autoFixWaitRef.current !== 'checking') return;
    const t = setTimeout(() => {
      if (autoFixWaitRef.current !== 'checking') return;
      autoFixWaitRef.current = null;
      if (!previewIssueRef.current) addChatMessage('Fixed. Your website works again.', 'system');
    }, 10_000);
    return () => clearTimeout(t);
  }, [busyNow]);
  /** The last prompt the person sent before message number idx, sent again */
  const retryBefore = (idx: number) => {
    const prev = [...chatMessages.slice(0, idx)].reverse().find((m) => m.type === 'user');
    if (prev) retryPrompt(prev);
  };

  /** A suggestion or answer: into the message box, sent when the person clicks Send */
  const sendOrQueue = (text: string) => askNow(text);

  // Visual edits: the chat's button and the preview's Select tool
  const [visualOn, setVisualOn] = useState(false);
  const [visualPicked, setVisualPicked] = useState<string[]>([]);

  // The website went live: a Site published card in the chat
  useEffect(() => {
    const onLive = (e: Event) => {
      const d = (e as CustomEvent<{ url?: string; sandboxId?: string | null }>).detail;
      if (!d?.url) return;
      setChatMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last?.metadata?.published === d.url) return prev;
        return [...prev, { content: `Site published at ${d.url}`, type: 'system', timestamp: new Date(), metadata: { published: d.url } }];
      });
    };
    window.addEventListener('ai-studio:published', onLive);
    return () => window.removeEventListener('ai-studio:published', onLive);
  }, []);

  /** A reply's Undo: back to the version before that change */
  const versionBefore = (msg: ChatMessage) => {
    if (!msg.metadata?.appliedFiles?.length) return null;
    const at = msg.timestamp.getTime();
    const idx = versions.findIndex((v) => v.at >= at);
    return idx > 0 ? versions[idx - 1] : null;
  };
  const connectService = (c: ChatConnect) => {
    setMobilePane('chat');
    if (c.service === 'cloud' || c.service === 'supabase') openMore('overview');
    else openMore('connectors', `connect:${c.service}`);
  };
  const isConnected = (c: ChatConnect) =>
    c.service === 'cloud' || c.service === 'supabase' ? !!backendId : siteConnectors.some((x: { connector: string }) => x.connector === c.service);
  const answerQuestion = (idx: number, answer: string) => {
    setChatMessages((prev) => prev.map((m, i) => (i === idx ? { ...m, metadata: { ...m.metadata, answered: answer } } : m)));
    sendOrQueue(answer);
  };
  const lastUserIdx = chatMessages.map((m) => m.type).lastIndexOf('user');
  const lastAiIdx = chatMessages.map((m) => m.type).lastIndexOf('ai');
  const nextSteps = !busyNow && lastAiIdx > lastUserIdx ? chatMessages[lastAiIdx]?.metadata?.suggestions ?? [] : [];
  const mediaLibrary = chatMessages.flatMap((m) => (m.type === 'user' ? m.metadata?.images ?? [] : []));

  /** A text change from the edit toolbar, written straight into the one file that has that text */
  const writeTextEdit = useCallback(
    async (before: string, after: string) => {
      if (!before || before === after || !sandboxData) return false;
      await saveBaseline();
      // The app's files as they are now in the preview, not the list from the last refresh
      let files = sandboxFiles;
      try {
        const res = await fetch('/api/get-sandbox-files');
        const data = res.ok ? await res.json() : null;
        if (data?.success && data.files) files = data.files;
      } catch {
        // keep the last list
      }
      const hits = Object.entries(files).filter(
        ([p, c]) => /\.(jsx|tsx|js|ts|html)$/.test(p) && !/node_modules|vite\.config/.test(p) && typeof c === 'string' && c.split(before).length === 2
      );
      if (hits.length !== 1) return false;
      const [path, content] = hits[0];
      // Characters JSX would read as code are left to the AI
      if (/[{}<>]/.test(after)) return false;
      versionLabelRef.current = `Text: "${after.slice(0, 60)}"`;
      await applyGeneratedCode(`<file path="${path.replace(/^\.?\//, '')}">${content.replace(before, after)}</file>`, true);
      await fetchSandboxFiles();
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sandboxFiles, sandboxData]
  );

  // Version history for this session: a copy of the app's files after each change, to go back to
  const [versions, setVersions] = useState<{ at: number; label: string; files: Record<string, string> }[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  // What the next change is called: the request being built, a text change, or a restore. The empty
  // starter app before the first build isn't a version.
  const versionLabelRef = useRef<string | null>(null);
  useEffect(() => {
    if (generationProgress.isGenerating) {
      void saveBaseline();
      versionLabelRef.current = [...chatMessages].reverse().find((m) => m.type === 'user')?.content || 'Change';
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generationProgress.isGenerating]);
  // An edit that only changes existing files doesn't refresh the file list by itself
  useEffect(() => {
    if (!versionLabelRef.current || generationProgress.isGenerating) return;
    if (codeApplicationState.stage && codeApplicationState.stage !== 'complete') return;
    const t = setTimeout(() => void fetchSandboxFiles(), 1200);
    return () => clearTimeout(t);
  }, [codeApplicationState.stage, generationProgress.isGenerating]);
  // Before the first change to a saved project, its files as they are now are the version to go back to
  const baselineRef = useRef(false);
  const saveBaseline = async () => {
    if (baselineRef.current || !projectId) return;
    baselineRef.current = true;
    try {
      const res = await fetch('/api/get-sandbox-files');
      const data = res.ok ? await res.json() : null;
      const files = data?.success ? (data.files as Record<string, string>) : null;
      if (files && Object.keys(files).length) {
        const at = Date.now() - 1;
        setVersions((list) => [{ at, label: 'Before your changes', files }, ...list]);
      }
    } catch {
      // no starting point this time
    }
  };
  useEffect(() => {
    const label = versionLabelRef.current;
    if (generationProgress.isGenerating || !label || !Object.keys(sandboxFiles).length) return;
    versionLabelRef.current = null;
    setVersions((list) => {
      const last = list[list.length - 1];
      if (last && JSON.stringify(last.files) === JSON.stringify(sandboxFiles)) return list;
      return [...list, { at: Date.now(), label: label.slice(0, 80), files: sandboxFiles }].slice(-30);
    });
  }, [sandboxFiles, generationProgress.isGenerating]);
  const restoreVersion = async (files: Record<string, string>) => {
    setHistoryOpen(false);
    const code = Object.entries(files)
      .filter(([p, c]) => typeof c === 'string' && /^(src\/|index\.html$|public\/.*\.(svg|txt|json)$)/.test(p.replace(/^\.?\//, '')))
      .map(([p, c]) => `<file path="${p.replace(/^\.?\//, '')}">${c}</file>`)
      .join('\n\n');
    if (!code) return;
    versionLabelRef.current = 'Went back to an earlier version';
    await applyGeneratedCode(code, true);
    await fetchSandboxFiles();
    addChatMessage('Went back to an earlier version.', 'system');
  };

  // ---------- The buttons under each prompt the person sent: Copy, Edit, Retry, Rewind ----------
  /** Edit: the prompt (and its pictures) back in the message box; sent only when the person clicks Send */
  const editPrompt = (msg: ChatMessage) => {
    setWorkspaceView('app');
    setAiChatInput((now) => (now.trim() && !now.includes(msg.content) ? `${now.trimEnd()}\n${msg.content}` : msg.content));
    const imgs = msg.metadata?.images ?? [];
    if (imgs.length) setChatImages((now) => [...now, ...imgs.filter((i) => !now.includes(i))].slice(0, 4));
    if (window.matchMedia(PHONE_QUERY).matches) setMobilePane('chat');
    setTimeout(() => {
      const box = document.querySelector<HTMLTextAreaElement>('.lm-composer textarea');
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    }, 50);
    toast('Prompt is in the message box', { description: 'Change it, then click Send when you’re ready.' });
  };
  /** Retry: the same prompt sent again, on this click */
  const retryPrompt = (msg: ChatMessage) => {
    if (busyNow) return;
    sendQueued({ id: `retry-${msg.timestamp.getTime()}`, text: msg.content, images: msg.metadata?.images ?? [] });
  };
  /** The version from just before this prompt, when the app has changed since */
  const versionBeforePrompt = (msg: ChatMessage) => {
    const at = msg.timestamp.getTime();
    const before = [...versions].reverse().find((v) => v.at < at);
    const changedSince = versions.some((v) => v.at >= at);
    return before && changedSince ? before : null;
  };
  /** Rewind: the app as it was before this prompt; later versions stay in Version history */
  const rewindTo = (msg: ChatMessage) => {
    const v = versionBeforePrompt(msg);
    if (!v || busyNow) return;
    if (!window.confirm('Go back to how the app was before this prompt? Later versions stay in Version history, so you can come back.')) return;
    void restoreVersion(v.files);
  };

  const [chatHidden, setChatHidden] = useState(false);
  const { profile: myProfile } = useLumenProfile();
  const myName = myProfile?.full_name || myProfile?.email?.split('@')[0] || '';
  const myInitials = myName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || 'Y';

  const moreApi: MoreApi = {
    go: openMore,
    view: more.view,
    ai: { model: aiModel, change: changeModel },
    close: () => setWorkspaceView('app'),
    ask: (text) => {
      setAiChatInput(text);
      setWorkspaceView('app');
      setMobilePane('chat');
    },
    publish: () => setPublishOpen(true),
    download: downloadZip,
    projectId,
    projectName: projectTitle,
    save: async () => {
      // Without a preview there is nothing newer than the saved project
      const st = savedProjectRef.current;
      if (!sandboxIdRef.current || (st.id && st.openIn !== sandboxIdRef.current)) return st.id;
      return (await saveProjectNow()) ? savedProjectRef.current.id : null;
    },
    reopen: reloadSavedProject,
    building: !initDone || opening || loading || generationProgress.isGenerating,
    finding: !!projectId && !backendId && !lookedUp && (!initDone || opening),
    siteId: projectSite,
    backendId,
    backendBusy,
    enableBackend: () => {
      prepareBackend(true).catch((e) => toast.error((e as Error).message));
    },
    backendRemoved: () => {
      backendRef.current = null;
      setBackendId(null);
    },
    ownSupabase: !!supabaseConn,
    sandbox: {
      id: sandboxData?.sandboxId,
      url: sandboxData?.url,
      status: status.text,
      fileCount: Object.keys(sandboxFiles).length,
      loading: loading || opening,
      create: newPreview,
      refresh: fetchSandboxFiles,
    },
  };

  // The preview, once the app is really in it: before that, publishing or downloading would take the empty starter
  const openPreviewId = opening || openError || previewEnded ? undefined : sandboxData?.sandboxId;

  const refreshPreview = () => {
    if (iframeRef.current && sandboxData?.url) {
      iframeRef.current.src = `${previewSrc(previewPath)}${previewPath.includes('?') ? '&' : '?'}t=${Date.now()}`;
    }
  };
  // The sandbox address plus a page path the person typed, e.g. "/book"
  const previewSrc = (p: string) => {
    const base = (sandboxData?.url || '').replace(/\/+$/, '');
    const clean = p.trim() ? `/${p.trim().replace(/^\/+/, '')}` : '/';
    return `${base}${clean}`;
  };
  const goToPreviewPage = (p: string) => {
    const clean = p.trim() ? `/${p.trim().replace(/^\/+/, '')}` : '/';
    setPreviewPath(clean);
    setPreviewPathDraft(clean);
    if (iframeRef.current && sandboxData?.url) iframeRef.current.src = previewSrc(clean);
  };

  // Reload, the page address and the preview size. In the header on wider screens, above the preview on phones.
  const DEVICES = [
    ['desktop', 'Desktop', Monitor],
    ['tablet', 'Tablet', Tablet],
    ['mobile', 'Mobile', Smartphone],
  ] as const;
  const deviceIndex = Math.max(0, DEVICES.findIndex(([id]) => id === previewDevice));
  const [, deviceLabel, DeviceIcon] = DEVICES[deviceIndex];
  const nextDevice = DEVICES[(deviceIndex + 1) % DEVICES.length];
  const previewBar =
    activeTab === 'generation' ? (
      <div className="flex-1 min-w-0 max-w-[460px] h-32 px-12 flex items-center justify-center rounded-10 border border-[var(--lm-line)] text-[12px] text-[var(--lm-ink-3)] truncate">
        {(() => {
          // Whole project: sandbox files plus anything the AI just wrote
          const norm = (p: string) => p.replace(/^\.?\//, '');
          const n = new Set([...Object.keys(sandboxFiles).map(norm), ...generationProgress.files.map((f) => norm(f.path))]).size;
          return `${n} file${n === 1 ? '' : 's'}${generationProgress.isGenerating ? ' · writing…' : ''}`;
        })()}
      </div>
    ) : (
      <form
        className="flex-1 min-w-0 max-w-[460px] h-32 flex items-center gap-2 rounded-10 border border-[var(--lm-line)] bg-[var(--lm-surface)] pl-4 pr-2 text-[12px] focus-within:border-[var(--lm-line-2)]"
        onSubmit={(e) => {
          e.preventDefault();
          goToPreviewPage(previewPathDraft);
        }}
      >
        {/* Preview size: one button that steps through desktop, tablet and phone */}
        <button
          type="button"
          className="w-26 h-26 shrink-0 rounded-6 flex items-center justify-center text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)] hover:text-[var(--lm-ink)] md-max:!hidden"
          onClick={() => setPreviewDevice(nextDevice[0])}
          title={`${deviceLabel} size. Click for ${nextDevice[1].toLowerCase()} size.`}
          aria-label={`Preview size: ${deviceLabel}. Switch to ${nextDevice[1]}`}
        >
          <DeviceIcon className="w-14 h-14" />
        </button>
        {sandboxData?.url && !opening ? (
          <input
            className="flex-1 min-w-0 ml-4 bg-transparent outline-none font-mono text-[var(--lm-ink)]"
            value={previewPathDraft}
            onChange={(e) => setPreviewPathDraft(e.target.value)}
            onBlur={() => setPreviewPathDraft(previewPath)}
            placeholder="/"
            spellCheck={false}
            aria-label="Page to show in the preview, for example /book. Press Enter to go."
          />
        ) : (
          <span className="flex-1 min-w-0 ml-4 truncate text-[var(--lm-ink-3)]">{opening ? 'Opening your project…' : loading ? 'Starting…' : 'No preview yet'}</span>
        )}
        {sandboxData?.url && (
          <a
            className="w-26 h-26 shrink-0 rounded-6 flex items-center justify-center text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)] hover:text-[var(--lm-ink)]"
            href={previewSrc(previewPath)}
            target="_blank"
            rel="noopener noreferrer"
            title="Open in new tab"
            aria-label="Open preview in a new tab"
          >
            <ExternalLink className="w-13 h-13" />
          </a>
        )}
        <button
          type="button"
          className="w-26 h-26 shrink-0 rounded-6 flex items-center justify-center text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)] hover:text-[var(--lm-ink)] disabled:opacity-40"
          onClick={refreshPreview}
          disabled={!sandboxData?.url}
          title="Reload preview"
          aria-label="Reload preview"
        >
          <RefreshCw className="w-13 h-13" />
        </button>
      </form>
    );

  return (
    <div className="lm-app font-sans h-screen flex flex-col">
      {/* Top bar */}
      <header className="relative z-40 min-h-56 shrink-0 flex items-center bg-[var(--lm-bg)] sm-max:flex-wrap sm-max:gap-y-8 sm-max:py-8">
        <div className="flex items-center gap-6 min-w-0 shrink-0 px-12 sm-max:px-8 md:w-[300px] lg:w-[360px] xl:w-[420px]">
          <Link href="/" className="lm-btn lm-btn-ghost lm-icon-btn shrink-0" title="Back to home" aria-label="Back to home">
            <ArrowLeft className="w-16 h-16" />
          </Link>
          <span
            className="hidden md:flex w-26 h-26 shrink-0 rounded-full bg-[#2f9e6e] text-white text-[10px] font-bold items-center justify-center"
            aria-hidden
            title={myName}
          >
            {myInitials}
          </span>
          <div className="min-w-0 hidden md:block">
            <ProjectMenu
              title={projectTitle}
              saveState={projectSave.state}
              saveError={projectSave.state === 'error' ? projectSave.error : undefined}
              starting={opening || (loading && !sandboxData)}
              canRename={!!projectId}
              onRename={async (name) => {
                if (!projectId) return;
                try {
                  await renameProject(projectId, name);
                  setProjectName(name);
                  notifyProjectsChanged();
                  toast.success('Project renamed');
                } catch (e) {
                  toast.error((e as Error).message || 'Could not rename the project');
                  throw e;
                }
              }}
              onNewProject={startNewProject}
              onDownload={downloadZip}
              canDownload={!!openPreviewId}
              previewUrl={openPreviewId ? sandboxData?.url : undefined}
              onReapply={reapplyLastGeneration}
              canReapply={!!conversationContext.lastGeneratedCode && !!sandboxData}
            />
          </div>
          <div className="ml-auto hidden md:flex items-center gap-2 shrink-0">
            {/* Version history: this session's earlier versions, to go back to */}
            <div className="relative">
              <button
                className="lm-btn lm-btn-ghost lm-icon-btn"
                onClick={() => setHistoryOpen((o) => !o)}
                aria-expanded={historyOpen}
                title="Version history"
                aria-label="Version history"
              >
                <History className="w-16 h-16" />
              </button>
              {historyOpen && (
                <div role="dialog" aria-label="Version history" className="lm-menu absolute left-0 top-full mt-6 z-50 w-[300px] max-h-[60vh] overflow-y-auto lm-pop-in">
                  <div className="px-10 pt-6 text-[12px] font-semibold text-[var(--lm-ink-2)]">Version history</div>
                  <p className="px-10 pt-2 pb-8 text-[12px] leading-[17px] text-[var(--lm-ink-3)]">Go back to how your app was before a change. Restoring never loses the newer versions.</p>
                  <LearnButton guide="history" className="ml-10 mb-8" />
                  {versions.length === 0 ? (
                    <p className="px-10 pb-8 text-[12px] leading-[17px] text-[var(--lm-ink-3)]">No versions yet. Each change you ask for in the chat is kept here as one.</p>
                  ) : (
                    [...versions].reverse().map((v, i) => (
                      <div key={v.at} className="flex items-center gap-8 px-10 py-6 rounded-8 hover:bg-[var(--lm-chip)]">
                        <div className="flex-1 min-w-0">
                          <div className="text-[13px] truncate">{v.label}</div>
                          <div className="text-[11px] text-[var(--lm-ink-3)]">
                            {new Date(v.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            {i === 0 ? ' · Current' : ''}
                          </div>
                        </div>
                        {i > 0 && (
                          <button
                            className="lm-btn lm-btn-outline !h-26 !px-8 !text-[12px]"
                            disabled={generationProgress.isGenerating}
                            onClick={() => restoreVersion(v.files)}
                          >
                            <RotateCcw className="w-12 h-12" /> Restore
                          </button>
                        )}
                      </div>
                    ))
                  )}
                  <p className="px-10 pt-4 pb-6 text-[11px] text-[var(--lm-ink-3)]">Versions from this visit to the builder.</p>
                </div>
              )}
            </div>
            <button
              className="lm-btn lm-btn-ghost lm-icon-btn"
              onClick={() => setChatHidden((h) => !h)}
              aria-pressed={chatHidden}
              title={chatHidden ? 'Show chat' : 'Hide chat'}
              aria-label={chatHidden ? 'Show chat' : 'Hide chat'}
            >
              <PanelLeft className="w-16 h-16" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-w-0 flex items-center gap-8 pr-12 sm-max:contents">
        <div className="lm-seg lm-seg-vibe lm-tabs-row shrink-0 sm-max:!px-8" role="group" aria-label="Workspace view">
          {/* Phones only: the chat is its own full-screen view */}
          <button
            className="md:!hidden"
            data-active={workspaceView === 'app' && showingChatOnPhone}
            aria-pressed={workspaceView === 'app' && showingChatOnPhone}
            onClick={() => {
              setWorkspaceView('app');
              setMobilePane('chat');
            }}
            title="Chat"
            aria-label="Chat"
          >
            <MessageSquare className="w-14 h-14" />
          </button>
          <button
            data-active={workspaceView === 'app' && activeTab === 'preview' && !showingChatOnPhone}
            aria-pressed={workspaceView === 'app' && activeTab === 'preview' && !showingChatOnPhone}
            onClick={() => {
              setWorkspaceView('app');
              setActiveTab('preview');
              setMobilePane('app');
            }}
            title="Preview"
            aria-label="Preview"
          >
            <Globe className="w-14 h-14" /> {workspaceView === 'app' && activeTab === 'preview' && !showingChatOnPhone && <span className="hidden lg:inline">Preview</span>}
          </button>
          <button
            data-active={workspaceView === 'app' && activeTab === 'generation' && !showingChatOnPhone}
            aria-pressed={workspaceView === 'app' && activeTab === 'generation' && !showingChatOnPhone}
            onClick={() => {
              setWorkspaceView('app');
              setActiveTab('generation');
              setMobilePane('app');
            }}
            title="Code"
            aria-label="Code"
          >
            <Code2 className="w-14 h-14" /> {workspaceView === 'app' && activeTab === 'generation' && !showingChatOnPhone && <span className="hidden lg:inline">Code</span>}
          </button>
          <button
            data-active={workspaceView === 'more'}
            aria-pressed={workspaceView === 'more'}
            onClick={() => setWorkspaceView('more')}
            title="More: visitors, data, payments, connected apps, SEO, Git, chat and AI"
            aria-label={unreadChats ? `More, ${unreadChats} chats waiting` : 'More'}
          >
            <Box className="w-14 h-14" /> {workspaceView === 'more' && <span className="hidden lg:inline">More</span>}
            {unreadChats > 0 && (
              <span className="min-w-16 h-16 px-4 rounded-full bg-[var(--brand-main)] text-white text-[10px] leading-[16px] font-semibold text-center" aria-hidden>
                {unreadChats > 99 ? '99+' : unreadChats}
              </span>
            )}
          </button>
        </div>

        <div className="flex-1 min-w-0 hidden md:flex items-center justify-center gap-8">{workspaceView === 'app' && previewBar}</div>

        <div className="flex items-center justify-end gap-6 shrink-0 sm-max:ml-auto sm-max:pr-8">
          {/* Phones: the project menu's most-used action stays reachable */}
          <button className="lm-btn lm-btn-ghost lm-icon-btn md:!hidden" onClick={startNewProject} title="New project" aria-label="New project">
            <Plus className="w-16 h-16" />
          </button>
          <LearnButton guide="builder" icon />
          <PublishPopover
            sandboxId={openPreviewId}
            previewUrl={sandboxData?.url}
            disabled={opening || (!sandboxData && !cloudSite)}
            backendId={backendId}
            defaultName={projectTitle}
            onOpenFull={(tab) => {
              setPublishTab(tab);
              setPublishOpen(true);
            }}
            onOpenSeo={() => openMore('seo')}
            onOpenAnalytics={() => openMore('analytics')}
            onAsk={moreApi.ask}
          />
        </div>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        {/* Chat panel */}
        <aside
          aria-label={`Chat with ${brand.shortName}`}
          className={`w-[300px] lg:w-[360px] xl:w-[420px] shrink-0 flex-col bg-[var(--lm-bg)] ${workspaceView === 'app' ? 'flex' : 'hidden lg:flex'} ${chatHidden ? 'md:!hidden' : ''} ${
            mobilePane === 'chat' ? 'md-max:w-full md-max:shrink' : 'md-max:!hidden'
          }`}
        >
          {/* Clone-a-site form (original sidebar flow), shown until the first submission */}
          {!hasInitialSubmission && (
            <details className="mx-14 mt-14 lm-card !rounded-16 group">
              <summary className="list-none cursor-pointer select-none px-14 py-12 flex items-center justify-between text-[13px] font-medium">
                <span className="flex items-center gap-8">
                  <Globe className="w-14 h-14" /> Clone a website instead
                </span>
                <LmChevronDown className="w-14 h-14 transition-transform group-open:rotate-180" />
              </summary>
              <div className="px-14 pb-14">
                <p className="mb-10 text-[12px] leading-[18px] text-[var(--lm-ink-2)]">Paste the address of a site you own or may use. {brand.shortName} reads it and builds a new version you can change here.</p>
                <LearnButton guide="clone" className="mb-12" />
                <SidebarInput
                  onSubmit={(url, style, model, instructions) => {
                    setHasInitialSubmission(true);
                    sessionStorage.setItem('targetUrl', url);
                    sessionStorage.setItem('selectedStyle', style);
                    sessionStorage.setItem('selectedModel', model);
                    if (instructions) {
                      sessionStorage.setItem('additionalInstructions', instructions);
                    }
                    sessionStorage.setItem('autoStart', 'true');
                    setHomeUrlInput(url);
                    setHomeContextInput(instructions || '');
                    startGeneration();
                  }}
                  disabled={loading || generationProgress.isGenerating}
                />
              </div>
            </details>
          )}

          {/* Scraped site summary */}
          {conversationContext.scrapedWebsites.length > 0 && (
            <div className="mx-14 mt-14 flex flex-col gap-10">
              {conversationContext.scrapedWebsites.map((site, idx) => {
                const metadata = site.content?.metadata || {};
                const sourceURL = metadata.sourceURL || site.url;
                let hostname = sourceURL;
                try {
                  hostname = new URL(sourceURL).hostname;
                } catch {}
                const favicon = metadata.favicon || `https://www.google.com/s2/favicons?domain=${hostname}&sz=128`;
                const siteName = metadata.ogSiteName || metadata.title || hostname;
                const screenshot = site.content?.screenshot || sessionStorage.getItem('websiteScreenshot');
                return (
                  <div key={idx} className="lm-card !rounded-16 p-12">
                    <div className="flex items-center justify-between gap-8">
                      <div className="flex items-center gap-10 min-w-0">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={favicon} alt="" className="w-20 h-20 rounded" />
                        <a href={sourceURL} target="_blank" rel="noopener noreferrer" className="text-[13px] font-medium truncate hover:underline" title={sourceURL}>
                          {siteName}
                        </a>
                      </div>
                      {screenshot && (
                        <button className="lm-btn lm-btn-ghost !h-26 !px-8 !text-[12px]" onClick={() => setScreenshotCollapsed(!screenshotCollapsed)}>
                          {screenshotCollapsed ? 'Show' : 'Hide'}
                        </button>
                      )}
                    </div>
                    {screenshot && !screenshotCollapsed && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={screenshot} alt={`${siteName} preview`} className="mt-10 w-full max-h-[160px] object-cover object-top rounded-10 border border-[var(--lm-line)]" />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Messages, or the Visual edits panel while it is on */}
          {visualOn && <VisualEditsPanel picked={visualPicked} onClose={() => setVisualOn(false)} />}
          <div className={`flex-1 overflow-y-auto lm-scroll px-16 py-16 flex flex-col gap-14 ${visualOn ? '!hidden' : ''}`} ref={chatMessagesRef}>
            {chatMessages.map((msg, idx) => {
              const isGenerationComplete =
                msg.content.includes('Successfully recreated') || msg.content.includes('AI recreation generated!') || msg.content.includes('Code generated!');

              if (msg.type === 'user') {
                return (
                  <div key={idx} className="flex flex-col items-end gap-6">
                    {!!msg.metadata?.images?.length && (
                      <div className="flex flex-wrap justify-end gap-6 max-w-[85%]">
                        {msg.metadata.images.map((img, i) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            key={i}
                            src={imageDataUrl(img)}
                            alt={img.name || `Picture ${i + 1}`}
                            className="w-72 h-72 rounded-10 object-cover border border-[var(--lm-line-2)]"
                          />
                        ))}
                      </div>
                    )}
                    {msg.metadata?.autoFix ? (
                      <div className="lm-bubble-user px-12 py-8 text-[13px] inline-flex items-center gap-6" title={msg.content}>
                        <Wrench className="w-13 h-13" /> Fix the error
                      </div>
                    ) : (
                    <div className="lm-bubble-user px-14 py-10 text-[14px] leading-[21px] max-w-[85%] whitespace-pre-wrap">{msg.content}</div>
                    )}
                    {!msg.metadata?.autoFix && <PromptActions
                      text={msg.content}
                      busy={busyNow}
                      onEdit={() => editPrompt(msg)}
                      onRetry={() => retryPrompt(msg)}
                      onRewind={versionBeforePrompt(msg) ? () => rewindTo(msg) : undefined}
                    />}
                  </div>
                );
              }

              if (msg.type === 'command') {
                return (
                  <div key={idx} className="rounded-12 bg-[#1c1c1c] text-[#e8e8e3] px-12 py-8 font-mono text-[12px] flex gap-8">
                    <Terminal className="w-14 h-14 mt-2 shrink-0 opacity-70" />
                    <span className="whitespace-pre-wrap">{msg.content}</span>
                  </div>
                );
              }

              if (msg.type === 'error') {
                return (
                  <div key={idx} className="rounded-14 border border-[var(--lm-danger-line)] bg-[var(--lm-danger-bg)] px-14 py-12 text-[13px] text-[var(--lm-danger-ink)]">
                    <div className="flex items-center gap-6 font-semibold mb-4">
                      <AlertTriangle className="w-14 h-14" /> {planProblem(msg.content) === 'tokens' ? 'Out of tokens' : planProblem(msg.content) ? 'Your plan' : 'Something went wrong'}
                    </div>
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                    {msg.content.startsWith(ANTIGRAVITY_LIMIT) && (
                      <div className="mt-10 flex flex-wrap gap-8">
                        <button
                          type="button"
                          className="lm-btn lm-btn-outline !h-32"
                          onClick={() => {
                            openMore('ai');
                            askToSwitchGoogle();
                          }}
                        >
                          Use a different Google account
                        </button>
                        <button type="button" className="lm-btn lm-btn-ghost !h-32" onClick={() => openMore('ai')}>
                          Choose another AI
                        </button>
                      </div>
                    )}
                    {planProblem(msg.content) && (
                      <div className="mt-10">
                        <button type="button" className="lm-btn lm-btn-outline !h-32" onClick={() => openPlanPopup(planProblem(msg.content)!)}>
                          {planProblem(msg.content) === 'tokens' ? 'Add tokens' : 'See plans'}
                        </button>
                      </div>
                    )}
                    {!msg.content.startsWith(ANTIGRAVITY_LIMIT) && !planProblem(msg.content) && (() => {
                      const kind = errorKind(msg.content);
                      const later = chatMessages.slice(idx + 1).some((m) => m.type === 'user');
                      if (later) return null;
                      return (
                        <div className="mt-10 flex flex-wrap gap-8">
                          {kind === 'reconnect' && (
                            <button type="button" className="lm-btn lm-btn-outline !h-32" onClick={() => openMore('ai')}>
                              Reconnect AI
                            </button>
                          )}
                          {kind === 'limit' && (
                            <button type="button" className="lm-btn lm-btn-outline !h-32" onClick={() => openMore('ai')}>
                              Choose another AI
                            </button>
                          )}
                          {kind !== 'limit' && (
                            <button type="button" className="lm-btn lm-btn-outline !h-32" disabled={busyNow} onClick={() => retryBefore(idx)}>
                              <RotateCcw className="w-13 h-13" /> Retry
                            </button>
                          )}
                          {kind === 'retry' && !isConnectionError(msg.content) && (
                            <button
                              type="button"
                              className="lm-btn lm-btn-accent !h-32"
                              disabled={busyNow}
                              onClick={() => {
                                addChatMessage('Fixing this error…', 'system');
                                fixNow(chatErrorFixPrompt(msg.content), false);
                              }}
                            >
                              <Wrench className="w-13 h-13" /> Fix error
                            </button>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                );
              }

              if (msg.metadata?.published) {
                return (
                  <div key={idx} className="flex gap-10">
                    <div className="mt-2 shrink-0">
                      <LogoMark size={22} />
                    </div>
                    <PublishedCard url={msg.metadata.published} />
                  </div>
                );
              }

              // ai, system, file-update: assistant voice
              const undoTo = msg.type === 'ai' ? versionBefore(msg) : null;
              const prevUser = chatMessages.slice(0, idx).map((m) => m.type).lastIndexOf('user');
              // One row of reply buttons per turn: on the AI's last reply before the person writes again
              const laterReply = chatMessages.slice(idx + 1).find((m) => m.type === 'user' || m.type === 'ai');
              const endsTurn = msg.type === 'ai' && laterReply?.type !== 'ai';
              return (
                <div key={idx} className="flex gap-10">
                  <div className="mt-2 shrink-0">
                    <LogoMark size={22} />
                  </div>
                  <div className="min-w-0 flex-1">
                    {msg.metadata?.work && <WorkSummary log={msg.metadata.work} />}
                    {!msg.metadata?.question && (
                      <div className={`text-[14px] leading-[22px] whitespace-pre-wrap ${msg.type === 'system' ? 'text-[var(--lm-ink-2)]' : 'text-[var(--lm-ink)]'}`}>
                        {msg.content}
                      </div>
                    )}
                    {msg.metadata?.question && (
                      <QuestionCard question={msg.metadata.question} answered={msg.metadata.answered} onAnswer={(a) => answerQuestion(idx, a)} />
                    )}

                    {/* Brand guidelines extracted from a site */}
                    {msg.metadata?.brandingData && (
                      <div className="mt-10 lm-card !rounded-14 p-14">
                        <div className="text-[13px] font-semibold mb-10">Brand guidelines</div>
                        {msg.metadata.brandingData.colors && (
                          <div className="flex flex-wrap gap-10 mb-10">
                            {(['primary', 'accent', 'background', 'textPrimary'] as const).map((k) =>
                              msg.metadata?.brandingData.colors[k] ? (
                                <div key={k} className="flex items-center gap-6">
                                  <span className="w-20 h-20 rounded-6 border border-[var(--lm-line-2)]" style={{ backgroundColor: msg.metadata.brandingData.colors[k] }} />
                                  <span className="text-[12px]">
                                    <span className="font-medium capitalize">{k === 'textPrimary' ? 'Text' : k}</span>{' '}
                                    <span className="font-mono text-[var(--lm-ink-3)]">{msg.metadata.brandingData.colors[k]}</span>
                                  </span>
                                </div>
                              ) : null
                            )}
                          </div>
                        )}
                        {msg.metadata.brandingData.typography?.fontFamilies && (
                          <div className="text-[12px] text-[var(--lm-ink-2)]">
                            Fonts: {[msg.metadata.brandingData.typography.fontFamilies.heading, msg.metadata.brandingData.typography.fontFamilies.primary].filter(Boolean).join(' / ')}
                          </div>
                        )}
                        {msg.metadata.brandingData.personality && (
                          <div className="text-[12px] text-[var(--lm-ink-2)] mt-4 capitalize">
                            {msg.metadata.brandingData.personality.tone} tone, {msg.metadata.brandingData.personality.energy} energy
                          </div>
                        )}
                      </div>
                    )}

                    {/* Files written by this step */}
                    {msg.metadata?.appliedFiles && msg.metadata.appliedFiles.length > 0 && !msg.metadata.work && !work && (
                      <BuildSummary files={msg.metadata.appliedFiles} edit={!!msg.metadata.isEdit} />
                    )}

                    {isGenerationComplete &&
                      generationProgress.files.length > 0 &&
                      idx === chatMessages.length - 1 &&
                      !msg.metadata?.appliedFiles &&
                      !chatMessages.some((m) => m.metadata?.appliedFiles || m.metadata?.work) && (
                        <BuildSummary files={generationProgress.files.map((f) => f.path)} />
                      )}

                    {msg.metadata?.connects?.map((c) => (
                      <ConnectCard key={c.service} connect={c} connected={isConnected(c)} onConnect={() => connectService(c)} />
                    ))}

                    {endsTurn && !msg.metadata?.question && !(busyNow && laterReply === undefined) && (
                      <MessageActions
                        id={`${projectId || 'new'}:${msg.timestamp.getTime()}`}
                        text={msg.content}
                        onUndo={undoTo ? () => void restoreVersion(undoTo.files) : undefined}
                        onRetry={prevUser >= 0 ? () => sendOrQueue(chatMessages[prevUser].content) : undefined}
                        onHistory={versions.length ? () => setHistoryOpen(true) : undefined}
                      />
                    )}
                  </div>
                </div>
              );
            })}

            {codeApplicationState.stage && !work && <CodeApplicationProgress state={codeApplicationState} />}

            {/* Live build progress */}
            {(work || generationProgress.isGenerating) && (() => {
              const peek = generationProgress.streamedCode && (
              <div className="mt-10">
                <button className="text-[12px] text-[var(--lm-ink-3)] hover:text-[var(--lm-ink)] inline-flex items-center gap-4" onClick={() => setShowStream((s) => !s)}>
                  <Code2 className="w-12 h-12" /> {showStream ? 'Hide the code' : 'Peek at the code'}
                </button>
                {showStream && (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-8 rounded-10 bg-[#1c1c1c] overflow-hidden">
                    <SyntaxHighlighter
                      language="jsx"
                      style={vscDarkPlus}
                      customStyle={{ margin: 0, padding: '0.75rem', fontSize: '11px', lineHeight: '1.5', background: 'transparent', maxHeight: '10rem', overflow: 'hidden' }}
                    >
                      {(() => {
                        const lastContent = generationProgress.streamedCode.slice(-1000);
                        const startIndex = lastContent.indexOf('<');
                        return startIndex !== -1 ? lastContent.slice(startIndex) : lastContent;
                      })()}
                    </SyntaxHighlighter>
                  </motion.div>
                )}
              </div>
            );
              return (
              <div className="flex gap-10">
                <div className="mt-2 shrink-0">
                  <LogoMark size={22} />
                </div>
                {work ? (
                  <LiveWork log={work}>{peek}</LiveWork>
                ) : (
                <LiveBuildSteps
                  done={generationProgress.files.map((f) => f.path)}
                  current={generationProgress.currentFile?.path ?? null}
                  isThinking={generationProgress.isThinking}
                  thinkingDuration={generationProgress.thinkingDuration}
                  hasStream={!!generationProgress.streamedCode}
                >
                  {peek}
                </LiveBuildSteps>
                )}
              </div>
              );
            })()}
          </div>

          {/* Composer */}
          <div className="px-14 pb-14 pt-4">
            {(opening || openError || previewEnded) && (
              <div className="mb-8 flex items-center justify-between gap-8 text-[13px] text-[var(--lm-ink-2)]" role="status">
                <span>
                  {opening
                    ? sendWhenOpen
                      ? 'Opening your project. Your message goes out right after.'
                      : 'Opening your project. You can already write your change.'
                    : openError
                      ? 'Your project is not open.'
                      : 'The preview has gone to sleep.'}
                </span>
                {!opening && !openError?.gone && projectId && (
                  <button className="lm-btn lm-btn-outline shrink-0" onClick={() => void openProject(projectId)}>
                    {openError ? 'Try again' : 'Open again'}
                  </button>
                )}
              </div>
            )}
            <QueueList
              items={queue}
              canSendNow={!busyNow && !opening}
              onRemove={(id) => setQueue((q) => q.filter((x) => x.id !== id))}
              onEdit={editQueued}
              onSendNow={(id) => {
                const item = queue.find((x) => x.id === id);
                if (item) sendQueued(item);
              }}
            />
            {!queue.length && !visualOn && <SuggestionChips items={nextSteps} onPick={sendOrQueue} />}
            <PromptComposer
              value={aiChatInput}
              onChange={setAiChatInput}
              onSubmit={sendChatMessage}
              onQueue={() => queueMessage()}
              library={mediaLibrary}
              voice
              visual={{
                on: visualOn,
                disabled: !sandboxData || opening,
                toggle: () => {
                  if (!visualOn) {
                    setWorkspaceView('app');
                    setActiveTab('preview');
                    // On a phone the page is on its own tab: go there to pick things
                    if (window.matchMedia('(max-width: 767px)').matches) setMobilePane('app');
                  }
                  setVisualOn((v) => !v);
                },
              }}
              busy={busyNow}
              placeholder={conversationContext.appliedCode.length > 0 || projectId ? `Ask ${brand.shortName} to change something…` : 'Describe the app you want…'}
              model={aiModel}
              onModelChange={changeModel}
              images={chatImages}
              onImagesChange={setChatImages}
            />
          </div>
        </aside>

        {/* Right: preview / code / more / ai */}
        <main
          className={`flex-1 min-w-0 p-8 bg-[var(--lm-bg)] ${workspaceView === 'app' ? 'pl-0 md-max:pl-8' : 'lg:pl-0'} ${
            workspaceView === 'app' && mobilePane === 'chat' ? 'md-max:!hidden' : ''
          }`}
        >
          <div className="h-full flex flex-col rounded-16 border border-[var(--lm-line)] bg-[var(--lm-surface)] overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            {workspaceView === 'app' && <div className="md:hidden h-44 shrink-0 flex items-center gap-8 px-10 border-b border-[var(--lm-line)] bg-[var(--lm-bg)]">{previewBar}</div>}

            <div className="flex-1 relative overflow-hidden">
              {workspaceView === 'app' && activeTab === 'preview' && (opening || openError || previewEnded) && (
                <OpeningProject
                  name={projectName}
                  picture={projectPicture}
                  step={opening ? openStep ?? 'loading' : null}
                  error={openError?.text}
                  gone={openError?.gone}
                  onOpen={() => projectId && void openProject(projectId)}
                />
              )}
              {workspaceView === 'more' ? (
                <MorePanel page={more.page} api={moreApi} unread={unreadChats} />
              ) : (
                renderMainContent() ?? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center gap-8 bg-[var(--lm-bg)]">
                    <Code2 className="w-28 h-28 text-[var(--lm-ink-3)]" />
                    <div className="text-[15px] font-medium">No code yet</div>
                    <div className="max-w-[320px] text-[13px] leading-[19px] text-[var(--lm-ink-3)]">These are the files behind your app. They appear as {brand.shortName} writes them, so describe what you want in the chat to begin.</div>
                    <LearnButton guide="code" className="mt-6" />
                  </div>
                )
              )}
            </div>
          </div>
        </main>
      </div>
      <PublishDialog
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        sandboxId={openPreviewId}
        defaultName={projectTitle}
        backendId={backendId}
        initialTab={publishTab}
        onOpenSeo={() => {
          setPublishOpen(false);
          openMore('seo');
        }}
      />
    </div>
  );
}


export default function Page() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center min-h-screen">Loading...</div>}>
      <AISandboxPage />
    </Suspense>
  );
}