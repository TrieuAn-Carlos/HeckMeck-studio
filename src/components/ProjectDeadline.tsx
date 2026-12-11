import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { WORKSPACE_ID, type NotebookPage } from '../types/studio';
import { db } from '../lib/firebase';
import { createNotebookPage } from '../lib/workspaceService';
import { deadlineInfo } from '../lib/teamWork';
import { useStudioFeedback } from './ui/StudioFeedback';

const title = 'Project deadline';

export function ProjectDeadline({ uid, practicePages, open }: {
  uid: string;
  practicePages?: NotebookPage[];
  open: (id: string) => void;
}) {
  const [pages, setPages] = useState<NotebookPage[]>();
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const actionRef = useRef<HTMLButtonElement>(null);
  const dateInput = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [today, setToday] = useState(() => new Date());
  const { toast } = useStudioFeedback();

  useEffect(() => {
    const next = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    const timer = setTimeout(() => setToday(new Date()), next.getTime() - Date.now() + 50);
    return () => clearTimeout(timer);
  }, [today]);

  useEffect(() => {
    if (practicePages) return;
    let active = true;
    setFailed(false);
    getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'notebookPages'), where('title', '==', title), limit(100)))
      .then(snap => {
        if (active) setPages(snap.docs.map(d => ({ ...d.data(), id: d.id } as NotebookPage)));
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [practicePages, retry]);

  const notes = (practicePages ?? pages)?.filter(p => !p.archived && p.title === title);
  const info = notes?.length === 1 ? deadlineInfo(notes[0].content, today) : null;

  useLayoutEffect(() => {
    if (editing) dateInput.current?.focus({ preventScroll: true });
  }, [editing]);
  const preview = deadlineInfo(date, today);
  function close() {
    setEditing(false);
    setDate('');
    requestAnimationFrame(() => actionRef.current?.focus({ preventScroll: true }));
  }
  async function create() {
    if (saving || !preview) return;
    setSaving(true);
    try {
      await createNotebookPage(uid, {
        title, folder: 'Design Discussions', kind: 'note', embeddedCanvasIds: [], linkedArchIds: [],
        content: date + '\n\nKeep the title “Project deadline” and edit the first line in YYYY-MM-DD format to change the team deadline. Add milestones below.',
      });
      close();
      if (!practicePages) setPages(undefined);
      toast({ message: 'Deadline set for ' + preview.date, tone: 'success' });
      setRetry(x => x + 1);
    } catch {
      toast({ message: 'Could not save the deadline', tone: 'error' });
    } finally { setSaving(false); }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <CalendarDays className="size-4" />
      {failed ? <button className="cursor-pointer underline" onClick={() => setRetry(x => x + 1)}>Retry deadline</button>
        : !notes ? 'Checking deadline…'
        : notes.length > 1 ? <span>Multiple deadlines · Keep one note {notes.map((n, i) => <button key={n.id} onClick={() => open(n.id)} className="cursor-pointer px-1 underline">Note {i + 1}</button>)}</span>
        : notes.length ? <button ref={actionRef} onClick={() => open(notes[0].id)} className="cursor-pointer hover:underline" title="Edit the first line in Notebook">
          {info ? <>Due {info.date} · <strong className={info.days < 0 ? 'text-amber-700 dark:text-amber-300' : ''}>{info.label}</strong></> : 'Fix deadline · Use YYYY-MM-DD on line one'}
        </button>
        : editing ? <form className="studio-reveal flex flex-wrap items-center gap-2"
            onKeyDown={e => {
              if (e.key === 'Escape' && !saving) { e.preventDefault(); e.stopPropagation(); close(); }
            }}
            onSubmit={e => { e.preventDefault(); void create(); }}>
          <input required ref={dateInput} type="date" name="date" aria-label="Team deadline" max="9999-12-31"
            value={date} disabled={saving} onChange={e => setDate(e.target.value)}
            className="rounded-md border border-black/15 bg-white px-2 py-1.5 dark:border-white/20 dark:bg-[#13161B] dark:[color-scheme:dark]" />
          <span role="status" className={preview && preview.days < 0 ? 'text-amber-700 dark:text-amber-300' : 'text-slate-600 dark:text-slate-300'}>
            {preview?.label ?? 'Choose a date'}
          </span>
          <button disabled={saving || !preview} className="studio-btn-primary px-2.5 py-1.5">{saving ? 'Saving…' : 'Save to Notebook'}</button>
          <button type="button" disabled={saving} className="studio-btn-ghost px-2 py-1.5" onClick={close}>Cancel</button>
        </form>
        : <button ref={actionRef} className="studio-press cursor-pointer rounded-md py-1 text-blue-700 hover:underline dark:text-blue-300" onClick={() => setEditing(true)}>Set team deadline</button>}
    </div>
  );
}
