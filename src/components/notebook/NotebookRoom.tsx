import React, { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import {
  Archive,
  ArrowUpRight,
  Calculator,
  Folder,
  FolderOpen,
  PanelLeft,
  Plus,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getCachedNotebookPages, setCachedNotebookPages } from '../../lib/studioCache';
import { getTutorialSandboxState, subscribeTutorialSandbox } from '../../lib/tutorialSandboxStore';
import { renderStudioMarkdown, type WikiLinkTarget } from '../../lib/markdownMath';
import { createNotebookPage, updateNotebookPage } from '../../lib/workspaceService';
import {
  DEFAULT_NOTEBOOK_FOLDERS,
  WORKSPACE_ID,
  type ArchitectureNode,
  type CanvasMeta,
  type NotebookPage,
  type NotebookPageKind,
} from '../../types/studio';
import { CanvasPreviewEmbed } from '../CanvasPreviewEmbed';
import { getErrorMessage, useStudioFeedback } from '../ui/StudioFeedback';
import { StudioSelect } from '../ui/StudioSelect';
import { EngineeringCalculatorDrawer } from './EngineeringCalculatorDrawer';

interface NotebookRoomProps {
  uid: string;
  canvases: CanvasMeta[];
  archNodes: ArchitectureNode[];
  onOpenCanvas: (canvasId: string) => void;
  onOpenArchEntity: (archId: string) => void;
  initialSelectedId?: string | null;
  onSelectedIdChange?: (id: string | null) => void;
  practiceMode?: boolean;
}

const KIND_LABELS: Record<NotebookPageKind, string> = {
  note: 'Technical Note',
  algorithm: 'Algorithm',
  calculation: 'Calculation',
  adr: 'Architecture Decision',
};

export const NotebookRoom: React.FC<NotebookRoomProps> = ({
  uid,
  canvases,
  archNodes,
  onOpenCanvas,
  onOpenArchEntity,
  initialSelectedId = null,
  onSelectedIdChange,
  practiceMode = false,
}) => {
  const { toast } = useStudioFeedback();
  const [pages, setPages] = useState<NotebookPage[]>(() =>
    practiceMode ? getTutorialSandboxState()?.notebookPages || [] : getCachedNotebookPages()
  );

  // Lazy room-scoped Firestore subscription: bypassed completely in Practice Mode
  useEffect(() => {
    if (practiceMode) {
      setPages(getTutorialSandboxState()?.notebookPages || []);
      return subscribeTutorialSandbox((sb) => {
        setPages(sb?.notebookPages || []);
      });
    }
    const path = `workspaces/${WORKSPACE_ID}/notebookPages`;
    const unsub = onSnapshot(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'notebookPages'), limit(100)),
      (snap) => {
        const next = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotebookPage, 'id'>) }));
        setCachedNotebookPages(next);
        setPages(next);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [practiceMode]);

  const activePages = useMemo(() => pages.filter((p) => !p.archived), [pages]);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const selected = activePages.find((p) => p.id === selectedId) || activePages[0] || null;

  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);

  useEffect(() => {
    if (selected?.id) onSelectedIdChange?.(selected.id);
  }, [selected?.id, onSelectedIdChange]);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [calcOpen, setCalcOpen] = useState(false); // Hidden by default — progressive disclosure!
  const [mode, setMode] = useState<'read' | 'write'>('read');

  const [titleDraft, setTitleDraft] = useState('');
  const [contentDraft, setContentDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});

  // New page form
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newFolder, setNewFolder] = useState<string>(DEFAULT_NOTEBOOK_FOLDERS[0]);
  const [newKind, setNewKind] = useState<NotebookPageKind>('note');

  const archMap = useMemo(() => new Map(archNodes.map((a) => [a.id, a])), [archNodes]);
  const canvasMap = useMemo(() => new Map(canvases.map((c) => [c.id, c])), [canvases]);

  const wikiTargets = useMemo<WikiLinkTarget[]>(() => {
    return [
      ...archNodes.filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name, type: 'arch' as const })),
      ...canvases.filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name, type: 'canvas' as const })),
    ];
  }, [archNodes, canvases]);

  useEffect(() => {
    if (selected) {
      setTitleDraft(selected.title);
      setContentDraft(selected.content);
    }
  }, [selected?.id, selected?.rev]);

  // Alt+M shortcut toggles on-demand Calculator drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setCalcOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commit = async (page: NotebookPage, patch: Partial<NotebookPage>): Promise<boolean> => {
    setSaving(true);
    try {
      await updateNotebookPage(uid, page.id, { ...patch, rev: page.rev + 1 });
      return true;
    } catch (err) {
      toast({
        message: 'Could not save notebook page',
        description: getErrorMessage(err),
        tone: 'error',
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveSelected = async (page: NotebookPage) => {
    const ok = await commit(page, { archived: true });
    if (ok) {
      toast({
        message: `Archived "${page.title}"`,
        description: 'Moved to Workspace Trash',
        action: {
          label: 'Undo',
          onClick: async () => {
            await commit({ ...page, rev: page.rev + 1 }, { archived: false });
            setSelectedId(page.id);
          },
        },
      });
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    try {
      const id = await createNotebookPage(uid, {
        folder: newFolder.trim() || 'Design Discussions',
        title: trimmed,
        kind: newKind,
        content: '',
        embeddedCanvasIds: [],
        linkedArchIds: [],
      });
      setNewTitle('');
      setCreating(false);
      setSelectedId(id);
      setMode('write');
      toast({ message: `Created "${trimmed}"`, tone: 'success' });
    } catch (err) {
      toast({
        message: 'Could not create notebook page',
        description: getErrorMessage(err),
        tone: 'error',
      });
    }
  };

  const pagesByFolder = useMemo(() => {
    const map = new Map<string, NotebookPage[]>();
    DEFAULT_NOTEBOOK_FOLDERS.forEach((f) => map.set(f, []));
    activePages.forEach((p) => {
      const list = map.get(p.folder) || [];
      list.push(p);
      map.set(p.folder, list);
    });
    return Array.from(map.entries());
  }, [activePages]);

  const renderedHtml = useMemo(
    () => (selected ? renderStudioMarkdown(contentDraft, wikiTargets) : ''),
    [contentDraft, selected, wikiTargets]
  );

  const handleProseClick = (e: React.MouseEvent) => {
    const btn = (e.target as HTMLElement).closest('button[data-studio-link-id]') as HTMLElement | null;
    if (!btn) return;
    const type = btn.getAttribute('data-studio-link-type');
    const id = btn.getAttribute('data-studio-link-id');
    if (type === 'arch' && id) onOpenArchEntity(id);
    if (type === 'canvas' && id) onOpenCanvas(id);
  };

  const handleInsertFromCalc = async (snippet: string) => {
    if (!selected) return;
    const next = `${contentDraft}${snippet}`;
    setContentDraft(next);
    const ok = await commit(selected, { content: next });
    if (ok) {
      toast({ message: `Inserted formula into "${selected.title}"`, tone: 'success' });
    }
  };

  return (
    <div className="flex h-full w-full bg-[#F6F6F4] dark:bg-[#0D0F12] overflow-hidden">
      {/* Collapsible Notebook Folder Tree */}
      {sidebarOpen && (
        <aside className="studio-drawer-left-in w-[252px] shrink-0 border-r border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex flex-col">
          <div className="px-3.5 py-2.5 border-b border-[#DFE1DC] dark:border-[#252A34] flex items-center justify-between">
            <span className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
              Engineering Notebook
            </span>
            <button
              type="button"
              data-tour="notebook-add-btn"
              onClick={() => setCreating((v) => !v)}
              title="New notebook page"
              className="studio-press p-1 text-[#5B6370] hover:text-blue-500 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {creating && (
            <form
              data-tour="notebook-create-form"
              onSubmit={handleCreate}
              className="studio-popover-in p-2.5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] space-y-1.5"
            >
              <input
                autoFocus
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Page title…"
                maxLength={140}
                className="w-full px-2.5 py-1.5 text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] focus:outline-none focus:border-blue-500"
              />
              <StudioSelect
                value={newFolder}
                onChange={(val) => setNewFolder(val)}
                size="xs"
                ariaLabel="Notebook folder"
                options={DEFAULT_NOTEBOOK_FOLDERS.map((f) => ({ value: f, label: f }))}
              />
              <div className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0">
                  <StudioSelect<NotebookPageKind>
                    value={newKind}
                    onChange={(val) => setNewKind(val)}
                    size="xs"
                    ariaLabel="Notebook page kind"
                    options={(Object.keys(KIND_LABELS) as NotebookPageKind[]).map((k) => ({
                      value: k,
                      label: KIND_LABELS[k],
                    }))}
                  />
                </div>
                <button
                  type="submit"
                  className="studio-press px-2.5 py-1 text-xs font-medium rounded bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer"
                >
                  Add
                </button>
              </div>
            </form>
          )}

          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {pagesByFolder.map(([folder, list]) => {
              const isClosed = collapsedFolders[folder];
              return (
                <div key={folder}>
                  <button
                    type="button"
                    onClick={() => setCollapsedFolders((p) => ({ ...p, [folder]: !p[folder] }))}
                    className="w-full flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] cursor-pointer"
                  >
                    {isClosed ? <Folder className="w-3.5 h-3.5" /> : <FolderOpen className="w-3.5 h-3.5" />}
                    <span className="truncate">{folder}</span>
                    <span className="ml-auto font-mono text-[10px] opacity-60">{list.length}</span>
                  </button>
                  {!isClosed && (
                    <div className="pl-4 space-y-0.5 mt-0.5">
                      {list.map((page) => (
                        <button
                          key={page.id}
                          type="button"
                          onClick={() => setSelectedId(page.id)}
                          className={`w-full text-left px-2 py-1.5 rounded text-xs truncate cursor-pointer ${
                            selected?.id === page.id
                              ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400 font-medium'
                              : 'text-[#14171C] dark:text-[#ECEFF4] hover:bg-[#EFEFED] dark:hover:bg-[#191D24]'
                          }`}
                        >
                          {page.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>
      )}

      {/* Calm Focused Writing Surface */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-12 px-5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              className="p-1.5 rounded hover:bg-[#EFEFED] dark:hover:bg-[#191D24] text-[#5B6370] dark:text-[#8E98A8] cursor-pointer"
              title="Toggle folders"
            >
              <PanelLeft className="w-4 h-4" />
            </button>
            {selected && (
              <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#F6F6F4] dark:bg-[#0D0F12] border border-[#DFE1DC] dark:border-[#252A34]">
                <button
                  type="button"
                  onClick={() => setMode('read')}
                  className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                    mode === 'read'
                      ? 'bg-white dark:bg-[#191D24] text-[#14171C] dark:text-[#ECEFF4]'
                      : 'text-[#5B6370] dark:text-[#8E98A8]'
                  }`}
                >
                  Read
                </button>
                <button
                  type="button"
                  onClick={() => setMode('write')}
                  className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                    mode === 'write'
                      ? 'bg-white dark:bg-[#191D24] text-[#14171C] dark:text-[#ECEFF4]'
                      : 'text-[#5B6370] dark:text-[#8E98A8]'
                  }`}
                >
                  Write
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 text-xs">
            <span className="text-[#5B6370] dark:text-[#8E98A8]">{saving ? 'Saving…' : 'Saved'}</span>
            <button
              type="button"
              onClick={() => setCalcOpen((v) => !v)}
              title="Toggle math & probability calculator (Alt+M)"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border transition-colors cursor-pointer whitespace-nowrap ${
                calcOpen
                  ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-500/10'
                  : 'border-[#DFE1DC] dark:border-[#252A34] text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
              }`}
            >
              <Calculator className="w-3.5 h-3.5" />
              Calculator
            </button>
            {selected && (
              <button
                type="button"
                onClick={() => handleArchiveSelected(selected)}
                className="p-1.5 text-[#5B6370] hover:text-red-500 transition-colors cursor-pointer"
                title="Archive page to Trash"
              >
                <Archive className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </header>

        {!selected ? (
          <div className="flex-1 flex items-center justify-center text-sm text-[#5B6370] dark:text-[#8E98A8]">
            Create or select a notebook page.
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-6 sm:px-10 py-8">
            <article className="max-w-3xl mx-auto space-y-7">
              <div className="space-y-2.5 pb-5 border-b border-[#DFE1DC] dark:border-[#252A34]">
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => {
                    if (titleDraft.trim() && titleDraft.trim() !== selected.title) {
                      commit(selected, { title: titleDraft.trim() });
                    }
                  }}
                  maxLength={140}
                  className="w-full text-2xl font-semibold tracking-tight bg-transparent text-[#14171C] dark:text-[#ECEFF4] focus:outline-none"
                />
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#5B6370] dark:text-[#8E98A8]">
                  <span>{selected.folder}</span>
                  <span>·</span>
                  <div className="w-[172px]">
                    <StudioSelect<NotebookPageKind>
                      value={selected.kind}
                      onChange={(val) => commit(selected, { kind: val })}
                      size="xs"
                      ariaLabel="Page kind"
                      options={(Object.keys(KIND_LABELS) as NotebookPageKind[]).map((k) => ({
                        value: k,
                        label: KIND_LABELS[k],
                      }))}
                    />
                  </div>
                </div>
              </div>

              {mode === 'write' ? (
                <textarea
                  rows={18}
                  value={contentDraft}
                  onChange={(e) => setContentDraft(e.target.value)}
                  onBlur={() => {
                    if (contentDraft !== selected.content) {
                      commit(selected, { content: contentDraft });
                    }
                  }}
                  maxLength={25000}
                  placeholder="Write in Markdown — supports $inline$ and $$block$$ LaTeX math, tables, fenced code blocks, and [[EntityName]] internal links…"
                  className="w-full p-4 text-sm font-mono leading-relaxed rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] focus:outline-none focus:border-blue-500 resize-y"
                />
              ) : (
                <div
                  onClick={handleProseClick}
                  className="studio-prose min-h-[180px]"
                  dangerouslySetInnerHTML={{
                    __html:
                      renderedHtml ||
                      '<p class="opacity-50">Empty page — switch to Write to document algorithms, decisions, or math derivations.</p>',
                  }}
                />
              )}

              {/* Embedded Live Canvas Previews */}
              <section className="pt-5 border-t border-[#DFE1DC] dark:border-[#252A34] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                    Embedded Diagrams
                  </h3>
                  <div className="w-[196px]">
                    <StudioSelect
                      value=""
                      placeholder="+ Embed canvas…"
                      size="xs"
                      ariaLabel="Embed design canvas"
                      onChange={(val) => {
                        if (!val || selected.embeddedCanvasIds.includes(val)) return;
                        commit(selected, {
                          embeddedCanvasIds: [...selected.embeddedCanvasIds, val],
                        });
                      }}
                      options={canvases
                        .filter((c) => !c.archived && !selected.embeddedCanvasIds.includes(c.id))
                        .map((c) => ({ value: c.id, label: c.name, badge: c.folder }))}
                    />
                  </div>
                </div>

                {selected.embeddedCanvasIds.map((cid) => {
                  const cvs = canvasMap.get(cid);
                  if (!cvs || cvs.archived) return null;
                  return (
                    <CanvasPreviewEmbed
                      key={cid}
                      canvas={cvs}
                      archMap={archMap}
                      onOpenCanvas={onOpenCanvas}
                      onRemove={() =>
                        commit(selected, {
                          embeddedCanvasIds: selected.embeddedCanvasIds.filter((id) => id !== cid),
                        })
                      }
                    />
                  );
                })}
              </section>

              {/* Linked Architecture Entities */}
              <section className="pt-5 border-t border-[#DFE1DC] dark:border-[#252A34] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                    Linked Architecture Entities
                  </h3>
                  <div className="w-[196px]">
                    <StudioSelect
                      value=""
                      placeholder="+ Link entity…"
                      size="xs"
                      ariaLabel="Link architecture entity"
                      onChange={(val) => {
                        if (!val || selected.linkedArchIds.includes(val)) return;
                        commit(selected, {
                          linkedArchIds: [...selected.linkedArchIds, val],
                        });
                      }}
                      options={archNodes
                        .filter((a) => !a.archived && !selected.linkedArchIds.includes(a.id))
                        .map((a) => ({ value: a.id, label: a.name, badge: a.kind }))}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-3 text-xs">
                  {selected.linkedArchIds.map((aid) => {
                    const node = archMap.get(aid);
                    if (!node || node.archived) return null;
                    return (
                      <span key={aid} className="inline-flex items-center gap-1 font-mono">
                        <button
                          type="button"
                          onClick={() => onOpenArchEntity(aid)}
                          className="inline-flex items-center gap-0.5 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          {node.name}
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            commit(selected, {
                              linkedArchIds: selected.linkedArchIds.filter((id) => id !== aid),
                            })
                          }
                          className="text-[#5B6370] hover:text-red-500 cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                    );
                  })}
                </div>
              </section>
            </article>
          </div>
        )}
      </main>

      {/* Progressive-Disclosure Calculator Drawer (closed by default) */}
      <EngineeringCalculatorDrawer
        open={calcOpen}
        onClose={() => setCalcOpen(false)}
        onInsertSnippet={handleInsertFromCalc}
      />
    </div>
  );
};
