import type { StudioRoom } from '../types/studio';

export interface UserResumeState {
  room: StudioRoom;
  canvasId?: string | null;
  archId?: string | null;
  gameDocId?: string | null;
  workItemId?: string | null;
  notebookPageId?: string | null;
  updatedAt: number;
}

const RESUME_PREFIX = 'heckmeck-resume-v1:';
const ONBOARDED_PREFIX = 'heckmeck-onboarded-v1:';
const TUTORIAL_DONE_PREFIX = 'heckmeck-tutorial-done-v1:';
const LAST_UID_KEY = 'heckmeck-last-uid-v1';
const AUTH_SYNC_CHANNEL = 'heckmeck-auth-sync-v1';

export function getLastSignedInUid(): string | null {
  try {
    return localStorage.getItem(LAST_UID_KEY);
  } catch {
    return null;
  }
}

export function setLastSignedInUid(uid: string | null): void {
  try {
    if (uid) {
      localStorage.setItem(LAST_UID_KEY, uid);
    } else {
      localStorage.removeItem(LAST_UID_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function loadUserResumeState(uid: string): UserResumeState | null {
  try {
    const raw = localStorage.getItem(`${RESUME_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserResumeState>;
    const validRooms: StudioRoom[] = ['overview', 'canvas', 'architecture', 'game-design', 'work', 'notebook'];
    if (!parsed.room || !validRooms.includes(parsed.room)) return null;
    return {
      room: parsed.room,
      canvasId: typeof parsed.canvasId === 'string' ? parsed.canvasId : null,
      archId: typeof parsed.archId === 'string' ? parsed.archId : null,
      gameDocId: typeof parsed.gameDocId === 'string' ? parsed.gameDocId : null,
      workItemId: typeof parsed.workItemId === 'string' ? parsed.workItemId : null,
      notebookPageId: typeof parsed.notebookPageId === 'string' ? parsed.notebookPageId : null,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveUserResumeState(uid: string, state: UserResumeState): void {
  try {
    localStorage.setItem(`${RESUME_PREFIX}${uid}`, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export function hasVisitedWorkspace(uid: string): boolean {
  try {
    return localStorage.getItem(`${ONBOARDED_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function markWorkspaceVisited(uid: string): void {
  try {
    localStorage.setItem(`${ONBOARDED_PREFIX}${uid}`, '1');
  } catch {
    // ignore storage errors
  }
}

export function hasCompletedTutorial(uid: string): boolean {
  try {
    return localStorage.getItem(`${TUTORIAL_DONE_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function markTutorialCompleted(uid: string): void {
  try {
    localStorage.setItem(`${TUTORIAL_DONE_PREFIX}${uid}`, '1');
  } catch {
    // ignore storage errors
  }
}

export function clearUserLocalSessionData(uid?: string): void {
  try {
    if (uid) {
      localStorage.removeItem(`${RESUME_PREFIX}${uid}`);
    }
    localStorage.removeItem(LAST_UID_KEY);
  } catch {
    // ignore storage errors
  }
}

export type AuthSyncMessage =
  | { type: 'sign-out'; uid?: string; ts: number }
  | { type: 'account-switch'; nextUid: string; ts: number };

export function broadcastAuthSync(msg: AuthSyncMessage): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(AUTH_SYNC_CHANNEL);
    ch.postMessage(msg);
    ch.close();
  } catch {
    // ignore BroadcastChannel failures in restricted contexts
  }
}

export function subscribeAuthSync(handler: (msg: AuthSyncMessage) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  try {
    const ch = new BroadcastChannel(AUTH_SYNC_CHANNEL);
    ch.onmessage = (ev) => {
      if (ev.data && typeof ev.data.type === 'string') {
        handler(ev.data as AuthSyncMessage);
      }
    };
    return () => {
      ch.close();
    };
  } catch {
    return () => {};
  }
}
