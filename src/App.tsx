import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, query } from 'firebase/firestore';
import {
  BookOpen,
  Boxes,
  Compass,
  FolderKanban,
  LogOut,
  Moon,
  PenTool,
  Settings,
  Sun,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType, signOutUser, testConnection } from './lib/firebase';
import { clearStudioCache } from './lib/studioCache';
import { fetchWorkspace, seedHeckmeckDraftStarter } from './lib/workspaceService';
import {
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

function preloadRoomChunk(room: StudioRoom) {
  if (room === 'architecture') loadArchitectureRoom();
  else if (room === 'game-design') loadGameDesignRoom();
  else if (room === 'work') loadWorkDivisionRoom();
  else if (room === 'notebook') loadNotebookRoom();
}

// Code-split secondary rooms & settings modal so initial startup only loads the Design Canvas
const ArchitectureRoom = lazy(loadArchitectureRoom);
const GameDesignRoom = lazy(loadGameDesignRoom);
const WorkDivisionRoom = lazy(loadWorkDivisionRoom);
const NotebookRoom = lazy(loadNotebookRoom);
const WorkspaceSettingsModal = lazy(loadSettingsModal);

const ROOMS: { id: StudioRoom; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'canvas', label: 'Design Canvas', icon: PenTool },
  { id: 'architecture', label: 'Java Architecture', icon: Boxes },
  { id: 'game-design', label: 'Game Design', icon: Compass },
  { id: 'work', label: 'Work Division', icon: FolderKanban },
  { id: 'notebook', label: 'Notebook', icon: BookOpen },
];

