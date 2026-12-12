import { flushActivity } from './lib/activityStore';
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, query } from 'firebase/firestore';
import {
  BookOpen,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Compass,
  FolderKanban,
  GraduationCap,
  Home,
  Keyboard,
  LogOut,
  Monitor,
  Moon,
  PenTool,
  Search,
  Settings,
  Sun,
  Terminal,
  WifiOff,
  RefreshCw,
} from 'lucide-react';
import {
  auth,
  db,
  flushPendingWritesSafe,
  handleFirestoreError,
  OperationType,
  safeSignOutAndCleanupCache,
  testConnection,
} from './lib/firebase';
import { clearStudioCache } from './lib/studioCache';
import {
  broadcastAuthSync,
  clearUserLocalSessionData,
  clearTutorialChapter,
  consumeInterruptedTutorial,
  getLastSignedInUid,
  hasCompletedTutorial,
  hasVisitedWorkspace,
  loadUserResumeState,
  loadTutorialChapter,
  markTutorialCompleted,
  markWorkspaceVisited,
  saveUserResumeState,
  saveTutorialChapter,
  setTutorialActive,
  setLastSignedInUid,
  subscribeAuthSync,
  type UserResumeState,
} from './lib/userSessionPrefs';
import {
  TUTORIAL_CANVAS_ID,
  clearTutorialViewports,
  getTutorialSandboxState,
  resetTutorialSandbox,
  startTutorialSandbox,
  stopTutorialSandbox,
  subscribeTutorialSandbox,
  type TutorialSandboxState,
} from './lib/tutorialSandboxStore';
import type { TutorialChapter } from './components/tutorial/tutorialSteps';
import { TUTORIAL_CHAPTER_ROOMS, TUTORIAL_ROOM_NAMES } from './components/tutorial/tutorialMeta';
import { fetchWorkspace, seedHeckmeckDraftStarter } from './lib/workspaceService';
import {
  AUTHORIZED_MCP_EMAIL,
  WORKSPACE_ID,
  type ArchitectureNode,
  type CanvasMeta,
  type StudioRoom,
  type Workspace,
  type WorkspaceMember,
} from './types/studio';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { CanvasWorkspace } from './components/canvas/CanvasWorkspace';
import { OverviewDashboard } from './components/OverviewDashboard';
import { StudioFeedbackProvider, useStudioFeedback } from './components/ui/StudioFeedback';
import { CommandPalette } from './components/ui/CommandPalette';
import { useNewVersionAvailable } from './lib/appVersion';
import { StudioTooltip } from './components/ui/StudioTooltip';
import { KeyboardShortcutsModal } from './components/ui/KeyboardShortcutsModal';
import { StudioSegmentedControl } from './components/ui/StudioSegmentedControl';
import {
  createNavHistory,
  formatShortcut,
  pushNavEntry,
  stepNavHistory,
  type NavHistoryEntry,
  type NavHistoryState,
  type ThemePreference,
} from './lib/studioNavigation';

const loadArchitectureRoom = () =>
  import('./components/architecture/ArchitectureRoom').then((m) => ({ default: m.ArchitectureRoom }));
const loadGameDesignRoom = () =>
  import('./components/gamedesign/GameDesignRoom').then((m) => ({ default: m.GameDesignRoom }));
const loadWorkDivisionRoom = () =>
  import('./components/work/WorkDivisionRoom').then((m) => ({ default: m.WorkDivisionRoom }));
const loadNotebookRoom = () =>
  import('./components/notebook/NotebookRoom').then((m) => ({ default: m.NotebookRoom }));
const loadSettingsModal = () =>
  import('./components/WorkspaceSettingsModal').then((m) => ({ default: m.WorkspaceSettingsModal }));
const loadGameTutorialOverlay = () =>
  import('./components/tutorial/GameTutorialOverlay').then((m) => ({
    default: m.GameTutorialOverlay,
  }));
const loadOwnerMcpPanel = () =>
  import('./components/mcp/OwnerMcpPanel').then((m) => ({ default: m.OwnerMcpPanel }));

function preloadRoomChunk(room: StudioRoom): Promise<void> {
  if (room === 'architecture') return loadArchitectureRoom().then(() => {});
  if (room === 'game-design') return loadGameDesignRoom().then(() => {});
  if (room === 'work') return loadWorkDivisionRoom().then(() => {});
  if (room === 'notebook') return loadNotebookRoom().then(() => {});
  return Promise.resolve();
}

// Code-split secondary rooms, modals, in-app tutorial HUD, and owner-only MCP console
const ArchitectureRoom = lazy(loadArchitectureRoom);
const GameDesignRoom = lazy(loadGameDesignRoom);
const WorkDivisionRoom = lazy(loadWorkDivisionRoom);
const NotebookRoom = lazy(loadNotebookRoom);
const WorkspaceSettingsModal = lazy(loadSettingsModal);
const GameTutorialOverlay = lazy(loadGameTutorialOverlay);
const OwnerMcpPanel = lazy(loadOwnerMcpPanel);

const ROOMS: { id: StudioRoom; label: string; shortcut?: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', shortcut: 'Alt+0', icon: Home },
  { id: 'canvas', label: 'Design Canvas', shortcut: 'Alt+1', icon: PenTool },
  { id: 'architecture', label: 'Java Architecture', shortcut: 'Alt+2', icon: Boxes },
  { id: 'game-design', label: 'Game Design', shortcut: 'Alt+3', icon: Compass },
  { id: 'work', label: 'Work Division', shortcut: 'Alt+4', icon: FolderKanban },
  { id: 'notebook', label: 'Notebook', shortcut: 'Alt+5', icon: BookOpen },
];

function RoomLoadingFallback() {
  return (
    <div className="studio-room-in flex h-full w-full flex-col gap-4 p-6 bg-[#F6F6F4] dark:bg-[#0D0F12]">
      <div className="h-5 w-44 rounded-md bg-black/[0.06] dark:bg-white/[0.06] animate-pulse" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 flex-1 max-h-[340px]">
        <div className="rounded-lg bg-black/[0.04] dark:bg-white/[0.04] animate-pulse" />
        <div className="rounded-lg bg-black/[0.04] dark:bg-white/[0.04] animate-pulse md:col-span-2" />
      </div>
    </div>
  );
}

function StudioApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [offline, setOffline] = useState(false);

  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [workspaceChecked, setWorkspaceChecked] = useState(false);
  const [accessEpoch, setAccessEpoch] = useState(0);

  // Core shared collections only (secondary rooms attach their own lazy listeners on open)
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [canvases, setCanvases] = useState<CanvasMeta[]>([]);
  const [archNodes, setArchNodes] = useState<ArchitectureNode[]>([]);

  // Strictly local per-user navigation & resume state
  const [activeRoom, setActiveRoom] = useState<StudioRoom>('overview');
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null);
  const [selectedArchId, setSelectedArchId] = useState<string | null>(null);
  const [selectedGameDocId, setSelectedGameDocId] = useState<string | null>(null);
  const [selectedWorkItemId, setSelectedWorkItemId] = useState<string | null>(null);
  const [selectedNotebookId, setSelectedNotebookId] = useState<string | null>(null);
  const [savedResume, setSavedResume] = useState<UserResumeState | null>(null);
  const [practiceState, setPracticeState] = useState<TutorialSandboxState | null>(null);
  const [practiceViewKey, setPracticeViewKey] = useState(0);
  const [savedChapter, setSavedChapter] = useState<TutorialChapter | null>(null);
  const [tutorialDone, setTutorialDone] = useState(false);
  const [mcpConsoleOpen, setMcpConsoleOpen] = useState(false);
  const [unsyncedSignOutPrompt, setUnsyncedSignOutPrompt] = useState(false);

  const { toast, clearToasts, setToastOffsetBottom, flushDirtyDrafts } = useStudioFeedback();
  // A newer deploy is live: this tab's bundle may write data the current rules reject.
  const newVersionAvailable = useNewVersionAvailable();
  const [reloadingForUpdate, setReloadingForUpdate] = useState(false);
  const reloadForUpdate = useCallback(async () => {
    setReloadingForUpdate(true);
    // Try to save drafts first, but never let an offline save block the reload: unsaved drafts
    // are also kept in this browser and restored (and merged) after the reload.
    await Promise.race([flushDirtyDrafts(), new Promise((r) => window.setTimeout(r, 2500))]);
    window.location.reload();
  }, [flushDirtyDrafts]);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandInitialQuery, setCommandInitialQuery] = useState('');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [canvasMenuOpen, setCanvasMenuOpen] = useState(false);
  const [railMenuOpen, setRailMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [themePref, setThemePrefState] = useState<ThemePreference>(() => {
    if (typeof window === 'undefined') return 'dark';
    try {
      const saved = localStorage.getItem('heckmeck-theme');
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch { /* Storage is optional. */ }
    return 'dark';
  });
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true
  );
  const isDark = themePref === 'system' ? systemDark : themePref === 'dark';

  const [navHistory, setNavHistory] = useState<NavHistoryState>(() =>
    createNavHistory({ room: 'overview' })
  );

  const initializedForUidRef = useRef<string | null>(null);
  const prePracticeSnapshotRef = useRef<{
    room: StudioRoom;
    canvasId: string | null;
    archId: string | null;
    gameDocId: string | null;
    workItemId: string | null;
    notebookId: string | null;
  } | null>(null);
  const tutorialNavigationRunRef = useRef(0);
  const roomNavigationRunRef = useRef(0);
  const startPracticeRef = useRef<() => void>(() => {});

  const [exploring, setExploring] = useState(false);
  const practiceMode = Boolean(practiceState?.active);

  useEffect(() => {
    return subscribeTutorialSandbox((next) => {
      setPracticeState(next);
    });
  }, []);

  // Sync appearance preference & live OS theme updates when set to System
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    try {
      localStorage.setItem('heckmeck-theme', themePref);
    } catch {
      // ignore storage error
    }
  }, [isDark, themePref]);

  const setThemePref = useCallback((pref: ThemePreference) => {
    setThemePrefState(pref);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemePrefState(isDark ? 'light' : 'dark');
  }, [isDark]);

  // Multi-tab auth sync: flush pending writes and clear memory caches cleanly on sibling sign-out
  useEffect(() => {
    return subscribeAuthSync((msg) => {
      if (msg.type === 'sign-out' || msg.type === 'account-switch') {
        if (getTutorialSandboxState()) { clearStudioCache(); return; }
        flushPendingWritesSafe(2000).finally(() => {
          clearStudioCache();
        });
      }
    });
  }, []);

  // Raise floating toast stack above bottom-right Canvas viewport bar when on Design Canvas
  useEffect(() => {
    setToastOffsetBottom(practiceMode && !exploring ? 264 : activeRoom === 'canvas' ? 56 : 18);
  }, [activeRoom, practiceMode, exploring, setToastOffsetBottom]);

  const openCommandPalette = useCallback((initial = '') => {
    setShortcutsOpen(false);
    setRailMenuOpen(false);
    setCanvasMenuOpen(false);
    setCommandInitialQuery(initial);
    setCommandOpen(true);
  }, []);

  // Global Cmd/Ctrl+K, Cmd/Ctrl+P (Quick Open), Cmd/Ctrl+Shift+P (Commands >), & ? Shortcuts Guide
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && key === 'k') {
        e.preventDefault();
        if (commandOpen && !commandInitialQuery) {
          setCommandOpen(false);
        } else {
          openCommandPalette('');
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && key === 'p') {
        e.preventDefault();
        openCommandPalette(e.shiftKey ? '>' : '');
        return;
      }
      if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
          return;
        }
        e.preventDefault();
        setCommandOpen(false);
        setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [commandOpen, commandInitialQuery, openCommandPalette]);

  // Escape dismisses floating Canvas Studio menu or Rail Utility menu
  useEffect(() => {
    if (!canvasMenuOpen && !railMenuOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setCanvasMenuOpen(false);
        setRailMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [canvasMenuOpen, railMenuOpen]);

  // Live browser online/offline recovery listener with calm reconnect sync toast
  useEffect(() => {
    const onOffline = () => {
      setOffline(true);
      toast({
        message: 'You are offline',
        description: 'Changes stay queued locally until connection returns.',
        tone: 'warning',
        durationMs: 4200,
      });
    };
    const onOnline = () => {
      setOffline(false);
      if (getTutorialSandboxState()) return;
      flushPendingWritesSafe(3000).finally(() => {
        toast({
          message: 'Back online — workspace synced',
          tone: 'success',
          durationMs: 2800,
        });
      });
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [toast]);

  // Startup connection validation & Auth subscription
  useEffect(() => {
    testConnection().then((res) => setOffline(res.offline || (typeof navigator !== 'undefined' && !navigator.onLine)));
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      const currentPractice = getTutorialSandboxState();
      if (currentPractice && (!nextUser || nextUser.uid !== currentPractice.uid)) {
        clearToasts();
        setTutorialActive(currentPractice.uid, false);
        stopTutorialSandbox();
      }
      const prevUid = getLastSignedInUid();
      if (nextUser?.uid && prevUid && prevUid !== nextUser.uid) {
        // Account switch detected on same browser: isolate in-memory caches immediately
        clearStudioCache();
        broadcastAuthSync({ type: 'account-switch', nextUid: nextUser.uid, ts: Date.now() });
      }
      if (nextUser?.uid) {
        setLastSignedInUid(nextUser.uid);
      }
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, [clearToasts]);

  // Check workspace existence & membership on sign-in (with UID-verified cache isolation)
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setWorkspace(null);
      setMembers([]);
      setCanvases([]);
      setArchNodes([]);
      setMcpConsoleOpen(false);
      initializedForUidRef.current = null;
      setWorkspaceChecked(true);
      return;
    }
    let alive = true;
    setWorkspaceChecked(false);
    fetchWorkspace({ uid: user.uid, email: user.email })
      .then((ws) => {
        if (!alive) return;
        setWorkspace(ws);
        setWorkspaceChecked(true);
      })
      .catch(() => {
        if (!alive) return;
        setWorkspaceChecked(true);
      });
    return () => {
      alive = false;
    };
  }, [authReady, user?.uid, user?.email, accessEpoch]);

  const isMember = useMemo(
    () => Boolean(user && workspace && workspace.memberUids.includes(user.uid)),
    [user, workspace]
  );

  useEffect(() => {
    if (!user?.uid || !isMember) return;
    setSavedChapter(loadTutorialChapter(user.uid));
    if (consumeInterruptedTutorial(user.uid)) {
      toast({ message: 'Phiên thực hành đã dừng khi tải lại trang.', action: { label: 'Tiếp tục', onClick: () => startPracticeRef.current() } });
    }
  }, [user?.uid, isMember, toast]);

  // Strict single-account owner check (UI gate only — real security is enforced on server + Firestore rules)
  const isMcpOwner = useMemo(
    () =>
      Boolean(
        user &&
          workspace &&
          user.emailVerified &&
          (user.email || '').trim().toLowerCase() === AUTHORIZED_MCP_EMAIL &&
          workspace.ownerUid === user.uid
      ),
    [user, workspace]
  );

  // Restore exact last active workspace room & document for returning users; show Overview on first visit
  useEffect(() => {
    if (!user || !isMember) return;
    if (initializedForUidRef.current === user.uid) return;
    initializedForUidRef.current = user.uid;

    const visited = hasVisitedWorkspace(user.uid);
    const prevResume = loadUserResumeState(user.uid);
    setSavedResume(prevResume);
    setTutorialDone(hasCompletedTutorial(user.uid));

    if (!visited) {
      markWorkspaceVisited(user.uid);
      setActiveRoom('overview');
    } else if (prevResume) {
      setActiveRoom(prevResume.room);
      if (prevResume.canvasId) setActiveCanvasId(prevResume.canvasId);
      if (prevResume.archId) setSelectedArchId(prevResume.archId);
      if (prevResume.gameDocId) setSelectedGameDocId(prevResume.gameDocId);
      if (prevResume.workItemId) setSelectedWorkItemId(prevResume.workItemId);
      if (prevResume.notebookPageId) setSelectedNotebookId(prevResume.notebookPageId);
    } else {
      setActiveRoom('canvas');
    }
  }, [user, isMember]);

  // Continuously persist per-user resume pointer so returning users resume right where they left off
  // (Never overwrite real resume state while inside client-only Practice Mode!)
  useEffect(() => {
    if (!user || !isMember || practiceMode || initializedForUidRef.current !== user.uid) return;
    const nextState: UserResumeState = {
      room: activeRoom,
      canvasId: activeCanvasId,
      archId: selectedArchId,
      gameDocId: selectedGameDocId,
      workItemId: selectedWorkItemId,
      notebookPageId: selectedNotebookId,
      updatedAt: Date.now(),
    };
    saveUserResumeState(user.uid, nextState);
    if (activeRoom !== 'overview') {
      setSavedResume(nextState);
    }
  }, [
    user,
    isMember,
    practiceMode,
    activeRoom,
    activeCanvasId,
    selectedArchId,
    selectedGameDocId,
    selectedWorkItemId,
    selectedNotebookId,
  ]);

  // Attach ONLY the 4 essential core Firestore listeners (secondary rooms subscribe lazily when opened)
  useEffect(() => {
    if (!authReady || !user || !isMember || practiceMode) return;
    const base = `workspaces/${WORKSPACE_ID}`;

    const unsubs = [
      onSnapshot(
        doc(db, 'workspaces', WORKSPACE_ID),
        (snap) => {
          if (snap.exists()) {
            setWorkspace({ id: snap.id, ...(snap.data() as Omit<Workspace, 'id'>) });
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, base)
      ),
      onSnapshot(
        query(collection(db, 'workspaces', WORKSPACE_ID, 'members'), limit(10)),
        (snap) => setMembers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkspaceMember, 'id'>) }))),
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/members`)
      ),
      onSnapshot(
        query(collection(db, 'workspaces', WORKSPACE_ID, 'canvases'), limit(100)),
        (snap) => setCanvases(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CanvasMeta, 'id'>) }))),
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/canvases`)
      ),
      onSnapshot(
        query(collection(db, 'workspaces', WORKSPACE_ID, 'architectureNodes'), limit(200)),
        (snap) =>
          setArchNodes(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ArchitectureNode, 'id'>) }))),
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/architectureNodes`)
      ),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user?.uid, isMember, practiceMode]);

  // Silently warm lazy room JS bundles during browser idle time (NEVER preloads MCP bundle for teammates)
  useEffect(() => {
    if (!isMember) return;
    const warm = () => {
      void Promise.allSettled([loadArchitectureRoom(), loadGameDesignRoom(), loadWorkDivisionRoom(), loadNotebookRoom()]);
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 1800 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = globalThis.setTimeout(warm, 1200);
    return () => globalThis.clearTimeout(timer);
  }, [isMember]);

  const navigateToRoom = useCallback(
    (room: StudioRoom) => {
      const roomRun = ++roomNavigationRunRef.current;
      if (room !== activeRoom) {
        void flushDirtyDrafts();
      }
      if (practiceMode && room !== 'canvas') {
        void preloadRoomChunk(room).then(() => {
          if (roomRun === roomNavigationRunRef.current && getTutorialSandboxState()) setActiveRoom(room);
        }).catch(() => {
          if (roomRun === roomNavigationRunRef.current) toast({ message: 'Chưa mở được phòng. Kiểm tra mạng rồi thử lại.', tone: 'error' });
        });
      } else {
        setActiveRoom(room);
      }
      setCanvasMenuOpen(false);
      setRailMenuOpen(false);
    },
    [activeRoom, flushDirtyDrafts, practiceMode, toast]
  );

  // Track room & document navigation history for VS Code-style Back / Forward (Alt+Left / Alt+Right)
  useEffect(() => {
    if (!isMember) return;
    const entry: NavHistoryEntry = {
      room: activeRoom,
      canvasId: activeCanvasId,
      archId: selectedArchId,
      gameDocId: selectedGameDocId,
      workItemId: selectedWorkItemId,
      notebookId: selectedNotebookId,
    };
    setNavHistory((prev) => pushNavEntry(prev, entry));
  }, [
    isMember,
    activeRoom,
    activeCanvasId,
    selectedArchId,
    selectedGameDocId,
    selectedWorkItemId,
    selectedNotebookId,
  ]);

  const applyHistoryEntry = useCallback(
    (entry: NavHistoryEntry) => {
      // Stepping can swap documents inside the same room, so always save pending typing first
      void flushDirtyDrafts();
      const applyEntry = () => {
        if (entry.canvasId !== undefined) setActiveCanvasId(entry.canvasId);
        if (entry.archId !== undefined) setSelectedArchId(entry.archId);
        if (entry.gameDocId !== undefined) setSelectedGameDocId(entry.gameDocId);
        if (entry.workItemId !== undefined) setSelectedWorkItemId(entry.workItemId);
        if (entry.notebookId !== undefined) setSelectedNotebookId(entry.notebookId);
        setActiveRoom(entry.room);
        setCanvasMenuOpen(false);
        setRailMenuOpen(false);
      };
      if (!practiceMode) { applyEntry(); return; }
      const roomRun = ++roomNavigationRunRef.current;
      void preloadRoomChunk(entry.room).then(() => {
        if (roomRun === roomNavigationRunRef.current && getTutorialSandboxState()) applyEntry();
      }).catch(() => {
        if (roomRun === roomNavigationRunRef.current) toast({ message: 'Chưa mở được phòng. Kiểm tra mạng rồi thử lại.', tone: 'error' });
      });
    },
    [flushDirtyDrafts, practiceMode, toast]
  );

  const canGoBack = navHistory.index > 0;
  const canGoForward = navHistory.index < navHistory.entries.length - 1;

  const handleGoBack = useCallback(() => {
    const { state, entry } = stepNavHistory(navHistory, -1);
    if (!entry) return;
    setNavHistory(state);
    applyHistoryEntry(entry);
  }, [navHistory, applyHistoryEntry]);

  const handleGoForward = useCallback(() => {
    const { state, entry } = stepNavHistory(navHistory, 1);
    if (!entry) return;
    setNavHistory(state);
    applyHistoryEntry(entry);
  }, [navHistory, applyHistoryEntry]);

  // Quick keyboard room switching Alt+0..5 & History navigation Alt+Left / Alt+Right
  useEffect(() => {
    if (!isMember) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key === 'ArrowLeft') {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;
        // Let Canvas handle Alt+ArrowLeft for forced viewport panning
        if (activeRoom === 'canvas') return;
        e.preventDefault();
        handleGoBack();
        return;
      }
      if (e.key === 'ArrowRight') {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;
        if (activeRoom === 'canvas') return;
        e.preventDefault();
        handleGoForward();
        return;
      }
      const map: Record<string, StudioRoom> = {
        '0': 'overview',
        '1': 'canvas',
        '2': 'architecture',
        '3': 'game-design',
        '4': 'work',
        '5': 'notebook',
      };
      if (map[e.key]) {
        e.preventDefault();
        navigateToRoom(map[e.key]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMember, practiceMode, activeRoom, navigateToRoom, handleGoBack, handleGoForward]);

  const handleOpenCanvas = useCallback(
    (canvasId: string) => {
      setActiveCanvasId(canvasId);
      navigateToRoom('canvas');
    },
    [navigateToRoom]
  );

  const handleOpenArchEntity = useCallback(
    (archId: string) => {
      setSelectedArchId(archId);
      navigateToRoom('architecture');
    },
    [navigateToRoom]
  );

  const handleOpenWorkItem = useCallback(
    (itemId: string) => {
      setSelectedWorkItemId(itemId);
      navigateToRoom('work');
    },
    [navigateToRoom]
  );

  const handleOpenGameDoc = useCallback(
    (docId: string) => {
      setSelectedGameDocId(docId);
      navigateToRoom('game-design');
    },
    [navigateToRoom]
  );

  const handleOpenNotebookPage = useCallback(
    (pageId: string) => {
      setSelectedNotebookId(pageId);
      navigateToRoom('notebook');
    },
    [navigateToRoom]
  );

  const handleResumeLast = useCallback(() => {
    if (!savedResume || savedResume.room === 'overview') {
      navigateToRoom('canvas');
      return;
    }
    if (savedResume.canvasId) setActiveCanvasId(savedResume.canvasId);
    if (savedResume.archId) setSelectedArchId(savedResume.archId);
    if (savedResume.gameDocId) setSelectedGameDocId(savedResume.gameDocId);
    if (savedResume.workItemId) setSelectedWorkItemId(savedResume.workItemId);
    if (savedResume.notebookPageId) setSelectedNotebookId(savedResume.notebookPageId);
    navigateToRoom(savedResume.room);
  }, [savedResume, navigateToRoom]);

  const handleToggleCanvasMenu = useCallback(() => {
    setCanvasMenuOpen((v) => !v);
  }, []);

  const handleStartPractice = useCallback(async (free = false) => {
    setExploring(free);
    if (!user) return;
    roomNavigationRunRef.current += 1;
    tutorialNavigationRunRef.current += 1;
    clearToasts();
    await flushDirtyDrafts();
    if (!practiceMode) {
      prePracticeSnapshotRef.current = {
        room: activeRoom,
        canvasId: activeCanvasId,
        archId: selectedArchId,
        gameDocId: selectedGameDocId,
        workItemId: selectedWorkItemId,
        notebookId: selectedNotebookId,
      };
    }
    const selfMember = members.find((m) => m.uid === user.uid);
    const displayName = selfMember?.displayName || user.displayName || 'Bạn';
    flushActivity();
    startTutorialSandbox(user.uid, displayName);
    setSavedChapter(loadTutorialChapter(user.uid));
    setTutorialActive(user.uid, !free);
    setCanvasMenuOpen(false);
    setMcpConsoleOpen(false);
    setSettingsOpen(false);
    setActiveCanvasId(TUTORIAL_CANVAS_ID);
    setSelectedArchId(null);
    setSelectedGameDocId(null);
    setSelectedWorkItemId(null);
    setSelectedNotebookId(null);
    setActiveRoom(free ? 'overview' : 'canvas');
    setPracticeViewKey((value) => value + 1);
    // Practice documents and real documents must never share one Back/Forward trail
    setNavHistory(createNavHistory({ room: free ? 'overview' : 'canvas', canvasId: TUTORIAL_CANVAS_ID }));
  }, [
    user,
    practiceMode,
    activeRoom,
    activeCanvasId,
    selectedArchId,
    selectedGameDocId,
    selectedWorkItemId,
    selectedNotebookId,
    members,
    clearToasts,
    flushDirtyDrafts,
  ]);
  startPracticeRef.current = handleStartPractice;

  const handleResetPractice = useCallback(() => {
    if (!user) return;
    roomNavigationRunRef.current += 1;
    tutorialNavigationRunRef.current += 1;
    clearToasts();
    const selfMember = members.find((m) => m.uid === user.uid);
    resetTutorialSandbox(user.uid, selfMember?.displayName || user.displayName || 'Bạn');
    setActiveCanvasId(TUTORIAL_CANVAS_ID);
    setSelectedArchId(null);
    setSelectedGameDocId(null);
    setSelectedWorkItemId(null);
    setSelectedNotebookId(null);
    setActiveRoom('canvas');
    setPracticeViewKey((value) => value + 1);
  }, [user, members, clearToasts]);

  const handleExitPractice = useCallback(
    (markComplete = false) => {
      roomNavigationRunRef.current += 1;
      tutorialNavigationRunRef.current += 1;
      clearToasts();
      void flushDirtyDrafts();
      stopTutorialSandbox();
      if (user) {
        setTutorialActive(user.uid, false);
        if (markComplete) { clearTutorialChapter(user.uid); setSavedChapter(null); }
        else if (!exploring && savedChapter) toast({ message: `Đã nhớ chỗ bạn dừng ở ${TUTORIAL_ROOM_NAMES[TUTORIAL_CHAPTER_ROOMS[savedChapter]]}.` });
      }
      setCanvasMenuOpen(false);
      if (markComplete && user) {
        markTutorialCompleted(user.uid);
        setTutorialDone(true);
      }
      const prev = prePracticeSnapshotRef.current;
      prePracticeSnapshotRef.current = null;
      setNavHistory(createNavHistory(prev ? { ...prev } : { room: 'overview' }));
      if (prev) {
        setActiveRoom(prev.room);
        setActiveCanvasId(prev.canvasId);
        setSelectedArchId(prev.archId);
        setSelectedGameDocId(prev.gameDocId);
        setSelectedWorkItemId(prev.workItemId);
        setSelectedNotebookId(prev.notebookId);
      } else {
        setActiveRoom('overview');
        setActiveCanvasId(null);
      }
    },
    [user, clearToasts, flushDirtyDrafts, toast, savedChapter, exploring]
  );

  const handleTutorialGoTo = useCallback(async (
    target: { room: StudioRoom; archId?: string; gameDocId?: string; workItemId?: string; notebookId?: string },
    opts?: { remount?: boolean; onPhase?: (phase: 'saving' | 'opening') => void }
  ) => {
    const roomRun = ++roomNavigationRunRef.current;
    const navigationRun = ++tutorialNavigationRunRef.current;
    opts?.onPhase?.('saving');
    await Promise.race([flushDirtyDrafts(), new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('Draft flush timed out')), 8000))]);
    opts?.onPhase?.('opening');
    await Promise.race([preloadRoomChunk(target.room), new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('Room load timed out')), 8000))]);
    if (navigationRun !== tutorialNavigationRunRef.current || roomRun !== roomNavigationRunRef.current || !getTutorialSandboxState()) return;
    if (opts?.remount) {
      clearTutorialViewports();
      setPracticeViewKey((value) => value + 1);
    }
    if (target.room === 'canvas') setActiveCanvasId(TUTORIAL_CANVAS_ID);
    if (target.archId) setSelectedArchId(target.archId);
    if (target.gameDocId) setSelectedGameDocId(target.gameDocId);
    if (target.workItemId) setSelectedWorkItemId(target.workItemId);
    if (target.notebookId) setSelectedNotebookId(target.notebookId);
    setCanvasMenuOpen(false);
    setActiveRoom(target.room);
  }, [flushDirtyDrafts]);

  const handleChapterChange = useCallback((chapter: TutorialChapter) => {
    if (!user) return;
    saveTutorialChapter(user.uid, chapter);
    setSavedChapter(chapter);
  }, [user]);

  const handleClearTutorialProgress = useCallback(() => {
    if (!user) return;
    clearTutorialChapter(user.uid);
    setSavedChapter(null);
  }, [user]);

  const handleSafeSignOut = useCallback(
    async (force = false) => {
      await flushDirtyDrafts();
      stopTutorialSandbox();
      setUnsyncedSignOutPrompt(false);
      const uid = user?.uid;
      const result = await safeSignOutAndCleanupCache({
        force,
        beforeSignOut: () => {
          clearStudioCache();
          clearUserLocalSessionData(uid);
          broadcastAuthSync({ type: 'sign-out', uid, ts: Date.now() });
        },
      });
      if (!result.signedOut && result.hadUnsyncedWrites) {
        setUnsyncedSignOutPrompt(true);
      }
    },
    [user?.uid, flushDirtyDrafts]
  );

  if (!authReady || !user || !isMember || !workspace) {
    return (
      <AuthGate
        user={user}
        authReady={authReady}
        workspace={workspace}
        workspaceChecked={workspaceChecked}
        offline={offline}
        onAccessGranted={() => setAccessEpoch((n) => n + 1)}
      />
    );
  }

  const handleSeedStarter = async () => {
    const firstCanvasId = await seedHeckmeckDraftStarter(user.uid);
    setActiveCanvasId(firstCanvasId);
    setActiveRoom('canvas');
  };

  const isEmptyFreshWorkspace =
    !practiceMode &&
    !workspace.seededStarter &&
    canvases.filter((c) => !c.archived).length === 0 &&
    archNodes.filter((a) => !a.archived).length === 0;

  const effectiveMembers = practiceState ? practiceState.members : members;
  const effectiveCanvases = practiceState ? practiceState.canvases : canvases;
  const effectiveArchNodes = practiceState ? practiceState.archNodes : archNodes;
  const visibleRooms = ROOMS;

  return (
    <div
      className={`flex h-screen w-screen overflow-hidden bg-[#F6F6F4] dark:bg-[#0D0F12] text-[#14171C] dark:text-[#ECEFF4] ${
        practiceMode ? 'pt-9' : ''
      }`}
    >
      {/* Compact 48px Studio Rail ONLY on non-canvas rooms so Canvas keeps 95-100% of screen space */}
      {activeRoom !== 'canvas' && (
        <nav
          aria-label="Studio navigation"
          className="w-12 shrink-0 border-r border-[#DFE1DC] dark:border-[#232833] bg-white/90 dark:bg-[#13161B]/95 backdrop-blur-md flex flex-col items-center py-2.5 justify-between z-20"
        >
          <div className="flex flex-col items-center gap-1 w-full">
            <StudioTooltip label="Quick Open & Commands" shortcut="Mod+K" side="right">
              <button
                type="button"
                data-tour="rail-search-btn"
                onClick={() => openCommandPalette('')}
                aria-label="Quick Open and Commands"
                className="studio-press w-9 h-9 rounded-[8px] flex items-center justify-center text-[#5B6370] dark:text-[#8E98A8] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] hover:text-[#14171C] dark:hover:text-[#ECEFF4] cursor-pointer mb-1"
              >
                <Search className="w-4 h-4" />
              </button>
            </StudioTooltip>
            {visibleRooms.map((room) => {
              const Icon = room.icon;
              const active = activeRoom === room.id;
              return (
                <div key={room.id} className="relative w-full flex justify-center">
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-[2.5px] rounded-r bg-[#181B20] dark:bg-[#ECEFF4]"
                    />
                  )}
                  <StudioTooltip label={room.label} shortcut={room.shortcut} side="right">
                    <button
                      type="button"
                      data-tour={`rail-room-${room.id}`}
                      aria-label={room.label}
                      aria-current={active ? 'page' : undefined}
                      onMouseEnter={() => { void preloadRoomChunk(room.id).catch(() => {}); }}
                      onFocus={() => { void preloadRoomChunk(room.id).catch(() => {}); }}
                      onClick={() => navigateToRoom(room.id)}
                      className={`studio-press w-9 h-9 rounded-[8px] flex items-center justify-center transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#EFEFED] dark:bg-[#1E232D] text-[#14171C] dark:text-[#F2F4F8] shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                          : 'text-[#666E7B] dark:text-[#8A94A6] hover:bg-[#F3F3F0] dark:hover:bg-[#191D24] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </button>
                  </StudioTooltip>
                </div>
              );
            })}
          </div>

          <div className="flex flex-col items-center gap-1.5">
            {/* Owner-Only MCP Entry — NEVER rendered for other accounts or inside Practice Mode */}
            {!practiceMode && isMcpOwner && (
              <StudioTooltip label="Remote MCP Access" side="right">
                <button
                  type="button"
                  onMouseEnter={() => loadOwnerMcpPanel()}
                  onClick={() => setMcpConsoleOpen(true)}
                  aria-label="Remote MCP Access"
                  className="studio-press w-9 h-9 rounded-[8px] flex items-center justify-center text-[#666E7B] dark:text-[#8A94A6] hover:bg-[#F3F3F0] dark:hover:bg-[#191D24] hover:text-[#14171C] dark:hover:text-[#ECEFF4] cursor-pointer"
                >
                  <Terminal className="w-4 h-4" />
                </button>
              </StudioTooltip>
            )}

            {/* Calm Consolidated Workspace & Preferences Trigger (decluttered Apple/Linear pattern) */}
            {(() => {
              const selfMember = effectiveMembers.find((m) => m.uid === user.uid);
              const initials = (selfMember?.displayName || user.displayName || user.email || 'U')
                .trim()
                .slice(0, 2)
                .toUpperCase();
              return (
                <StudioTooltip label="Studio Preferences & Account" side="right" disabled={railMenuOpen}>
                  <button
                    type="button"
                    aria-label="Studio preferences and account"
                    aria-expanded={railMenuOpen}
                    onMouseEnter={() => {
                      loadSettingsModal();
                      loadGameTutorialOverlay();
                    }}
                    onClick={() => setRailMenuOpen((v) => !v)}
                    className={`studio-press w-9 h-9 rounded-[9px] flex items-center justify-center transition-colors cursor-pointer ${
                      railMenuOpen
                        ? 'bg-[#EFEFED] dark:bg-[#1E232D] ring-1 ring-black/10 dark:ring-white/15'
                        : 'hover:bg-[#EFEFED] dark:hover:bg-[#191D24]'
                    }`}
                  >
                    <span
                      style={{ backgroundColor: selfMember?.color || '#2563EB' }}
                      className="w-6 h-6 rounded-full text-[10px] font-semibold text-white flex items-center justify-center shadow-xs"
                    >
                      {initials}
                    </span>
                  </button>
                </StudioTooltip>
              );
            })()}
          </div>
        </nav>
      )}

      {/* Frosted Bottom-Left Studio Preferences & Account Popover */}
      {activeRoom !== 'canvas' && railMenuOpen && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setRailMenuOpen(false)} />
          <div className="studio-popover-up-in studio-glass-strong fixed bottom-3 left-14 z-40 w-[252px] p-1.5 rounded-[14px] text-xs text-[#14171C] dark:text-[#ECEFF4]">
            <div className="px-2.5 py-2 border-b border-black/[0.07] dark:border-white/[0.08] mb-1">
              <div className="font-semibold text-[12px] truncate">
                {effectiveMembers.find((m) => m.uid === user.uid)?.displayName || user.displayName || 'Studio Member'}
              </div>
              <div className="text-[11px] text-[#666E7B] dark:text-[#8A94A6] truncate">
                {practiceMode ? 'Chế độ Thực hành (Bản test)' : `${workspace.title} · ${members.length}/3 members`}
              </div>
            </div>

            <div className="px-2 py-1.5">
              <div className="text-[10.5px] font-medium text-[#7C8594] dark:text-[#7E8899] mb-1.5">
                Appearance
              </div>
              <StudioSegmentedControl<ThemePreference>
                ariaLabel="Theme appearance"
                compact
                value={themePref}
                onChange={setThemePref}
                options={[
                  { id: 'system', label: 'Auto', icon: <Monitor className="w-3 h-3" /> },
                  { id: 'light', label: 'Light', icon: <Sun className="w-3 h-3" /> },
                  { id: 'dark', label: 'Dark', icon: <Moon className="w-3 h-3" /> },
                ]}
              />
            </div>

            <div className="my-1 mx-1.5 h-px bg-black/[0.07] dark:bg-white/[0.08]" />

            <button
              type="button"
              onClick={() => {
                setRailMenuOpen(false);
                setShortcutsOpen(true);
              }}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-[7px] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2 font-medium">
                <Keyboard className="w-3.5 h-3.5 opacity-75" />
                Keyboard Shortcuts
              </span>
              <kbd className="font-mono text-[10px] text-[#7C8594]">?</kbd>
            </button>

            {!practiceMode && (
              <button
                type="button"
                onClick={() => {
                  setRailMenuOpen(false);
                  handleStartPractice();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[7px] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer font-medium"
              >
                <GraduationCap className="w-3.5 h-3.5 opacity-75" />
                Hướng dẫn thực hành (VI)
              </button>
            )}

            {!practiceMode && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setRailMenuOpen(false);
                    setSettingsOpen(true);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[7px] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer font-medium"
                >
                  <Settings className="w-3.5 h-3.5 opacity-75" />
                  Workspace Settings &amp; Backup
                </button>
                <div className="my-1 mx-1.5 h-px bg-black/[0.07] dark:bg-white/[0.08]" />
                <button
                  type="button"
                  onClick={() => {
                    setRailMenuOpen(false);
                    handleSafeSignOut(false);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[7px] text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer font-medium"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </>
            )}
          </div>
        </>
      )}

      {/* Primary Room Viewport */}
      <div className="relative flex-1 min-w-0 h-full overflow-hidden">
        {/* Quiet Offline Connectivity Notice */}
        {newVersionAvailable && (
          <div
            role="status"
            className={`studio-popover-in fixed ${offline && !practiceMode ? 'top-12' : 'top-3'} left-1/2 -translate-x-1/2 z-[60] inline-flex items-center gap-2.5 pl-3 pr-1.5 py-1.5 rounded-[8px] border border-blue-500/35 bg-white/95 dark:bg-[#121722]/95 text-[#14171C] dark:text-[#ECEFF4] backdrop-blur-md text-[11.5px] font-medium shadow-sm`}
          >
            <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            A new version of Heckmeck Studio is available
            <button
              type="button"
              onClick={() => void reloadForUpdate()}
              disabled={reloadingForUpdate}
              className="studio-btn-primary px-2 py-0.5 text-[11px]"
            >
              {reloadingForUpdate ? 'Saving…' : 'Reload'}
            </button>
          </div>
        )}
        {offline && !practiceMode && (
          <div className="studio-popover-in fixed top-3 left-1/2 -translate-x-1/2 z-[60] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-amber-500/35 bg-amber-50/95 dark:bg-[#231D12]/95 text-amber-800 dark:text-amber-300 backdrop-blur-md text-[11.5px] font-medium shadow-sm">
            <WifiOff className="w-3.5 h-3.5" />
            Offline — changes queued locally
          </div>
        )}

        {activeRoom === 'overview' && (
          <div key={practiceState?.sessionId ?? 'room-overview'} className="studio-room-in h-full w-full">
            <OverviewDashboard
              uid={user.uid}
              workspace={workspace}
              practice={practiceState}
              members={effectiveMembers}
              canvases={effectiveCanvases}
              archNodes={effectiveArchNodes}
              resumeState={practiceMode ? null : savedResume}
              onExplore={() => handleStartPractice(true)}
              onOpenNote={handleOpenNotebookPage}
              onOpenSpec={handleOpenGameDoc}
              tutorialDone={tutorialDone}
              isMcpOwner={!practiceMode && isMcpOwner}
              onResumeLast={handleResumeLast}
              onOpenRoom={navigateToRoom}
              onOpenCanvas={handleOpenCanvas}
              onOpenArchEntity={handleOpenArchEntity}
              onOpenWorkItem={handleOpenWorkItem}
              onOpenCommandPalette={() => openCommandPalette('')}
              onStartTutorial={handleStartPractice}
              onOpenMcpConsole={!practiceMode && isMcpOwner ? () => setMcpConsoleOpen(true) : undefined}
            />
          </div>
        )}

        {activeRoom === 'canvas' && (
          <CanvasWorkspace
            key={practiceState ? `practice-${practiceState.sessionId}-${practiceViewKey}` : 'live'}
            uid={user.uid}
            canvases={effectiveCanvases}
            activeCanvasId={activeCanvasId}
            onSelectCanvas={setActiveCanvasId}
            archNodes={effectiveArchNodes}
            isDark={isDark}
            onOpenArchEntity={handleOpenArchEntity}
            members={effectiveMembers}
            practiceItems={practiceState?.workItems}
            onOpenTask={handleOpenWorkItem}
            onToggleStudioNav={handleToggleCanvasMenu}
            canGoBack={canGoBack}
            canGoForward={canGoForward}
            onGoBack={handleGoBack}
            onGoForward={handleGoForward}
            practiceMode={practiceMode}
          />
        )}

        {activeRoom !== 'canvas' && activeRoom !== 'overview' && (
          <Suspense fallback={<RoomLoadingFallback />}>
            <div key={`room-${activeRoom}-${practiceState ? `practice-${practiceState.sessionId}-${practiceViewKey}` : 'live'}`} data-tutorial-room={activeRoom} className="studio-room-in h-full w-full">
              {activeRoom === 'architecture' && (
                <ArchitectureRoom
                  uid={user.uid}
                  nodes={effectiveArchNodes}
                  canvases={effectiveCanvases}
                  members={effectiveMembers}
                  selectedNodeId={selectedArchId}
                  onSelectNode={setSelectedArchId}
                  onOpenCanvas={handleOpenCanvas}
                  canGoBack={canGoBack}
                  canGoForward={canGoForward}
                  onGoBack={handleGoBack}
                  onGoForward={handleGoForward}
                  practiceMode={practiceMode}
                />
              )}

              {activeRoom === 'game-design' && (
                <GameDesignRoom
                  uid={user.uid}
                  canvases={effectiveCanvases}
                  archNodes={effectiveArchNodes}
                  onOpenCanvas={handleOpenCanvas}
                  onOpenArchEntity={handleOpenArchEntity}
                  initialSelectedId={selectedGameDocId}
                  onSelectedIdChange={setSelectedGameDocId}
                  canGoBack={canGoBack}
                  canGoForward={canGoForward}
                  onGoBack={handleGoBack}
                  onGoForward={handleGoForward}
                  practiceMode={practiceMode}
                />
              )}

              {activeRoom === 'work' && (
                <WorkDivisionRoom
                  uid={user.uid}
                  members={effectiveMembers}
                  archNodes={effectiveArchNodes}
                  canvases={effectiveCanvases}
                  onOpenArchEntity={handleOpenArchEntity}
                  onOpenCanvas={handleOpenCanvas}
                  initialSelectedId={selectedWorkItemId}
                  onSelectedIdChange={setSelectedWorkItemId}
                  canGoBack={canGoBack}
                  canGoForward={canGoForward}
                  onGoBack={handleGoBack}
                  onGoForward={handleGoForward}
                  practiceMode={practiceMode}
                />
              )}

              {activeRoom === 'notebook' && (
                <NotebookRoom
                  uid={user.uid}
                  canvases={effectiveCanvases}
                  archNodes={effectiveArchNodes}
                  onOpenCanvas={handleOpenCanvas}
                  onOpenArchEntity={handleOpenArchEntity}
                  initialSelectedId={selectedNotebookId}
                  onSelectedIdChange={setSelectedNotebookId}
                  canGoBack={canGoBack}
                  canGoForward={canGoForward}
                  onGoBack={handleGoBack}
                  onGoForward={handleGoForward}
                  practiceMode={practiceMode}
                />
              )}
            </div>
          </Suspense>
        )}

        {/* Unsynchronized Offline Writes Guard on Sign-Out (Never silently discards changes) */}
        {unsyncedSignOutPrompt && (
          <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-xl border border-amber-500/40 bg-white dark:bg-[#13161B] p-4 shadow-xl text-xs space-y-2.5">
            <p className="font-semibold text-amber-700 dark:text-amber-300">
              Pending local edits have not finished syncing
            </p>
            <p className="text-[#5B6370] dark:text-[#8E98A8] leading-relaxed">
              Signing out right now could discard unsynchronized offline changes. Reconnect to finish syncing, or sign out anyway.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setUnsyncedSignOutPrompt(false)}
                className="studio-btn-secondary px-3 py-1.5 text-xs"
              >
                Stay Signed In
              </button>
              <button
                type="button"
                onClick={() => handleSafeSignOut(true)}
                className="studio-btn-danger px-3 py-1.5 text-xs"
              >
                Force Sign Out
              </button>
            </div>
          </div>
        )}

        {/* Explicit one-time draft starter bar shown ONLY when workspace is completely empty */}
        {isEmptyFreshWorkspace && (
          <div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-4 py-2.5 rounded-xl border border-[#E2E4DF] dark:border-[#252A34] bg-white/95 dark:bg-[#13161B]/95 backdrop-blur-sm text-xs shadow-sm">
            <span className="text-[#5B6370] dark:text-[#8E98A8]">
              Workspace is blank. Load optional Heckmeck draft starter?
            </span>
            <button
              type="button"
              onClick={handleSeedStarter}
              className="studio-btn-primary px-3 py-1.5 text-xs"
            >
              Load Draft Starter
            </button>
          </div>
        )}

        {/* On-Demand Floating Studio Menu for Canvas Mode (preserves ~95% pure canvas area) */}
        {activeRoom === 'canvas' && canvasMenuOpen && (
          <>
            <div
              className="fixed inset-0 z-30"
              onClick={() => setCanvasMenuOpen(false)}
            />
            <div
              className={`studio-popover-in studio-glass-strong fixed ${
                practiceMode ? 'top-[92px]' : 'top-14'
              } left-3 z-40 w-[264px] p-1.5 rounded-[14px] text-xs`}
            >
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-[#5B6370] dark:text-[#8E98A8] flex items-center justify-between gap-2">
                <span className="truncate">
                  {practiceMode ? 'Chế độ Thực hành (Bản test)' : `${workspace.title} · ${members.length}/3`}
                </span>
                <span className="inline-flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    disabled={!canGoBack}
                    onClick={handleGoBack}
                    aria-label="Navigate back"
                    className="p-0.5 rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canGoForward}
                    onClick={handleGoForward}
                    aria-label="Navigate forward"
                    className="p-0.5 rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </span>
              </div>
              <button
                type="button"
                onClick={() => openCommandPalette('')}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-[7px] text-[#14171C] dark:text-[#ECEFF4] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Search className="w-3.5 h-3.5 text-[#666E7B] dark:text-[#8A94A6]" />
                  Quick Open…
                </span>
                <kbd className="font-mono text-[10px] text-[#7C8594]">{formatShortcut('Mod+K')}</kbd>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCanvasMenuOpen(false);
                  setShortcutsOpen(true);
                }}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-[7px] text-[#14171C] dark:text-[#ECEFF4] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Keyboard className="w-3.5 h-3.5 text-[#666E7B] dark:text-[#8A94A6]" />
                  Keyboard Shortcuts
                </span>
                <kbd className="font-mono text-[10px] text-[#7C8594]">?</kbd>
              </button>
              <div className="my-1 mx-1.5 h-px bg-black/[0.07] dark:bg-white/[0.08]" />
              {visibleRooms.map((room) => {
                const Icon = room.icon;
                return (
                  <button
                    key={room.id}
                    type="button"
                    data-tour={`canvas-menu-room-${room.id}`}
                    onMouseEnter={() => { void preloadRoomChunk(room.id).catch(() => {}); }}
                    onClick={() => navigateToRoom(room.id)}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-[7px] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer ${
                      activeRoom === room.id
                        ? 'bg-black/[0.06] dark:bg-white/[0.09] text-[#14171C] dark:text-[#F2F4F8] font-medium'
                        : ''
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Icon className="w-3.5 h-3.5" />
                      {room.label}
                    </span>
                    {room.shortcut && (
                      <span className="font-mono text-[10px] text-[#5B6370] dark:text-[#8E98A8]">
                        {formatShortcut(room.shortcut)}
                      </span>
                    )}
                  </button>
                );
              })}
              <div className="my-1 mx-1.5 h-px bg-black/[0.07] dark:bg-white/[0.08]" />
              <div className="px-2 py-1.5">
                <StudioSegmentedControl<ThemePreference>
                  ariaLabel="Theme appearance"
                  compact
                  value={themePref}
                  onChange={setThemePref}
                  options={[
                    { id: 'system', label: 'Auto', icon: <Monitor className="w-3 h-3" /> },
                    { id: 'light', label: 'Light', icon: <Sun className="w-3 h-3" /> },
                    { id: 'dark', label: 'Dark', icon: <Moon className="w-3 h-3" /> },
                  ]}
                />
              </div>
              <div className="my-1 mx-1.5 h-px bg-black/[0.07] dark:bg-white/[0.08]" />
              {!practiceMode && (
                <button
                  type="button"
                  onMouseEnter={() => loadGameTutorialOverlay()}
                  onClick={() => handleStartPractice()}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[7px] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <GraduationCap className="w-3.5 h-3.5 text-[#666E7B] dark:text-[#8A94A6]" />
                  Hướng dẫn thực hành (VI)
                </button>
              )}

              {/* Owner-Only MCP Entry — NEVER rendered for teammates or in Practice Mode */}
              {!practiceMode && isMcpOwner && (
                <button
                  type="button"
                  onMouseEnter={() => loadOwnerMcpPanel()}
                  onClick={() => {
                    setMcpConsoleOpen(true);
                    setCanvasMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[7px] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <Terminal className="w-3.5 h-3.5 text-[#666E7B] dark:text-[#8A94A6]" />
                  Remote MCP Access
                </button>
              )}

              {!practiceMode && (
                <>
                  <button
                    type="button"
                    onMouseEnter={() => loadSettingsModal()}
                    onClick={() => {
                      setSettingsOpen(true);
                      setCanvasMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[7px] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    Workspace, Invites &amp; Backup
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSafeSignOut(false)}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[7px] text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>

      {/* Live In-App Game-Style Spotlight Vietnamese Tutorial HUD (Zero Firestore writes) */}
      {practiceState && (
        <Suspense fallback={null}>
          <GameTutorialOverlay
            sandbox={practiceState}
            initiallyFree={exploring}
            activeRoom={activeRoom}
            activeCanvasId={activeCanvasId}
            canvasMenuOpen={canvasMenuOpen}
            commandOpen={commandOpen}
            savedChapter={savedChapter}
            onGoTo={handleTutorialGoTo}
            onChapterChange={handleChapterChange}
            onClearProgress={handleClearTutorialProgress}
            onResetSandbox={handleResetPractice}
            onExit={() => handleExitPractice(false)}
            onComplete={() => handleExitPractice(true)}
          />
        </Suspense>
      )}

      {/* Owner-Only Private MCP Console (Lazy-loaded & rendered ONLY for trieuan0505@gmail.com + ownerUid) */}
      {!practiceMode && isMcpOwner && mcpConsoleOpen && (
        <Suspense fallback={null}>
          <OwnerMcpPanel
            open={mcpConsoleOpen}
            user={user}
            onClose={() => setMcpConsoleOpen(false)}
          />
        </Suspense>
      )}

      {/* On-Demand Code-Split Workspace Settings, Invites, Trash & Full Backup Modal */}
      {!practiceMode && settingsOpen && (
        <Suspense fallback={null}>
          <WorkspaceSettingsModal
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            uid={user.uid}
            workspace={workspace}
            members={members}
            canvases={canvases}
            archNodes={archNodes}
            onSeedStarter={!workspace.seededStarter ? handleSeedStarter : undefined}
          />
        </Suspense>
      )}
      {/* Global Cmd+K / Cmd+P Spotlight Command Palette (0 extra Firestore reads) */}
      <CommandPalette
        open={commandOpen}
        initialQuery={commandInitialQuery}
        onClose={() => setCommandOpen(false)}
        canvases={effectiveCanvases}
        archNodes={effectiveArchNodes}
        practiceState={practiceState}
        isDark={isDark}
        themePref={themePref}
        isMcpOwner={!practiceMode && isMcpOwner}
        practiceMode={practiceMode}
        onOpenRoom={navigateToRoom}
        onOpenCanvas={handleOpenCanvas}
        onOpenArchEntity={handleOpenArchEntity}
        onOpenWorkItem={handleOpenWorkItem}
        onOpenGameDoc={handleOpenGameDoc}
        onOpenNotebookPage={handleOpenNotebookPage}
        onToggleTheme={toggleTheme}
        onSetThemePref={setThemePref}
        onStartTutorial={handleStartPractice}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenMcpConsole={!practiceMode && isMcpOwner ? () => setMcpConsoleOpen(true) : undefined}
      />

      {/* Global Keyboard Shortcuts Guide Modal (? key) */}
      <KeyboardShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StudioFeedbackProvider>
        <StudioApp />
      </StudioFeedbackProvider>
    </ErrorBoundary>
  );
}
