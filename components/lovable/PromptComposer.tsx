'use client';

import { brand } from '@/config/brand';
import { ClipboardEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { ArrowUp, ChevronRight, ImagePlus, Images, Link2, ListPlus, Loader2, MousePointerClick, Paperclip, Plus, Square, Volume2, X } from 'lucide-react';
import { toast } from 'sonner';
import { imageDataUrl, IMAGE_TYPES, MAX_PROMPT_IMAGES, shrinkImage, type PromptImage } from '@/lib/ai/prompt-images';
import ModelPicker from './ModelPicker';
import UsageButton from './UsageLimits';

type Recognition = { start: () => void; stop: () => void; abort: () => void; onresult: ((e: any) => void) | null; onend: (() => void) | null; onerror: ((e: any) => void) | null; lang: string; continuous: boolean; interimResults: boolean };
const speechApi = (): (new () => Recognition) | null =>
  typeof window === 'undefined' ? null : ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null);

const REFERENCE_NOTE = 'Use the attached picture as a design reference.';

export default function PromptComposer({
  value,
  onChange,
  onSubmit,
  placeholder = `Ask ${brand.shortName} to build…`,
  disabled = false,
  busy = false,
  model,
  onModelChange,
  size = 'chat',
  leftSlot,
  autoFocus = false,
  images,
  onImagesChange,
  onQueue,
  library,
  visual,
  voice = false,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  placeholder?: string;
  disabled?: boolean;
  busy?: boolean;
  model?: string;
  onModelChange?: (m: string) => void;
  size?: 'hero' | 'chat';
  leftSlot?: ReactNode;
  autoFocus?: boolean;
  /** Pictures attached to this prompt; give both to show the + menu */
  images?: PromptImage[];
  onImagesChange?: (images: PromptImage[]) => void;
  /** While the AI is working, the button keeps the message for later instead */
  onQueue?: () => void;
  /** Pictures used earlier in this project, offered under Media library */
  library?: PromptImage[];
  /** The Visual edits button */
  visual?: { on: boolean; toggle: () => void; disabled?: boolean };
  /** The voice button: speak the request instead of typing it */
  voice?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const referenceRef = useRef(false);
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState<null | 'main' | 'media'>(null);
  const [linking, setLinking] = useState(false);
  const [link, setLink] = useState('');
  const [listening, setListening] = useState(false);
  const [canSpeak, setCanSpeak] = useState(false);
  const recognitionRef = useRef<Recognition | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const canAttach = !!images && !!onImagesChange;

  useEffect(() => setCanSpeak(voice && !!speechApi()), [voice]);

  const addNote = (note: string) => {
    const now = valueRef.current;
    if (now.includes(note)) return;
    onChange(now.trim() ? `${now.trimEnd()}\n${note}` : note);
  };

  const addFiles = async (files: File[], reference = false) => {
    if (!images || !onImagesChange) return;
    const pictures = files.filter((f) => f.type.startsWith('image/'));
    if (!pictures.length) return;
    const room = MAX_PROMPT_IMAGES - images.length;
    if (room <= 0) return void toast.error(`Attach up to ${MAX_PROMPT_IMAGES} pictures at a time.`);
    if (pictures.length > room) toast.error(`Only the first ${room} fit: up to ${MAX_PROMPT_IMAGES} pictures at a time.`);
    setAdding(true);
    const added: PromptImage[] = [];
    for (const file of pictures.slice(0, room)) {
      try {
        added.push(await shrinkImage(file));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'That picture could not be added.');
      }
    }
    setAdding(false);
    if (added.length) {
      onImagesChange([...images, ...added]);
      if (reference) addNote(REFERENCE_NOTE);
    }
  };

  const reuse = (img: PromptImage) => {
    if (!images || !onImagesChange) return;
    setMenu(null);
    if (images.some((i) => i.data === img.data)) return;
    if (images.length >= MAX_PROMPT_IMAGES) return void toast.error(`Attach up to ${MAX_PROMPT_IMAGES} pictures at a time.`);
    onImagesChange([...images, img]);
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!canAttach) return;
    const files = Array.from(e.clipboardData.files || []).filter((f) => f.type.startsWith('image/'));
    if (files.length) {
      e.preventDefault();
      void addFiles(files);
    }
  };
  const ref = useRef<HTMLTextAreaElement>(null);
  const minH = size === 'hero' ? 72 : 44;
  const maxH = size === 'hero' ? 260 : 200;

  // Auto-grow the textarea with its content
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, minH), maxH)}px`;
  }, [value, minH, maxH]);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  // The + menu closes on a click elsewhere or Escape
  useEffect(() => {
    if (!menu) return;
    const down = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(null);
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    document.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
    };
  }, [menu]);

  // Stop listening when the box goes away
  useEffect(() => () => recognitionRef.current?.abort(), []);

  const toggleVoice = () => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Api = speechApi();
    if (!Api) return;
    const rec = new Api();
    rec.lang = navigator.language || 'en-US';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e) => {
      let said = '';
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) said += e.results[i][0].transcript;
      said = said.trim();
      if (said) {
        const now = valueRef.current;
        onChange(now.trim() ? `${now.trimEnd()} ${said}` : said.charAt(0).toUpperCase() + said.slice(1));
      }
    };
    rec.onerror = (e) => {
      if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') toast.error('Allow the microphone for this site to speak your request.');
      else if (e?.error && e.error !== 'aborted' && e.error !== 'no-speech') toast.error('Voice input stopped. Try again.');
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  const hasText = !!value.trim();
  const queueing = busy && !!onQueue;
  const canSend = hasText && !disabled && !busy && !adding;
  const canQueue = hasText && !disabled && queueing && !adding;

  const go = () => {
    if (listening) recognitionRef.current?.stop();
    if (canSend) onSubmit();
    else if (canQueue) onQueue!();
  };

  // A prompt only ever goes out with a click on the Send button: Enter starts a new line

  const addLink = () => {
    let url = link.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
      new URL(url);
    } catch {
      return void toast.error('That doesn’t look like a web address.');
    }
    addNote(`Reference: ${url}`);
    setLink('');
    setLinking(false);
    ref.current?.focus();
  };

  const pastPictures = (library ?? []).filter((p) => !images?.some((i) => i.data === p.data)).slice(-8).reverse();

  return (
    <div
      className={`lm-composer ${size === 'hero' ? 'p-14' : 'p-10'}`}
      onDragOver={(e) => {
        if (canAttach && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!canAttach || !e.dataTransfer.files.length) return;
        e.preventDefault();
        void addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {canAttach && images!.length > 0 && (
        <div className="flex flex-wrap gap-8 px-6 pb-8">
          {images!.map((img, i) => (
            <div key={i} className="relative w-56 h-56 rounded-10 overflow-hidden border border-[var(--lm-line-2)] bg-[var(--lm-chip)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imageDataUrl(img)} alt={img.name || `Picture ${i + 1}`} className="w-full h-full object-cover" />
              <button
                type="button"
                className="absolute top-2 right-2 w-18 h-18 rounded-full bg-black/70 text-white flex items-center justify-center"
                aria-label={`Remove ${img.name || `picture ${i + 1}`}`}
                onClick={() => onImagesChange!(images!.filter((_, j) => j !== i))}
              >
                <X className="w-11 h-11" />
              </button>
            </div>
          ))}
        </div>
      )}
      {linking && (
        <form
          className="flex items-center gap-6 px-4 pb-8"
          onSubmit={(e) => {
            e.preventDefault();
            addLink();
          }}
        >
          <Link2 className="w-14 h-14 text-[var(--lm-ink-3)] shrink-0" aria-hidden />
          <input
            autoFocus
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setLinking(false);
              }
            }}
            placeholder="Paste a link to a site or design you like"
            aria-label="Link"
            className="flex-1 min-w-0 h-30 bg-transparent text-[13px] text-[var(--lm-ink)] outline-none border-b border-[var(--lm-line)] focus:border-[var(--lm-brand)]"
          />
          <button type="submit" className="lm-btn lm-btn-outline !h-28 !px-10 !text-[12px]" disabled={!link.trim()}>
            Add
          </button>
          <button type="button" className="lm-composer-tool !h-28 !min-w-28 !px-0" onClick={() => setLinking(false)} aria-label="Cancel">
            <X className="w-14 h-14" />
          </button>
        </form>
      )}
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onPaste={handlePaste}
        placeholder={listening ? 'Listening… speak your request' : placeholder}
        rows={1}
        disabled={disabled}
        className={`px-6 ${size === 'hero' ? 'text-[16px] leading-[24px] pt-4' : 'text-[14px] leading-[22px] pt-2'} text-[var(--lm-ink)]`}
        style={{ minHeight: minH }}
      />
      <div className="flex items-center justify-between gap-8 mt-6">
        <div className="flex items-center gap-4 min-w-0">
          {leftSlot}
          {canAttach && (
            <div className="relative" ref={menuRef}>
              <input
                ref={fileRef}
                type="file"
                accept={IMAGE_TYPES.join(',')}
                multiple
                hidden
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  e.target.value = '';
                  void addFiles(files, referenceRef.current);
                }}
              />
              <button
                type="button"
                className="lm-composer-tool"
                onClick={() => setMenu((m) => (m ? null : 'main'))}
                disabled={disabled || adding}
                aria-haspopup="menu"
                aria-expanded={!!menu}
                aria-label="Add pictures and links"
                title="Add pictures and links"
              >
                {adding ? <Loader2 className="w-16 h-16 animate-spin" /> : <Plus className="w-17 h-17" />}
              </button>
              {menu && (
                <div className="absolute bottom-[calc(100%+8px)] left-0 z-40 flex items-end gap-6">
                  <div role="menu" aria-label="Add" className="lm-menu lm-pop-in w-[210px]">
                    <button
                      role="menuitem"
                      type="button"
                      className="lm-menu-item"
                      disabled={images!.length >= MAX_PROMPT_IMAGES}
                      onClick={() => {
                        setMenu(null);
                        referenceRef.current = false;
                        fileRef.current?.click();
                      }}
                    >
                      <Paperclip /> Upload image
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      className={`lm-menu-item ${menu === 'media' ? '!bg-[var(--lm-chip)]' : ''}`}
                      aria-haspopup="menu"
                      aria-expanded={menu === 'media'}
                      onMouseEnter={() => setMenu('media')}
                      onClick={() => setMenu((m) => (m === 'media' ? 'main' : 'media'))}
                    >
                      <Images /> <span className="flex-1">Media library</span> <ChevronRight className="!w-13 !h-13" />
                    </button>
                  </div>
                  {menu === 'media' && (
                    <div role="menu" aria-label="Media library" className="lm-menu lm-pop-in w-[230px]">
                      <button
                        role="menuitem"
                        type="button"
                        className="lm-menu-item"
                        onClick={() => {
                          setMenu(null);
                          setLinking(true);
                        }}
                      >
                        <Link2 /> Insert link
                      </button>
                      <button
                        role="menuitem"
                        type="button"
                        className="lm-menu-item"
                        disabled={images!.length >= MAX_PROMPT_IMAGES}
                        onClick={() => {
                          setMenu(null);
                          referenceRef.current = true;
                          fileRef.current?.click();
                        }}
                      >
                        <ImagePlus /> Add reference image
                      </button>
                      {pastPictures.length > 0 && (
                        <>
                          <div className="lm-menu-sep" />
                          <div className="px-8 pt-2 pb-6 text-[11px] font-medium text-[var(--lm-ink-3)]">Used in this project</div>
                          <div className="grid grid-cols-4 gap-6 px-6 pb-4">
                            {pastPictures.map((p, i) => (
                              <button
                                key={i}
                                type="button"
                                role="menuitem"
                                onClick={() => reuse(p)}
                                className="aspect-square rounded-8 overflow-hidden border-1 border-solid border-[var(--lm-line)] hover:border-[var(--lm-brand)] cursor-pointer"
                                title={`Attach ${p.name || 'this picture'} again`}
                                aria-label={`Attach ${p.name || `picture ${i + 1}`} again`}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={imageDataUrl(p)} alt="" className="w-full h-full object-cover" />
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {model && onModelChange && <ModelPicker value={model} onChange={onModelChange} />}
          {model && <UsageButton model={model} busy={busy} />}
          {visual && (
            <button
              type="button"
              className="lm-composer-tool lm-outlined"
              aria-pressed={visual.on}
              onClick={visual.toggle}
              disabled={visual.disabled}
              aria-label="Visual edits"
              title={visual.on ? 'Close visual edits' : 'Visual edits: click anything on the page to change it'}
            >
              <MousePointerClick className="w-15 h-15" />
            </button>
          )}
          {canSpeak && (
            <button
              type="button"
              className={`lm-composer-tool ${listening ? 'lm-listening' : ''}`}
              onClick={toggleVoice}
              disabled={disabled}
              aria-label={listening ? 'Stop listening' : 'Speak your request'}
              title={listening ? 'Stop listening' : 'Speak your request'}
            >
              <Volume2 className="w-16 h-16" />
            </button>
          )}
        </div>
        <button
          type="button"
          className="lm-btn-send"
          onClick={go}
          disabled={!canSend && !canQueue}
          aria-label={canQueue ? 'Keep for later' : busy ? 'Working' : 'Send'}
          title={canQueue ? `Keep for later: you send it yourself when ${brand.shortName} is done` : busy ? `${brand.shortName} is working… type your next message and keep it for later` : 'Send'}
        >
          {canQueue ? <ListPlus className="w-16 h-16" strokeWidth={2.25} /> : busy ? <Square className="w-12 h-12 fill-current" /> : <ArrowUp className="w-16 h-16" strokeWidth={2.5} />}
        </button>
      </div>
    </div>
  );
}
