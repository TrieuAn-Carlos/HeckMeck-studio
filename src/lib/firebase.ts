import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  clearIndexedDbPersistence,
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  terminate,
  waitForPendingWrites,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function initPersistentDb(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = initPersistentDb();
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;

export async function testConnection(): Promise<{ offline: boolean }> {
  if (connectionTested) return { offline: false };
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { offline: false };
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return { offline: true };
    }
    // Permission denied proves Firestore responded over the network
    return { offline: false };
  }
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function flushPendingWritesSafe(timeoutMs = 3500): Promise<{ synced: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const raced = await Promise.race([
      waitForPendingWrites(db).then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
    return { synced: raced };
  } catch {
    return { synced: false };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export interface SafeSignOutResult {
  signedOut: boolean;
  hadUnsyncedWrites: boolean;
  clearedIndexedDb: boolean;
}

/**
 * Flushes pending local writes before signing out and clearing IndexedDB persistence.
 * Never silently discards unsynchronized offline changes unless force=true.
 */
export async function safeSignOutAndCleanupCache(options?: {
  force?: boolean;
  beforeSignOut?: () => void;
}): Promise<SafeSignOutResult> {
  const { synced } = await flushPendingWritesSafe(3000);
  if (!synced && !options?.force) {
    return { signedOut: false, hadUnsyncedWrites: true, clearedIndexedDb: false };
  }

  options?.beforeSignOut?.();
  await firebaseSignOut(auth);

  let clearedIndexedDb = false;
  try {
    // Only clear IndexedDB after pending writes are synced (or explicitly forced)
    // In multi-tab scenarios clearIndexedDbPersistence may throw failed-precondition;
    // catch gracefully while UID-scoped cache checks prevent any cross-account reads.
    await terminate(db);
    await clearIndexedDbPersistence(db);
    clearedIndexedDb = true;
    // Reload cleanly so next sign-in initializes a fresh Firestore instance
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  } catch {
    clearedIndexedDb = false;
  }

  return { signedOut: true, hadUnsyncedWrites: !synced, clearedIndexedDb };
}

export async function signOutUser(): Promise<void> {
  await firebaseSignOut(auth);
}
