import type { StudioRoom } from '../../types/studio';
import { formatShortcut } from '../../lib/studioNavigation';
export { TUTORIAL_CHAPTER_START, TUTORIAL_ROOM_NAMES } from './tutorialMeta';
import {
  TUTORIAL_ARCH_TURN_ID,
  TUTORIAL_CANVAS_ID,
  resolveArchFocus,
  type TutorialSandboxState,
} from '../../lib/tutorialSandboxStore';

export type TutorialChapter = 'canvas' | 'architecture' | 'game-design' | 'work' | 'notebook' | 'tips';
export type TutorialStepKind = 'intro' | 'action' | 'look' | 'transition';
export type TutorialStepId =
  | 'welcome' | 'canvas-create' | 'canvas-connect' | 'canvas-link' | 'canvas-tools'
  | 'to-architecture' | 'arch-edit' | 'arch-sync' | 'to-game-design' | 'gdd-status'
  | 'to-work' | 'work-status' | 'work-views' | 'to-notebook' | 'note-create'
  | 'note-write' | 'palette' | 'finish';
export interface TutorialProbe {
  has(selector: string): boolean;
  attr(selector: string, name: string): string | null;
}
export interface TutorialContext {
  sandbox: TutorialSandboxState;
  baseline: TutorialSandboxState;
  activeRoom: StudioRoom;
  activeCanvasId: string | null;
  commandOpen: boolean;
  paletteWasOpened: boolean;
  completed: ReadonlySet<TutorialStepId>;
  probe: TutorialProbe;
}
export interface TutorialCue {
  key: string;
  title: string;
  body: string;
  target?: string;
  secondaryTarget?: string;
  regionBeside?: string;
  dim: boolean;
}
export interface TutorialStep {
  id: TutorialStepId;
  kind: TutorialStepKind;
  chapter: TutorialChapter;
  room: StudioRoom;
  rooms?: StudioRoom[];
  isDone?(ctx: TutorialContext): boolean;
  cue?(ctx: TutorialContext, done: boolean): TutorialCue;
  transition?: { purpose: string; next(ctx: TutorialContext): string; readySelector: string };
}
const target = (tour: string) => `[data-tour="${tour}"]`;
const element = (id: string) => `[data-tour-element="${id}"]`;
const cue = (key: string, title: string, body: string, targetSelector?: string, extra?: Partial<TutorialCue>): TutorialCue =>
  ({ key, title, body, target: targetSelector, dim: Boolean(targetSelector), ...extra });
const elements = (state: TutorialSandboxState) => state.elementsByCanvas[TUTORIAL_CANVAS_ID] || [];
const firstUnlinked = (state: TutorialSandboxState) => elements(state).find((el) => el.kind.startsWith('uml-') && !el.archEntityId);
const addedElement = (ctx: TutorialContext) => elements(ctx.sandbox).find((el) => el.kind.startsWith('uml-') && !elements(ctx.baseline).some((old) => old.id === el.id));
const linkedElement = (ctx: TutorialContext) => elements(ctx.sandbox).find((el) => el.archEntityId && el.archEntityId !== elements(ctx.baseline).find((old) => old.id === el.id)?.archEntityId);
const archChanged = (ctx: TutorialContext) => {
  const id = resolveArchFocus(ctx.baseline);
  const current = ctx.sandbox.archNodes.find((node) => node.id === id);
  const old = ctx.baseline.archNodes.find((node) => node.id === id);
  return Boolean(current && old && (current.name !== old.name || JSON.stringify(current.fields) !== JSON.stringify(old.fields) || JSON.stringify(current.methods) !== JSON.stringify(old.methods)));
};

