'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, File, FileCode2, Folder, FolderOpen, Loader2, Search } from 'lucide-react';

export interface ExplorerFile {
  path: string;
  /** Changed by the last AI edit */
  edited?: boolean;
}

interface TreeNode {
  name: string;
  path: string;
  children: Map<string, TreeNode>;
  file?: ExplorerFile;
}

const CODE_EXT = /\.(jsx?|tsx?|css|html|json|mjs|cjs)$/i;

function buildTree(files: ExplorerFile[]): TreeNode {
  const root: TreeNode = { name: '', path: '', children: new Map() };
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join('/');
      let child = node.children.get(part);
      if (!child) {
        child = { name: part, path, children: new Map() };
        node.children.set(part, child);
      }
      if (i === parts.length - 1) child.file = f;
      node = child;
    });
  }
  return root;
}

/** Folders first, then files, each alphabetically (dot-files sort with the rest, like most editors) */
function sorted(node: TreeNode): TreeNode[] {
  return [...node.children.values()].sort((a, b) => {
    const af = a.file && !a.children.size;
    const bf = b.file && !b.children.size;
    if (af !== bf) return af ? 1 : -1;
    return a.name.localeCompare(b.name);
  });
}

interface Props {
  files: ExplorerFile[];
  selected: string | null;
  onSelect: (path: string) => void;
  onDownload?: () => void;
  downloading?: boolean;
}

/** Left column of the Code view: search, folder tree and "Download codebase". */
export default function CodeExplorer({ files, selected, onSelect, onDownload, downloading = false }: Props) {
  const [query, setQuery] = useState('');
  // Folders start open down to src/ and its first level, the rest closed
  const [open, setOpen] = useState<Set<string>>(() => new Set(['src', 'src/components']));

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => (q ? files.filter((f) => f.path.toLowerCase().includes(q)) : files), [files, q]);
  const tree = useMemo(() => buildTree(shown), [shown]);

  const toggle = (path: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    const pad = { paddingLeft: 8 + depth * 14 };
    const isFolder = node.children.size > 0 && !node.file;
    if (isFolder) {
      // While searching every matching folder is shown open
      const expanded = !!q || open.has(node.path);
      return (
        <li key={node.path}>
          <button
            type="button"
            className="w-full flex items-center gap-6 h-28 pr-8 rounded-6 text-[13px] text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)] hover:text-[var(--lm-ink)] transition-colors"
            style={pad}
            onClick={() => toggle(node.path)}
            aria-expanded={expanded}
          >
            {expanded ? <ChevronDown className="w-14 h-14 shrink-0 text-[var(--lm-ink-3)]" /> : <ChevronRight className="w-14 h-14 shrink-0 text-[var(--lm-ink-3)]" />}
            {expanded ? <FolderOpen className="w-14 h-14 shrink-0" /> : <Folder className="w-14 h-14 shrink-0" />}
            <span className="truncate">{node.name}</span>
          </button>
          {expanded && <ul>{sorted(node).map((c) => renderNode(c, depth + 1))}</ul>}
        </li>
      );
    }
    const isSelected = selected === node.path;
    const Icon = CODE_EXT.test(node.name) ? FileCode2 : File;
    return (
      <li key={node.path}>
        <button
          type="button"
          className={`w-full flex items-center gap-6 h-28 pr-8 rounded-6 text-[13px] transition-colors ${
            isSelected ? 'bg-[var(--lm-tab-on)] text-[var(--lm-ink)] font-medium' : 'text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)] hover:text-[var(--lm-ink)]'
          }`}
          style={{ paddingLeft: 8 + depth * 14 + 20 }}
          onClick={() => onSelect(node.path)}
          aria-current={isSelected ? 'true' : undefined}
          title={node.path}
        >
          <Icon className="w-14 h-14 shrink-0 text-[var(--lm-ink-3)]" />
          <span className="truncate">{node.name}</span>
          {node.file?.edited && <span className="ml-auto w-6 h-6 rounded-full bg-[var(--lm-brand)] shrink-0" title="Changed in the last edit" />}
        </button>
      </li>
    );
  };

  return (
    <div className="w-[260px] shrink-0 border-r border-[var(--lm-line)] bg-[var(--lm-surface)] flex flex-col min-h-0">
      <div className="p-10">
        <label className="relative block">
          <span className="sr-only">Search files</span>
          <Search className="w-14 h-14 absolute left-10 top-1/2 -translate-y-1/2 text-[var(--lm-ink-3)]" aria-hidden />
          <input
            className="lm-input !h-34 !pl-30 !text-[13px]"
            type="search"
            placeholder="Search files..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>

      <nav className="flex-1 overflow-y-auto lm-scroll px-6 pb-8" aria-label="Project files">
        {shown.length === 0 ? (
          <p className="px-8 py-12 text-[12px] text-[var(--lm-ink-3)]">{q ? `No files match “${query.trim()}”.` : 'No files yet. They appear here while your app is built.'}</p>
        ) : (
          <ul>{sorted(tree).map((n) => renderNode(n, 0))}</ul>
        )}
      </nav>

      {onDownload && (
        <div className="p-10 border-t border-[var(--lm-line)] flex flex-col gap-8">
          <LearnButton guide="code" className="!w-full justify-center" />
          <button type="button" title="Save all files of your app in one ZIP file" className="lm-btn lm-btn-outline w-full !h-34 !text-[13px]" onClick={onDownload} disabled={downloading || files.length === 0}>
            {downloading ? <Loader2 className="w-14 h-14 animate-spin" /> : <Download className="w-14 h-14" />} Download codebase
          </button>
        </div>
      )}
    </div>
  );
}
