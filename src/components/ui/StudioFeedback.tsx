import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';

export type ToastTone = 'neutral' | 'success' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastOptions {
  message: string;
  description?: string;
  tone?: ToastTone;
  action?: ToastAction;
  durationMs?: number;
}

interface ToastRecord extends ToastOptions {
  id: string;
  tone: ToastTone;
  durationMs: number;
}

export interface ConfirmOptions {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (accepted: boolean) => void;
}

export type DirtyFlushFn = () => Promise<void> | void;

interface StudioFeedbackContextValue {
  toast: (opts: ToastOptions) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  setToastOffsetBottom: (px: number) => void;
  registerDirtyDraft: (id: string, flush: DirtyFlushFn) => () => void;
  flushDirtyDrafts: () => Promise<void>;
  hasDirtyDrafts: boolean;
}

const StudioFeedbackContext = createContext<StudioFeedbackContextValue | null>(null);

export function getErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (!err) return fallback;
  if (typeof err === 'string') return err.slice(0, 140);
  if (err instanceof Error && err.message) {
    // Strip verbose JSON blobs thrown by handleFirestoreError
    if (err.message.startsWith('{') && err.message.includes('"error"')) {
      try {
        const parsed = JSON.parse(err.message);
        if (typeof parsed.error === 'string') return parsed.error.slice(0, 140);
      } catch {
        // ignore parse failure
      }
    }
    return err.message.slice(0, 140);
  }
  return fallback;
}

