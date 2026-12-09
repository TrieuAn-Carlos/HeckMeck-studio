import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { renderKatexToHtml } from './katexCache';

export { renderKatexToHtml };

export interface WikiLinkTarget {
  id: string;
  name: string;
  type: 'arch' | 'canvas';
}

/**
 * Renders Markdown with KaTeX display/inline math and [[Entity]] internal links,
 * sanitized through DOMPurify.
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

  // 1. Protect fenced code blocks from math/wiki processing
  let processed = markdown.replace(/```[\s\S]*?```/g, (block) => {
    const html = marked.parse(block, { async: false }) as string;
    return stash(html);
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
        `<button type="button" data-studio-link-type="${match.type}" data-studio-link-id="${match.id}" class="inline-flex items-center font-mono text-[0.84em] text-blue-600 dark:text-blue-400 underline decoration-blue-500/40 underline-offset-2 hover:decoration-blue-500 cursor-pointer">${trimmed}</button>`
      );
    }
    return stash(`<span class="font-mono text-[0.84em] opacity-70">[[${trimmed}]]</span>`);
  });

  // 5. Parse remaining Markdown (GFM tables, lists, headings)
  let html = marked.parse(processed, { gfm: true, breaks: true, async: false }) as string;

  // 6. Restore stashed HTML tokens
  html = html.replace(/@@STUDIO_TOKEN_(\d+)@@/g, (_, idxStr: string) => {
    return placeholders[Number(idxStr)] ?? '';
  });

  // 7. Sanitize output while keeping KaTeX MathML/SVG classes & button data-attributes
  return DOMPurify.sanitize(html, {
    ADD_TAGS: ['button', 'math', 'semantics', 'mrow', 'mi', 'mo', 'mn', 'msup', 'msub', 'mfrac', 'msqrt', 'mspace', 'mtext', 'annotation'],
    ADD_ATTR: ['data-studio-link-type', 'data-studio-link-id', 'aria-hidden', 'xmlns', 'encoding', 'style'],
  });
}
