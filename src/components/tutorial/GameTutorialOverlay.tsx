import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { StudioRoom } from '../../types/studio';
import { formatShortcut } from '../../lib/studioNavigation';
import {
  getTutorialSandboxState, prepareTutorialStep, resolveArchFocus,
  TUTORIAL_CANVAS_ID, type TutorialSandboxState,
} from '../../lib/tutorialSandboxStore';
import { useStudioFeedback } from '../ui/StudioFeedback';
import {
  TUTORIAL_ACTION_COUNT, TUTORIAL_CHAPTER_START, TUTORIAL_ROOM_NAMES, countUnfinishedSkipped,
  TUTORIAL_STEP_BY_ID, TUTORIAL_STEPS,
  type TutorialChapter, type TutorialContext, type TutorialCue, type TutorialStepId,
} from './tutorialSteps';
import { browserProbe, useTutorialTarget } from './useTutorialTarget';
import { TutorialTransitionCard, type TransitionPhase } from './TutorialTransitionCard';

interface GameTutorialOverlayProps {
  sandbox: TutorialSandboxState;
  initiallyFree?: boolean;
  activeRoom: StudioRoom;
  activeCanvasId: string | null;
  canvasMenuOpen: boolean;
  commandOpen: boolean;
  savedChapter: TutorialChapter | null;
  onGoTo: (target: { room: StudioRoom; archId?: string; gameDocId?: string; workItemId?: string; notebookId?: string }, opts?: { remount?: boolean; onPhase?: (phase: 'saving' | 'opening') => void }) => Promise<void>;
  onChapterChange: (chapter: TutorialChapter) => void;
  onClearProgress: () => void;
  onResetSandbox: () => void;
  onExit: () => void;
  onComplete: () => void;
}
const stepIndex = (id: TutorialStepId) => TUTORIAL_STEPS.findIndex((step) => step.id === id);
const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const waitFor = async (selector: string, run: () => boolean) => {
  const start = Date.now();
  while (run() && Date.now() - start < 8000) {
    if (document.querySelector(selector)) return;
    await sleep(100);
  }
  throw new Error('Target unavailable');
};
const targetForStep = (id: TutorialStepId, sandbox: TutorialSandboxState) => {
  if (id === 'arch-edit' || id === 'arch-sync') return { room: 'architecture' as StudioRoom, archId: resolveArchFocus(sandbox) };
  if (id === 'gdd-status') return { room: 'game-design' as StudioRoom, gameDocId: 'tut_gdd_rules' };
  if (id === 'work-status' || id === 'work-views') return { room: 'work' as StudioRoom, workItemId: 'tut_work_mine' };
  if (id === 'note-write') return { room: 'notebook' as StudioRoom, notebookId: sandbox.notebookPages.find((p) => !p.archived)?.id || 'tut_note_1' };
  return { room: TUTORIAL_STEP_BY_ID[id].room };
};

