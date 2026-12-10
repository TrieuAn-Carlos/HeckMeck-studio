import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { renderKatexToHtml } from './katexCache';

export { renderKatexToHtml };

export interface WikiLinkTarget {
  id: string;
  name: string;
  type: 'arch' | 'canvas';
}

export interface MarkdownHeading {
  id: string;
  level: 1 | 2 | 3;
  text: string;
}

export interface MarkdownStats {
  words: number;
  minutes: number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~]+/g, '')
    .replace(/<\/?[^>]+>/g, '')
    .trim();
}

function makeSlugger() {
  const seen = new Map<string, number>();
  return (rawText: string): string => {
    const clean = stripInlineMarkdown(rawText)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-') || 'section';
    const count = (seen.get(clean) || 0) + 1;
    seen.set(clean, count);
    return count === 1 ? `sec-${clean}` : `sec-${clean}-${count}`;
  };
}

/**
 * Extracts H1–H3 headings for the floating Table-of-Contents outline,
 * ignoring lines inside fenced code blocks.
 */
export function extractMarkdownHeadings(markdown: string): MarkdownHeading[] {
  if (!markdown.trim()) return [];
  const nextSlug = makeSlugger();
  const headings: MarkdownHeading[] = [];
  const lines = markdown.split('\n');
  let inFence = false;

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = line.match(/^\s*(#{1,3})\s+(.+?)\s*#*$/);
    if (!match) continue;
    const level = match[1].length as 1 | 2 | 3;
    const text = stripInlineMarkdown(match[2]);
    if (!text) continue;
    headings.push({
      id: nextSlug(text),
      level,
      text,
    });
  }
  return headings;
}

/**
 * Computes word count and estimated reading time in minutes.
 */
export function getMarkdownStats(markdown: string): MarkdownStats {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]+?\$\$/g, ' ')
    .replace(/[#>*_`[\]()]/g, ' ')
    .trim();
  if (!plain) return { words: 0, minutes: 0 };
  const words = plain.split(/\s+/).filter(Boolean).length;
  return {
    words,
    minutes: Math.max(1, Math.ceil(words / 210)),
  };
}

/**
 * Toggles the Nth GFM task list item (- [ ] / - [x]) outside fenced code blocks.
 */
export function toggleMarkdownTaskItem(markdown: string, targetIndex: number): string {
  const lines = markdown.split('\n');
  let inFence = false;
  let currentIdx = 0;

  const updated = lines.map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;
    const match = line.match(/^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+.*)$/);
    if (!match) return line;
    if (currentIdx === targetIndex) {
      currentIdx += 1;
      const nextMark = match[2].toLowerCase() === 'x' ? ' ' : 'x';
      return `${match[1]}${nextMark}${match[3]}`;
    }
    currentIdx += 1;
    return line;
  });

  return updated.join('\n');
}

const CALLOUT_LABELS: Record<string, { label: string; kind: string }> = {
  NOTE: { label: 'Note', kind: 'note' },
  TIP: { label: 'Tip', kind: 'tip' },
  IMPORTANT: { label: 'Important', kind: 'important' },
  WARNING: { label: 'Warning', kind: 'warning' },
};

/**
 * Renders Markdown with stable heading anchor IDs, GitHub-style callouts,
 * interactive checklists, language-tagged copyable code blocks, KaTeX math,
 * and [[Entity]] internal links, sanitized strictly through DOMPurify.
 */
