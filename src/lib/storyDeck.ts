import { buildStandaloneCanvasSvg } from './canvasGeometry';
import type { StoryEntry } from './processStory';
import type { ArchitectureNode, CanvasEdge, CanvasElement } from '../types/studio';

type Drawing = { elements: CanvasElement[]; edges: CanvasEdge[] };
const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function storyDeck(entries: StoryEntry[], title: string, nodes: ArchitectureNode[], drawings: Map<string, Drawing>) {
  const arch = new Map(nodes.filter(n => !n.archived).map(n => [n.id, n]));
  const slides = entries.map((entry, i) => {
    const diagram = entry.canvases[0];
    const drawing = diagram && drawings.get(diagram.id);
    // Keep SVG in image context. No workspace HTML, scripts or external assets in the deck.
    const picture = drawing?.elements.length
      ? `<img alt="${escape(diagram.name)}" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildStandaloneCanvasSvg(drawing.elements, drawing.edges, arch, false))}">`
      : '';
    const evidence = [...entry.canvases.map(c => c.name), ...entry.entities.map(n => n.name)];
    return `<section>
      <header><b>${escape(title)}</b><span>${i + 1} / ${entries.length}</span></header>
      <main>
        <div>
          <small>${escape(entry.date)} · ${escape(entry.label)}</small>
          <h1>${escape(entry.source.title)}</h1>
          <p>${escape(entry.why)}</p>
          ${evidence.length ? `<strong>${escape(evidence.join(' · '))}</strong>` : ''}
        </div>
        ${picture}
      </main>
      <footer>
        ${entry.work.map(w => `<div><span>${escape(w.via.join(' / '))} → ${escape(w.task.title)}</span><b>${escape(w.owner)} · ${escape(w.status)}</b></div>`).join('')}
        ${entry.gaps.length ? `<small>Follow up · ${escape(entry.gaps.join(' · '))}</small>` : ''}
      </footer>
    </section>`;
  });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)} · Process story</title><style>
  *{box-sizing:border-box}html{scroll-snap-type:y proximity;background:#192030}
  body{margin:0;color:#171c28;font:clamp(16px,1.65vw,44px)/1.4 system-ui,sans-serif}
  section{background:white;min-height:100vh;padding:4vw 6vw;display:flex;flex-direction:column;justify-content:space-between;scroll-snap-align:start;overflow-wrap:anywhere}
  section+section{margin-top:8px}header,footer div{display:flex;justify-content:space-between;gap:2vw;align-items:baseline}
  header{font-size:.77em;color:#43516a;border-bottom:1px solid #ccd3de;padding-bottom:1em}
  main{display:flex;align-items:center;gap:4vw;padding:2vw 0}main div{flex:1;min-width:0}
  h1{font-size:2.1em;line-height:1.08;letter-spacing:-.04em;margin:.4em 0;max-width:22ch}
  p{max-width:58ch;color:#37445b}small,strong{color:#2358b8;font-size:.81em}
  img{width:49%;max-height:42vh;object-fit:contain}
  footer{font-size:.85em}footer div{border-top:1px solid #ccd3de;padding:.6em 0}
  footer b{flex-shrink:0;max-width:40%}footer small{color:#915510}
  @media screen and (max-width:700px){main{flex-direction:column;align-items:start}img{width:100%}section{padding:7vw}}
  @page{size:16in 9in;margin:0}
  @media print{html{background:white}body{font-size:22pt}section{break-before:page;min-height:8.97in}section+section{margin:0}}
  </style></head><body>${slides.join('')}</body></html>`;
}
