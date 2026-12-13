'use client';

import { KeyboardEvent, ReactNode, useEffect, useRef } from 'react';
import { ArrowUp, Square } from 'lucide-react';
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
}) {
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

  const canSend = !!value.trim() && !disabled && !busy;

  const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) onSubmit();
    }
  };

  return (
    <div className={`lm-composer ${size === 'hero' ? 'p-14' : 'p-10'}`}>
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKey}
        placeholder={placeholder}
        rows={1}
        disabled={disabled}
        className={`px-6 ${size === 'hero' ? 'text-[16px] leading-[24px] pt-4' : 'text-[14px] leading-[22px] pt-2'} text-[var(--lm-ink)]`}
        style={{ minHeight: minH }}
      />
      <div className="flex items-center justify-between gap-8 mt-6">
        <div className="flex items-center gap-4 min-w-0">
          {leftSlot}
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
