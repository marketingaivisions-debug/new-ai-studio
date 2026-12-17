"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Check, Copy, Globe, Loader2, MessagesSquare, Palette, PenLine, Plug, Plus, Settings, Wand2, X, Zap, type LucideIcon } from "lucide-react";
import { appConfig } from "@/config/app.config";
import { brand } from "@/config/brand";
import Logo from "@/components/lovable/Logo";
import PromptComposer from "@/components/lovable/PromptComposer";
import type { PromptImage } from "@/lib/ai/prompt-images";
import SettingsDialog from "@/components/lovable/SettingsDialog";
import AccountMenu from "@/components/lovable/AccountMenu";
import ProjectsGallery from "@/components/lovable/ProjectsGallery";
import HomeTemplates from "@/components/lovable/HomeTemplates";
import Typewriter from "@/components/lovable/Typewriter";
import { UPDATES, WhatsNewDialog } from "@/components/lovable/WhatsNew";
import { useLumenUser } from "@/lib/auth/browser";
import { useStoredAnthropicKey } from "@/components/lovable/ApiKeySettings";
import { fitModelToAccess, rememberModel, rememberedModel, useAiAccess } from "@/components/lovable/useAiConfig";

interface SearchResult {
  url: string;
  title: string;
  description: string;
  screenshot: string | null;
  markdown: string;
}

type Mode = "build" | "clone";

const STYLES = [
  { id: "1", name: "Glassmorphism" },
  { id: "2", name: "Neumorphism" },
  { id: "3", name: "Brutalism" },
  { id: "4", name: "Minimalist" },
  { id: "5", name: "Dark Mode" },
  { id: "6", name: "Gradient Rich" },
  { id: "7", name: "3D Depth" },
  { id: "8", name: "Retro Wave" },
];

// The headline reads "Turn your idea into …" and types each of these in turn.
// (The ready-made starting points themselves live in HomeTemplates.)
const IDEAS = ["a landing page", "a sales funnel", "a booking site", "an online store", "a SaaS dashboard", "a restaurant site"] as const;

const START_OPTIONS: { id: Mode; label: string; hint: string; icon: LucideIcon }[] = [
  { id: "build", label: "Build from a prompt", hint: "Describe it and AI Studio builds it", icon: Wand2 },
  { id: "clone", label: "Clone a website", hint: "Start from a site that already exists", icon: Copy },
];

const HOW_IT_WORKS: { title: string; text: string; icon: LucideIcon; isNew?: boolean }[] = [
  { title: "Describe it", text: "Say what you want in plain language. AI Studio plans the pages and components.", icon: PenLine },
  { title: "Watch it build", text: "Code streams into a live cloud sandbox and the preview updates as files land.", icon: Zap },
  { title: "Chat to refine", text: "Ask for changes in the chat. Export the code as a zip whenever you like.", icon: MessagesSquare },
  {
    title: "Connect your tools",
    text: "Open Connectors in the builder to link Gmail, Slack, Stripe and more. Secret keys stay on the server.",
    icon: Plug,
    isNew: true,
  },
];