export const TUTORIAL_STEPS: TutorialStep[] = [
  { id: 'welcome', kind: 'intro', chapter: 'canvas', room: 'canvas' },
  { id: 'canvas-create', kind: 'action', chapter: 'canvas', room: 'canvas',
    isDone: (ctx) => Boolean(addedElement(ctx)),
    cue: (ctx, done) => {
      if (done) return cue('created', 'Đã tạo khối UML', 'Kéo để di chuyển, nhấp đúp để sửa trực tiếp trên khối.', addedElement(ctx) ? element(addedElement(ctx)!.id) : undefined);
      if (ctx.probe.has(target('canvas-uml-class-item'))) return cue('class-item', 'Chọn UML Class', 'Nhấn vào đây để lấy công cụ đặt lớp mới. Phím tắt là C.', target('canvas-uml-class-item'));
      if (ctx.probe.attr(target('canvas-stage'), 'data-canvas-tool')?.startsWith('uml-')) return cue('place', 'Đặt khối vào đây', 'Nhấn vào vùng trống này để tạo lớp mới.', undefined, { regionBeside: element('tut_el_diceroller'), dim: true });
      return cue('uml-button', 'Tạo khối UML', 'Nút này mở danh sách Class, Interface và Enum. Nhấn để bắt đầu.', target('canvas-uml-btn'));
    } },
  { id: 'canvas-connect', kind: 'action', chapter: 'canvas', room: 'canvas',
    isDone: (ctx) => (ctx.sandbox.edgesByCanvas[TUTORIAL_CANVAS_ID] || []).some((ed) => !(ctx.baseline.edgesByCanvas[TUTORIAL_CANVAS_ID] || []).some((old) => old.id === ed.id)),
    cue: (ctx, done) => done
      ? cue('connected', 'Đã nối hai khối', 'Dùng thanh nổi trên dây nối để đổi loại quan hệ. Giữ Shift khi thả nếu muốn nối liên tiếp.')
      : ctx.probe.attr(target('canvas-stage'), 'data-canvas-tool') === 'connect'
        ? cue('drag-connect', 'Kéo từ khối này sang khối kia', 'Nhấn giữ trên DiceRoller, kéo sang khối còn lại rồi thả. Mũi tên tự bắt vào cạnh gần nhất.', element('tut_el_diceroller'), { secondaryTarget: element(elements(ctx.sandbox).find((el) => el.kind.startsWith('uml-') && el.id !== 'tut_el_diceroller')?.id || 'tut_el_new_class') })
        : cue('connect-button', 'Vẽ quan hệ UML', 'Nút này bật chế độ nối khối. Phím tắt là L.', target('canvas-connect-btn')) },
  { id: 'canvas-link', kind: 'action', chapter: 'canvas', room: 'canvas',
    isDone: (ctx) => Boolean(linkedElement(ctx)),
    cue: (ctx, done) => {
      if (done) return cue('linked', 'Đã gắn với lớp Java', 'Từ giờ tên, field và method của khối này lấy từ Java Architecture.', linkedElement(ctx) ? element(linkedElement(ctx)!.id) : undefined);
      if (ctx.probe.has(target('inspector-arch-select'))) return cue('arch-select', 'Gắn với lớp Java', 'Chọn TurnEngine trong danh sách này.', target('inspector-arch-select'));
      if (ctx.probe.has(target('element-inspect-btn'))) return cue('inspect', 'Mở bảng thuộc tính', 'Nút này mở bảng bên phải để chỉnh chi tiết và gắn lớp Java.', target('element-inspect-btn'));
      if (ctx.probe.attr(target('canvas-stage'), 'data-canvas-tool') !== 'select') return cue('select', 'Quay về con trỏ chọn', 'Nhấn vào đây hoặc phím V để chọn được khối.', target('canvas-select-btn'));
      return cue('choose-block', 'Chọn khối vừa tạo', 'Nhấn vào khối này để hiện các nút phía trên nó.', firstUnlinked(ctx.sandbox) ? element(firstUnlinked(ctx.sandbox)!.id) : undefined);
    } },
  { id: 'canvas-tools', kind: 'look', chapter: 'canvas', room: 'canvas',
    isDone: () => true,
    cue: () => cue('utilities', 'Hoàn tác và xuất hình', 'Hai mũi tên để hoàn tác và làm lại. Export lưu sơ đồ thành SVG hoặc PNG để đưa vào báo cáo.', target('canvas-utility-bar')) },
  { id: 'to-architecture', kind: 'transition', chapter: 'architecture', room: 'architecture',
    transition: { purpose: 'Đây là bản thiết kế code của nhóm: package, class, field và method.', next: (ctx) => `Bạn sẽ thêm một method rồi xem sơ đồ tự đổi theo. Lớp ${resolveArchFocus(ctx.sandbox) === TUTORIAL_ARCH_TURN_ID ? 'TurnEngine' : 'DiceRoller'} sẽ được mở sẵn.`, readySelector: target('arch-methods-input') } },
  { id: 'arch-edit', kind: 'action', chapter: 'architecture', room: 'architecture',
    isDone: archChanged,
    cue: (_ctx, done) => done
      ? cue('arch-saved', 'Đã lưu thay đổi', 'Khối UML gắn với lớp này cũng đổi theo. Bước sau mình mở sơ đồ để xem.', target('arch-methods-input'))
      : cue('arch-methods', 'Thêm một method', 'Thêm dòng + resetTurn(): void rồi nhấn ra ngoài ô để lưu.', target('arch-methods-input')) },
  { id: 'arch-sync', kind: 'action', chapter: 'architecture', room: 'architecture', rooms: ['architecture', 'canvas'],
    isDone: (ctx) => ctx.activeRoom === 'canvas' && ctx.activeCanvasId === TUTORIAL_CANVAS_ID,
    cue: (ctx) => ctx.activeRoom === 'canvas'
      ? cue('sync-view', 'Sơ đồ đã tự cập nhật', ctx.completed.has('arch-edit') ? 'Method bạn vừa thêm đã nằm trong khối này. Chỉ cần sửa một nơi.' : 'Khối này luôn lấy field và method từ Java Architecture. Chỉ cần sửa một nơi.', element(elements(ctx.sandbox).find((el) => el.archEntityId === resolveArchFocus(ctx.sandbox))?.id || 'tut_el_diceroller'))
      : cue('sync-link', 'Mở sơ đồ liên kết', 'Phần này liệt kê các sơ đồ đang dùng lớp. Nhấn vào tên để mở.', target('arch-linked-canvas')) },
  { id: 'to-game-design', kind: 'transition', chapter: 'game-design', room: 'game-design', transition: { purpose: 'Nơi ghi luật chơi và những điều cả nhóm đã chốt.', next: () => 'Bạn sẽ chốt luật tung xúc xắc. Luật này có nhúng chính sơ đồ bạn vừa vẽ.', readySelector: target('gdd-status-group') } },
  { id: 'gdd-status', kind: 'action', chapter: 'game-design', room: 'game-design',
    isDone: (ctx) => ctx.sandbox.gameDocs.some((doc) => doc.decisionStatus !== ctx.baseline.gameDocs.find((old) => old.id === doc.id)?.decisionStatus),
    cue: (_ctx, done) => done
      ? cue('gdd-done', 'Đã ghi lại quyết định', 'Chấm màu ở danh sách bên trái cũng đổi theo. Cuộn xuống dưới có sơ đồ nhúng và các lớp Java liên quan.', target('gdd-status-group'))
      : cue('gdd-change', 'Chốt một quyết định', 'Luật này đang chờ xem lại. Chọn Confirmed Decision khi cả nhóm đã thống nhất.', target('gdd-status-group')) },
  { id: 'to-work', kind: 'transition', chapter: 'work', room: 'work', transition: { purpose: 'Nơi chia việc và theo dõi tiến độ của ba người.', next: () => 'Bạn sẽ cập nhật một việc của mình và xem việc nào đang phải chờ.', readySelector: target('work-view-switch') } },
  { id: 'work-status', kind: 'action', chapter: 'work', room: 'work',
    isDone: (ctx) => ctx.sandbox.workItems.some((item) => item.status !== ctx.baseline.workItems.find((old) => old.id === item.id)?.status),
    cue: (ctx, done) => done
      ? cue('work-done', 'Đã cập nhật tiến độ', 'Thẻ việc sang cột mới. Bạn cũng có thể kéo thả thẻ giữa các cột.')
      : ctx.probe.has(target('work-status-select'))
        ? cue('work-select', 'Đổi trạng thái', 'Chọn In Progress hoặc Done.', target('work-status-select'))
        : cue('work-card', 'Việc của bạn', 'Nhấn vào thẻ này để mở chi tiết.', target('work-task-mine')) },
  { id: 'work-views', kind: 'action', chapter: 'work', room: 'work',
    isDone: (ctx) => {
      const selected = ctx.probe.attr(`${target('work-view-switch')} [aria-selected="true"]`, 'textContent');
      return Boolean(selected && selected.trim() !== 'Board');
    },
    cue: (_ctx, done) => done
      ? cue('work-viewed', 'Đổi cách xem', 'By Teammate xem việc của từng người. Dependencies cho biết việc nào đang chờ việc khác.', target('work-view-switch'))
      : cue('work-views', 'Xem việc nào đang chờ', 'Chọn Dependencies. Việc của Minh đang chờ việc của bạn.', target('work-view-switch')) },
  { id: 'to-notebook', kind: 'transition', chapter: 'notebook', room: 'notebook', transition: { purpose: 'Nơi ghi chú kỹ thuật, công thức và lý do của mỗi lựa chọn.', next: () => 'Bạn sẽ tạo một trang và viết thử vài dòng.', readySelector: target('notebook-add-btn') } },
  { id: 'note-create', kind: 'action', chapter: 'notebook', room: 'notebook',
    isDone: (ctx) => ctx.sandbox.notebookPages.some((page) => !ctx.baseline.notebookPages.some((old) => old.id === page.id)),
    cue: (ctx, done) => done
      ? cue('note-created', 'Đã tạo trang', 'Trang mới mở sẵn ở chế độ Split: bên trái viết, bên phải xem trước.')
      : ctx.probe.has(target('notebook-create-form'))
        ? cue('note-form', 'Đặt tên trang', 'Nhập tiêu đề bất kỳ rồi nhấn Add.', target('notebook-create-form'))
        : cue('note-add', 'Tạo trang mới', 'Nhấn dấu + để thêm ghi chú hoặc quyết định thiết kế.', target('notebook-add-btn')) },
  { id: 'note-write', kind: 'action', chapter: 'notebook', room: 'notebook',
    isDone: (ctx) => ctx.sandbox.notebookPages.some((page) => Boolean(page.content.trim()) && page.content.trim() !== ctx.baseline.notebookPages.find((old) => old.id === page.id)?.content.trim()),
    cue: (ctx, done) => done
      ? cue('note-saved', 'Ghi chú tự lưu', 'Chuyển sang Read để xem bản đọc. Cần tính xác suất thì mở Math Calculator bằng Alt+M.', target('notebook-mode-switch'))
      : !ctx.probe.has('[data-tutorial-room="notebook"] [data-tour="markdown-textarea"]')
        ? cue('note-mode', 'Bật chế độ viết', 'Chọn Split để vừa viết vừa xem trước.', target('notebook-mode-switch'))
        : cue('note-text', 'Viết thử một dòng', 'Ví dụ: Xem [[TurnEngine]], xác suất $1/6$. Dấu [[ ]] tạo liên kết, $ $ tạo công thức.', '[data-tutorial-room="notebook"] [data-tour="markdown-textarea"]') },
  { id: 'palette', kind: 'action', chapter: 'tips', room: 'notebook', rooms: ['architecture', 'game-design', 'work', 'notebook', 'canvas'],
    isDone: (ctx) => ctx.paletteWasOpened && !ctx.commandOpen,
    cue: (ctx, done) => done
      ? cue('palette-done', 'Tìm nhanh mọi thứ', `${formatShortcut('Mod+K')} mở được sơ đồ, lớp Java, việc, luật chơi và ghi chú từ bất kỳ phòng nào.`)
      : ctx.commandOpen
        ? cue('palette-open', 'Gõ TurnEngine', 'Chọn một kết quả rồi nhấn Enter để mở.')
        : ctx.activeRoom === 'canvas'
          ? cue('palette-canvas', 'Tìm nhanh', `Mở menu này rồi chọn Quick Open, hoặc dùng ${formatShortcut('Mod+K')}.`, target('canvas-menu-btn'))
          : cue('palette-search', 'Tìm nhanh', `Nhấn vào đây hoặc dùng ${formatShortcut('Mod+K')}.`, target('rail-search-btn')) },
  { id: 'finish', kind: 'intro', chapter: 'tips', room: 'notebook' },
];

export const TUTORIAL_STEP_BY_ID = Object.fromEntries(TUTORIAL_STEPS.map((step) => [step.id, step])) as Record<TutorialStepId, TutorialStep>;
export const TUTORIAL_ACTION_COUNT = TUTORIAL_STEPS.filter((step) => step.kind === 'action' || step.kind === 'look').length;

export function countUnfinishedSkipped(skipped: ReadonlySet<TutorialStepId>, completed: ReadonlySet<TutorialStepId>): number {
  return TUTORIAL_STEPS.filter((step) => (step.kind === 'action' || step.kind === 'look') && skipped.has(step.id) && !completed.has(step.id)).length;
}
