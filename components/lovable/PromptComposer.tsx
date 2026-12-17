'use client';

import { ClipboardEvent, KeyboardEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { ArrowUp, ImagePlus, Loader2, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { imageDataUrl, IMAGE_TYPES, MAX_PROMPT_IMAGES, shrinkImage, type PromptImage } from '@/lib/ai/prompt-images';
import ModelPicker from './ModelPicker';

export default function PromptComposer({
  value,
  onChange,
  onSubmit,
  placeholder = 'Ask AI Studio to build…',
  disabled = false,
  busy = false,
  model,
  onModelChange,
  size = 'chat',
  leftSlot,
  autoFocus = false,
  images,
  onImagesChange,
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
  /** Pictures attached to this prompt; give both to show the picture button */
  images?: PromptImage[];
  onImagesChange?: (images: PromptImage[]) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const canAttach = !!images && !!onImagesChange;

  const addFiles = async (files: File[]) => {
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
    if (added.length) onImagesChange([...images, ...added]);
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

  const canSend = !!value.trim() && !disabled && !busy && !adding;

  const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) onSubmit();
    }
  };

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
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKey}
        onPaste={handlePaste}
        placeholder={placeholder}
        rows={1}
        disabled={disabled}
        className={`px-6 ${size === 'hero' ? 'text-[16px] leading-[24px] pt-4' : 'text-[14px] leading-[22px] pt-2'} text-[var(--lm-ink)]`}
        style={{ minHeight: minH }}
      />
      <div className="flex items-center justify-between gap-8 mt-6">
        <div className="flex items-center gap-4 min-w-0">
          {leftSlot}
          {canAttach && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept={IMAGE_TYPES.join(',')}
                multiple
                hidden
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  e.target.value = '';
                  void addFiles(files);
                }}
              />
              <button
                type="button"
                className="lm-btn lm-btn-ghost !h-30 !w-30 !px-0 justify-center"
                onClick={() => fileRef.current?.click()}
                disabled={disabled || adding || images!.length >= MAX_PROMPT_IMAGES}
                aria-label="Attach a picture"
                title="Attach a picture: a screenshot, sketch or design (or paste one)"
              >
                {adding ? <Loader2 className="w-15 h-15 animate-spin" /> : <ImagePlus className="w-15 h-15" />}
              </button>
            </>
          )}
          {model && onModelChange && <ModelPicker value={model} onChange={onModelChange} />}
        </div>
        <button
          type="button"
          className="lm-btn-send"
          onClick={onSubmit}
          disabled={!canSend}
          aria-label={busy ? 'Working' : 'Send'}
          title={busy ? 'AI Studio is working…' : 'Send (Enter)'}
        >
          {busy ? <Square className="w-12 h-12 fill-current" /> : <ArrowUp className="w-16 h-16" strokeWidth={2.5} />}
        </button>
      </div>
    </div>
  );
}