const isURL = (str: string): boolean => /^(https?:\/\/)?([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(\/.*)?$/.test(str.trim());

/** The prompt box on this page, or nothing before the page has drawn. */
const promptBox = () => document.querySelector<HTMLTextAreaElement>(".lm-home .lm-composer textarea");

/** The round button at the left of the prompt box: choose between a prompt and cloning a site. */
function StartMenu({ mode, onMode }: { mode: Mode; onMode: (mode: Mode) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className="lm-icon-btn rounded-full border border-solid border-[var(--lm-line-2)] text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)] hover:text-[var(--lm-ink)] aria-expanded:bg-[var(--lm-chip)] aria-expanded:text-[var(--lm-ink)] transition-colors"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={mode === "clone" ? "Cloning a website. Choose how to start" : "Choose how to start"}
        title="Choose how to start"
      >
        {mode === "clone" ? <Globe className="w-16 h-16" /> : <Plus className="w-18 h-18" />}
      </button>
      {open && (
        <div role="menu" aria-label="How to start" className="lm-card absolute left-0 bottom-[calc(100%+8px)] z-50 w-[272px] max-w-[calc(100vw-56px)] p-6 !rounded-14 lm-pop-in">
          {START_OPTIONS.map(({ id, label, hint, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="menuitemradio"
              aria-checked={mode === id}
              className="w-full flex items-start gap-10 px-10 py-8 rounded-10 text-left hover:bg-[var(--lm-chip)]"
              onClick={() => {
                setOpen(false);
                onMode(id);
              }}
            >
              <Icon className="w-16 h-16 mt-2 shrink-0 text-[var(--lm-ink-2)]" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium text-[var(--lm-ink)]">{label}</span>
                <span className="block text-[12px] text-[var(--lm-ink-3)]">{hint}</span>
              </span>
              {mode === id && <Check className="w-14 h-14 mt-2 shrink-0" aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function HomePage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("build");
  const [input, setInput] = useState("");
  // Pictures attached to the prompt (a screenshot, sketch or design); they go to the builder with it
  const [images, setImages] = useState<PromptImage[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>(appConfig.ai.defaultModel);
  // Lumen: start with the model picked last time, and remember new picks
  useEffect(() => {
    const m = rememberedModel();
    if (m) setSelectedModel(m);
  }, []);
  const pickModel = (m: string) => {
    setSelectedModel(m);
    rememberModel(m);
  };
  // Lumen: customers who must use their own AI plan are switched to it, and a model the admin
  // turned off for this person's role is swapped for the nearest allowed one
  const { access: aiAccess } = useAiAccess();
  useEffect(() => {
    const fitted = fitModelToAccess(aiAccess, selectedModel);
    if (fitted !== selectedModel) setSelectedModel(fitted);
  }, [aiAccess, selectedModel]);
  const [selectedStyle, setSelectedStyle] = useState<string>("4");
  const [brandOnly, setBrandOnly] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const closeWhatsNew = useCallback(() => setWhatsNewOpen(false), []);
  const userKey = useStoredAnthropicKey();
  const user = useLumenUser();

  const go = () => {
    setLeaving(true);
    setTimeout(() => router.push("/generation"), 250);
  };

  // Build from a plain-language prompt (new flow; uses the existing chat → generate API)
  const startFromPrompt = (prompt: string) => {
    sessionStorage.setItem("initialPrompt", prompt);
    sessionStorage.setItem("selectedModel", selectedModel);
    try {
      if (images.length) sessionStorage.setItem("initialImages", JSON.stringify(images));
      else sessionStorage.removeItem("initialImages");
    } catch {
      toast.error("The pictures were too large to bring along. Attach them again in the chat.");
    }
    go();
  };

  // Clone flow — same sessionStorage contract the generation page already understands
  const startClone = (url: string, markdown?: string) => {
    sessionStorage.setItem("targetUrl", url);
    sessionStorage.setItem("selectedModel", selectedModel);
    sessionStorage.setItem("autoStart", "true");
    if (brandOnly) {
      sessionStorage.setItem("brandExtensionMode", "true");
      sessionStorage.setItem("brandExtensionPrompt", instructions);
    } else {
      sessionStorage.setItem("selectedStyle", selectedStyle);
      if (instructions.trim()) sessionStorage.setItem("additionalInstructions", instructions.trim());
      if (markdown) sessionStorage.setItem("siteMarkdown", markdown);
    }
    go();
  };

  const performSearch = async (query: string) => {
    setIsSearching(true);
    setSearchResults([]);
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      });
      if (res.ok) {
        const data = await res.json();
        setSearchResults(data.results || []);
        if (!data.results?.length) toast.message("No sites found. Try a URL instead.");
      } else {
        toast.error("Search needs FIRECRAWL_API_KEY on the server");
      }
    } catch {
      toast.error("Search failed");
    } finally {
      setIsSearching(false);
    }
  };

  // Lumen: cloning and site search need FIRECRAWL_API_KEY on the server; say so up front
  const scrapingReady = async () => {
    try {
      const res = await fetch("/api/ai-config");
      if (!res.ok) return true;
      const data = await res.json();
      if (data?.cloud?.webScraping === false) {
        toast.error("Cloning a website needs a Firecrawl key", {
          description: "Add FIRECRAWL_API_KEY=... to .env.local (free key at firecrawl.dev) and restart AI Studio. Building from a prompt works without it.",
        });
        return false;
      }
    } catch {}
    return true;
  };

  const handleSubmit = async () => {
    const value = input.trim();
    if (!value) return;

    if (mode === "clone" && !(await scrapingReady())) return;

    if (mode === "build") {
      // A bare URL in build mode is almost certainly a clone request
      if (isURL(value)) {
        setMode("clone");
        toast.message("Looks like a URL. Switched to Clone mode.");
        return;
      }
      startFromPrompt(value);
      return;
    }

    if (isURL(value)) {
      if (brandOnly && !instructions.trim()) {
        toast.error("Describe what to build with this brand's style");
        return;
      }
      startClone(value);
    } else {
      performSearch(value);
    }
  };

  const changeMode = (next: Mode) => {
    setMode(next);
    requestAnimationFrame(() => promptBox()?.focus());
  };

  // A template puts its request in the prompt box, ready to edit or send
  const fillFromTemplate = (prompt: string) => {
    setMode("build");
    setInput(prompt);
    requestAnimationFrame(() => {
      const box = promptBox();
      if (!box) return;
      box.focus({ preventScroll: true });
      box.setSelectionRange(box.value.length, box.value.length);
      box.scrollIntoView({ block: "center" });
    });
  };

  return (
    <>
      <div className={`lm-app lm-night lm-home min-h-screen relative overflow-x-clip transition-opacity duration-300 ${leaving ? "opacity-0" : "opacity-100"}`}>
        <div className="lm-sky" aria-hidden />

        {/* Nav */}
        <header className="relative z-30">
          <div className="max-w-[1200px] mx-auto px-20 h-64 flex items-center justify-between">
            <Logo />
            <nav className="flex items-center gap-4">
              <button className="lm-btn lm-btn-ghost" onClick={() => setSettingsOpen(true)}>
                <Settings className="w-14 h-14" />
                <span className="hidden sm:inline">Settings</span>
                {userKey && <span className="lm-dot !w-6 !h-6 bg-[var(--lm-ok)]" title="Using your API key" />}
              </button>
              <AccountMenu />
            </nav>
          </div>
        </header>

        <main className="relative z-10">
          {/* Hero. Sits above the sections after it, so its menus open over them. */}
          <section className="relative z-20 max-w-[820px] mx-auto px-20 pt-44 sm:pt-76 pb-36 text-center">
            <button type="button" className="lm-pill" onClick={() => setWhatsNewOpen(true)} aria-haspopup="dialog">
              <span className="lm-new">New</span>
              <span className="min-w-0">
                <span className="font-medium">{UPDATES[0].title}</span>
                <span className="hidden sm:inline text-[var(--lm-ink-2)]">: {UPDATES[0].pill}</span>
              </span>
              <ArrowRight className="w-14 h-14 text-[var(--lm-ink-2)]" />
            </button>

            {/* Read aloud as the tagline; the typed line on screen keeps changing */}
            <h1 className="lm-hero-title mt-24" aria-label={brand.tagline}>
              <span className="lm-hero-line" aria-hidden>
                Turn your idea into
              </span>
              <span className="lm-hero-line lm-hero-line-typed" aria-hidden>
                <Typewriter phrases={IDEAS} className="lm-hero-typed" />
              </span>
            </h1>

            <div className="mt-32 text-left">
              <PromptComposer
                size="hero"
                value={input}
                onChange={setInput}
                onSubmit={handleSubmit}
                busy={isSearching}
                autoFocus
                model={selectedModel}
                onModelChange={pickModel}
                placeholder={mode === "build" ? "Describe the page or app you want to build…" : "Paste a URL (stripe.com) or search for a site to clone…"}
                leftSlot={<StartMenu mode={mode} onMode={changeMode} />}
                images={mode === "build" ? images : undefined}
                onImagesChange={mode === "build" ? setImages : undefined}
              />

              {/* Clone options */}
              {mode === "clone" && (
                <div className="mt-12 lm-card !rounded-18 p-14">
                  <div className="flex items-center justify-between gap-8 mb-12">
                    <div className="flex items-center gap-8 text-[13px] font-medium">
                      <Globe className="w-14 h-14" /> Clone a website
                    </div>
                    <button className="lm-btn lm-btn-ghost !h-28" onClick={() => changeMode("build")}>
                      <X className="w-14 h-14" /> Back to a prompt
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-8">
                    <button className="lm-chip" data-active={!brandOnly} onClick={() => setBrandOnly(false)}>
                      <Copy className="w-14 h-14" /> Recreate the site
                    </button>
                    <button className="lm-chip" data-active={brandOnly} onClick={() => setBrandOnly(true)}>
                      <Palette className="w-14 h-14" /> Use its brand for something new
                    </button>
                  </div>
                  {!brandOnly && (
                    <div className="mt-12 flex flex-wrap gap-6">
                      {STYLES.map((s) => (
                        <button key={s.id} className="lm-chip !h-28 !text-[12px]" data-active={selectedStyle === s.id} onClick={() => setSelectedStyle(s.id)}>
                          {s.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <input
                    className="lm-input mt-12"
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    placeholder={brandOnly ? "What should AI Studio build with this brand? (required)" : "Extra instructions (optional)"}
                  />
                </div>
              )}
            </div>
          </section>

          {/* Search results (clone mode) */}
          {mode === "clone" && (isSearching || searchResults.length > 0) && (
            <section className="relative z-10 max-w-[1100px] mx-auto px-20 pb-40">
              <div className="lm-shelf p-20">
                <div className="text-[15px] font-semibold mb-14">{isSearching ? "Searching the web…" : "Pick a site to clone"}</div>
                {isSearching ? (
                  <div className="flex items-center gap-8 text-[14px] text-[var(--lm-ink-2)]">
                    <Loader2 className="w-16 h-16 animate-spin" /> Finding matching websites
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-14">
                    {searchResults.map((r) => (
                      <button
                        key={r.url}
                        onClick={() => startClone(r.url, r.markdown)}
                        className="text-left rounded-16 border border-solid border-[var(--lm-line)] bg-[var(--lm-chip)] overflow-hidden hover:border-[var(--lm-line-2)] hover:shadow-md transition-all group"
                      >
                        <div className="aspect-[16/10] bg-[var(--lm-chip)] overflow-hidden">
                          {r.screenshot ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={r.screenshot} alt="" className="w-full h-full object-cover object-top group-hover:scale-[1.02] transition-transform" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[var(--lm-ink-3)]">
                              <Globe className="w-24 h-24" />
                            </div>
                          )}
                        </div>
                        <div className="p-12">
                          <div className="text-[14px] font-medium truncate">{r.title || r.url}</div>
                          <div className="text-[12px] text-[var(--lm-ink-3)] truncate">{r.url}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Saved projects (published or not) and templates. Without sign-in there is nothing to save, so templates only. */}
          <section className="relative z-10 px-12 sm:px-20 pb-40">
            <div className="lm-shelf max-w-[1360px] mx-auto px-16 sm:px-32 py-24 sm:py-28">
              {user !== null ? (
                <ProjectsGallery limit={6} templates={(query) => <HomeTemplates query={query} onUse={fillFromTemplate} />} />
              ) : (
                <>
                  <h2 className="text-[16px] font-semibold">Start from a template</h2>
                  <HomeTemplates onUse={fillFromTemplate} />
                </>
              )}
            </div>
          </section>

          {/* How it works */}
          <section id="lm-how" className="relative z-10 max-w-[1360px] mx-auto px-12 sm:px-20 pb-72 pt-8 scroll-mt-24">
            <h2 className="lm-sr-only">How it works</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-12">
              {HOW_IT_WORKS.map(({ title, text, icon: Icon, isNew }) => (
                <div key={title} className="rounded-20 border border-[var(--lm-line)] bg-[rgba(255,255,255,0.03)] p-20">
                  <div className="flex items-center justify-between gap-8">
                    <span className="w-32 h-32 rounded-10 flex items-center justify-center bg-[var(--lm-chip)] text-[var(--lm-ink)]">
                      <Icon className="w-16 h-16" />
                    </span>
                    {isNew && <span className="lm-new !h-22 !text-[11px]">New</span>}
                  </div>
                  <div className="mt-14 text-[15px] font-semibold">{title}</div>
                  <div className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">{text}</div>
                </div>
              ))}
            </div>
          </section>
        </main>
      </div>

      {/* The settings dialog, in the same dark look as the rest of the app */}
      <div className="lm-app">
        <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        <WhatsNewDialog open={whatsNewOpen} onClose={closeWhatsNew} />
      </div>
    </>
  );
}