export const StudioFeedbackProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [bottomOffset, setBottomOffset] = useState<number>(18);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [dirtyCount, setDirtyCount] = useState<number>(0);

  const timersRef = useRef<Map<string, number>>(new Map());
  const remainingRef = useRef(new Map<string, { started: number; remaining: number }>());
  const dirtyFlushersRef = useRef<Map<string, DirtyFlushFn>>(new Map());

  const registerDirtyDraft = useCallback((id: string, flush: DirtyFlushFn) => {
    dirtyFlushersRef.current.set(id, flush);
    setDirtyCount(dirtyFlushersRef.current.size);
    return () => {
      if (dirtyFlushersRef.current.get(id) === flush) {
        dirtyFlushersRef.current.delete(id);
        setDirtyCount(dirtyFlushersRef.current.size);
      }
    };
  }, []);

  const flushDirtyDrafts = useCallback(async () => {
    const entries = Array.from(dirtyFlushersRef.current.entries());
    if (entries.length === 0) return;
    await Promise.allSettled(
      entries.map(async ([id, fn]) => {
        try {
          await fn();
        } finally {
          if (dirtyFlushersRef.current.get(id) === fn) {
            dirtyFlushersRef.current.delete(id);
          }
        }
      })
    );
    setDirtyCount(dirtyFlushersRef.current.size);
  }, []);

  // Warn browser tab close only when an unsaved debounced draft is still pending
  useEffect(() => {
    if (dirtyCount <= 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirtyCount]);

  const dismissToast = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t) {
      window.clearTimeout(t);
      timersRef.current.delete(id);
    }
    remainingRef.current.delete(id);
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearToasts = useCallback(() => {
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
    timersRef.current.clear();
    remainingRef.current.clear();
    setToasts([]);
    setActionBusyId(null);
  }, []);

  const scheduleDismiss = useCallback(
    (id: string, ms: number) => {
      const existing = timersRef.current.get(id);
      if (existing) window.clearTimeout(existing);
      remainingRef.current.set(id, { started: performance.now(), remaining: ms });
      const timer = window.setTimeout(() => dismissToast(id), ms);
      timersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  const pause = (id: string) => {
    const time = remainingRef.current.get(id);
    if (!time || !timersRef.current.has(id)) return;
    window.clearTimeout(timersRef.current.get(id));
    timersRef.current.delete(id);
    time.remaining -= performance.now() - time.started;
  };
  const resume = (id: string, element: HTMLElement) => {
    if (element.matches(':hover, :focus-within') || actionBusyId === id) return;
    const time = remainingRef.current.get(id);
    if (time) scheduleDismiss(id, Math.max(1000, time.remaining));
  };

  const toast = useCallback(
    (opts: ToastOptions): string => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const tone: ToastTone = opts.tone || 'neutral';
      const durationMs =
        opts.durationMs ?? (opts.action ? 6000 : tone === 'error' ? 5200 : 3200);
      const record: ToastRecord = {
        ...opts,
        id,
        tone,
        durationMs,
      };
      setToasts((prev) => {
        const next = [...prev, record];
        // Keep at most 3 crisp toasts visible
        if (next.length > 3) {
          const dropped = next.shift();
          if (dropped) {
            const oldTimer = timersRef.current.get(dropped.id);
            if (oldTimer) window.clearTimeout(oldTimer);
            timersRef.current.delete(dropped.id);
            remainingRef.current.delete(dropped.id);
          }
        }
        return next;
      });
      // An actionable failure needs an explicit resolution, unlike a time-limited Undo.
      if (tone !== 'error' || !opts.action || opts.durationMs !== undefined) scheduleDismiss(id, durationMs);
      return id;
    },
    [scheduleDismiss]
  );

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      setPendingConfirm({ ...opts, resolve });
    });
  }, []);

  const resolveConfirm = useCallback((accepted: boolean) => {
    setPendingConfirm((prev) => {
      if (prev) prev.resolve(accepted);
      return null;
    });
  }, []);

  useEffect(() => {
    if (!pendingConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        resolveConfirm(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingConfirm, resolveConfirm]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
    };
  }, []);

  return (
    <StudioFeedbackContext.Provider
      value={{
        toast,
        dismissToast,
        clearToasts,
        confirm,
        setToastOffsetBottom: setBottomOffset,
        registerDirtyDraft,
        flushDirtyDrafts,
        hasDirtyDrafts: dirtyCount > 0,
      }}
    >
      {children}

      {/* Frosted Apple-Style Floating Toast Stack */}
      {typeof document !== 'undefined' &&
        toasts.length > 0 &&
        createPortal(
          <div
            aria-live="polite"
            aria-atomic="false"
            style={{ bottom: bottomOffset }}
            className="fixed right-4 z-[95] flex flex-col items-end gap-2 pointer-events-none max-w-[360px] w-[calc(100vw-2rem)] transition-[bottom] duration-200 ease-out"
          >
            {toasts.map((item) => (
              <div
                key={item.id}
                role={item.tone === 'error' ? 'alert' : 'status'}
                onMouseEnter={() => pause(item.id)}
                onMouseLeave={e => resume(item.id, e.currentTarget)}
                onFocus={() => pause(item.id)}
                onBlur={e => {
                  if (!e.currentTarget.contains(e.relatedTarget)) resume(item.id, e.currentTarget);
                }}
                className="studio-toast-in studio-glass-strong pointer-events-auto w-full rounded-[13px] px-3.5 py-2.5 flex items-center gap-2.5 text-[#14171C] dark:text-[#F2F4F8]"
              >
                {item.action && item.tone !== 'error' && <span aria-hidden className="studio-undo-timer" style={{ animationDuration: item.durationMs + 'ms' }} />}
                <span className="shrink-0">
                  {item.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  ) : item.tone === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-500" />
                  ) : item.tone === 'error' ? (
                    <AlertCircle className="w-4 h-4 text-red-500" />
                  ) : (
                    <Info className="w-4 h-4 text-blue-500" />
                  )}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-medium leading-snug">{item.message}</div>
                  {item.description && (
                    <div className="text-[11px] text-[#5B6370] dark:text-[#98A2B3] leading-snug mt-0.5 truncate">
                      {item.description}
                    </div>
                  )}
                </div>

                {item.action && (
                  <button
                    type="button"
                    disabled={actionBusyId === item.id}
                    onClick={async () => {
                      pause(item.id);
                      setActionBusyId(item.id);
                      try {
                        await item.action?.onClick();
                      } finally {
                        setActionBusyId(null);
                        dismissToast(item.id);
                      }
                    }}
                    className={`shrink-0 px-2.5 py-1 text-[11.5px] ${
                      item.tone === 'error'
                        ? 'studio-btn-danger-ghost'
                        : 'studio-btn-secondary'
                    }`}
                  >
                    {actionBusyId === item.id && <Loader2 className="w-3 h-3 animate-spin" />}
                    {item.action.label}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => dismissToast(item.id)}
                  aria-label="Dismiss notification"
                  className="shrink-0 p-1 rounded text-[#8E96A4] hover:text-[#14171C] dark:hover:text-white transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>,
          document.body
        )}

      {/* Quiet Confirmation Dialog for Destructive / Irreversible Actions */}
      {typeof document !== 'undefined' &&
        pendingConfirm &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="studio-confirm-title"
            onClick={() => resolveConfirm(false)}
            className="studio-backdrop-in fixed inset-0 z-[100] bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="studio-modal-in studio-glass-strong w-full max-w-[388px] rounded-[16px] p-6 text-[#14171C] dark:text-[#ECEFF4]"
            >
              <h3
                id="studio-confirm-title"
                className="text-[15px] font-semibold tracking-[-0.015em] leading-snug"
              >
                {pendingConfirm.title}
              </h3>
              <p className="mt-2 text-[13px] leading-relaxed text-[#5B6370] dark:text-[#98A2B2]">
                {pendingConfirm.description}
              </p>
              <div className="mt-6 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  autoFocus
                  onClick={() => resolveConfirm(false)}
                  className="studio-btn-secondary px-3.5 py-1.5 text-[12.5px]"
                >
                  {pendingConfirm.cancelLabel || 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={() => resolveConfirm(true)}
                  className={`px-3.5 py-1.5 text-[12.5px] ${
                    pendingConfirm.destructive ? 'studio-btn-danger' : 'studio-btn-primary'
                  }`}
                >
                  {pendingConfirm.confirmLabel || 'Confirm'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </StudioFeedbackContext.Provider>
  );
};

export function useStudioFeedback(): StudioFeedbackContextValue {
  const ctx = useContext(StudioFeedbackContext);
  if (!ctx) {
    // Graceful fallback if ever invoked outside provider (e.g., isolated unit test)
    return {
      toast: () => '',
      dismissToast: () => {},
      clearToasts: () => {},
      confirm: async () => true,
      setToastOffsetBottom: () => {},
      registerDirtyDraft: () => () => {},
      flushDirtyDrafts: async () => {},
      hasDirtyDrafts: false,
    };
  }
  return ctx;
}
