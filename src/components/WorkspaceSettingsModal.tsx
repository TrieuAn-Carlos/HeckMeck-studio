import React, { useCallback, useEffect, useRef, useState } from 'react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import {
  Check,
  Copy,
  Download,
  History,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { db } from '../lib/firebase';
import {
  createWorkspaceSnapshotRecord,
  deleteArchitectureNode,
  deleteCanvasPermanent,
  deleteGameDesignDoc,
  deleteNotebookPage,
  deleteWorkItem,
  exportFullWorkspaceBackup,
  importWorkspaceBackup,
  updateArchitectureNode,
  updateCanvasMeta,
  updateGameDesignDoc,
  updateMemberProfile,
  updateNotebookPage,
  updateWorkItem,
  updateWorkspaceSettings,
} from '../lib/workspaceService';
import {
  MEMBER_COLORS,
  WORKSPACE_ID,
  type ArchitectureNode,
  type CanvasMeta,
  type GameDesignDoc,
  type NotebookPage,
  type WorkItem,
  type Workspace,
  type WorkspaceMember,
  type WorkspaceSnapshot,
} from '../types/studio';
import { getErrorMessage, useStudioFeedback } from './ui/StudioFeedback';
import { StudioTooltip } from './ui/StudioTooltip';

interface WorkspaceSettingsModalProps {
  open: boolean;
  onClose: () => void;
  uid: string;
  workspace: Workspace;
  members: WorkspaceMember[];
  canvases: CanvasMeta[];
  archNodes: ArchitectureNode[];
  onSeedStarter?: () => Promise<void>;
}

type Tab = 'team' | 'profile' | 'backup' | 'trash';