export function GameTutorialOverlay({ initiallyFree = false, sandbox, activeRoom, activeCanvasId, canvasMenuOpen, commandOpen, savedChapter, onGoTo, onChapterChange, onClearProgress, onResetSandbox, onExit, onComplete }: GameTutorialOverlayProps) {
  const { confirm } = useStudioFeedback();
  const [stepId, setStepId] = useState<TutorialStepId>('welcome');
  const [baselineState, setBaselineState] = useState<{ stepId: TutorialStepId; sessionId: string; state: TutorialSandboxState }>(() => ({ stepId: 'welcome', sessionId: sandbox.sessionId, state: { ...sandbox } }));
  const [completed, setCompleted] = useState<ReadonlySet<TutorialStepId>>(new Set());
  const [skipped, setSkipped] = useState<ReadonlySet<TutorialStepId>>(new Set());
  const [freeExplore, setFreeExplore] = useState(initiallyFree);
  const [phase, setPhase] = useState<TransitionPhase>('idle');
  const [movingPhase, setMovingPhase] = useState<'saving' | 'opening'>('saving');
  const [paletteWasOpened, setPaletteWasOpened] = useState(false);
  const [cardHeight, setCardHeight] = useState(200);
  const [navigationError, setNavigationError] = useState<StudioRoom | null>(null);
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
  const cardRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLButtonElement>(null);
  const runId = useRef(0);
  const currentStep = TUTORIAL_STEP_BY_ID[stepId];
  const baselineReady = baselineState.stepId === stepId && baselineState.sessionId === sandbox.sessionId;
  const baseline = baselineReady ? baselineState.state : sandbox;
  const context: TutorialContext = { sandbox, baseline, activeRoom, activeCanvasId, commandOpen, paletteWasOpened, completed, probe: browserProbe };
  const computedDone = baselineReady && Boolean(currentStep.isDone?.(context));
  const done = completed.has(stepId) || computedDone;
  const hasValidRoom = Boolean(currentStep.rooms?.includes(activeRoom) || currentStep.room === activeRoom);
  const wrongCanvas = activeRoom === 'canvas' && (currentStep.chapter === 'canvas' || stepId === 'arch-sync') && activeCanvasId !== TUTORIAL_CANVAS_ID;
  const away = !hasValidRoom || wrongCanvas;
  const sampleElements = sandbox.elementsByCanvas[TUTORIAL_CANVAS_ID] || [];
  const dataMissing = !done && (
    (['canvas-create', 'canvas-connect', 'canvas-link'].includes(stepId) && !sampleElements.some((el) => el.id === 'tut_el_diceroller')) ||
    (stepId === 'canvas-connect' && sampleElements.filter((el) => el.kind.startsWith('uml-')).length < 2) ||
    (stepId === 'canvas-link' && !sampleElements.some((el) => el.kind.startsWith('uml-') && !el.archEntityId)) ||
    (['arch-edit', 'arch-sync'].includes(stepId) && (!sandbox.archNodes.some((node) => node.id === resolveArchFocus(sandbox) && !node.archived) || !sampleElements.some((el) => el.archEntityId === resolveArchFocus(sandbox)))) ||
    (stepId === 'gdd-status' && !sandbox.gameDocs.some((doc) => doc.id === 'tut_gdd_rules' && !doc.archived)) ||
    (stepId === 'work-status' && !sandbox.workItems.some((item) => item.id === 'tut_work_mine' && !item.archived && item.ownerUid === sandbox.uid)) ||
    (stepId === 'note-write' && !sandbox.notebookPages.some((page) => !page.archived))
  );
  const cueGetter = useCallback((): TutorialCue => {
    if (currentStep.kind === 'transition') {
      const target = activeRoom === 'canvas' ? (canvasMenuOpen ? `[data-tour="canvas-menu-room-${currentStep.room}"]` : '[data-tour="canvas-menu-btn"]') : `[data-tour="rail-room-${currentStep.room}"]`;
      return { key: `${sandbox.sessionId}:${stepId}:${target}`, title: '', body: '', target, dim: false };
    }
    const ctx = { sandbox, baseline, activeRoom, activeCanvasId, commandOpen, paletteWasOpened, completed, probe: browserProbe };
    const selected = currentStep.cue?.(ctx, completed.has(stepId) || (baselineReady && Boolean(currentStep.isDone?.(ctx)))) || { key: stepId, title: '', body: '', dim: false };
    return { ...selected, key: `${sandbox.sessionId}:${stepId}:${selected.key}` };
  }, [currentStep, sandbox, baseline, baselineReady, activeRoom, activeCanvasId, canvasMenuOpen, commandOpen, paletteWasOpened, completed, stepId]);
  const measured = useTutorialTarget(cueGetter, currentStep.kind !== 'intro');
  const cue = measured.cue;

  useEffect(() => {
    runId.current += 1;
    setPhase('idle');
    setMovingPhase('saving');
    prepareTutorialStep(stepId);
    setBaselineState({ stepId, sessionId: sandbox.sessionId, state: { ...getTutorialSandboxState()! } });
    setNavigationError(null);
    if (stepId !== 'welcome' && stepId !== 'finish') onChapterChange(currentStep.chapter);
    if (stepId === 'palette') setPaletteWasOpened(false);
  }, [stepId, sandbox.sessionId]);
  useEffect(() => { if (stepId === 'palette' && commandOpen) setPaletteWasOpened(true); }, [stepId, commandOpen]);
  useEffect(() => {
    if (baselineReady && computedDone && currentStep.kind !== 'transition' && currentStep.kind !== 'intro' && !completed.has(stepId)) {
      setCompleted((old) => new Set(old).add(stepId));
    }
  }, [baselineReady, computedDone, measured.cue.key, stepId, currentStep.kind, completed]);
  useEffect(() => {
    const resize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useEffect(() => {
    if (!cardRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setCardHeight(cardRef.current?.offsetHeight || 200));
    observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, [stepId, freeExplore]);
  useEffect(() => { if (currentStep.kind === 'intro') mainRef.current?.focus(); }, [stepId, currentStep.kind]);
  useEffect(() => () => { runId.current += 1; }, []);

  const changeStep = (id: TutorialStepId) => { runId.current += 1; setStepId(id); setFreeExplore(false); };
  const next = () => { const following = TUTORIAL_STEPS[stepIndex(stepId) + 1]; if (following) changeStep(following.id); };
  const back = async () => {
    let index = stepIndex(stepId) - 1;
    while (index > 0 && TUTORIAL_STEPS[index].kind === 'transition') index--;
    if (index < 0) return;
    const previous = TUTORIAL_STEPS[index];
    const destination = previous.id === 'arch-sync' ? { room: 'canvas' as StudioRoom } : targetForStep(previous.id, sandbox);
    if (destination.room !== activeRoom || (destination.room === 'canvas' && activeCanvasId !== TUTORIAL_CANVAS_ID)) {
      try { await onGoTo(destination); } catch { setNavigationError(destination.room); return; }
    }
    changeStep(previous.id);
  };
  const skip = () => {
    setSkipped((old) => new Set(old).add(stepId));
    next();
  };
  const skipRoom = () => {
    const nextTransition = TUTORIAL_STEPS.slice(stepIndex(stepId) + 1).find((step) => step.kind === 'transition');
    const end = nextTransition ? stepIndex(nextTransition.id) : stepIndex('palette');
    setSkipped((old) => new Set([...old, ...TUTORIAL_STEPS.slice(stepIndex(stepId) + 1, end).filter((step) => step.kind === 'action' || step.kind === 'look').map((step) => step.id)]));
    changeStep(nextTransition?.id || 'palette');
  };
  const move = useCallback(async () => {
    const id = ++runId.current;
    const transition = currentStep.transition;
    if (!transition) return;
    try {
      setPhase('moving');
      setMovingPhase('saving');
      await sleep(350);
      if (id !== runId.current) return;
      prepareTutorialStep(TUTORIAL_STEPS[stepIndex(stepId) + 1].id);
      await onGoTo(targetForStep(TUTORIAL_STEPS[stepIndex(stepId) + 1].id, getTutorialSandboxState() || sandbox), { onPhase: (nextPhase) => { if (id === runId.current) setMovingPhase(nextPhase); } });
      if (id !== runId.current) return;
      setMovingPhase('opening');
      await sleep(350);
      await waitFor(transition.readySelector, () => id === runId.current);
      if (id !== runId.current) return;
      setPhase('arrived');
      await sleep(600);
      if (id === runId.current) next();
    } catch { if (id === runId.current) setPhase('failed'); }
  }, [currentStep, stepId, onGoTo, sandbox]);
  useEffect(() => {
    if (currentStep.kind === 'transition' && phase === 'idle' && activeRoom === currentStep.room) void move();
  }, [activeRoom, currentStep.kind, currentStep.room, phase, move]);
  const rescue = async () => {
    const id = ++runId.current;
    let destination = targetForStep(stepId, sandbox);
    try {
      prepareTutorialStep(stepId);
      destination = targetForStep(stepId, getTutorialSandboxState() || sandbox);
      await onGoTo(destination, { remount: true });
      if (id === runId.current) { setBaselineState({ stepId, sessionId: sandbox.sessionId, state: { ...getTutorialSandboxState()! } }); setNavigationError(null); }
    } catch { if (id === runId.current) setNavigationError(destination.room); }
  };
  const returnToStep = async () => {
    const destination = wrongCanvas ? { room: 'canvas' as StudioRoom } : targetForStep(stepId, sandbox);
    try { await onGoTo(destination); setNavigationError(null); }
    catch { setNavigationError(destination.room); }
  };
  const reset = async () => {
    if (completed.size && !await confirm({ title: 'Làm lại từ đầu?', description: 'Dữ liệu thực hành hiện tại sẽ được tạo mới.', confirmLabel: 'Làm lại', destructive: true })) return;
    runId.current += 1;
    onClearProgress();
    onResetSandbox();
    setCompleted(new Set()); setSkipped(new Set()); setPaletteWasOpened(false);
    changeStep('canvas-create');
  };
  const begin = () => { if (savedChapter) changeStep(TUTORIAL_CHAPTER_START[savedChapter]); else changeStep('canvas-create'); };
  const transitionRoom = currentStep.room;
  const transitionRect = currentStep.kind === 'transition' && measured.status === 'ok' ? measured.rect : null;
  const interactive = currentStep.kind === 'action' || currentStep.kind === 'look';
  const waiting = measured.status === 'waiting';
  const spotlight = interactive && !freeExplore && !away && !dataMissing && !commandOpen && measured.status === 'ok' && cue.dim && measured.rect;
  const cardWidth = Math.min(304, viewport.width - 24);
  const cardStyle = useMemo<React.CSSProperties>(() => {
    const cardOnTop = Boolean(measured.rect && measured.rect.top > viewport.height - measured.rect.bottom);
    if (viewport.width < 640) return { left: 12, right: 12, width: 'calc(100vw - 24px)', top: cardOnTop ? 48 : undefined, bottom: cardOnTop ? undefined : 76 };
    const rect = spotlight ? measured.rect : null;
    if (!rect) return { right: 20, bottom: 76, width: cardWidth };
    const h = cardHeight;
    const centeredLeft = Math.max(8, Math.min(viewport.width - cardWidth - 8, rect.left + rect.width / 2 - cardWidth / 2));
    const below = { left: centeredLeft, top: rect.bottom + 14 };
    const above = { left: centeredLeft, top: rect.top - h - 14 };
    const panel = measured.panelRect;
    const sideTop = Math.max(44, Math.min(rect.top, viewport.height - h - 8));
    const candidates = panel
      ? [{ left: panel.left - cardWidth - 14, top: sideTop }, { left: panel.right + 14, top: sideTop }, above, below]
      : [below, above, { left: rect.right + 14, top: rect.top }, { left: rect.left - cardWidth - 14, top: rect.top }];
    const fit = candidates.find((c) => c.left >= 8 && c.left + cardWidth <= viewport.width - 8 && c.top >= 44 && c.top + h <= viewport.height - 8);
    return fit ? { left: fit.left, top: fit.top, width: cardWidth } : { left: rect.left > viewport.width / 2 ? 20 : undefined, right: rect.left <= viewport.width / 2 ? 20 : undefined, bottom: 76, width: cardWidth };
  }, [viewport, measured.rect, measured.panelRect, spotlight, cardHeight, cardWidth]);
  const number = TUTORIAL_STEPS.slice(0, stepIndex(stepId) + 1).filter((step) => step.kind === 'action' || step.kind === 'look').length;
  const prev = [...TUTORIAL_STEPS.slice(0, stepIndex(stepId))].reverse().find((step) => step.kind !== 'transition');
  const backRoom = prev?.id === 'arch-sync' ? 'canvas' : prev?.room;
  const backLabel = backRoom && backRoom !== activeRoom ? `Quay lại ${TUTORIAL_ROOM_NAMES[backRoom]}` : 'Quay lại';
  const cardBody = measured.regionUnavailable ? 'Nhấn vào một vùng trống trên bảng vẽ để tạo lớp mới.' : cue.body;
  const modalOpen = commandOpen || measured.modalOpen;
  const skippedCount = countUnfinishedSkipped(skipped, completed);

  return (
    <div data-tutorial-overlay className={`pointer-events-none fixed inset-0 ${commandOpen ? 'z-[97]' : 'z-[96]'}`}>
      <div className="pointer-events-auto fixed inset-x-0 top-0 z-[96] flex h-9 items-center justify-between gap-2 border-b border-black/8 dark:border-white/8 bg-[#F6F6F4]/95 dark:bg-[#111318]/95 px-3.5 text-xs text-[#14171C] dark:text-[#ECEFF4] backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2"><span className="h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500 dark:bg-blue-400" /><span className="shrink-0 font-medium">Chế độ thực hành</span><span className="hidden truncate text-[#6E7785] dark:text-[#7E8796] sm:inline">· Chỉ chạy tạm trên máy bạn</span></div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-3"><button type="button" onClick={() => setFreeExplore((v) => !v)} className="cursor-pointer text-[11px] text-[#5B6370] dark:text-[#98A2B3] hover:text-[#14171C] dark:hover:text-white transition-colors motion-reduce:transition-none">{freeExplore ? 'Hiện chỉ dẫn' : 'Tự do thử'}</button><button type="button" onClick={() => void reset()} className="cursor-pointer text-[11px] text-[#5B6370] dark:text-[#98A2B3] hover:text-[#14171C] dark:hover:text-white transition-colors motion-reduce:transition-none">Làm lại</button><button type="button" onClick={onExit} className="cursor-pointer text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:opacity-80 transition-opacity motion-reduce:transition-none">Thoát</button></div>
      </div>
      {!freeExplore && currentStep.kind === 'transition' && !modalOpen && <div className="fixed inset-0 bg-black/48 dark:bg-black/55 pointer-events-none transition-all duration-300 ease-out motion-reduce:transition-none" />}
      {!freeExplore && currentStep.kind === 'transition' && transitionRect && !modalOpen && <div className="fixed pointer-events-none rounded-[10px] ring-2 ring-white/90 dark:ring-blue-400/95 shadow-[0_0_0_5px_rgba(59,130,246,0.18)] transition-all duration-300 ease-out motion-reduce:transition-none" style={{ left: transitionRect.left, top: transitionRect.top, width: transitionRect.width, height: transitionRect.height }} />}
      {spotlight && !modalOpen && <><div className="fixed pointer-events-none rounded-[10px] ring-2 ring-white/90 dark:ring-blue-400/95 shadow-[0_0_0_5px_rgba(59,130,246,0.18)] transition-all duration-300 ease-out motion-reduce:transition-none" style={{ left: spotlight.left, top: spotlight.top, width: spotlight.width, height: spotlight.height }} /><div className="fixed pointer-events-none bg-black/48 dark:bg-black/55 transition-all duration-300 ease-out motion-reduce:transition-none" style={{ left: 0, top: 36, right: 0, height: Math.max(0, spotlight.top - 36) }} /><div className="fixed pointer-events-none bg-black/48 dark:bg-black/55 transition-all duration-300 ease-out motion-reduce:transition-none" style={{ left: 0, top: spotlight.bottom, right: 0, bottom: 0 }} /><div className="fixed pointer-events-none bg-black/48 dark:bg-black/55 transition-all duration-300 ease-out motion-reduce:transition-none" style={{ left: 0, top: spotlight.top, width: Math.max(0, spotlight.left), height: spotlight.height }} /><div className="fixed pointer-events-none bg-black/48 dark:bg-black/55 transition-all duration-300 ease-out motion-reduce:transition-none" style={{ left: spotlight.right, top: spotlight.top, right: 0, height: spotlight.height }} /></>}
      {!freeExplore && measured.secondaryRect && interactive && <div className="fixed pointer-events-none rounded-[10px] ring-1 ring-amber-500/60 dark:ring-amber-300/60 transition-all duration-300 ease-out motion-reduce:transition-none" style={{ left: measured.secondaryRect.left, top: measured.secondaryRect.top, width: measured.secondaryRect.width, height: measured.secondaryRect.height }} />}
      {!freeExplore && currentStep.kind === 'transition' && <TutorialTransitionCard from={activeRoom} to={transitionRoom} purpose={currentStep.transition!.purpose} next={currentStep.transition!.next(context)} phase={phase} movingPhase={movingPhase} onMove={() => void move()} onBack={back} onSkip={skipRoom} />}
      {!freeExplore && currentStep.kind === 'intro' && <section role="dialog" aria-labelledby="tutorial-intro-title" data-tutorial-overlay className="pointer-events-auto fixed left-1/2 top-1/2 w-[min(420px,calc(100vw-24px))] max-h-[calc(100dvh-60px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[16px] border border-black/10 dark:border-white/10 bg-white/92 dark:bg-[#171A21]/92 p-6 text-[#14171C] dark:text-[#F2F4F8] shadow-[0_18px_48px_rgba(0,0,0,0.28)] backdrop-blur-xl transition-all duration-300 ease-out motion-reduce:transition-none">
        <h2 id="tutorial-intro-title" className="text-lg font-semibold">{stepId === 'welcome' ? 'Thực hành trong khoảng 5 phút' : 'Bạn đã nắm các thao tác chính'}</h2>
        {stepId === 'welcome' ? <><p className="mt-3 text-sm leading-6">Bạn sẽ đi qua 5 phòng bằng một dự án mẫu. Mọi thứ ở đây chỉ nằm tạm trên máy bạn, dự án thật của nhóm không thay đổi.</p><p className="mt-2 text-sm leading-6 md:hidden">Studio dễ dùng nhất trên màn hình rộng. Trên màn hình nhỏ, vài bảng có thể che nhau.</p></> : <><p className="mt-3 text-sm leading-6">Trong dự án thật còn có hai chỗ nên biết:</p><ul className="mt-2 list-disc pl-5 text-sm leading-6"><li>Overview: tình hình chung và nút mở lại việc gần nhất.</li><li>Workspace Settings: mời thành viên, sao lưu và khôi phục mục đã xoá.</li><li>Nhấn ? ở bất kỳ phòng nào để xem mọi phím tắt.</li></ul>{skippedCount > 0 && <p className="mt-2 text-sm">Bạn đã bỏ qua {skippedCount} bước. Có thể quay lại bất cứ lúc nào.</p>}</>}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs"><div className="flex items-center gap-1">{stepId === 'finish' && <button type="button" onClick={() => void back()} className="studio-btn-ghost px-2 py-1.5">Quay lại</button>}<button type="button" onClick={stepId === 'welcome' ? (savedChapter ? () => { onClearProgress(); changeStep('canvas-create'); } : onExit) : () => setFreeExplore(true)} className="studio-btn-ghost px-3 py-1.5">{stepId === 'welcome' ? savedChapter ? 'Bắt đầu từ đầu' : 'Thoát' : 'Tự do thử thêm'}</button></div><button ref={mainRef} type="button" onClick={stepId === 'welcome' ? begin : () => { onClearProgress(); onComplete(); }} className="studio-btn-primary px-3 py-1.5">{stepId === 'welcome' ? savedChapter ? `Tiếp tục: ${TUTORIAL_ROOM_NAMES[TUTORIAL_STEP_BY_ID[TUTORIAL_CHAPTER_START[savedChapter]].room]}` : 'Bắt đầu' : 'Vào dự án thật'}</button></div>
      </section>}
      {!freeExplore && interactive && <section ref={cardRef} role="region" data-tutorial-overlay aria-label="Hướng dẫn thực hành" onKeyDown={(event) => { if (event.key === 'Escape' && event.currentTarget.contains(document.activeElement)) { event.stopPropagation(); setFreeExplore(true); } }} className={`pointer-events-auto fixed ${commandOpen ? 'z-[97]' : 'z-[96]'} max-h-[calc(100dvh-60px)] overflow-y-auto rounded-[16px] border border-black/10 dark:border-white/10 bg-white/92 dark:bg-[#171A21]/92 p-4 text-[#14171C] dark:text-[#F2F4F8] shadow-[0_18px_48px_rgba(0,0,0,0.28)] backdrop-blur-xl transition-all duration-300 ease-out motion-reduce:transition-none`} style={commandOpen ? { left: '50%', bottom: 16, transform: 'translateX(-50%)', width: cardWidth } : cardStyle}>
        <p className="text-[11px] font-medium text-[#5B6370] dark:text-[#9AA4B5]">Bước {number}/{TUTORIAL_ACTION_COUNT} · {TUTORIAL_ROOM_NAMES[currentStep.room]}</p>
        <div className="flex items-start justify-between gap-2"><div aria-live="polite"><div className="mt-1 flex items-center gap-2">{done && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 dark:bg-emerald-400/15 text-emerald-600 dark:text-emerald-400"><Check className="h-2.5 w-2.5 stroke-[2.75]" /></span>}<h2 className="text-sm font-semibold">{away && !done ? `Bạn đang ở ${TUTORIAL_ROOM_NAMES[activeRoom]}` : cue.title}</h2></div><p className="mt-1 text-xs leading-5 text-[#5B6370] dark:text-[#B4BDCA]">{away && !done ? `Bước này nằm ở ${wrongCanvas ? 'canvas mẫu' : TUTORIAL_ROOM_NAMES[currentStep.room]}.` : cardBody}</p></div><button type="button" onClick={() => setFreeExplore(true)} title="Thu gọn chỉ dẫn" aria-label="Thu gọn chỉ dẫn" className="-mr-1 shrink-0 cursor-pointer p-0.5 text-[#8E96A4] dark:text-[#8E96A4] hover:text-[#14171C] dark:hover:text-white transition-colors motion-reduce:transition-none"><X className="h-3.5 w-3.5" /></button></div>
        {navigationError && <p className="mt-2 text-xs text-red-700 dark:text-red-300" role="alert">Chưa mở được {TUTORIAL_ROOM_NAMES[navigationError]}. Kiểm tra mạng rồi thử lại.</p>}
        {!away && !done && !commandOpen && !waiting && measured.status === 'covered' && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">Mục này đang bị che. Đóng bảng đang mở (Esc) để thấy nó.</p>}
        {!away && !done && !commandOpen && (measured.status === 'missing' || dataMissing) && <button type="button" onClick={() => void rescue()} className="mt-2 text-xs text-blue-700 dark:text-blue-300 underline">Đưa tôi tới đúng chỗ</button>}
        {!away && !done && !commandOpen && measured.status === 'offscreen' && <button type="button" onClick={() => cue.target?.includes('data-tour-element') ? void rescue() : document.querySelector(cue.target || '')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' })} className="mt-2 text-xs text-blue-700 dark:text-blue-300 underline">{cue.target?.includes('data-tour-element') ? 'Đưa sơ đồ về giữa' : 'Cuộn tới đó'}</button>}
        {!commandOpen && <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs"><button type="button" onClick={back} className="studio-btn-ghost flex items-center gap-1 px-2 py-1.5"><ChevronLeft className="w-3 h-3" />{backLabel}</button><div className="flex items-center gap-1">{away && !done ? <><button type="button" onClick={() => setFreeExplore(true)} className="studio-btn-ghost px-2 py-1.5">Tự do thử</button><button type="button" onClick={() => void returnToStep()} className="studio-btn-primary px-2 py-1.5">Quay lại {wrongCanvas ? 'canvas mẫu' : TUTORIAL_ROOM_NAMES[currentStep.room]}</button></> : done ? <button type="button" onClick={next} className="studio-btn-primary flex items-center gap-1 px-2 py-1.5">Tiếp theo<ChevronRight className="w-3 h-3" /></button> : <button type="button" onClick={skip} className="studio-btn-ghost px-2 py-1.5">Bỏ qua</button>}</div></div>}
      </section>}
    </div>
  );
}
