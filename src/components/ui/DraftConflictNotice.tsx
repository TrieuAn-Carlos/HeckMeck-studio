import { AlertTriangle } from 'lucide-react';
import { useStudioFeedback } from './StudioFeedback';

interface DraftConflictNoticeProps<K extends string> {
  conflicts: Partial<Record<K, string>>;
  labels: Record<K, string>;
  mine: Record<K, string>;
  onResolve: (key: K, choice: 'mine' | 'theirs') => void;
  className?: string;
}

/**
 * Inline notice for fields a teammate changed while I was editing the same field.
 * Nothing is saved for these fields until one version is chosen.
 */
export function DraftConflictNotice<K extends string>({
  conflicts,
  labels,
  mine,
  onResolve,
  className = '',
}: DraftConflictNoticeProps<K>) {
  const { toast } = useStudioFeedback();
  const keys = Object.keys(conflicts) as K[];
  if (keys.length === 0) return null;

  const copyMine = async (k: K) => {
    try {
      await navigator.clipboard.writeText(mine[k] ?? '');
      toast({ message: 'Copied your version to the clipboard', tone: 'success' });
    } catch {
      toast({ message: 'Could not access the clipboard', tone: 'error' });
    }
  };

  return (
    <div
      role="status"
      className={`rounded-lg border border-amber-500/40 bg-amber-50/70 dark:bg-amber-500/[0.06] px-3 py-2 text-xs text-slate-700 dark:text-slate-200 ${className}`}
    >
      {keys.map((k) => (
        <div key={k} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-0.5">
          <span className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              A teammate changed <strong className="font-semibold">{labels[k]}</strong> while you were editing it.
              <span className="text-slate-500 dark:text-slate-400"> Yours is shown and not saved yet.</span>
            </span>
          </span>
          <span className="flex items-center gap-1.5 ml-auto">
            <button type="button" onClick={() => onResolve(k, 'theirs')} className="studio-btn-secondary px-2 py-0.5 text-xs">
              Use theirs
            </button>
            <button type="button" onClick={() => onResolve(k, 'mine')} className="studio-btn-primary px-2 py-0.5 text-xs">
              Keep mine
            </button>
            <button
              type="button"
              onClick={() => void copyMine(k)}
              className="px-1.5 py-0.5 text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
            >
              Copy mine
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}