function RoomLoadingFallback() {
  return (
    <div className="flex h-full w-full items-center justify-center bg-[#F6F6F4] dark:bg-[#0D0F12] text-xs text-[#5B6370] dark:text-[#8E98A8]">
      Loading room…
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

  // Strictly local per-user navigation & visual preferences
  const [activeRoom, setActiveRoom] = useState<StudioRoom>('canvas');
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null);
  const [selectedArchId, setSelectedArchId] = useState<string | null>(null);
  const [canvasMenuOpen, setCanvasMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : true
  );

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => {
      const next = !prev;
      if (next) {
        document.documentElement.classList.add('dark');
        localStorage.setItem('heckmeck-theme', 'dark');
      } else {
        document.documentElement.classList.remove('dark');
        localStorage.setItem('heckmeck-theme', 'light');
      }
      return next;
    });
  }, []);

  // Startup connection validation & Auth subscription
  useEffect(() => {
    testConnection().then((res) => setOffline(res.offline));
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Check workspace existence & membership on sign-in
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setWorkspace(null);
      setWorkspaceChecked(true);
      return;
    }
    let alive = true;
    setWorkspaceChecked(false);
    fetchWorkspace()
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
  }, [authReady, user?.uid, accessEpoch]);

  const isMember = useMemo(
    () => Boolean(user && workspace && workspace.memberUids.includes(user.uid)),
    [user, workspace]
  );

  // Attach ONLY the 4 essential core Firestore listeners (secondary rooms subscribe lazily when opened)
  useEffect(() => {
    if (!authReady || !user || !isMember) return;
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
  }, [authReady, user?.uid, isMember]);

  // Silently warm lazy room JS bundles during browser idle time so switching rooms is instant
  useEffect(() => {
    if (!isMember) return;
    const warm = () => {
      loadArchitectureRoom();
      loadGameDesignRoom();
      loadWorkDivisionRoom();
      loadNotebookRoom();
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 1800 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = globalThis.setTimeout(warm, 1200);
    return () => globalThis.clearTimeout(timer);
  }, [isMember]);

  // Quick keyboard room switching Alt+1..5
  useEffect(() => {
    if (!isMember) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      const map: Record<string, StudioRoom> = {
        '1': 'canvas',
        '2': 'architecture',
        '3': 'game-design',
        '4': 'work',
        '5': 'notebook',
      };
      if (map[e.key]) {
        e.preventDefault();
        setActiveRoom(map[e.key]);
        setCanvasMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMember]);

  const handleOpenCanvas = useCallback((canvasId: string) => {
    setActiveCanvasId(canvasId);
    setActiveRoom('canvas');
    setCanvasMenuOpen(false);
  }, []);

  const handleOpenArchEntity = useCallback((archId: string) => {
    setSelectedArchId(archId);
    setActiveRoom('architecture');
    setCanvasMenuOpen(false);
  }, []);

  const handleToggleCanvasMenu = useCallback(() => {
    setCanvasMenuOpen((v) => !v);
  }, []);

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
  };

  const isEmptyFreshWorkspace =
    !workspace.seededStarter &&
    canvases.filter((c) => !c.archived).length === 0 &&
    archNodes.filter((a) => !a.archived).length === 0;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F6F6F4] dark:bg-[#0D0F12] text-[#14171C] dark:text-[#ECEFF4]">
      {/* Compact 48px Studio Rail ONLY on non-canvas rooms so Canvas gets 95-100% of screen space */}
      {activeRoom !== 'canvas' && (
        <nav
          aria-label="Studio navigation"
          className="w-12 shrink-0 border-r border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex flex-col items-center py-2.5 justify-between z-20"
        >
          <div className="flex flex-col items-center gap-1">
            {ROOMS.map((room) => {
              const Icon = room.icon;
              const active = activeRoom === room.id;
              return (
                <button
                  key={room.id}
                  type="button"
                  onMouseEnter={() => preloadRoomChunk(room.id)}
                  onFocus={() => preloadRoomChunk(room.id)}
                  onClick={() => setActiveRoom(room.id)}
                  title={room.label}
                  className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                      : 'text-[#5B6370] dark:text-[#8E98A8] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </button>
              );
            })}
          </div>

          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? 'Switch to light architectural paper' : 'Switch to dark drafting studio'}
              className="w-9 h-9 rounded-md flex items-center justify-center text-[#5B6370] dark:text-[#8E98A8] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onMouseEnter={() => loadSettingsModal()}
              onClick={() => setSettingsOpen(true)}
              title="Workspace access, backup & trash"
              className="w-9 h-9 rounded-md flex items-center justify-center text-[#5B6370] dark:text-[#8E98A8] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                clearStudioCache();
                signOutUser();
              }}
              title="Sign out"
              className="w-9 h-9 rounded-md flex items-center justify-center text-[#5B6370] dark:text-[#8E98A8] hover:text-red-500 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </nav>
      )}

      {/* Primary Room Viewport */}
      <div className="relative flex-1 min-w-0 h-full overflow-hidden">
        {activeRoom === 'canvas' && (
          <CanvasWorkspace
            uid={user.uid}
            canvases={canvases}
            activeCanvasId={activeCanvasId}
            onSelectCanvas={setActiveCanvasId}
            archNodes={archNodes}
            isDark={isDark}
            onOpenArchEntity={handleOpenArchEntity}
            onToggleStudioNav={handleToggleCanvasMenu}
          />
        )}

        {activeRoom !== 'canvas' && (
          <Suspense fallback={<RoomLoadingFallback />}>
            {activeRoom === 'architecture' && (
              <ArchitectureRoom
                uid={user.uid}
                nodes={archNodes}
                canvases={canvases}
                members={members}
                selectedNodeId={selectedArchId}
                onSelectNode={setSelectedArchId}
                onOpenCanvas={handleOpenCanvas}
              />
            )}

            {activeRoom === 'game-design' && (
              <GameDesignRoom
                uid={user.uid}
                canvases={canvases}
                archNodes={archNodes}
                onOpenCanvas={handleOpenCanvas}
                onOpenArchEntity={handleOpenArchEntity}
              />
            )}

            {activeRoom === 'work' && (
              <WorkDivisionRoom
                uid={user.uid}
                members={members}
                archNodes={archNodes}
                canvases={canvases}
                onOpenArchEntity={handleOpenArchEntity}
                onOpenCanvas={handleOpenCanvas}
              />
            )}

            {activeRoom === 'notebook' && (
              <NotebookRoom
                uid={user.uid}
                canvases={canvases}
                archNodes={archNodes}
                onOpenCanvas={handleOpenCanvas}
                onOpenArchEntity={handleOpenArchEntity}
              />
            )}
          </Suspense>
        )}

        {/* Explicit one-time draft starter bar shown ONLY when workspace is completely empty */}
        {isEmptyFreshWorkspace && (
          <div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-4 py-2.5 rounded-lg border border-[#DFE1DC] dark:border-[#252A34] bg-white/95 dark:bg-[#13161B]/95 backdrop-blur-sm text-xs shadow-sm">
            <span className="text-[#5B6370] dark:text-[#8E98A8]">
              Workspace is blank. Load optional Heckmeck draft starter?
            </span>
            <button
              type="button"
              onClick={handleSeedStarter}
              className="px-3 py-1 rounded bg-blue-600 text-white font-medium hover:bg-blue-500 cursor-pointer whitespace-nowrap"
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
            <div className="fixed top-14 left-3 z-40 w-56 py-1.5 rounded-lg border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] shadow-lg text-xs">
              <div className="px-3 py-1.5 text-[11px] font-medium text-[#5B6370] dark:text-[#8E98A8]">
                {workspace.title} · {members.length}/3 members
              </div>
              <div className="my-1 border-t border-[#DFE1DC] dark:border-[#252A34]" />
              {ROOMS.map((room, idx) => {
                const Icon = room.icon;
                return (
                  <button
                    key={room.id}
                    type="button"
                    onMouseEnter={() => preloadRoomChunk(room.id)}
                    onClick={() => {
                      setActiveRoom(room.id);
                      setCanvasMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer ${
                      activeRoom === room.id ? 'text-blue-600 dark:text-blue-400 font-medium' : ''
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Icon className="w-3.5 h-3.5" />
                      {room.label}
                    </span>
                    <span className="font-mono text-[10px] text-[#5B6370] dark:text-[#8E98A8]">
                      Alt+{idx + 1}
                    </span>
                  </button>
                );
              })}
              <div className="my-1 border-t border-[#DFE1DC] dark:border-[#252A34]" />
              <button
                type="button"
                onClick={() => {
                  toggleTheme();
                  setCanvasMenuOpen(false);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
              >
                {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                {isDark ? 'Light Architectural Paper' : 'Dark Drafting Studio'}
              </button>
              <button
                type="button"
                onMouseEnter={() => loadSettingsModal()}
                onClick={() => {
                  setSettingsOpen(true);
                  setCanvasMenuOpen(false);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" />
                Workspace, Invites & Backup
              </button>
              <button
                type="button"
                onClick={() => {
                  clearStudioCache();
                  signOutUser();
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-red-600 dark:text-red-400 hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </>
        )}
      </div>

      {/* On-Demand Code-Split Workspace Settings, Invites, Trash & Full Backup Modal */}
      {settingsOpen && (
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
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StudioApp />
    </ErrorBoundary>
  );
}
