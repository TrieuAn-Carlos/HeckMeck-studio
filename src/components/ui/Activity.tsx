import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, History, RefreshCw, X } from 'lucide-react';
import { fieldNames, types, type Action, type TimedActivity } from '../../lib/activity';
import { readActivity } from '../../lib/activityStore';

const verbs: Record<Action, string> = {
  create: 'created', edit: 'edited', status: 'changed status of', assign: 'reassigned',
  link: 'updated links for', archive: 'archived', restore: 'restored', delete: 'deleted',
  apply: 'applied changes to', rollback: 'rolled back',
};

function Events({ id, diagram }: { id?: string; diagram?: boolean }) {
  const [rows, setRows] = useState<TimedActivity[]>();
  const [failed, setFailed] = useState(false);
  const [run, setRun] = useState(0);
  useEffect(() => {
    let active = true;
    setRows(undefined);
    setFailed(false);
    readActivity(id, diagram, id ? 20 : 10).then(data => {
      if (active) setRows(data);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [run, id, diagram]);
  return <div className="text-xs">
    <div className="flex items-center justify-between gap-2 py-2 text-muted">
      <span role="status">{failed ? 'History unavailable.' : !rows ? 'Loading activity…' : !rows.length
        ? 'No activity yet. Saved changes will appear here.' : 'Latest changes · Local time'}</span>
      <button type="button" className="studio-btn-ghost px-2 py-1" onClick={() => setRun(n => n + 1)}>
        <RefreshCw className="size-3.5" />{failed ? 'Retry' : 'Refresh'}
      </button>
    </div>
    <ol className="divide-y divide-black/10 dark:divide-white/10">
      {rows?.map((e, i) => <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-3 [overflow-wrap:anywhere]">
        <div className="min-w-0">
          <strong className="font-semibold" title={e.uid}>{e.proposalId ? 'MCP / ' + e.proposalId : e.actor}</strong>
          {' '}{verbs[e.action]} {types[e.entityType]} · {e.title}{e.rev > 0 && <span className="font-mono"> / r{e.rev}</span>}
        </div>
        <time dateTime={e.at} className="tabular-nums text-muted">
          {new Date(e.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
        </time>
        {!!e.fields.length && <div className="w-full leading-relaxed text-muted">
          {[fieldNames(e).join(', '), e.changes.replaceAll('=', ' ').replaceAll('→', ' → ')].filter(Boolean).join(' · ')}
        </div>}
      </li>)}
    </ol>
  </div>;
}

export function ActivityFeed() {
  const [open, setOpen] = useState(false);
  return <section aria-label="Activity" className="border-y border-line">
    <button className="flex w-full cursor-pointer items-center gap-2 py-3 text-sm font-semibold" type="button"
      aria-expanded={open} onClick={() => setOpen(v => !v)}>
      <History className="size-4" />Activity
      <ChevronDown className={'ml-auto size-4 ' + (open ? 'rotate-180' : '')} />
    </button>
    {open && <Events />}
  </section>;
}

export function EntityHistory({ id, diagram }: { id: string; diagram?: boolean }) {
  const modal = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" title="History" aria-label="History" aria-haspopup="dialog" className="studio-btn-ghost p-1.5"
      onClick={() => { setOpen(true); modal.current?.showModal(); }}><History className="size-4" /></button>
    {createPortal(<dialog ref={modal} aria-label="History" onClose={() => setOpen(false)}
      onKeyDown={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
      className="m-auto max-h-[80dvh] w-[min(34rem,94vw)] rounded-xl border border-[#DFE1DC] bg-white px-5 pb-4 text-slate-900 backdrop:bg-black/30 dark:border-[#252A34] dark:bg-[#13161B] dark:text-slate-100">
      <div className="sticky top-0 flex items-center justify-between bg-inherit py-3">
        <h2 className="text-sm font-semibold">History</h2>
        <button type="button" aria-label="Close history" className="studio-btn-ghost p-2" onClick={() => modal.current?.close()}><X className="size-4" /></button>
      </div>
      {open && <Events key={id} id={id} diagram={diagram} />}
    </dialog>, document.body)}
  </>;
}
