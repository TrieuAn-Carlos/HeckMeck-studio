import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  Boxes,
  Compass,
  CornerDownLeft,
  FolderKanban,
  GraduationCap,
  Home,
  Keyboard,
  Moon,
  PenTool,
  Search,
  Settings,
  Sun,
  Terminal,
} from 'lucide-react';
import {
  getCachedGameDocs,
  getCachedNotebookPages,
  getCachedWorkItems,
} from '../../lib/studioCache';
import type { TutorialSandboxState } from '../../lib/tutorialSandboxStore';
import type {
  ArchitectureNode,
  CanvasMeta,
  StudioRoom,
} from '../../types/studio';

import { formatShortcut, type ThemePreference } from '../../lib/studioNavigation';

interface CommandPaletteProps {
  open: boolean;
  initialQuery?: string;
  onClose: () => void;
  canvases: CanvasMeta[];
  archNodes: ArchitectureNode[];
  practiceState: TutorialSandboxState | null;
  isDark: boolean;
  themePref?: ThemePreference;
  isMcpOwner: boolean;
  practiceMode: boolean;
  onOpenRoom: (room: StudioRoom) => void;
  onOpenCanvas: (canvasId: string) => void;
  onOpenArchEntity: (archId: string) => void;
  onOpenWorkItem: (itemId: string) => void;
  onOpenGameDoc: (docId: string) => void;
  onOpenNotebookPage: (pageId: string) => void;
  onToggleTheme: () => void;
  onSetThemePref?: (pref: ThemePreference) => void;
  onStartTutorial: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts?: () => void;
  onOpenMcpConsole?: () => void;
}

