import { useCallback, useEffect, useRef, useState } from 'react';
import { mergeField } from './draftSync';

/**
 * Input drafts that follow live server values without wiping what is being typed.
 *
 * For editors whose saves stay last-writer-wins per field (canvas inspector): when the server copy
 * changes, a field I have not touched takes the new value, a field I am editing keeps my text.
 * If a teammate changed the very field I am editing, `onClash` fires once for it; my text is kept
 * and replaces theirs when I commit (canvas fields are not compare-and-set).
 */
export function useMergedDrafts<K extends string>(
  key: string | null,
  server: Record<K, string> | null,
  onClash?: (field: K) => void
): [Record<K, string>, (field: K, value: string) => void] {
  const [drafts, setDrafts] = useState<Record<K, string>>(() => (server ? { ...server } : ({} as Record<K, string>)));
  const baseRef = useRef<{ key: string | null; values: Record<K, string> | null }>({ key, values: server });
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const onClashRef = useRef(onClash);
  onClashRef.current = onClash;

  const sig = server ? JSON.stringify(server) : '';
  useEffect(() => {
    const base = baseRef.current;
    if (!server) {
      baseRef.current = { key, values: null };
      return;
    }
    if (base.key !== key || !base.values) {
      baseRef.current = { key, values: { ...server } };
      setDrafts({ ...server });
      return;
    }
    const next = { ...draftsRef.current };
    let changed = false;
    for (const f of Object.keys(server) as K[]) {
      const r = mergeField(base.values[f] ?? '', server[f], next[f] ?? '', (a, b) => a === b);
      if (r.draft !== next[f]) {
        next[f] = r.draft;
        changed = true;
      }
      if (r.conflict) onClashRef.current?.(f);
    }
    baseRef.current = { key, values: { ...server } };
    if (changed) setDrafts(next);
    // sig captures every server value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, sig]);

  const set = useCallback((field: K, value: string) => {
    setDrafts((d) => ({ ...d, [field]: value }));
  }, []);

  return [drafts, set];
}
