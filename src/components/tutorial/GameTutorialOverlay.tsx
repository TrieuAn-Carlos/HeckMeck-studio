import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronRight, X } from 'lucide-react';
import {
  TUTORIAL_ARCH_DICE_ID,
  TUTORIAL_ARCH_TURN_ID,
  TUTORIAL_CANVAS_ID,
  TUTORIAL_WORK_MINE_ID,
  type TutorialSandboxState,
} from '../../lib/tutorialSandboxStore';
import type { StudioRoom } from '../../types/studio';

interface GameTutorialOverlayProps {
  sandbox: TutorialSandboxState;
  activeRoom: StudioRoom;
  onNavigateRoom: (room: StudioRoom) => void;
  onSelectArchNode: (archId: string) => void;
  onOpenTutorialCanvas: () => void;
  onResetSandbox: () => void;
  onExit: () => void;
  onComplete: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface ResolvedCue {
  selector: string | null;
  padding: number;
  title: string;
  body: string;
  dimBackground: boolean;
}

const TOTAL_STEPS = 7;

export const GameTutorialOverlay: React.FC<GameTutorialOverlayProps> = ({
  sandbox,
  activeRoom,
  onNavigateRoom,
  onSelectArchNode,
  onOpenTutorialCanvas,
  onResetSandbox,
  onExit,
  onComplete,
}) => {
  const [step, setStep] = useState(0);
  const [freeExplore, setFreeExplore] = useState(false);
  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const [domPulse, setDomPulse] = useState(0);
  const [checkedPropagation, setCheckedPropagation] = useState(false);

  const elements = sandbox.elementsByCanvas[TUTORIAL_CANVAS_ID] || [];
  const edges = sandbox.edgesByCanvas[TUTORIAL_CANVAS_ID] || [];
  const linkedCount = elements.filter((el) => Boolean(el.archEntityId)).length;
  const anyArchEdited = sandbox.archNodes.some((n) => n.rev > 1);
  const myTask = sandbox.workItems.find((w) => w.id === TUTORIAL_WORK_MINE_ID);
  const myTaskUpdated = Boolean(myTask && myTask.status !== 'planned');
  const noteCreated = sandbox.notebookPages.filter((p) => !p.archived).length >= 2;

  const stepDone = useMemo(() => {
    switch (step) {
      case 0:
        return elements.length >= 2;
      case 1:
        return edges.length >= 1;
      case 2:
        return linkedCount >= 2;
      case 3:
        return anyArchEdited;
      case 4:
        return myTaskUpdated;
      case 5:
        return noteCreated;
      case 6:
        return true;
      default:
        return false;
    }
  }, [step, elements.length, edges.length, linkedCount, anyArchEdited, myTaskUpdated, noteCreated]);

  // Switch cleanly to the right Studio room on step transitions
  useEffect(() => {
    if (freeExplore) return;
    if (step === 0 || step === 1 || step === 2) {
      if (activeRoom !== 'canvas') {
        onOpenTutorialCanvas();
      }
    } else if (step === 3 && !checkedPropagation) {
      if (activeRoom !== 'architecture') {
        onNavigateRoom('architecture');
      }
      const linkedTurn = elements.some((el) => el.archEntityId === TUTORIAL_ARCH_TURN_ID);
      onSelectArchNode(linkedTurn ? TUTORIAL_ARCH_TURN_ID : TUTORIAL_ARCH_DICE_ID);
    } else if (step === 4) {
      if (activeRoom !== 'work') {
        onNavigateRoom('work');
      }
    } else if (step === 5) {
      if (activeRoom !== 'notebook') {
        onNavigateRoom('notebook');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // Watch dynamic popovers/drawers while guided overlay is visible
  useEffect(() => {
    if (freeExplore) return;
    const id = window.setInterval(() => {
      setDomPulse((n) => n + 1);
    }, 180);
    return () => window.clearInterval(id);
  }, [freeExplore]);

  // Single concise title + single concise action sentence — show only what matters right now
  const cue = useMemo<ResolvedCue>(() => {
    void domPulse;
    if (freeExplore) {
      return { selector: null, padding: 8, title: '', body: '', dimBackground: false };
    }

    if (step === 0) {
      if (stepDone) {
        return {
          selector: null,
          padding: 8,
          title: 'Đã tạo khối UML Class',
          body: 'Bạn có thể kéo thả hoặc nhấp đúp trực tiếp lên khối để chỉnh sửa.',
          dimBackground: false,
        };
      }
      if (document.querySelector('[data-tour="canvas-uml-class-item"]')) {
        return {
          selector: '[data-tour="canvas-uml-class-item"]',
          padding: 6,
          title: 'Chọn UML Class',
          body: 'Nhấn vào đây (hoặc bấm phím C) để lấy công cụ đặt lớp mới.',
          dimBackground: true,
        };
      }
      const umlActive = document
        .querySelector('[data-tour="canvas-uml-btn"]')
        ?.className.includes('bg-blue-600');
      if (umlActive) {
        return {
          selector: null,
          padding: 8,
          title: 'Đặt lên bảng vẽ',
          body: 'Nhấn vào một vùng trống bên cạnh DiceRoller để tạo khối lớp mới.',
          dimBackground: false,
        };
      }
      return {
        selector: '[data-tour="canvas-uml-btn"]',
        padding: 8,
        title: 'Tạo khối UML',
        body: 'Nút này mở danh sách Class, Interface và Enum. Nhấn vào đây để bắt đầu.',
        dimBackground: true,
      };
    }

    if (step === 1) {
      if (stepDone) {
        return {
          selector: null,
          padding: 8,
          title: 'Đã nối hai khối UML',
          body: 'Con trỏ tự quay về chế độ Chọn. Dùng thanh nổi trên dây nối để đổi nhanh loại quan hệ UML (hoặc giữ Shift khi thả để nối liên tiếp).',
          dimBackground: false,
        };
      }
      const activeTool = document
        .querySelector('[data-tour="canvas-stage"]')
        ?.getAttribute('data-canvas-tool');
      if (activeTool === 'connect') {
        return {
          selector: null,
          padding: 8,
          title: 'Kéo nối hai lớp',
          body: 'Kéo từ bất kỳ chỗ nào trên DiceRoller rồi thả thẳng lên khối lớp mới — mũi tên sẽ tự bắt dính và chọn cạnh tối ưu.',
          dimBackground: false,
        };
      }
      return {
        selector: '[data-tour="canvas-connect-btn"]',
        padding: 8,
        title: 'Vẽ quan hệ UML',
        body: 'Nút này (phím L) bật chế độ nối khối. Nhấn vào đây rồi kéo từ DiceRoller sang khối lớp mới.',
        dimBackground: true,
      };
    }

    if (step === 2) {
      if (stepDone) {
        return {
          selector: null,
          padding: 8,
          title: 'Đã liên kết Java Architecture',
          body: 'Từ giờ tên lớp, field và method của khối này sẽ tự đồng bộ với thiết kế Java.',
          dimBackground: false,
        };
      }
      if (document.querySelector('[data-tour="inspector-arch-select"]')) {
        return {
          selector: '[data-tour="inspector-arch-select"]',
          padding: 8,
          title: 'Gắn với lớp Java',
          body: 'Chọn TurnEngine (class) trong danh sách để nối khối UML này với thiết kế chuẩn.',
          dimBackground: true,
        };
      }
      if (document.querySelector('[data-tour="element-inspect-btn"]')) {
        return {
          selector: '[data-tour="element-inspect-btn"]',
          padding: 8,
          title: 'Mở Inspector',
          body: 'Nút này mở bảng thuộc tính bên phải để chỉnh chi tiết và gắn liên kết Java.',
          dimBackground: true,
        };
      }
      const activeTool = document
        .querySelector('[data-tour="canvas-stage"]')
        ?.getAttribute('data-canvas-tool');
      if (activeTool && activeTool !== 'select') {
        return {
          selector: '[data-tour="canvas-select-btn"]',
          padding: 8,
          title: 'Quay về con trỏ chọn',
          body: 'Chuyển về con trỏ Chọn (phím V) để nhấn vào khối UML mới và mở Inspector.',
          dimBackground: true,
        };
      }
      return {
        selector: null,
        padding: 8,
        title: 'Chọn khối UML vừa tạo',
        body: 'Nhấn vào khối lớp mới trên bảng vẽ để hiện nút Inspect phía trên nó.',
        dimBackground: false,
      };
    }

    if (step === 3) {
      if (activeRoom === 'canvas') {
        return {
          selector: null,
          padding: 8,
          title: 'Sơ đồ đã tự cập nhật',
          body: 'Thay đổi bạn vừa gõ ở Java Architecture đã đồng bộ thẳng về khối UML trên bảng vẽ.',
          dimBackground: false,
        };
      }
      if (stepDone) {
        return {
          selector: null,
          padding: 8,
          title: 'Đã lưu thay đổi Java',
          body: 'Quay lại bảng vẽ để thấy sơ đồ UML tự động cập nhật theo.',
          dimBackground: false,
        };
      }
      return {
        selector: '[data-tour="arch-methods-input"]',
        padding: 8,
        title: 'Sửa danh sách method',
        body: 'Thêm một dòng bất kỳ (vd: + resetTurn(): void) rồi nhấn ra ngoài để lưu.',
        dimBackground: true,
      };
    }

    if (step === 4) {
      if (stepDone) {
        return {
          selector: null,
          padding: 8,
          title: 'Đã cập nhật tiến độ',
          body: 'Thẻ công việc tự chuyển sang cột mới để cả nhóm thấy trạng thái của bạn.',
          dimBackground: false,
        };
      }
      if (document.querySelector('[data-tour="work-status-select"]')) {
        return {
          selector: '[data-tour="work-status-select"]',
          padding: 8,
          title: 'Đổi trạng thái',
          body: 'Chuyển từ Planned sang In Progress hoặc Done.',
          dimBackground: true,
        };
      }
      return {
        selector: '[data-tour="work-task-mine"]',
        padding: 8,
        title: 'Công việc của bạn',
        body: 'Nhấn vào thẻ đầu việc đang giao cho bạn để mở chi tiết.',
        dimBackground: true,
      };
    }

    if (step === 5) {
      if (stepDone) {
        return {
          selector: null,
          padding: 8,
          title: 'Đã tạo ghi chú kỹ thuật',
          body: 'Trang này hỗ trợ Markdown, công thức $LaTeX$ và liên kết [[TurnEngine]].',
          dimBackground: false,
        };
      }
      if (document.querySelector('[data-tour="notebook-create-form"]')) {
        return {
          selector: '[data-tour="notebook-create-form"]',
          padding: 8,
          title: 'Đặt tên trang mới',
          body: 'Nhập tiêu đề bất kỳ rồi nhấn Add.',
          dimBackground: true,
        };
      }
      return {
        selector: '[data-tour="notebook-add-btn"]',
        padding: 8,
        title: 'Tạo ghi chú mới',
        body: 'Nhấn dấu + này để thêm một trang tài liệu hoặc quyết định thiết kế.',
        dimBackground: true,
      };
    }

    return {
      selector: null,
      padding: 8,
      title: 'Sẵn sàng làm việc',
      body: 'Bạn đã thử qua toàn bộ luồng chính. Có thể tự do nghịch thêm hoặc quay về dự án thật.',
      dimBackground: false,
    };
  }, [step, stepDone, freeExplore, activeRoom, domPulse]);

  // Track highlighted control smoothly
  useEffect(() => {
    if (!cue.selector || freeExplore) {
      setTargetRect(null);
      return;
    }

    let rafId = 0;
    const measure = () => {
      const el = document.querySelector(cue.selector!) as HTMLElement | null;
      if (!el) {
        setTargetRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        setTargetRect(null);
        return;
      }
      const pad = cue.padding;
      const top = Math.max(40, r.top - pad);
      const left = Math.max(4, r.left - pad);
      const width = Math.min(window.innerWidth - left - 4, r.width + pad * 2);
      const height = Math.min(window.innerHeight - top - 4, r.height + pad * 2);
      setTargetRect((prev) => {
        if (
          prev &&
          Math.abs(prev.top - top) < 1 &&
          Math.abs(prev.left - left) < 1 &&
          Math.abs(prev.width - width) < 1 &&
          Math.abs(prev.height - height) < 1
        ) {
          return prev;
        }
        return { top, left, width, height };
      });
    };

    const schedule = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    };

    const initialEl = document.querySelector(cue.selector) as HTMLElement | null;
    if (initialEl) {
      const r = initialEl.getBoundingClientRect();
      if (r.top < 44 || r.bottom > window.innerHeight - 20) {
        initialEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    measure();
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    const interval = window.setInterval(measure, 220);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      window.clearInterval(interval);
    };
  }, [cue.selector, cue.padding, freeExplore, domPulse]);

  // Cleanly position the compact popover beside the spotlight without ever clipping
  const cardStyle = useMemo<React.CSSProperties>(() => {
    const cardW = 304;
    const cardH = 148;
    const margin = 16;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

    if (!targetRect) {
      return {
        right: 20,
        bottom: activeRoom === 'canvas' ? 76 : 20,
        width: Math.min(cardW, vw - 32),
      };
    }

    const spaceAbove = targetRect.top - 48;
    const spaceBelow = vh - (targetRect.top + targetRect.height) - margin;
    const spaceRight = vw - (targetRect.left + targetRect.width) - margin;
    const spaceLeft = targetRect.left - margin;

    let left = targetRect.left;
    let top = targetRect.top + targetRect.height + 14;

    if (spaceBelow >= cardH) {
      top = targetRect.top + targetRect.height + 14;
      left = targetRect.left + targetRect.width / 2 - cardW / 2;
    } else if (spaceAbove >= cardH) {
      top = targetRect.top - cardH - 14;
      left = targetRect.left + targetRect.width / 2 - cardW / 2;
    } else if (spaceRight >= cardW + 16) {
      left = targetRect.left + targetRect.width + 16;
      top = targetRect.top;
    } else if (spaceLeft >= cardW + 16) {
      left = targetRect.left - cardW - 16;
      top = targetRect.top;
    } else {
      left = vw - cardW - 20;
      top = 52;
    }

    return {
      left: Math.max(margin, Math.min(vw - cardW - margin, left)),
      top: Math.max(48, Math.min(vh - cardH - margin, top)),
      width: Math.min(cardW, vw - 32),
    };
  }, [targetRect, activeRoom]);

  const handleReset = () => {
    onResetSandbox();
    setStep(0);
    setCheckedPropagation(false);
    setFreeExplore(false);
    onOpenTutorialCanvas();
  };

  const handleNext = () => {
    setCheckedPropagation(false);
    setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1));
  };

  return (
    <>
      {/* Quiet, hairline top bar matching native Studio chrome */}
      <div
        role="region"
        aria-label="Chế độ thực hành"
        className="fixed top-0 left-0 right-0 h-9 z-[70] bg-[#F6F6F4]/95 dark:bg-[#111318]/95 backdrop-blur-md border-b border-black/8 dark:border-white/8 px-3.5 flex items-center justify-between gap-3 text-xs select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
          <span className="font-medium text-[#14171C] dark:text-[#ECEFF4] shrink-0">
            Chế độ thực hành
          </span>
          <span className="hidden sm:inline text-[#6E7785] dark:text-[#7E8796] truncate">
            · Chỉ chạy tạm trên máy bạn
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setFreeExplore((v) => !v)}
            className="text-[11.5px] text-[#5B6370] dark:text-[#98A2B3] hover:text-[#14171C] dark:hover:text-white transition-colors cursor-pointer"
          >
            {freeExplore ? `Hiện hướng dẫn (${step + 1}/${TOTAL_STEPS})` : 'Tự do thử'}
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="text-[11.5px] text-[#5B6370] dark:text-[#98A2B3] hover:text-[#14171C] dark:hover:text-white transition-colors cursor-pointer"
          >
            Làm lại
          </button>
          <button
            type="button"
            onClick={onExit}
            className="text-[11.5px] font-medium text-blue-600 dark:text-blue-400 hover:opacity-80 transition-opacity cursor-pointer"
          >
            Thoát
          </button>
        </div>
      </div>

      {/* Subtle Apple-style Spotlight Veil (pointer-events-none so real controls stay directly editable) */}
      {!freeExplore && cue.dimBackground && targetRect && (
        <div className="fixed inset-0 z-[55] pointer-events-none" aria-hidden="true">
          <div
            className="fixed left-0 right-0 bg-black/48 transition-all duration-300 ease-out"
            style={{ top: 36, height: Math.max(0, targetRect.top - 36) }}
          />
          <div
            className="fixed left-0 right-0 bottom-0 bg-black/48 transition-all duration-300 ease-out"
            style={{ top: targetRect.top + targetRect.height }}
          />
          <div
            className="fixed left-0 bg-black/48 transition-all duration-300 ease-out"
            style={{
              top: targetRect.top,
              height: targetRect.height,
              width: Math.max(0, targetRect.left),
            }}
          />
          <div
            className="fixed right-0 bg-black/48 transition-all duration-300 ease-out"
            style={{
              top: targetRect.top,
              height: targetRect.height,
              left: targetRect.left + targetRect.width,
            }}
          />

          {/* Crisp single highlight ring around the exact target control */}
          <div
            className="fixed rounded-[10px] ring-2 ring-white/90 dark:ring-blue-400/95 shadow-[0_0_0_5px_rgba(59,130,246,0.18)] transition-all duration-300 ease-out"
            style={{
              top: targetRect.top,
              left: targetRect.left,
              width: targetRect.width,
              height: targetRect.height,
            }}
          />
        </div>
      )}

      {/* Minimalist Frosted Tip Popover — Single Surface, Zero Nested Boxes */}
      {!freeExplore && (
        <div
          role="dialog"
          aria-label={cue.title}
          style={cardStyle}
          className="fixed z-[65] rounded-[16px] border border-black/10 dark:border-white/10 bg-white/92 dark:bg-[#171A21]/92 text-[#14171C] dark:text-[#F2F4F8] shadow-[0_18px_48px_rgba(0,0,0,0.28)] backdrop-blur-xl px-4 py-3.5 transition-all duration-300 ease-out"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {stepDone && step < TOTAL_STEPS - 1 && (
                <span className="w-4 h-4 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center shrink-0">
                  <Check className="w-2.5 h-2.5 stroke-[2.75]" />
                </span>
              )}
              <h3 className="text-[14px] font-semibold tracking-[-0.01em] leading-snug">
                {cue.title}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setFreeExplore(true)}
              title="Thu gọn chỉ dẫn"
              className="p-0.5 -mr-1 text-[#8E96A4] hover:text-[#14171C] dark:hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#5B6370] dark:text-[#9AA3B2]">
            {cue.body}
          </p>

          <div className="mt-3.5 flex items-center justify-between gap-2">
            <span className="text-[11px] tabular-nums text-[#8E96A4] dark:text-[#6B7484]">
              {step + 1} / {TOTAL_STEPS}
            </span>

            <div className="flex items-center gap-2">
              {step === 3 && stepDone && activeRoom !== 'canvas' && (
                <button
                  type="button"
                  onClick={() => {
                    setCheckedPropagation(true);
                    onOpenTutorialCanvas();
                  }}
                  className="text-[12px] font-medium text-blue-600 dark:text-blue-400 hover:opacity-80 cursor-pointer"
                >
                  Xem sơ đồ
                </button>
              )}

              {step < TOTAL_STEPS - 1 ? (
                stepDone ? (
                  <button
                    type="button"
                    onClick={handleNext}
                    className="inline-flex items-center gap-0.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white px-3 py-1.5 text-[12px] font-medium transition-colors cursor-pointer"
                  >
                    <span>Tiếp theo</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleNext}
                    className="text-[12px] text-[#6E7785] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-white transition-colors cursor-pointer"
                  >
                    Bỏ qua
                  </button>
                )
              ) : (
                <button
                  type="button"
                  onClick={onComplete}
                  className="rounded-lg bg-blue-600 hover:bg-blue-500 text-white px-3.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer"
                >
                  Xong
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