export const WorkspaceSettingsModal: React.FC<WorkspaceSettingsModalProps> = ({
  open,
  onClose,
  uid,
  workspace,
  members,
  canvases,
  archNodes,
  onSeedStarter,
}) => {
  const { toast, confirm } = useStudioFeedback();
  const [tab, setTab] = useState<Tab>('team');
  const [newEmail, setNewEmail] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [snapLabel, setSnapLabel] = useState('');
  const [snapNotes, setSnapNotes] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // On-demand secondary collections loaded ONLY when Settings opens (0 background listeners)
  const [gameDocs, setGameDocs] = useState<GameDesignDoc[]>([]);
  const [workItems, setWorkItems] = useState<WorkItem[]>([]);
  const [notebookPages, setNotebookPages] = useState<NotebookPage[]>([]);
  const [snapshots, setSnapshots] = useState<WorkspaceSnapshot[]>([]);
  const [loadingAux, setLoadingAux] = useState(false);
  const [auxError, setAuxError] = useState<string | null>(null);

  const me = members.find((m) => m.uid === uid);
  const [displayName, setDisplayName] = useState(me?.displayName || '');
  const [roleLabel, setRoleLabel] = useState(me?.roleLabel || '');
  const [memberColor, setMemberColor] = useState(me?.color || MEMBER_COLORS[0]);

  useEffect(() => {
    if (open && me) {
      setDisplayName(me.displayName);
      setRoleLabel(me.roleLabel || '');
      setMemberColor(me.color || MEMBER_COLORS[0]);
    }
  }, [open, me?.uid, me?.displayName, me?.roleLabel, me?.color]);

  const loadAuxData = useCallback(async () => {
    setLoadingAux(true);
    setAuxError(null);
    try {
      const [snapsRes, gddRes, workRes, nbRes] = await Promise.all([
        getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'snapshots'), limit(30))),
        getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'gameDesignDocs'), limit(100))),
        getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'workItems'), limit(100))),
        getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'notebookPages'), limit(100))),
      ]);
      setSnapshots(snapsRes.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkspaceSnapshot, 'id'>) })));
      setGameDocs(gddRes.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GameDesignDoc, 'id'>) })));
      setWorkItems(workRes.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkItem, 'id'>) })));
      setNotebookPages(nbRes.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotebookPage, 'id'>) })));
    } catch (err) {
      setAuxError(getErrorMessage(err, 'Could not load checkpoints and archived items.'));
    } finally {
      setLoadingAux(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadAuxData();
    }
  }, [open, loadAuxData]);

  // Escape closes settings modal cleanly
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isOwner = workspace.ownerUid === uid;

  const archivedCanvases = canvases.filter((c) => c.archived);
  const archivedArch = archNodes.filter((a) => a.archived);
  const archivedGdd = gameDocs.filter((g) => g.archived);
  const archivedWork = workItems.filter((w) => w.archived);
  const archivedNb = notebookPages.filter((n) => n.archived);
  const totalArchived =
    archivedCanvases.length + archivedArch.length + archivedGdd.length + archivedWork.length + archivedNb.length;

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(workspace.inviteCode);
      setCopied(true);
      toast({ message: 'Invite code copied', tone: 'success', durationMs: 2200 });
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast({ message: 'Copy failed — select code manually', tone: 'warning' });
    }
  };

  const handleAddEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newEmail.trim().toLowerCase();
    if (!cleaned || !cleaned.includes('@') || workspace.allowedEmails.length >= 3) return;
    if (workspace.allowedEmails.includes(cleaned)) return;
    setBusy(true);
    try {
      await updateWorkspaceSettings({
        allowedEmails: [...workspace.allowedEmails, cleaned],
      });
      setNewEmail('');
      setStatusMsg(`Added ${cleaned} to allowlist.`);
      toast({ message: `Added ${cleaned} to allowlist`, tone: 'success' });
    } catch (err) {
      toast({ message: 'Could not invite teammate', description: getErrorMessage(err), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveEmail = async (email: string) => {
    setBusy(true);
    try {
      await updateWorkspaceSettings({
        allowedEmails: workspace.allowedEmails.filter((e) => e !== email),
      });
      toast({ message: `Removed ${email} from allowlist`, tone: 'neutral' });
    } catch (err) {
      toast({ message: 'Could not remove email', description: getErrorMessage(err), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRotateCode = async () => {
    setBusy(true);
    try {
      await updateWorkspaceSettings({}, { oldCode: workspace.inviteCode, ownerUid: uid });
      setStatusMsg('Invite code rotated.');
      toast({ message: 'Invite code rotated', tone: 'success' });
    } catch (err) {
      toast({ message: 'Could not rotate invite code', description: getErrorMessage(err), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await updateMemberProfile(uid, {
        displayName: displayName || me?.displayName || 'Teammate',
        roleLabel,
        color: memberColor,
        photoURL: me?.photoURL || '',
      });
      setStatusMsg('Profile updated.');
      toast({ message: 'Profile saved', tone: 'success' });
    } catch (err) {
      toast({ message: 'Could not save profile', description: getErrorMessage(err), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleExportBackup = async () => {
    setBusy(true);
    setStatusMsg('');
    try {
      const data = await exportFullWorkspaceBackup();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `heckmeck-studio-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg('Full workspace JSON backup downloaded.');
      toast({ message: 'Full workspace backup downloaded', tone: 'success' });
    } catch (err) {
      toast({ message: 'Backup export failed', description: getErrorMessage(err), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setStatusMsg('');
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const restored = await importWorkspaceBackup(uid, json);
      await loadAuxData();
      setStatusMsg(`Restored ${restored} workspace items from backup.`);
      toast({ message: `Restored ${restored} workspace items`, tone: 'success' });
    } catch (err) {
      const msg = getErrorMessage(err, 'Failed to import backup file.');
      setStatusMsg(msg);
      toast({ message: 'Backup restore failed', description: msg, tone: 'error' });
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCreateSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapLabel.trim()) return;
    setBusy(true);
    try {
      await createWorkspaceSnapshotRecord(uid, snapLabel, snapNotes, {
        canvases: canvases.filter((c) => !c.archived).length,
        architectureNodes: archNodes.filter((a) => !a.archived).length,
        gameDesignDocs: gameDocs.filter((g) => !g.archived).length,
        workItems: workItems.filter((w) => !w.archived).length,
        notebookPages: notebookPages.filter((n) => !n.archived).length,
      });
      setSnapLabel('');
      setSnapNotes('');
      await loadAuxData();
      setStatusMsg('Checkpoint logged.');
      toast({ message: 'Milestone checkpoint logged', tone: 'success' });
    } catch (err) {
      toast({ message: 'Could not log checkpoint', description: getErrorMessage(err), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handlePermanentDelete = async (label: string, fn: () => Promise<void>, refreshAux = false) => {
    const accepted = await confirm({
      title: 'Delete permanently?',
      description: `"${label}" will be permanently removed from Heckmeck Studio and cannot be recovered.`,
      confirmLabel: 'Delete Permanently',
      destructive: true,
    });
    if (!accepted) return;
    try {
      await fn();
      if (refreshAux) await loadAuxData();
      toast({ message: `Permanently deleted "${label}"`, tone: 'neutral' });
    } catch (err) {
      toast({ message: 'Could not delete item', description: getErrorMessage(err), tone: 'error' });
    }
  };

  const handleRestoreItem = async (label: string, fn: () => Promise<void>, refreshAux = false) => {
    try {
      await fn();
      if (refreshAux) await loadAuxData();
      toast({ message: `Restored "${label}"`, tone: 'success' });
    } catch (err) {
      toast({ message: 'Could not restore item', description: getErrorMessage(err), tone: 'error' });
    }
  };

  return (
    <div
      className="studio-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="studio-modal-in w-full max-w-xl max-h-[82vh] flex flex-col border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] rounded-[14px] shadow-[0_24px_64px_rgba(0,0,0,0.34)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#DFE1DC] dark:border-[#252A34]">
          <div className="flex items-center gap-4">
            <h2 className="text-sm font-semibold text-[#14171C] dark:text-[#ECEFF4]">
              Workspace
            </h2>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'team', label: `Team (${members.length}/3)` },
                  { id: 'profile', label: 'My Profile' },
                  { id: 'backup', label: 'Backup' },
                  { id: 'trash', label: `Trash (${totalArchived})` },
                ] as { id: Tab; label: string }[]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id);
                    setStatusMsg('');
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    tab === t.id
                      ? 'bg-[#EFEFED] dark:bg-[#1E232C] text-[#14171C] dark:text-[#ECEFF4]'
                      : 'text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <StudioTooltip label="Close" shortcut="Esc" side="bottom">
            <button
              type="button"
              onClick={onClose}
              className="studio-press p-1 rounded text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] cursor-pointer"
              aria-label="Close workspace settings"
            >
              <X className="w-4 h-4" />
            </button>
          </StudioTooltip>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {auxError && (tab === 'backup' || tab === 'trash') && (
            <div className="rounded-md border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
              <span className="truncate">{auxError}</span>
              <button
                type="button"
                onClick={() => void loadAuxData()}
                className="studio-press shrink-0 inline-flex items-center gap-1 font-medium underline cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Retry
              </button>
            </div>
          )}
          {tab === 'team' && (
            <>
              <div>
                <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4] mb-2.5">
                  Active Members ({members.length} of 3)
                </h3>
                <div className="divide-y divide-[#DFE1DC] dark:divide-[#252A34] border border-[#DFE1DC] dark:border-[#252A34] rounded-md">
                  {members.map((m) => (
                    <div key={m.uid} className="flex items-center justify-between px-3.5 py-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: m.color }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#14171C] dark:text-[#ECEFF4] truncate">
                            {m.displayName} {m.uid === uid ? '(You)' : ''}
                          </div>
                          <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
                            {m.roleLabel || 'Developer'}
                            {m.uid === workspace.ownerUid ? ' · Lead' : ''}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4] mb-2">
                  Shareable Invite Code
                </h3>
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-3 py-2 text-xs font-mono rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] text-[#14171C] dark:text-[#ECEFF4]">
                    {workspace.inviteCode}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="studio-press inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  {isOwner && (
                    <StudioTooltip label="Generate a new invite code" side="top">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleRotateCode}
                        className="studio-press inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Rotate
                      </button>
                    </StudioTooltip>
                  )}
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4] mb-2">
                  Email Allowlist ({workspace.allowedEmails.length}/3)
                </h3>
                <div className="space-y-1.5 mb-2.5">
                  {workspace.allowedEmails.map((em) => (
                    <div
                      key={em}
                      className="flex items-center justify-between px-3 py-1.5 text-xs rounded-md border border-[#DFE1DC] dark:border-[#252A34]"
                    >
                      <span className="font-mono text-[11px]">{em}</span>
                      {isOwner && workspace.allowedEmails.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveEmail(em)}
                          className="text-[11px] text-[#5B6370] hover:text-red-500 cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                {isOwner && workspace.allowedEmails.length < 3 && (
                  <form onSubmit={handleAddEmail} className="flex gap-2">
                    <input
                      type="email"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="teammate@university.edu"
                      className="flex-1 px-3 py-1.5 text-xs rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="submit"
                      disabled={busy || !newEmail.trim()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Invite
                    </button>
                  </form>
                )}
              </div>

              {!workspace.seededStarter && onSeedStarter && (
                <div className="pt-4 border-t border-[#DFE1DC] dark:border-[#252A34] flex items-center justify-between gap-4">
                  <div className="text-xs text-[#5B6370] dark:text-[#8E98A8]">
                    Load optional Heckmeck draft architecture, UML classes, and unverified rule outlines.
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await onSeedStarter();
                        setStatusMsg('Heckmeck draft starter loaded.');
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Load Draft Starter
                  </button>
                </div>
              )}
            </>
          )}

          {tab === 'profile' && (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div>
                <label className="block text-xs font-medium mb-1.5">Display Name</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={80}
                  className="w-full px-3 py-2 text-xs rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5">Team Focus / Role</label>
                <input
                  type="text"
                  value={roleLabel}
                  onChange={(e) => setRoleLabel(e.target.value)}
                  maxLength={60}
                  placeholder="e.g. Core Rules & State Engine"
                  className="w-full px-3 py-2 text-xs rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5">Identity Marker Color</label>
                <div className="flex items-center gap-2">
                  {MEMBER_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setMemberColor(c)}
                      className={`w-6 h-6 rounded-md cursor-pointer ${
                        memberColor === c ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-[#13161B]' : ''
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
              >
                Save Profile
              </button>
            </form>
          )}

          {tab === 'backup' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleExportBackup}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md bg-[#14171C] text-white dark:bg-[#ECEFF4] dark:text-[#0D0F12] hover:opacity-90 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Full JSON Backup
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Restore from JSON
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json"
                  className="hidden"
                  onChange={handleImportBackup}
                />
              </div>

              <form onSubmit={handleCreateSnapshot} className="space-y-2.5 pt-4 border-t border-[#DFE1DC] dark:border-[#252A34]">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <History className="w-3.5 h-3.5" />
                  <span>Log Milestone Checkpoint</span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={snapLabel}
                    onChange={(e) => setSnapLabel(e.target.value)}
                    placeholder="e.g. Pre-milestone-1 class diagram freeze"
                    maxLength={120}
                    className="flex-1 px-3 py-1.5 text-xs rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={busy || !snapLabel.trim()}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
                  >
                    Log
                  </button>
                </div>
                <input
                  type="text"
                  value={snapNotes}
                  onChange={(e) => setSnapNotes(e.target.value)}
                  placeholder="Optional checkpoint note"
                  maxLength={500}
                  className="w-full px-3 py-1.5 text-xs rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
                />
              </form>

              {loadingAux && snapshots.length === 0 ? (
                <div className="space-y-2" aria-busy="true">
                  <div className="h-12 rounded-md bg-black/[0.04] dark:bg-white/[0.04] animate-pulse" />
                  <div className="h-12 rounded-md bg-black/[0.04] dark:bg-white/[0.04] animate-pulse" />
                </div>
              ) : snapshots.length > 0 && (
                <div className="divide-y divide-[#DFE1DC] dark:divide-[#252A34] border border-[#DFE1DC] dark:border-[#252A34] rounded-md">
                  {snapshots.map((s) => (
                    <div key={s.id} className="px-3.5 py-2.5 text-xs">
                      <div className="font-medium">{s.label}</div>
                      {s.notes && <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] mt-0.5">{s.notes}</div>}
                      <div className="text-[11px] font-mono tabular-nums text-[#5B6370] dark:text-[#8E98A8] mt-1">
                        {s.counts.canvases} canvases · {s.counts.architectureNodes} arch · {s.counts.gameDesignDocs} specs · {s.counts.workItems} work · {s.counts.notebookPages} pages
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'trash' && (
            <div className="space-y-4">
              {loadingAux && totalArchived === 0 ? (
                <div className="space-y-2" aria-busy="true">
                  <div className="h-9 rounded-md bg-black/[0.04] dark:bg-white/[0.04] animate-pulse" />
                  <div className="h-9 rounded-md bg-black/[0.04] dark:bg-white/[0.04] animate-pulse" />
                </div>
              ) : totalArchived === 0 ? (
                <p className="text-xs text-[#5B6370] dark:text-[#8E98A8]">
                  Trash is empty. Archived canvases, entities, specs, and notes appear here for recovery.
                </p>
              ) : (
                <div className="divide-y divide-[#DFE1DC] dark:divide-[#252A34] border border-[#DFE1DC] dark:border-[#252A34] rounded-md">
                  {archivedCanvases.map((c) => (
                    <div key={c.id} className="flex items-center justify-between px-3.5 py-2 text-xs">
                      <span>Canvas · {c.name}</span>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => handleRestoreItem(c.name, () => updateCanvasMeta(uid, c.id, { archived: false }))}
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePermanentDelete(c.name, () => deleteCanvasPermanent(c.id))}
                          className="inline-flex items-center gap-1 text-red-500 hover:underline cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      </div>
                    </div>
                  ))}
                  {archivedArch.map((a) => (
                    <div key={a.id} className="flex items-center justify-between px-3.5 py-2 text-xs">
                      <span>Architecture · {a.name}</span>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleRestoreItem(a.name, () =>
                              updateArchitectureNode(uid, a.id, { archived: false, rev: a.rev + 1 })
                            )
                          }
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePermanentDelete(a.name, () => deleteArchitectureNode(a.id))}
                          className="inline-flex items-center gap-1 text-red-500 hover:underline cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      </div>
                    </div>
                  ))}
                  {archivedGdd.map((g) => (
                    <div key={g.id} className="flex items-center justify-between px-3.5 py-2 text-xs">
                      <span>Game Spec · {g.title}</span>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleRestoreItem(
                              g.title,
                              () => updateGameDesignDoc(uid, g.id, { archived: false, rev: g.rev + 1 }),
                              true
                            )
                          }
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePermanentDelete(g.title, () => deleteGameDesignDoc(g.id), true)}
                          className="inline-flex items-center gap-1 text-red-500 hover:underline cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      </div>
                    </div>
                  ))}
                  {archivedWork.map((w) => (
                    <div key={w.id} className="flex items-center justify-between px-3.5 py-2 text-xs">
                      <span>Work · {w.title}</span>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleRestoreItem(
                              w.title,
                              () => updateWorkItem(uid, w.id, { archived: false, rev: w.rev + 1 }),
                              true
                            )
                          }
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePermanentDelete(w.title, () => deleteWorkItem(w.id), true)}
                          className="inline-flex items-center gap-1 text-red-500 hover:underline cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      </div>
                    </div>
                  ))}
                  {archivedNb.map((n) => (
                    <div key={n.id} className="flex items-center justify-between px-3.5 py-2 text-xs">
                      <span>Notebook · {n.title}</span>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleRestoreItem(
                              n.title,
                              () => updateNotebookPage(uid, n.id, { archived: false, rev: n.rev + 1 }),
                              true
                            )
                          }
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePermanentDelete(n.title, () => deleteNotebookPage(n.id), true)}
                          className="inline-flex items-center gap-1 text-red-500 hover:underline cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {statusMsg && (
            <div className="text-xs text-blue-600 dark:text-blue-400">{statusMsg}</div>
          )}
        </div>
      </div>
    </div>
  );
};
