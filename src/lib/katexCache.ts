import katex from 'katex';
import 'katex/dist/katex.min.css';

const MAX_CACHE = 250;
const katexCache = new Map<string, string>();

/**
 * Memoized KaTeX renderer (LRU-bounded) so canvas pan/drag frames never re-parse unchanged formulas.
 * Isolated from marked/dompurify so the initial Canvas bundle stays lean.
 */
export function renderKatexToHtml(expr: string, displayMode = false): string {
  const normalized = expr.trim();
  const key = `${displayMode ? 'D' : 'I'}:${normalized}`;
  const cached = katexCache.get(key);
  if (cached !== undefined) {
    // Refresh LRU order
    katexCache.delete(key);
    katexCache.set(key, cached);
    return cached;
  }

  let html: string;
  try {
    html = katex.renderToString(normalized, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    html = `<code>${normalized.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code>`;
  }

  if (katexCache.size >= MAX_CACHE) {
    const oldestKey = katexCache.keys().next().value;
    if (oldestKey !== undefined) katexCache.delete(oldestKey);
  }
  katexCache.set(key, html);
  return html;
}

export function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
