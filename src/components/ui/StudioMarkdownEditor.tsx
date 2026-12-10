import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  CheckSquare,
  Code,
  Columns2,
  Eye,
  FileCode2,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  PenLine,
  Quote,
  Sigma,
  Table2,
} from 'lucide-react';
import {
  getMarkdownStats,
  renderStudioMarkdown,
  toggleMarkdownTaskItem,
  type WikiLinkTarget,
} from '../../lib/markdownMath';
import { useStudioFeedback } from './StudioFeedback';
import { StudioTooltip } from './StudioTooltip';

export type MarkdownEditorMode = 'read' | 'split' | 'write';

interface SlashCommandItem {
  id: string;
  label: string;
  hint: string;
  keywords: string;
  insert: string;
  cursorBack?: number;
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: 'h1',
    label: 'Heading 1',
    hint: 'Top-level section',
    keywords: 'h1 title heading section',
    insert: '# ',
  },
  {
    id: 'h2',
    label: 'Heading 2',
    hint: 'Subsection header',
    keywords: 'h2 heading sub',
    insert: '## ',
  },
  {
    id: 'h3',
    label: 'Heading 3',
    hint: 'Small heading',
    keywords: 'h3 heading small',
    insert: '### ',
  },
  {
    id: 'checklist',
    label: 'Checklist',
    hint: 'Interactive task list',
    keywords: 'todo task check list',
    insert: '- [ ] ',
  },
  {
    id: 'bullet',
    label: 'Bullet List',
    hint: 'Unordered list item',
    keywords: 'ul bullet list',
    insert: '- ',
  },
  {
    id: 'note',
    label: 'Note Callout',
    hint: 'Highlighted context box',
    keywords: 'callout note info box quote',
    insert: '> [!NOTE]\n> ',
  },
  {
    id: 'tip',
    label: 'Tip Callout',
    hint: 'Helpful recommendation',
    keywords: 'callout tip advice green',
    insert: '> [!TIP]\n> ',
  },
  {
    id: 'warning',
    label: 'Warning Callout',
    hint: 'Edge case or caution',
    keywords: 'callout warn caution alert',
    insert: '> [!WARNING]\n> ',
  },
  {
    id: 'java',
    label: 'Java Code Block',
    hint: 'Fenced code snippet',
    keywords: 'code java snippet block',
    insert: '```java\n\n```',
    cursorBack: 4,
  },
  {
    id: 'table',
    label: 'Table',
    hint: '2-column GFM table',
    keywords: 'table grid columns',
    insert: '| Column | Details |\n| --- | --- |\n|  |  |',
    cursorBack: 6,
  },
  {
    id: 'math',
    label: 'Math Formula',
    hint: 'Display LaTeX block',
    keywords: 'math latex equation formula katex',
    insert: '$$\n\n$$',
    cursorBack: 3,
  },
  {
    id: 'divider',
    label: 'Divider',
    hint: 'Horizontal section rule',
    keywords: 'hr line divider separator',
    insert: '\n---\n\n',
  },
];

interface StudioMarkdownEditorProps {
  value: string;
  onChange: (next: string) => void;
  onCommit?: (next: string) => void;
  mode: MarkdownEditorMode;
  onModeChange?: (mode: MarkdownEditorMode) => void;
  wikiTargets: WikiLinkTarget[];
  onOpenArchEntity?: (archId: string) => void;
  onOpenCanvas?: (canvasId: string) => void;
  placeholder?: string;
  emptyHint?: string;
  maxLength?: number;
  compact?: boolean;
  label?: string;
  saveState?: 'saved' | 'dirty' | 'saving';
}

