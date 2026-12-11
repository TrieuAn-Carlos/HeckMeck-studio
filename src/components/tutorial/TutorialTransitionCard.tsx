import { useEffect, useRef } from 'react';
import { Check, LoaderCircle, ArrowRight, BookOpen, Boxes, Compass, FolderKanban, Home, PenTool } from 'lucide-react';
import type { StudioRoom } from '../../types/studio';
import { formatShortcut } from '../../lib/studioNavigation';
import { TUTORIAL_ROOM_NAMES } from './tutorialSteps';

export type TransitionPhase = 'idle' | 'moving' | 'arrived' | 'failed';
interface Props {
  from: StudioRoom;
  to: StudioRoom;
  purpose: string;
  next: string;
  phase: TransitionPhase;
  movingPhase: 'saving' | 'opening';
  onMove: () => void;
  onBack: () => void;
  onSkip: () => void;
}
const roomShortcut: Partial<Record<StudioRoom, string>> = { architecture: 'Alt+2', 'game-design': 'Alt+3', work: 'Alt+4', notebook: 'Alt+5' };
const roomIcons = { overview: Home, canvas: PenTool, architecture: Boxes, 'game-design': Compass, work: FolderKanban, notebook: BookOpen };
export function TutorialTransitionCard({ from, to, purpose, next, phase, movingPhase, onMove, onBack, onSkip }: Props) {
  const mainRef = useRef<HTMLButtonElement>(null);
  const FromIcon = roomIcons[from];
  const ToIcon = roomIcons[to];
  useEffect(() => { if (phase === 'idle' || phase === 'failed') mainRef.current?.focus(); }, [phase, to]);
  const busy = phase === 'moving' || phase === 'arrived';
  return (
    <section role="dialog" aria-labelledby="tutorial-transition-title" data-tutorial-overlay className="pointer-events-auto fixed left-1/2 top-1/2 z-[96] w-[min(420px,calc(100vw-24px))] max-h-[calc(100dvh-60px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[16px] border border-black/10 dark:border-white/10 bg-white/92 dark:bg-[#171A21]/92 backdrop-blur-xl p-5 shadow-[0_18px_48px_rgba(0,0,0,0.28)] text-[#14171C] dark:text-[#F2F4F8] transition-all duration-300 ease-out motion-reduce:transition-none">
      <p className="text-[11px] uppercase tracking-[0.16em] text-[#5B6370] dark:text-[#9AA4B5]">Chuyển phòng</p>
      <h2 id="tutorial-transition-title" className="mt-3 flex flex-wrap items-center gap-2 text-base font-semibold"><FromIcon className="h-4 w-4" /><span>{TUTORIAL_ROOM_NAMES[from]}</span><ArrowRight className="w-4 h-4 text-[#5B6370] dark:text-[#9AA4B5]"/><ToIcon className="h-4 w-4" /><span>{TUTORIAL_ROOM_NAMES[to]}</span></h2>
      <p className="mt-4 text-sm leading-6">{purpose}</p>
      <p className="mt-2 text-sm leading-6">Tiếp theo: {next}</p>
      <p className="mt-3 text-xs text-[#5B6370] dark:text-[#9AA4B5]">Lần sau: nhấn biểu tượng đang sáng, hoặc {formatShortcut(roomShortcut[to] || 'Alt+1')}.</p>
      {phase !== 'idle' && <p className="mt-3 flex items-center gap-2 text-xs text-blue-700 dark:text-blue-300" aria-live="polite">{phase === 'moving' && <LoaderCircle className="w-3.5 h-3.5 motion-safe:animate-spin motion-reduce:animate-none"/>}{phase === 'arrived' && <Check className="w-3.5 h-3.5"/>}{phase === 'moving' ? movingPhase === 'saving' ? 'Đang lưu phần bạn vừa sửa…' : `Đang mở ${TUTORIAL_ROOM_NAMES[to]}…` : phase === 'arrived' ? `Đã tới ${TUTORIAL_ROOM_NAMES[to]}` : `Chưa mở được ${TUTORIAL_ROOM_NAMES[to]}. Kiểm tra mạng rồi thử lại.`}</p>}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <button type="button" disabled={busy} onClick={onBack} className="studio-btn-ghost px-2.5 py-1.5">Quay lại</button>
        <div className="flex items-center gap-2"><button type="button" disabled={busy} onClick={onSkip} className="studio-btn-ghost px-2.5 py-1.5">Bỏ qua phòng này</button><button ref={mainRef} type="button" disabled={busy} onClick={onMove} className="studio-btn-primary px-3 py-1.5">{phase === 'failed' ? 'Thử lại' : `Đến ${TUTORIAL_ROOM_NAMES[to]}`}</button></div>
      </div>
    </section>
  );
}
