import { readActivity } from '../lib/activityStore';
import type { TimedActivity } from '../lib/activity';
import { storyDeck } from '../lib/storyDeck';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Check, Copy, Download, PanelsTopLeft, Presentation } from 'lucide-react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { buildStory, slideText, storyText } from '../lib/processStory';
import type { TutorialSandboxState } from '../lib/tutorialSandboxStore';
import { WORKSPACE_ID, type ArchitectureNode, type CanvasMeta, type CanvasElement, type CanvasEdge, type GameDesignDoc, type NotebookPage, type WorkItem, type WorkspaceMember } from '../types/studio';
import { useStudioFeedback } from './ui/StudioFeedback';

interface Props {
  practice: TutorialSandboxState | null;
  members: WorkspaceMember[];
  diagrams: CanvasMeta[];
  nodes: ArchitectureNode[];
  title: string;
  close: () => void;
  openNote: (id: string) => void;
  openSpec: (id: string) => void;
  openCanvas: (id: string) => void;
  openNode: (id: string) => void;
  openTask: (id: string) => void;
  openDesign: () => void;
}

async function readSource<T>(name: 'gameDesignDocs' | 'notebookPages' | 'workItems') {
  const snap = await getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, name), limit(100)));
  return { rows: snap.docs.map(d => ({ ...d.data(), id: d.id } as T)), cached: snap.metadata.fromCache };
}

async function loadStory() {
  const [specs, notes, tasks] = await Promise.all([
    readSource<GameDesignDoc>('gameDesignDocs'), readSource<NotebookPage>('notebookPages'), readSource<WorkItem>('workItems'),
  ]);
  return { specs: specs.rows, notes: notes.rows, tasks: tasks.rows,
    cached: specs.cached || notes.cached || tasks.cached,
    capped: [specs, notes, tasks].some(s => s.rows.length === 100) };
}

const link = 'inline-flex items-center gap-1 text-left text-blue-700 dark:text-blue-300 cursor-pointer hover:underline [overflow-wrap:anywhere]';
const secondary = 'studio-btn-secondary px-3 py-2 text-xs';

