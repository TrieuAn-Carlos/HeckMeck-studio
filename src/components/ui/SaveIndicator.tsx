import { Check, CircleAlert, LoaderCircle, PencilLine } from 'lucide-react';

interface Props {
  saving: boolean;
  dirty?: boolean;
  failed?: boolean;
  conflict?: boolean;
  practice?: boolean;
}

export function SaveIndicator({ saving, dirty, failed, conflict, practice }: Props) {
  const attention = conflict || failed;
  const label = conflict ? 'Resolve conflict' : failed ? 'Save failed' : saving ? 'Saving…'
    : dirty ? 'Unsaved' : practice ? 'In practice' : 'Saved';
  const Icon = attention ? CircleAlert : saving ? LoaderCircle : dirty ? PencilLine : Check;
  const tone = attention ? 'text-danger' : dirty && !saving
    ? 'text-review' : 'text-muted';
  return (
    <span role="status" aria-atomic="true" className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-meta ${tone}`}
      title={practice ? 'Practice changes stay in this session only' : label}>
      <Icon aria-hidden key={label} className={`size-3.5 ${saving && !attention ? 'motion-safe:animate-spin' : 'studio-reveal'} ${Icon === Check ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
      {label}
    </span>
  );
}