export function renderStudioMarkdown(
  markdown: string,
  targets: WikiLinkTarget[] = []
): string {
  if (!markdown.trim()) return '';

  const placeholders: string[] = [];
  const stash = (html: string) => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `@@STUDIO_TOKEN_${idx}@@`;
  };

  // 1. Protect fenced code blocks & render with language header + Copy button
  let processed = markdown.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, rawLang: string, rawCode: string) => {
    const lang = (rawLang || '').trim().toLowerCase();
    const displayLang = lang || 'code';
    const trimmedCode = rawCode.replace(/\n$/, '');
    return stash(
      `<div class="studio-code-block"><div class="studio-code-header"><span class="studio-code-lang">${escapeHtml(displayLang)}</span><button type="button" data-copy-code="1" class="studio-code-copy">Copy</button></div><pre><code>${escapeHtml(trimmedCode)}</code></pre></div>`
    );
  });

  // 2. Display math $$ ... $$
  processed = processed.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr: string) =>
    stash(`<div class="my-3 overflow-x-auto py-1">${renderKatexToHtml(expr, true)}</div>`)
  );

  // 3. Inline math $ ... $
  processed = processed.replace(/(?<!\$)\$(?!\$)([^\n$]+?)\$(?!\$)/g, (_, expr: string) =>
    stash(renderKatexToHtml(expr, false))
  );

  // 4. Internal links [[Name]]
  processed = processed.replace(/\[\[([^\]]+)\]\]/g, (_, rawName: string) => {
    const trimmed = rawName.trim();
    const match = targets.find((t) => t.name.toLowerCase() === trimmed.toLowerCase());
    if (match) {
      return stash(
        `<button type="button" data-studio-link-type="${match.type}" data-studio-link-id="${match.id}" class="inline-flex items-center font-mono text-[0.84em] text-blue-600 dark:text-blue-400 underline decoration-blue-500/40 underline-offset-2 hover:decoration-blue-500 cursor-pointer">${escapeHtml(trimmed)}</button>`
      );
    }
    return stash(`<span class="font-mono text-[0.84em] opacity-70">[[${escapeHtml(trimmed)}]]</span>`);
  });

  // 5. Parse remaining Markdown (GFM tables, task lists, headings)
  let html = marked.parse(processed, { gfm: true, breaks: true, async: false }) as string;

  // 6. Attach deterministic anchor IDs to H1–H3 matching extractMarkdownHeadings
  const nextSlug = makeSlugger();
  html = html.replace(/<h([1-3])>([\s\S]*?)<\/h\1>/g, (_, level: string, inner: string) => {
    const restoredForSlug = inner.replace(/@@STUDIO_TOKEN_(\d+)@@/g, (m, idxStr: string) => {
      const tokenHtml = placeholders[Number(idxStr)] ?? '';
      return tokenHtml ? stripInlineMarkdown(tokenHtml) : m;
    });
    const id = nextSlug(restoredForSlug);
    return `<h${level} id="${id}" class="studio-heading-anchor">${inner}</h${level}>`;
  });

  // 7. Transform GitHub-style callouts (> [!NOTE], > [!TIP], > [!IMPORTANT], > [!WARNING])
  html = html.replace(
    /<blockquote>\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING)\](?:<br\s*\/?>|\s)*([\s\S]*?)<\/blockquote>/gi,
    (_, rawType: string, bodyRest: string) => {
      const meta = CALLOUT_LABELS[rawType.toUpperCase()] || CALLOUT_LABELS.NOTE;
      return `<div class="studio-callout studio-callout-${meta.kind}"><div class="studio-callout-title">${meta.label}</div><div class="studio-callout-body"><p>${bodyRest}</div></div>`;
    }
  );

  // 8. Upgrade GFM disabled checkboxes into interactive toggle buttons
  let taskIdx = 0;
  html = html.replace(
    /<li>\s*<input\s+([^>]*type="checkbox"[^>]*)>\s*/gi,
    (_, attrs: string) => {
      const isChecked = /\bchecked\b/i.test(attrs);
      const idx = taskIdx++;
      return `<li class="studio-task-item${isChecked ? ' studio-task-done' : ''}"><button type="button" role="checkbox" aria-checked="${isChecked ? 'true' : 'false'}" data-task-index="${idx}" class="studio-task-box${isChecked ? ' is-checked' : ''}" title="Toggle task">${isChecked ? '✓' : ''}</button><span class="studio-task-label">`;
    }
  );
  // Close injected span on task items cleanly
  html = html.replace(
    /(<li class="studio-task-item[^"]*"><button[^>]*>[^<]*<\/button><span class="studio-task-label">)([\s\S]*?)(<\/li>)/g,
    '$1$2</span>$3'
  );

  // 9. Restore stashed HTML tokens
  html = html.replace(/@@STUDIO_TOKEN_(\d+)@@/g, (_, idxStr: string) => {
    return placeholders[Number(idxStr)] ?? '';
  });

  // 10. Sanitize output while keeping KaTeX MathML/SVG classes, heading IDs, copy & task buttons
  return DOMPurify.sanitize(html, {
    ADD_TAGS: [
      'button',
      'math',
      'semantics',
      'mrow',
      'mi',
      'mo',
      'mn',
      'msup',
      'msub',
      'mfrac',
      'msqrt',
      'mspace',
      'mtext',
      'annotation',
    ],
    ADD_ATTR: [
      'id',
      'role',
      'title',
      'aria-checked',
      'aria-hidden',
      'data-studio-link-type',
      'data-studio-link-id',
      'data-task-index',
      'data-copy-code',
      'xmlns',
      'encoding',
      'style',
    ],
  });
}