export const StudioMarkdownModeSwitch: React.FC<{
  mode: MarkdownEditorMode;
  onChange: (mode: MarkdownEditorMode) => void;
  compact?: boolean;
}> = ({ mode, onChange, compact = false }) => {
  const items: { id: MarkdownEditorMode; label: string; icon: React.ReactNode }[] = [
    { id: 'read', label: 'Read', icon: <Eye className="w-3 h-3" /> },
    { id: 'split', label: 'Split', icon: <Columns2 className="w-3 h-3" /> },
    { id: 'write', label: 'Write', icon: <PenLine className="w-3 h-3" /> },
  ];

  return (
    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[#F6F6F4] dark:bg-[#0D0F12] border border-[#DFE1DC] dark:border-[#252A34]">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onChange(item.id)}
          className={`inline-flex items-center gap-1 ${
            compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
          } font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
            mode === item.id
              ? 'bg-white dark:bg-[#191D24] text-[#14171C] dark:text-[#ECEFF4] shadow-xs'
              : 'text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
          }`}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
};

export const StudioMarkdownEditor: React.FC<StudioMarkdownEditorProps> = ({
  value,
  onChange,
  onCommit,
  mode,
  onModeChange,
  wikiTargets,
  onOpenArchEntity,
  onOpenCanvas,
  placeholder = 'Write in Markdown — type / for commands, [[ to link classes or canvases, $math$ for LaTeX…',
  emptyHint = 'Empty note — switch to Write or Split to start drafting.',
  maxLength = 25000,
  compact = false,
  label,
  saveState,
}) => {
  const { toast } = useStudioFeedback();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [expanded, setExpanded] = useState(false);

  // Slash command & [[ wiki-link popover state
  const [slashState, setSlashState] = useState<{ start: number; query: string } | null>(null);
  const [wikiState, setWikiState] = useState<{ start: number; query: string } | null>(null);
  const [menuIndex, setMenuIndex] = useState(0);

  // Escape exits expanded full-screen notes overlay (when no inline menu is open)
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !slashState && !wikiState) {
        e.preventDefault();
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded, slashState, wikiState]);

  const renderedHtml = useMemo(
    () => renderStudioMarkdown(value, wikiTargets),
    [value, wikiTargets]
  );
  const stats = useMemo(() => getMarkdownStats(value), [value]);

  const filteredSlash = useMemo(() => {
    if (!slashState) return [];
    const q = slashState.query.trim().toLowerCase();
    if (!q) return SLASH_COMMANDS;
    return SLASH_COMMANDS.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.hint.toLowerCase().includes(q) ||
        c.keywords.includes(q)
    );
  }, [slashState]);

  const filteredWiki = useMemo(() => {
    if (!wikiState) return [];
    const q = wikiState.query.trim().toLowerCase();
    return wikiTargets
      .filter((t) => !q || t.name.toLowerCase().includes(q))
      .slice(0, 8);
  }, [wikiState, wikiTargets]);

  useEffect(() => {
    setMenuIndex(0);
  }, [slashState?.query, wikiState?.query]);

  // Close popovers on mode switch to read
  useEffect(() => {
    if (mode === 'read') {
      setSlashState(null);
      setWikiState(null);
    }
  }, [mode]);

  const updateCaretMenus = useCallback((text: string, caret: number) => {
    const before = text.slice(0, caret);

    // Check [[Entity]] autocomplete first
    const wikiMatch = before.match(/\[\[([^\[\]\n]{0,40})$/);
    if (wikiMatch) {
      setWikiState({ start: caret - wikiMatch[0].length, query: wikiMatch[1] });
      setSlashState(null);
      return;
    }

    // Check /slash command at line start or right after whitespace
    const slashMatch = before.match(/(?:^|\s)\/([a-zA-Z0-9-]{0,18})$/);
    if (slashMatch) {
      const tokenLen = slashMatch[1].length + 1; // "/" + query
      setSlashState({ start: caret - tokenLen, query: slashMatch[1] });
      setWikiState(null);
      return;
    }

    setSlashState(null);
    setWikiState(null);
  }, []);

  const focusAndSetRange = useCallback((start: number, end: number) => {
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(start, end);
    });
  }, []);

  const applyWrap = useCallback(
    (prefix: string, suffix: string, fallbackText: string) => {
      const el = textareaRef.current;
      if (!el) return;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const selected = value.slice(start, end) || fallbackText;
      const next = `${value.slice(0, start)}${prefix}${selected}${suffix}${value.slice(end)}`;
      onChange(next.slice(0, maxLength));
      focusAndSetRange(start + prefix.length, start + prefix.length + selected.length);
    },
    [value, onChange, maxLength, focusAndSetRange]
  );

  const applyLinePrefix = useCallback(
    (prefix: string) => {
      const el = textareaRef.current;
      if (!el) return;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const before = value.slice(0, lineStart);
      const selectedBlock = value.slice(lineStart, end);
      const after = value.slice(end);
      const prefixed = selectedBlock
        .split('\n')
        .map((line) => `${prefix}${line}`)
        .join('\n');
      const next = `${before}${prefixed}${after}`;
      onChange(next.slice(0, maxLength));
      focusAndSetRange(start + prefix.length, start + prefix.length + (end - start));
    },
    [value, onChange, maxLength, focusAndSetRange]
  );

  const applyBlockInsert = useCallback(
    (snippet: string, cursorBack = 0) => {
      const el = textareaRef.current;
      if (!el) return;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const needsLead = start > 0 && value[start - 1] !== '\n' ? '\n' : '';
      const next = `${value.slice(0, start)}${needsLead}${snippet}${value.slice(end)}`;
      onChange(next.slice(0, maxLength));
      const pos = start + needsLead.length + snippet.length - cursorBack;
      focusAndSetRange(pos, pos);
    },
    [value, onChange, maxLength, focusAndSetRange]
  );

  const applySlashCommand = useCallback(
    (item: SlashCommandItem) => {
      const el = textareaRef.current;
      if (!el || !slashState) return;
      const caret = el.selectionStart;
      const next = `${value.slice(0, slashState.start)}${item.insert}${value.slice(caret)}`;
      onChange(next.slice(0, maxLength));
      setSlashState(null);
      const pos = slashState.start + item.insert.length - (item.cursorBack || 0);
      focusAndSetRange(pos, pos);
    },
    [value, onChange, maxLength, slashState, focusAndSetRange]
  );

  const applyWikiTarget = useCallback(
    (target: WikiLinkTarget) => {
      const el = textareaRef.current;
      if (!el || !wikiState) return;
      const caret = el.selectionStart;
      const token = `[[${target.name}]]`;
      const next = `${value.slice(0, wikiState.start)}${token}${value.slice(caret)}`;
      onChange(next.slice(0, maxLength));
      setWikiState(null);
      const pos = wikiState.start + token.length;
      focusAndSetRange(pos, pos);
    },
    [value, onChange, maxLength, wikiState, focusAndSetRange]
  );

  const triggerWikiPicker = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = `${value.slice(0, start)}[[${value.slice(end)}`;
    onChange(next.slice(0, maxLength));
    const pos = start + 2;
    setWikiState({ start, query: '' });
    setSlashState(null);
    focusAndSetRange(pos, pos);
  }, [value, onChange, maxLength, focusAndSetRange]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Active Slash Menu keyboard navigation
    if (slashState && filteredSlash.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMenuIndex((i) => (i + 1) % filteredSlash.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMenuIndex((i) => (i - 1 + filteredSlash.length) % filteredSlash.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applySlashCommand(filteredSlash[menuIndex] || filteredSlash[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashState(null);
        return;
      }
    }

    // Active [[ Wiki Link Menu keyboard navigation
    if (wikiState && filteredWiki.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMenuIndex((i) => (i + 1) % filteredWiki.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMenuIndex((i) => (i - 1 + filteredWiki.length) % filteredWiki.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyWikiTarget(filteredWiki[menuIndex] || filteredWiki[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setWikiState(null);
        return;
      }
    }

    // Formatting & Save keyboard shortcuts
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      onCommit?.(value);
      toast({ message: 'Saved', tone: 'success', durationMs: 1600 });
      return;
    }
    if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      applyWrap('**', '**', 'bold text');
      return;
    }
    if (mod && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      applyWrap('*', '*', 'italic text');
      return;
    }
    if (mod && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      applyWrap('`', '`', 'code');
      return;
    }
    if (mod && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      triggerWikiPicker();
      return;
    }

    // Tab indentation
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${value.slice(0, start)}  ${value.slice(end)}`;
      onChange(next.slice(0, maxLength));
      focusAndSetRange(start + 2, start + 2);
      return;
    }

    // Smart list continuation on Enter (- , - [ ] , 1. )
    if (e.key === 'Enter' && !e.shiftKey) {
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (start === end) {
        const lineStart = value.lastIndexOf('\n', start - 1) + 1;
        const lineBeforeCaret = value.slice(lineStart, start);
        const listMatch = lineBeforeCaret.match(/^(\s*)(?:([-*+]\s+\[[ xX]\]\s+)|([-*+]\s+)|(\d+)\.\s+)(.*)$/);
        if (listMatch) {
          e.preventDefault();
          const indent = listMatch[1] || '';
          const isTask = Boolean(listMatch[2]);
          const isBullet = Boolean(listMatch[3]);
          const numStr = listMatch[4];
          const body = listMatch[5] || '';

          // Pressing Enter on an empty list item exits the list cleanly
          if (!body.trim()) {
            const next = `${value.slice(0, lineStart)}${value.slice(start)}`;
            onChange(next);
            focusAndSetRange(lineStart, lineStart);
            return;
          }

          const nextPrefix = isTask
            ? `${indent}- [ ] `
            : isBullet
            ? `${indent}${listMatch[3]}`
            : `${indent}${Number(numStr) + 1}. `;
          const next = `${value.slice(0, start)}\n${nextPrefix}${value.slice(end)}`;
          onChange(next.slice(0, maxLength));
          const pos = start + 1 + nextPrefix.length;
          focusAndSetRange(pos, pos);
        }
      }
    }
  };

  const handleProseClick = (e: React.MouseEvent) => {
    const targetEl = e.target as HTMLElement;

    // 1. [[Entity]] or [[Canvas]] navigation
    const linkBtn = targetEl.closest('button[data-studio-link-id]') as HTMLElement | null;
    if (linkBtn) {
      const type = linkBtn.getAttribute('data-studio-link-type');
      const id = linkBtn.getAttribute('data-studio-link-id');
      if (type === 'arch' && id) onOpenArchEntity?.(id);
      if (type === 'canvas' && id) onOpenCanvas?.(id);
      return;
    }

    // 2. Interactive GFM task checkbox toggle
    const taskBtn = targetEl.closest('button[data-task-index]') as HTMLElement | null;
    if (taskBtn) {
      const idx = Number(taskBtn.getAttribute('data-task-index'));
      if (!Number.isNaN(idx)) {
        const next = toggleMarkdownTaskItem(value, idx);
        if (next !== value) {
          onChange(next);
          onCommit?.(next);
        }
      }
      return;
    }

    // 3. Copy code block to clipboard
    const copyBtn = targetEl.closest('button[data-copy-code]') as HTMLButtonElement | null;
    if (copyBtn) {
      const codeEl = copyBtn.closest('.studio-code-block')?.querySelector('code');
      const raw = codeEl?.textContent || '';
      if (raw && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(raw).then(() => {
          copyBtn.textContent = 'Copied';
          window.setTimeout(() => {
            if (copyBtn.isConnected) copyBtn.textContent = 'Copy';
          }, 1500);
        }).catch(() => {});
      }
    }
  };

  const toolbarButtons: Array<
    | { divider: true }
    | { label: string; shortcut?: string; icon: React.ReactNode; onClick: () => void }
  > = [
    { label: 'Heading 1', icon: <Heading1 className="w-3.5 h-3.5" />, onClick: () => applyLinePrefix('# ') },
    { label: 'Heading 2', icon: <Heading2 className="w-3.5 h-3.5" />, onClick: () => applyLinePrefix('## ') },
    { label: 'Heading 3', icon: <Heading3 className="w-3.5 h-3.5" />, onClick: () => applyLinePrefix('### ') },
    { divider: true },
    { label: 'Bold', shortcut: '⌘B', icon: <Bold className="w-3.5 h-3.5" />, onClick: () => applyWrap('**', '**', 'bold') },
    { label: 'Italic', shortcut: '⌘I', icon: <Italic className="w-3.5 h-3.5" />, onClick: () => applyWrap('*', '*', 'italic') },
    { label: 'Inline code', shortcut: '⌘E', icon: <Code className="w-3.5 h-3.5" />, onClick: () => applyWrap('`', '`', 'code') },
    { divider: true },
    { label: 'Bullet list', icon: <List className="w-3.5 h-3.5" />, onClick: () => applyLinePrefix('- ') },
    { label: 'Numbered list', icon: <ListOrdered className="w-3.5 h-3.5" />, onClick: () => applyLinePrefix('1. ') },
    { label: 'Checklist', icon: <CheckSquare className="w-3.5 h-3.5" />, onClick: () => applyLinePrefix('- [ ] ') },
    { divider: true },
    { label: 'Note callout', icon: <Quote className="w-3.5 h-3.5" />, onClick: () => applyBlockInsert('> [!NOTE]\n> ') },
    {
      label: 'Java code block',
      icon: <FileCode2 className="w-3.5 h-3.5" />,
      onClick: () => applyBlockInsert('```java\n\n```', 4),
    },
    {
      label: 'Table',
      icon: <Table2 className="w-3.5 h-3.5" />,
      onClick: () => applyBlockInsert('| Column | Details |\n| --- | --- |\n|  |  |', 6),
    },
    { label: 'Math ($…$)', icon: <Sigma className="w-3.5 h-3.5" />, onClick: () => applyWrap('$', '$', 'x + y') },
    { label: 'Link class or canvas', shortcut: '⌘L', icon: <Link2 className="w-3.5 h-3.5" />, onClick: triggerWikiPicker },
  ];

  const editorHeightClass = expanded
    ? 'min-h-[56vh]'
    : compact
    ? 'min-h-[190px]'
    : mode === 'split'
    ? 'min-h-[460px]'
    : 'min-h-[420px]';

  const editorPane = (
    <div className="relative flex flex-col rounded-lg border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] overflow-visible focus-within:border-[#9CA3AF] dark:focus-within:border-[#495366] transition-colors">
      {/* Compact Formatting Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1 px-2 py-1.5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-[#FBFBFA] dark:bg-[#101318] rounded-t-lg">
        <div className="flex flex-wrap items-center gap-0.5">
          {toolbarButtons.map((btn, i) =>
            'divider' in btn ? (
              <span
                key={`div-${i}`}
                className="w-px h-3.5 mx-1 bg-[#DFE1DC] dark:bg-[#252A34]"
                aria-hidden="true"
              />
            ) : (
              <StudioTooltip key={btn.label} label={btn.label} shortcut={btn.shortcut} side="top">
                <button
                  type="button"
                  aria-label={btn.label}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    btn.onClick();
                  }}
                  className="studio-press p-1.5 rounded text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] transition-colors cursor-pointer"
                >
                  {btn.icon}
                </button>
              </StudioTooltip>
            )
          )}
        </div>
        <span className="hidden sm:inline text-[11px] text-[#5B6370] dark:text-[#8E98A8] pr-1.5">
          Type <kbd className="font-mono text-[10px]">/</kbd> for blocks ·{' '}
          <kbd className="font-mono text-[10px]">[[</kbd> to link
        </span>
      </div>

      {/* Textarea */}
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next);
          updateCaretMenus(next, e.target.selectionStart);
        }}
        onClick={(e) => updateCaretMenus(value, e.currentTarget.selectionStart)}
        onKeyUp={(e) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
            updateCaretMenus(value, e.currentTarget.selectionStart);
          }
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          // Delay closing slightly so mouseDown on popover still runs cleanly
          window.setTimeout(() => {
            setSlashState(null);
            setWikiState(null);
          }, 120);
          onCommit?.(value);
        }}
        maxLength={maxLength}
        placeholder={placeholder}
        className={`w-full flex-1 p-4 text-[13.5px] font-mono leading-relaxed bg-transparent text-[#14171C] dark:text-[#ECEFF4] placeholder:text-[#5B6370]/60 dark:placeholder:text-[#8E98A8]/55 focus:outline-none resize-y rounded-b-lg ${editorHeightClass}`}
      />

      {/* Slash Command Popover */}
      {slashState && (
        <div className="studio-popover-in absolute left-3 top-[46px] z-40 w-[264px] rounded-lg border border-[#DFE1DC] dark:border-[#252A34] bg-white/95 dark:bg-[#13161B]/95 backdrop-blur-md shadow-lg p-1.5">
          <div className="px-2 py-1 text-[10.5px] font-medium text-[#5B6370] dark:text-[#8E98A8] flex items-center justify-between">
            <span>Insert block</span>
            <span className="font-mono opacity-70">↑↓ · Enter</span>
          </div>
          {filteredSlash.length === 0 ? (
            <div className="px-2.5 py-2 text-xs text-[#5B6370] dark:text-[#8E98A8]">
              No matching block for “/{slashState.query}”
            </div>
          ) : (
            <div className="max-h-[240px] overflow-y-auto space-y-0.5">
              {filteredSlash.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySlashCommand(item);
                  }}
                  onMouseEnter={() => setMenuIndex(idx)}
                  className={`w-full text-left px-2.5 py-1.5 rounded-md flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                    idx === menuIndex
                      ? 'bg-[#EFEFED] dark:bg-[#1E232D] text-[#14171C] dark:text-white'
                      : 'text-[#3A404B] dark:text-[#CBD2DD] hover:bg-[#F5F6F3] dark:hover:bg-[#1A1F28]'
                  }`}
                >
                  <span className="font-medium truncate">{item.label}</span>
                  <span className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] truncate">
                    {item.hint}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* [[ Entity & Canvas Autocomplete Popover */}
      {wikiState && (
        <div className="studio-popover-in absolute left-3 top-[46px] z-40 w-[280px] rounded-lg border border-[#DFE1DC] dark:border-[#252A34] bg-white/95 dark:bg-[#13161B]/95 backdrop-blur-md shadow-lg p-1.5">
          <div className="px-2 py-1 text-[10.5px] font-medium text-[#5B6370] dark:text-[#8E98A8] flex items-center justify-between">
            <span>Link entity or canvas</span>
            <span className="font-mono opacity-70">[[…]]</span>
          </div>
          {filteredWiki.length === 0 ? (
            <div className="px-2.5 py-2 text-xs text-[#5B6370] dark:text-[#8E98A8]">
              No matching Java entity or canvas
            </div>
          ) : (
            <div className="max-h-[220px] overflow-y-auto space-y-0.5">
              {filteredWiki.map((t, idx) => (
                <button
                  key={`${t.type}-${t.id}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyWikiTarget(t);
                  }}
                  onMouseEnter={() => setMenuIndex(idx)}
                  className={`w-full text-left px-2.5 py-1.5 rounded-md flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                    idx === menuIndex
                      ? 'bg-[#EFEFED] dark:bg-[#1E232D] text-[#14171C] dark:text-white'
                      : 'text-[#3A404B] dark:text-[#CBD2DD] hover:bg-[#F5F6F3] dark:hover:bg-[#1A1F28]'
                  }`}
                >
                  <span className="font-mono truncate">{t.name}</span>
                  <span className="text-[10.5px] text-[#5B6370] dark:text-[#8E98A8] shrink-0">
                    {t.type === 'arch' ? 'Java' : 'Canvas'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const handleProseDoubleClick = (e: React.MouseEvent) => {
    if (mode !== 'read' || !onModeChange) return;
    const targetEl = e.target as HTMLElement;
    // Ignore interactive targets or code blocks where users double-click to select identifiers
    if (targetEl.closest('button, a, pre, code, input')) return;
    const preferSplit = !compact && typeof window !== 'undefined' && window.innerWidth >= 1024;
    onModeChange(preferSplit ? 'split' : 'write');
  };

  const previewPane = (
    <div
      onClick={handleProseClick}
      onDoubleClick={handleProseDoubleClick}
      className={
        mode === 'split'
          ? `rounded-lg border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] p-5 overflow-y-auto ${editorHeightClass}`
          : compact
          ? 'rounded-lg border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] p-4 min-h-[120px]'
          : 'min-h-[180px]'
      }
    >
      {renderedHtml ? (
        <div
          className="studio-prose"
          dangerouslySetInnerHTML={{ __html: renderedHtml }}
        />
      ) : (
        <div className="flex flex-col items-start gap-2.5 py-2">
          <p className="text-sm text-[#5B6370] dark:text-[#8E98A8] opacity-80">
            {emptyHint}
          </p>
          {mode === 'read' && onModeChange && (
            <button
              type="button"
              onClick={() => onModeChange(compact ? 'write' : 'split')}
              className="studio-btn-secondary px-3 py-1.5 text-xs"
            >
              <PenLine className="w-3.5 h-3.5" />
              Start Writing
            </button>
          )}
        </div>
      )}
    </div>
  );

  const innerContent = (
    <div className="space-y-2.5">
      {/* Compact embedded header (used in Java Architecture Design Notes or expanded overlay) */}
      {(compact || expanded) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            {label && (
              <span className="font-semibold text-[#14171C] dark:text-[#ECEFF4]">{label}</span>
            )}
            {stats.words > 0 && (
              <span className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] tabular-nums">
                · {stats.words} words
              </span>
            )}
            {saveState && (
              <span className="text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
                · {saveState === 'saving' ? 'Saving…' : saveState === 'dirty' ? 'Unsaved' : 'Saved'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {onModeChange && (
              <StudioMarkdownModeSwitch mode={mode} onChange={onModeChange} compact />
            )}
            <StudioTooltip
              label={expanded ? 'Exit expanded view' : 'Expand notes editor'}
              shortcut={expanded ? 'Esc' : undefined}
              side="bottom"
            >
              <button
                type="button"
                aria-label={expanded ? 'Exit expanded view' : 'Expand notes editor'}
                onClick={() => setExpanded((v) => !v)}
                className="studio-btn-ghost p-1.5"
              >
                {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </StudioTooltip>
          </div>
        </div>
      )}

      {/* Body Layout: Read | Split | Write */}
      {mode === 'read' && previewPane}
      {mode === 'write' && editorPane}
      {mode === 'split' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
          {editorPane}
          {previewPane}
        </div>
      )}

      {/* Subtle footer metadata for full-page notes */}
      {!compact && stats.words > 0 && (
        <div className="flex items-center justify-end gap-2 text-[11px] text-[#5B6370] dark:text-[#8E98A8] tabular-nums pt-0.5">
          <span>{stats.words} words</span>
          <span aria-hidden="true">·</span>
          <span>{stats.minutes} min read</span>
        </div>
      )}
    </div>
  );

  // Expanded calm modal overlay when expanding compact Java Design Notes
  if (expanded) {
    return (
      <div
        className="studio-backdrop-in fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4 sm:p-8"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setExpanded(false);
        }}
      >
        <div className="studio-modal-in w-full max-w-5xl max-h-[88vh] overflow-y-auto rounded-xl border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] p-5 sm:p-6 shadow-2xl">
          {innerContent}
        </div>
      </div>
    );
  }

  return innerContent;
};