export function ProcessStory({ practice, members, diagrams, nodes, title, close, openNote, openSpec, openCanvas, openNode, openTask, openDesign }: Props) {
  const { toast } = useStudioFeedback();
  const [feedback, setFeedback] = useState('');
  const [onlyGaps, setOnlyGaps] = useState(false);
  const reset = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(reset.current), []);
  const acknowledge = (id: string) => {
    window.clearTimeout(reset.current);
    setFeedback(id);
    reset.current = window.setTimeout(() => setFeedback(''), 1900);
  };
  const [data, setData] = useState<Awaited<ReturnType<typeof loadStory>>>();
  const [exporting, setExporting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [run, setRun] = useState(0);
  useEffect(() => {
    if (practice) return;
    let active = true;
    setFailed(false);
    loadStory().then(result => { if (active) setData(result); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [practice, run]);

  const [activity, setActivity] = useState<TimedActivity[]>();
  const [reading, setReading] = useState(false);
  const toggleEvidence = async () => {
    if (activity) return setActivity(undefined);
    setReading(true);
    try { setActivity(await readActivity('', false, 80)); }
    catch { toast({ message: 'Activity unavailable. Showing creation dates.', tone: 'error' }); }
    finally { setReading(false); }
  };
  const sources = practice ? { specs: practice.gameDocs, notes: practice.notebookPages, tasks: practice.workItems } : data;
  const entries = sources ? buildStory({ ...sources, members, diagrams, nodes, activity, exampleDates: practice?.exampleDates }) : [];
  const heading = practice ? 'Heckmeck · Practice example' : title;
  const warning = [data?.cached && 'Cached data', data?.capped && 'Limited to 100 records per collection'].filter(Boolean).join(' · ');
  const documentText = storyText(entries, heading + (warning ? ' · ' + warning : ''));
  const gaps = entries.filter(entry => entry.gaps.length > 0).length;
  const copy = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      acknowledge(key);
    } catch { toast({ message: 'Clipboard unavailable. Download Markdown instead.', tone: 'error' }); }
  };
  const download = (body: string, format: 'html' | 'md') => {
    const type = format === 'html' ? 'text/html' : 'text/markdown';
    const url = URL.createObjectURL(new Blob([body], { type: type + ';charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.download = (practice ? 'heckmeck-practice-story.' : 'heckmeck-process.') + format;
    anchor.href = url;
    anchor.click();
    acknowledge(format);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadSlides = async () => {
    setExporting(true);
    try {
      // Only the first three distinct lead diagrams, on explicit request. No background listeners.
      const ids = [...new Set(entries.flatMap(e => e.canvases.slice(0, 1).map(c => c.id)))].slice(0, 3);
      const drawings = new Map<string, { elements: CanvasElement[]; edges: CanvasEdge[] }>();
      await Promise.all(ids.map(async id => {
        if (practice) {
          drawings.set(id, { elements: practice.elementsByCanvas[id] ?? [], edges: practice.edgesByCanvas[id] ?? [] });
          return;
        }
        const read = <T,>(kind: 'elements' | 'edges') =>
          getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'canvases', id, kind), limit(251)))
            .then(snap => {
              if (snap.metadata.fromCache || snap.size > 250) throw new Error('Incomplete diagram');
              return snap.docs.map(d => ({ ...d.data(), id: d.id } as T));
            });
        const [elements, edges] = await Promise.all([read<CanvasElement>('elements'), read<CanvasEdge>('edges')]);
        drawings.set(id, { elements, edges });
      }));
      download(storyDeck(entries, heading + (warning ? ' · ' + warning : ''), nodes, drawings), 'html');
    } catch {
      toast({ message: 'A diagram is offline, too large or unavailable. Download Markdown for the text.', tone: 'error' });
    } finally { setExporting(false); }
  };

  return (
    <section aria-label="Process story" onKeyDown={e => {
      if (e.key === 'Escape' && !exporting && !e.defaultPrevented) { e.stopPropagation(); close(); }
    }} className="studio-reveal mx-auto max-w-4xl space-y-6 px-5 py-8 text-sm">
      <span className="sr-only" role="status">{feedback && (feedback === 'html' || feedback === 'md' ? 'Download started' : 'Copied to clipboard')}</span>
      <button autoFocus onClick={close} className={link}><ArrowLeft className="size-4" />Team overview</button>
      <header className="space-y-3">
        <p className="text-xs text-slate-600 dark:text-slate-400">{heading}</p>
        <h1 className="text-3xl font-semibold tracking-tight">Process story</h1>
        <p className="max-w-prose leading-relaxed text-slate-600 dark:text-slate-300">Specs, decision records and linked notes in {activity ? 'date order using the latest source change among 80 recent events, falling back to creation dates' : 'creation order'}. Each task shares a diagram or class with its source. Owners and status reflect the current snapshot.</p>
        <button className={link} aria-pressed={!!activity} disabled={reading} onClick={toggleEvidence}>
          {reading ? 'Reading activity…' : activity ? 'Use creation dates' : 'Use recent activity dates'}
        </button>
        {warning && <p role="status">{warning}</p>}
        {!!entries.length && <div className="flex flex-wrap items-center gap-2">
          <button disabled={exporting} onClick={downloadSlides} className="studio-btn-primary min-w-39 px-3 py-2 text-xs">
            {feedback === 'html' ? <><Check className="studio-reveal size-4" />Download started</> :
              <><Presentation className="size-4" />{exporting ? 'Preparing slides…' : 'Download slides'}</>}
          </button>
          <button onClick={() => download(documentText, 'md')} className={secondary + ' min-w-43'}>
            {feedback === 'md' ? <><Check className="studio-reveal size-4" />Download started</> : <><Download className="size-4" />Download Markdown</>}
          </button>
          <button onClick={() => copy(documentText, 'all')} className={secondary + ' min-w-24'}>
            {feedback === 'all' ? <><Check className="studio-reveal size-4" />Copied</> : <><Copy className="size-4" />Copy all</>}
          </button>
        </div>}
        {!!entries.length && <p className="text-xs text-slate-600 dark:text-slate-400">Offline HTML · Includes up to three lead diagrams. Scroll to present or print to PDF.</p>}
      </header>
      {failed ? <p role="alert">Couldn’t load the timeline. <button className={link} onClick={() => setRun(n => n + 1)}>Retry</button></p>
        : !sources ? <p role="status">Reading project links…</p>
        : !entries.length && <p>Start with a <button className={link} onClick={openDesign}>Game Design spec</button> or a decision record in Notebook. Embed a diagram and link it to a task in Work.</p>}
      {!!entries.length && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 pb-3 text-xs dark:border-white/10">
        <span role="status">{onlyGaps ? `Showing ${gaps} of ${entries.length} slides · Exports include all slides` : `${entries.length} slides · ${entries.length - gaps} with complete links`}</span>
        {gaps > 0 && <button className="studio-btn-secondary px-3 py-1.5" aria-pressed={onlyGaps} onClick={() => setOnlyGaps(v => !v)}>
          {onlyGaps ? 'Show all slides' : `Review gaps (${gaps})`}
        </button>}
      </div>}
      <ol className="space-y-5">
        {entries.map((entry, index) => (!onlyGaps || entry.gaps.length > 0) && (
          <li key={(entry.spec ? 'spec' : 'note') + entry.source.id} className="studio-reveal grid gap-3 md:grid-cols-[8rem_minmax(0,1fr)]">
            <div className="text-xs font-medium tabular-nums text-slate-600 dark:text-slate-400 md:pt-5">
              <span className="mr-2 font-mono text-blue-700 dark:text-blue-300">{String(index + 1).padStart(2, '0')}</span>{entry.date}
            </div>
            <article className="space-y-3 rounded-xl focus-within:border-blue-400 motion-safe:transition-colors dark:focus-within:border-blue-500 border border-[#DFE1DC] bg-white p-5 dark:border-[#252A34] dark:bg-[#13161B] [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <button className={link} onClick={() => (entry.spec ? openSpec : openNote)(entry.source.id)}>{entry.label}<ArrowUpRight className="size-3" /></button>
                <button className="studio-btn-ghost min-w-24 px-2 py-1.5" onClick={() => copy((practice ? 'Practice example\n\n' : '') + slideText(entry), 'slide-' + index)}>
                  {feedback === 'slide-' + index ? <><Check className="studio-reveal size-3.5 text-emerald-600 dark:text-emerald-400" />Copied</> : <><Copy className="size-3.5" />Copy slide</>}
                </button>
              </div>
              <h2 className="text-xl font-semibold tracking-tight">{entry.source.title}</h2>
              <p className="leading-relaxed text-slate-700 dark:text-slate-300">{entry.why}</p>
              <div className="flex flex-wrap gap-3 text-xs">
                {entry.canvases.map(c => <button key={c.id} className={link} onClick={() => openCanvas(c.id)}><PanelsTopLeft className="size-4" />{c.name}</button>)}
                {entry.entities.map(n => <button key={n.id} className={link} onClick={() => openNode(n.id)}>{n.name}</button>)}
              </div>
              {entry.work.map(w => <button key={w.task.id} onClick={() => openTask(w.task.id)} className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-3 text-left text-xs hover:underline dark:border-white/10">
                <span><span className="text-slate-500 dark:text-slate-400">{w.via.join(' / ')} → </span>{w.task.title}</span>
                <strong>{w.owner} · {w.status}</strong>
              </button>)}
              {!!entry.gaps.length && <p className="text-xs text-amber-800 dark:text-amber-300">{entry.gaps.join(' · ')}</p>}
            </article>
          </li>
        ))}
      </ol>
    </section>
  );
}