interface PaletteItem {
  id: string;
  section: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  keywords: string;
  icon: React.ReactNode;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  initialQuery = '',
  onClose,
  canvases,
  archNodes,
  practiceState,
  isDark,
  themePref,
  isMcpOwner,
  practiceMode,
  onOpenRoom,
  onOpenCanvas,
  onOpenArchEntity,
  onOpenWorkItem,
  onOpenGameDoc,
  onOpenNotebookPage,
  onToggleTheme,
  onSetThemePref,
  onStartTutorial,
  onOpenSettings,
  onOpenShortcuts,
  onOpenMcpConsole,
}) => {
  const resultId = useId();
  const exitRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const origin = document.activeElement;
    return () => {
      if (origin instanceof HTMLElement && document.activeElement === document.body) {
        origin.focus({ preventScroll: true });
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setActiveIdx(0);
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(initialQuery.length, initialQuery.length);
  }, [open, initialQuery]);

  const allItems = useMemo<PaletteItem[]>(() => {
    if (!open) return [];
    const items: PaletteItem[] = [];

    // 1. Rooms & quick navigation
    const rooms: Array<{ id: StudioRoom; label: string; shortcut: string; icon: React.ReactNode }> = [
      { id: 'overview', label: 'Overview Dashboard', shortcut: 'Alt+0', icon: <Home className="w-3.5 h-3.5" /> },
      { id: 'canvas', label: 'Design Canvas', shortcut: 'Alt+1', icon: <PenTool className="w-3.5 h-3.5" /> },
      { id: 'architecture', label: 'Java Architecture', shortcut: 'Alt+2', icon: <Boxes className="w-3.5 h-3.5" /> },
      { id: 'game-design', label: 'Game Design Docs', shortcut: 'Alt+3', icon: <Compass className="w-3.5 h-3.5" /> },
      { id: 'work', label: 'Work Division', shortcut: 'Alt+4', icon: <FolderKanban className="w-3.5 h-3.5" /> },
      { id: 'notebook', label: 'Engineering Notebook', shortcut: 'Alt+5', icon: <BookOpen className="w-3.5 h-3.5" /> },
    ];
    rooms.forEach((r) => {
      items.push({
        id: `room-${r.id}`,
        section: 'Rooms',
        title: r.label,
        shortcut: r.shortcut,
        keywords: `room open navigate ${r.label} ${r.id}`,
        icon: r.icon,
        run: () => onOpenRoom(r.id),
      });
    });

    // 2. Canvases
    canvases
      .filter((c) => !c.archived)
      .forEach((c) => {
        items.push({
          id: `canvas-${c.id}`,
          section: 'Design Canvases',
          title: c.name,
          subtitle: c.folder,
          keywords: `canvas uml diagram ${c.name} ${c.folder}`,
          icon: <PenTool className="w-3.5 h-3.5 text-blue-500" />,
          run: () => onOpenCanvas(c.id),
        });
      });

    // 3. Java Architecture entities
    archNodes
      .filter((a) => !a.archived)
      .forEach((a) => {
        items.push({
          id: `arch-${a.id}`,
          section: 'Java Architecture',
          title: a.name,
          subtitle: a.kind,
          keywords: `java class interface enum package ${a.name} ${a.kind} ${a.purpose || ''}`,
          icon: <Boxes className="w-3.5 h-3.5 text-emerald-500" />,
          run: () => onOpenArchEntity(a.id),
        });
      });

    // 4. Work Division items (zero extra Firestore reads: live practice store or warm cache)
    const workItems = practiceState ? practiceState.workItems : getCachedWorkItems();
    workItems
      .filter((w) => !w.archived)
      .forEach((w) => {
        items.push({
          id: `work-${w.id}`,
          section: 'Work Division',
          title: w.title,
          subtitle: w.status.replace('-', ' '),
          keywords: `task work division issue ${w.title} ${w.status} ${w.description || ''}`,
          icon: <FolderKanban className="w-3.5 h-3.5 text-amber-500" />,
          run: () => onOpenWorkItem(w.id),
        });
      });

    // 5. Notebook pages (warm cache / practice store)
    const notes = practiceState ? practiceState.notebookPages : getCachedNotebookPages();
    notes
      .filter((n) => !n.archived)
      .forEach((n) => {
        items.push({
          id: `note-${n.id}`,
          section: 'Notebook',
          title: n.title,
          subtitle: `${n.folder} · ${n.kind}`,
          keywords: `note notebook markdown math ${n.title} ${n.folder} ${n.kind}`,
          icon: <BookOpen className="w-3.5 h-3.5 text-violet-500" />,
          run: () => onOpenNotebookPage(n.id),
        });
      });

    // 6. Game Design docs (warm cache / practice store)
    const gddDocs = practiceState ? practiceState.gameDocs : getCachedGameDocs();
    gddDocs
      .filter((d) => !d.archived)
      .forEach((d) => {
        items.push({
          id: `gdd-${d.id}`,
          section: 'Game Design',
          title: d.title,
          subtitle: d.category,
          keywords: `game design rules gdd ${d.title} ${d.category}`,
          icon: <Compass className="w-3.5 h-3.5 text-sky-500" />,
          run: () => onOpenGameDoc(d.id),
        });
      });

    // 7. Quick Actions
    if (onOpenShortcuts) {
      items.push({
        id: 'action-shortcuts',
        section: 'Actions',
        title: 'Keyboard Shortcuts Guide',
        shortcut: '?',
        keywords: 'keyboard shortcuts hotkeys help keys cheatsheet guide',
        icon: <Keyboard className="w-3.5 h-3.5 text-blue-500" />,
        run: onOpenShortcuts,
      });
    }
    items.push({
      id: 'action-theme',
      section: 'Actions',
      title: isDark ? 'Switch to Light Architectural Paper' : 'Switch to Dark Drafting Studio',
      subtitle: themePref === 'system' ? 'Currently System' : undefined,
      keywords: 'theme dark light paper appearance mode',
      icon: isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />,
      run: onToggleTheme,
    });
    if (onSetThemePref && themePref !== 'system') {
      items.push({
        id: 'action-theme-system',
        section: 'Actions',
        title: 'Match System Appearance (Auto)',
        keywords: 'theme auto system os appearance dark light',
        icon: <Sun className="w-3.5 h-3.5 opacity-75" />,
        run: () => onSetThemePref('system'),
      });
    }
    if (!practiceMode) {
      items.push({
        id: 'action-tutorial',
        section: 'Actions',
        title: 'Hướng dẫn thực hành trực tiếp (Tiếng Việt)',
        subtitle: 'Chế độ test an toàn trên máy bạn',
        keywords: 'tutorial practice sandbox vietnamese huong dan',
        icon: <GraduationCap className="w-3.5 h-3.5 text-blue-500" />,
        run: onStartTutorial,
      });
      items.push({
        id: 'action-settings',
        section: 'Actions',
        title: 'Workspace Settings, Invites & Backup',
        keywords: 'settings invite member trash archive export backup',
        icon: <Settings className="w-3.5 h-3.5" />,
        run: onOpenSettings,
      });
      // Strictly owner-only MCP action — never shown to teammates
      if (isMcpOwner && onOpenMcpConsole) {
        items.push({
          id: 'action-mcp',
          section: 'Actions',
          title: 'Owner MCP Console',
          subtitle: 'Private AI connector & proposals',
          keywords: 'mcp ai connector proposals audit',
          icon: <Terminal className="w-3.5 h-3.5 text-blue-500" />,
          run: onOpenMcpConsole,
        });
      }
    }

    return items;
  }, [
    open,
    canvases,
    archNodes,
    practiceState,
    isDark,
    isMcpOwner,
    practiceMode,
    onOpenRoom,
    onOpenCanvas,
    onOpenArchEntity,
    onOpenWorkItem,
    onOpenGameDoc,
    onOpenNotebookPage,
    onToggleTheme,
    onSetThemePref,
    themePref,
    onStartTutorial,
    onOpenSettings,
    onOpenShortcuts,
    onOpenMcpConsole,
  ]);

  const filtered = useMemo(() => {
    const raw = query.trim();
    const isCommandMode = raw.startsWith('>');
    const q = (isCommandMode ? raw.slice(1) : raw).trim().toLowerCase();
    const pool = isCommandMode
      ? allItems.filter((item) => item.section === 'Actions' || item.section === 'Rooms')
      : allItems;

    if (!q) {
      if (isCommandMode) return pool;
      const caps: Record<string, number> = {
        Rooms: 6,
        'Design Canvases': 4,
        'Java Architecture': 4,
        'Work Division': 3,
        Notebook: 2,
        'Game Design': 2,
        Actions: 6,
      };
      const counts: Record<string, number> = {};
      return pool.filter((item) => {
        const cap = caps[item.section] ?? 3;
        const n = counts[item.section] || 0;
        if (n >= cap) return false;
        counts[item.section] = n + 1;
        return true;
      });
    }
    const terms = q.split(/\s+/).filter(Boolean);
    return pool
      .filter((item) => {
        const hay = `${item.title} ${item.subtitle || ''} ${item.section} ${item.keywords}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 28);
  }, [allItems, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  // Keep active row scrolled into view
  useEffect(() => {
    const row = listRef.current?.querySelector(`[data-palette-idx="${activeIdx}"]`);
    if (row) {
      row.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIdx, query, open]);

  // Keep the command layer from also triggering the underlying editor or drawer.
  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      (e.target === inputRef.current ? exitRef : inputRef).current?.focus();
    } else if (e.target === inputRef.current && ['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Enter') {
        const chosen = filtered[activeIdx];
        if (chosen) { onClose(); chosen.run(); }
      } else {
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        setActiveIdx(i => filtered.length ? (i + delta + filtered.length) % filtered.length : 0);
      }
    }
  };

  if (!open || typeof document === 'undefined') return null;

  // Group filtered items while preserving global flat index for arrow keys
  const sections: Array<{ name: string; rows: Array<{ item: PaletteItem; flatIdx: number }> }> = [];
  const sectionMap = new Map<string, Array<{ item: PaletteItem; flatIdx: number }>>();
  filtered.forEach((item, flatIdx) => {
    let arr = sectionMap.get(item.section);
    if (!arr) {
      arr = [];
      sectionMap.set(item.section, arr);
      sections.push({ name: item.section, rows: arr });
    }
    arr.push({ item, flatIdx });
  });

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick Jump and Commands"
      onKeyDown={onKey}
      onClick={onClose}
      className="studio-backdrop-in fixed inset-0 z-[96] bg-black/42 backdrop-blur-[4px] flex items-start justify-center pt-[13vh] px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-modal-in studio-glass-strong w-full max-w-[556px] rounded-[16px] overflow-hidden text-[#14171C] dark:text-[#ECEFF4]"
      >
        <div className="flex items-center gap-2.5 px-4 py-3.5 border-b border-black/[0.07] dark:border-white/[0.08]">
          <Search className="w-4 h-4 text-[#7C8594] shrink-0" />
          <input
            ref={inputRef}
            role="combobox"
            aria-label="Search workspace"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={resultId}
            aria-activedescendant={filtered[activeIdx] ? resultId + '-' + activeIdx : undefined}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Quick open canvas, class, note… or type > for commands"
            className="min-w-0 flex-1 rounded px-1.5 py-1 bg-transparent text-[13.5px] placeholder:text-[#8E96A4] focus:outline-none"
          />
          <button type="button" ref={exitRef} aria-label="Close quick search" onClick={onClose}
            className="studio-btn-ghost px-2 py-1 text-[11px]">Esc</button>
        </div>

        <div ref={listRef} role="listbox" id={resultId} aria-label="Search results" className="max-h-[56vh] overflow-y-auto p-2 space-y-2.5">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[#7C8594] dark:text-[#8E98A8]">
              No matching canvases, classes, notes, or actions.
            </div>
          ) : (
            sections.map((sec) => (
              <div key={sec.name}>
                <div className="px-2.5 py-1 text-[11px] font-medium text-[#7C8594] dark:text-[#7E8899]">
                  {sec.name}
                </div>
                <div className="space-y-0.5">
                  {sec.rows.map(({ item, flatIdx }) => {
                    const active = flatIdx === activeIdx;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-palette-idx={flatIdx}
                        id={resultId + '-' + flatIdx}
                        tabIndex={-1}
                        role="option"
                        aria-selected={active}
                        onMouseMove={() => setActiveIdx(flatIdx)}
                        onClick={() => {
                          onClose();
                          item.run();
                        }}
                        className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-[8px] text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-800 dark:text-blue-200'
                            : 'text-[#3A404B] dark:text-[#CBD2DD] hover:bg-[#F5F6F3] dark:hover:bg-[#1A1F28]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span className="shrink-0 opacity-75">{item.icon}</span>
                          <span className="truncate text-[12.5px] font-medium">{item.title}</span>
                          {item.subtitle && (
                            <span className="text-[11px] font-mono text-[#7C8594] dark:text-[#7E8899] truncate">
                              {item.subtitle}
                            </span>
                          )}
                        </span>
                        {item.shortcut ? (
                          <kbd className="text-[10px] font-mono text-[#7C8594] dark:text-[#7E8899] shrink-0">
                            {formatShortcut(item.shortcut)}
                          </kbd>
                        ) : active ? (
                          <CornerDownLeft className="w-3 h-3 opacity-55 shrink-0" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
        <div className="flex items-center justify-between border-t border-black/10 px-4 py-2 text-[11px] text-slate-600 dark:border-white/10 dark:text-slate-400">
          <span role="status">{filtered.length} {filtered.length === 1 ? 'result' : 'results'}</span>
          <span>↑ ↓ Navigate · Enter to open</span>
        </div>
      </div>
    </div>,
    document.body
  );
};
