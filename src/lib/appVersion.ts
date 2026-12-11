import { useEffect, useState } from 'react';

/**
 * Detects that a newer build has been deployed while this tab was open.
 *
 * Every production build writes /version.json with its build id (vite.config.ts) and bakes the
 * same id into the bundle. A tab running an older bundle may write data the current security
 * rules reject, so it should reload. Checks are a tiny static fetch (no Firestore reads): on focus,
 * when the tab becomes visible, every 10 minutes, and whenever a save fails (requestVersionCheck).
 */
const BUILD_ID: string | undefined = import.meta.env.VITE_BUILD_ID;
const CHECK_INTERVAL_MS = 10 * 60 * 1000;

let newVersionAvailable = false;
const listeners = new Set<() => void>();
let inflight: Promise<void> | null = null;

async function check(): Promise<void> {
  if (!BUILD_ID || import.meta.env.DEV || newVersionAvailable) return;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as { buildId?: unknown } | null;
      if (data && typeof data.buildId === 'string' && data.buildId !== BUILD_ID) {
        newVersionAvailable = true;
        listeners.forEach((l) => l());
      }
    } catch {
      // Offline or blocked: try again later.
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Ask for a check now, e.g. after a write was rejected. Cheap and deduplicated. */
export function requestVersionCheck(): void {
  void check();
}

export function useNewVersionAvailable(): boolean {
  const [available, setAvailable] = useState(newVersionAvailable);
  useEffect(() => {
    const onChange = () => setAvailable(newVersionAvailable);
    listeners.add(onChange);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => void check(), CHECK_INTERVAL_MS);
    void check();
    return () => {
      listeners.delete(onChange);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, []);
  return available;
}
