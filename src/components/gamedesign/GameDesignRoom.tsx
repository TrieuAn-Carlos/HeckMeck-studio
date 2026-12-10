import React, { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import {
  Archive,
  ArrowUpRight,
  Image as ImageIcon,
  PanelLeft,
  Plus,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getCachedGameDocs, setCachedGameDocs } from '../../lib/studioCache';
import { getTutorialSandboxState, subscribeTutorialSandbox } from '../../lib/tutorialSandboxStore';
import { renderStudioMarkdown, type WikiLinkTarget } from '../../lib/markdownMath';
import { createGameDesignDoc, updateGameDesignDoc } from '../../lib/workspaceService';
import {
  GAME_DESIGN_CATEGORIES,
  WORKSPACE_ID,
  type ArchitectureNode,
  type CanvasMeta,
  type DecisionStatus,
  type GameDesignCategory,
  type GameDesignDoc,
} from '../../types/studio';
import { CanvasPreviewEmbed } from '../CanvasPreviewEmbed';
import { getErrorMessage, useStudioFeedback } from '../ui/StudioFeedback';
import { StudioSelect } from '../ui/StudioSelect';

interface GameDesignRoomProps {
  uid: string;
  canvases: CanvasMeta[];
  archNodes: ArchitectureNode[];
  onOpenCanvas: (canvasId: string) => void;
  onOpenArchEntity: (archId: string) => void;
  initialSelectedId?: string | null;
  onSelectedIdChange?: (id: string | null) => void;
  practiceMode?: boolean;
}

const DECISION_OPTIONS: { id: DecisionStatus; label: string; tone: string }[] = [
  { id: 'unverified-draft', label: 'Unverified Draft', tone: 'text-amber-600 dark:text-amber-400' },
  { id: 'in-review', label: 'In Review', tone: 'text-blue-600 dark:text-blue-400' },
  { id: 'confirmed', label: 'Confirmed Decision', tone: 'text-emerald-600 dark:text-emerald-400' },
];

export const GameDesignRoom: React.FC<GameDesignRoomProps> = ({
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
  const [docs, setDocs] = useState<GameDesignDoc[]>(() =>
    practiceMode ? getTutorialSandboxState()?.gameDocs || [] : getCachedGameDocs()
  );

  // Lazy room-scoped Firestore subscription: bypassed completely in Practice Mode
  useEffect(() => {
    if (practiceMode) {
      setDocs(getTutorialSandboxState()?.gameDocs || []);
      return subscribeTutorialSandbox((sb) => {
        setDocs(sb?.gameDocs || []);
      });
    }
    const path = `workspaces/${WORKSPACE_ID}/gameDesignDocs`;
    const unsub = onSnapshot(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'gameDesignDocs'), limit(100)),
      (snap) => {
        const next = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GameDesignDoc, 'id'>) }));
        setCachedGameDocs(next);
        setDocs(next);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [practiceMode]);

  const activeDocs = useMemo(() => docs.filter((d) => !d.archived), [docs]);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const selected = activeDocs.find((d) => d.id === selectedId) || activeDocs[0] || null;

  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);

  useEffect(() => {
    if (selected?.id) onSelectedIdChange?.(selected.id);
  }, [selected?.id, onSelectedIdChange]);

  const [outlineOpen, setOutlineOpen] = useState(true);
  const [mode, setMode] = useState<'read' | 'write'>('read');
  const [titleDraft, setTitleDraft] = useState('');
  const [contentDraft, setContentDraft] = useState('');
  const [newImgUrl, setNewImgUrl] = useState('');
  const [addingCat, setAddingCat] = useState<GameDesignCategory | null>(null);
  const [newDocTitle, setNewDocTitle] = useState('');
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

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

  const commit = async (docItem: GameDesignDoc, patch: Partial<GameDesignDoc>): Promise<boolean> => {
    setSaving(true);
    try {
      await updateGameDesignDoc(uid, docItem.id, { ...patch, rev: docItem.rev + 1 });
      return true;
    } catch (err) {
      toast({
        message: 'Could not save design specification',
        description: getErrorMessage(err),
        tone: 'error',
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveSelected = async (docItem: GameDesignDoc) => {
    const ok = await commit(docItem, { archived: true });
    if (ok) {
      toast({
        message: `Archived "${docItem.title}"`,
        description: 'Moved to Workspace Trash',
        action: {
          label: 'Undo',
          onClick: async () => {
            await commit({ ...docItem, rev: docItem.rev + 1 }, { archived: false });
            setSelectedId(docItem.id);
          },
        },
      });
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newDocTitle.trim();
    if (!addingCat || !trimmed) return;
    try {
      const id = await createGameDesignDoc(uid, {
        category: addingCat,
        title: trimmed,
        decisionStatus: 'unverified-draft',
        content: `> **Unverified Draft** — Edit freely and mark as Confirmed once all three teammates agree.\n\n`,
        referenceImages: [],
        embeddedCanvasIds: [],
        linkedArchIds: [],
      });
      setNewDocTitle('');
      setAddingCat(null);
      setSelectedId(id);
      setMode('write');
      toast({ message: `Created "${trimmed}"`, tone: 'success' });
    } catch (err) {
      toast({
        message: 'Could not create specification',
        description: getErrorMessage(err),
        tone: 'error',
      });
    }
  };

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

  return (
    <div className="flex h-full w-full bg-[#F6F6F4] dark:bg-[#0D0F12] overflow-hidden">
      {/* Collapsible Section Outline */}
      {outlineOpen && (
        <aside className="studio-drawer-left-in w-[252px] shrink-0 border-r border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex flex-col">
          <div className="px-3.5 py-2.5 border-b border-[#DFE1DC] dark:border-[#252A34] flex items-center justify-between">
            <span className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
              Game Design Room
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
            {GAME_DESIGN_CATEGORIES.map((cat) => {
              const items = activeDocs.filter((d) => d.category === cat.id);
              return (
                <div key={cat.id}>
                  <div className="flex items-center justify-between px-2 py-1">
                    <span className="text-[11px] font-medium text-[#5B6370] dark:text-[#8E98A8]">
                      {cat.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAddingCat(cat.id)}
                      title={`New ${cat.label} spec`}
                      className="p-0.5 text-[#5B6370] hover:text-blue-500 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  {addingCat === cat.id && (
                    <form onSubmit={handleCreate} className="px-2 py-1.5 space-y-1">
                      <input
                        autoFocus
                        type="text"
                        value={newDocTitle}
                        onChange={(e) => setNewDocTitle(e.target.value)}
                        placeholder="Spec title…"
                        className="w-full px-2 py-1 text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
                      />
                      <div className="flex gap-1.5">
                        <button
                          type="submit"
                          className="px-2 py-0.5 text-[11px] rounded bg-blue-600 text-white cursor-pointer"
                        >
                          Add
                        </button>
                        <button
                          type="button"
                          onClick={() => setAddingCat(null)}
                          className="px-2 py-0.5 text-[11px] text-[#5B6370] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="space-y-0.5 mt-0.5">
                    {items.map((docItem) => (
                      <button
                        key={docItem.id}
                        type="button"
                        onClick={() => setSelectedId(docItem.id)}
                        className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition-colors cursor-pointer ${
                          selected?.id === docItem.id
                            ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400 font-medium'
                            : 'text-[#14171C] dark:text-[#ECEFF4] hover:bg-[#EFEFED] dark:hover:bg-[#191D24]'
                        }`}
                      >
                        <div className="truncate">{docItem.title}</div>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>
      )}

      {/* Centered Editorial Specification Surface */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-12 px-5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setOutlineOpen((v) => !v)}
              className="p-1.5 rounded hover:bg-[#EFEFED] dark:hover:bg-[#191D24] text-[#5B6370] dark:text-[#8E98A8] cursor-pointer"
              title="Toggle section outline"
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
                  Preview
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
                  Edit
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs text-[#5B6370] dark:text-[#8E98A8]">
            <span>{saving ? 'Saving…' : 'Saved'}</span>
            {selected && (
              <button
                type="button"
                onClick={() => handleArchiveSelected(selected)}
                className="inline-flex items-center gap-1 hover:text-red-500 transition-colors cursor-pointer"
                title="Archive document to Trash"
              >
                <Archive className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </header>

        {!selected ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-sm text-[#5B6370] dark:text-[#8E98A8]">
            <p>Select or create a Heckmeck game design specification.</p>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-6 sm:px-10 py-8">
            <article className="max-w-3xl mx-auto space-y-7">
              {/* Document Header */}
              <div className="space-y-3 pb-5 border-b border-[#DFE1DC] dark:border-[#252A34]">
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

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="text-[#5B6370] dark:text-[#8E98A8]">
                    {GAME_DESIGN_CATEGORIES.find((c) => c.id === selected.category)?.label}
                  </span>
                  <span className="text-[#5B6370] dark:text-[#8E98A8]">·</span>
                  <div className="inline-flex items-center gap-1">
                    {DECISION_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => commit(selected, { decisionStatus: opt.id })}
                        className={`px-2 py-0.5 rounded text-xs transition-colors cursor-pointer ${
                          selected.decisionStatus === opt.id
                            ? `bg-white dark:bg-[#191D24] border border-[#DFE1DC] dark:border-[#252A34] font-medium ${opt.tone}`
                            : 'text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Specification Body */}
              {mode === 'write' ? (
                <textarea
                  rows={16}
                  value={contentDraft}
                  onChange={(e) => setContentDraft(e.target.value)}
                  onBlur={() => {
                    if (contentDraft !== selected.content) {
                      commit(selected, { content: contentDraft });
                    }
                  }}
                  maxLength={20000}
                  placeholder="Write specification in Markdown (supports $math$, tables, and [[ClassName]] links)…"
                  className="w-full p-4 text-sm font-mono leading-relaxed rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] focus:outline-none focus:border-blue-500 resize-y"
                />
              ) : (
                <div
                  onClick={handleProseClick}
                  className="studio-prose min-h-[160px]"
                  dangerouslySetInnerHTML={{
                    __html:
                      renderedHtml ||
                      '<p class="opacity-50">Empty specification — switch to Edit to draft rules or flows.</p>',
                  }}
                />
              )}

              {/* Embedded Live Canvases */}
              <section className="pt-5 border-t border-[#DFE1DC] dark:border-[#252A34] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                    Embedded Canvases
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

              {/* Linked Java Architecture Entities */}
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

              {/* Visual Reference Images */}
              <section className="pt-5 border-t border-[#DFE1DC] dark:border-[#252A34] space-y-3">
                <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                  Visual References
                </h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const cleaned = newImgUrl.trim();
                    if (!cleaned || selected.referenceImages.length >= 12) return;
                    commit(selected, {
                      referenceImages: [...selected.referenceImages, cleaned],
                    });
                    setNewImgUrl('');
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="url"
                    value={newImgUrl}
                    onChange={(e) => setNewImgUrl(e.target.value)}
                    placeholder="Attach reference image URL (https://…)"
                    className="flex-1 px-3 py-1.5 text-xs font-mono rounded border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={!newImgUrl.trim()}
                    className="px-3 py-1.5 text-xs font-medium rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] disabled:opacity-40 cursor-pointer"
                  >
                    Attach
                  </button>
                </form>

                {selected.referenceImages.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {selected.referenceImages.map((url, idx) => (
                      <div
                        key={idx}
                        className="relative group border border-[#DFE1DC] dark:border-[#252A34] rounded-md overflow-hidden bg-white dark:bg-[#13161B]"
                      >
                        {!brokenUrls[url] ? (
                          <img
                            src={url}
                            alt={`Reference ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            onError={() => setBrokenUrls((p) => ({ ...p, [url]: true }))}
                            className="w-full h-44 object-cover"
                          />
                        ) : (
                          <div className="h-44 flex flex-col items-center justify-center gap-1.5 text-xs text-[#5B6370]">
                            <ImageIcon className="w-5 h-5 opacity-60" />
                            <span className="truncate max-w-[220px] font-mono">{url}</span>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            commit(selected, {
                              referenceImages: selected.referenceImages.filter((_, i) => i !== idx),
                            })
                          }
                          className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 px-2 py-0.5 text-[11px] rounded bg-black/70 text-white cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </article>
          </div>
        )}
      </main>
    </div>
  );
};
