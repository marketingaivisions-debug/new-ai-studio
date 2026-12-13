'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, ExternalLink, Pencil, Plus, RotateCcw } from 'lucide-react';
import { Dialog, TextInput } from '@/components/auth/AuthUI';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/**
 * The project name in the builder header. Opens a menu with the project's actions, so the header
 * itself only shows what people use all the time (tabs, Publish).
 */
export default function ProjectMenu({
  title,
  saveState,
  saveError,
  starting,
  canRename,
  onRename,
  onNewProject,
  onDownload,
  canDownload,
  previewUrl,
  onReapply,
  canReapply,
}: {
  title: string;
  saveState: SaveState;
  saveError?: string;
  starting: boolean;
  canRename: boolean;
  onRename: (name: string) => Promise<void>;
  onNewProject: () => void;
  onDownload: () => void;
  canDownload: boolean;
  previewUrl?: string;
  onReapply: () => void;
  canReapply: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(title);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
      // Arrow keys move between menu items
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
        items[next].focus();
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', key);
    // Focus the first item so the keyboard can go straight on
    requestAnimationFrame(() => ref.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus());
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  // The menu item that opened the rename dialog is gone by the time it closes: hand focus back to the project name
  const wasRenaming = useRef(false);
  useEffect(() => {
    if (wasRenaming.current && !renaming) setTimeout(() => buttonRef.current?.focus(), 30);
    wasRenaming.current = renaming;
  }, [renaming]);

  const status =
    saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : saveState === 'error' ? 'Not saved' : starting ? 'Starting…' : 'Draft';

  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  async function submitRename(e: React.FormEvent) {
    e.preventDefault();
    const clean = name.trim();
    if (!clean || clean === title) {
      setRenaming(false);
      return;
    }
    setBusy(true);
    try {
      await onRename(clean);
      setRenaming(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        ref={buttonRef}
        className="flex items-center gap-6 min-w-0 max-w-full h-36 px-8 -mx-8 rounded-8 hover:bg-[var(--lm-chip)] text-left"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Project: ${title}. ${status}. Open project menu`}
      >
        <span className="min-w-0">
          <span className="block text-[14px] font-semibold leading-[18px] truncate">{title}</span>
          <span
            className={`block text-[12px] leading-[16px] ${saveState === 'error' ? 'text-[var(--lm-danger)]' : 'text-[var(--lm-ink-3)]'}`}
            title={saveState === 'error' ? saveError : undefined}
          >
            {status}
          </span>
        </span>
        <ChevronDown className="w-14 h-14 shrink-0 text-[var(--lm-ink-3)]" />
      </button>

      {open && (
        <div role="menu" aria-label="Project" className="lm-menu absolute left-0 top-full mt-6 z-50 w-[240px] lm-pop-in">
          <button
            role="menuitem"
            className="lm-menu-item"
            disabled={!canRename}
            onClick={run(() => {
              setName(title);
              setRenaming(true);
            })}
          >
            <Pencil /> Rename
          </button>
          <button role="menuitem" className="lm-menu-item" onClick={run(onNewProject)}>
            <Plus /> New project
          </button>
          <div className="lm-menu-sep" role="separator" />
          <button role="menuitem" className="lm-menu-item" disabled={!canDownload} onClick={run(onDownload)}>
            <Download /> Download code (.zip)
          </button>
          <button
            role="menuitem"
            className="lm-menu-item"
            disabled={!previewUrl}
            onClick={run(() => previewUrl && window.open(previewUrl, '_blank', 'noopener,noreferrer'))}
          >
            <ExternalLink /> Open preview in new tab
          </button>
          <button role="menuitem" className="lm-menu-item" disabled={!canReapply} onClick={run(onReapply)}>
            <RotateCcw /> Re-apply last change
          </button>
        </div>
      )}

      <Dialog open={renaming} onClose={busy ? undefined : () => setRenaming(false)} labelledBy="lm-rename-title">
        <form onSubmit={submitRename}>
          <h2 id="lm-rename-title" className="text-[16px] font-semibold">
            Rename project
          </h2>
          <label htmlFor="lm-rename-input" className="block mt-14 mb-6 text-[13px] font-medium text-[var(--lm-ink-2)]">
            Project name
          </label>
          <TextInput id="lm-rename-input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-autofocus />
          <div className="mt-20 flex justify-end gap-8">
            <button type="button" className="lm-btn lm-btn-outline" onClick={() => setRenaming(false)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="lm-btn lm-btn-dark" disabled={busy || !name.trim()}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
