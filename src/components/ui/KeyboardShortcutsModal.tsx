import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Keyboard, X } from 'lucide-react';

interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

interface ShortcutRow {
  label: string;
  keys: string[];
}

interface ShortcutGroup {
  title: string;
  items: ShortcutRow[];
}

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({ open, onClose }) => {
  const mod = useMemo(() => {
    if (typeof navigator === 'undefined') return '⌘';
    const platform = (navigator.platform || navigator.userAgent || '').toLowerCase();
    return platform.includes('mac') ? '⌘' : 'Ctrl';
  }, []);

  const groups = useMemo<ShortcutGroup[]>(
    () => [
      {
        title: 'Global Navigation',
        items: [
          { label: 'Quick Jump & Commands', keys: [mod, 'K'] },
          { label: 'Keyboard Shortcuts Guide', keys: ['?'] },
          { label: 'Overview Dashboard', keys: ['Alt', '0'] },
          { label: 'Design Canvas', keys: ['Alt', '1'] },
          { label: 'Java Architecture', keys: ['Alt', '2'] },
          { label: 'Game Design Docs', keys: ['Alt', '3'] },
          { label: 'Work Division', keys: ['Alt', '4'] },
          { label: 'Engineering Notebook', keys: ['Alt', '5'] },
        ],
      },
      {
        title: 'Design Canvas',
        items: [
          { label: 'Select & Move Tool', keys: ['V'] },
          { label: 'Pan Tool (or hold Space)', keys: ['H'] },
          { label: 'Add UML Class Box', keys: ['C'] },
          { label: 'Connect Relationship', keys: ['L'] },
          { label: 'Text Label / Sticky Note', keys: ['T', 'D'] },
          { label: 'Zoom to Fit Diagram', keys: ['Z'] },
          { label: 'Toggle Inspector Panel', keys: ['\\'] },
          { label: 'Undo / Redo Canvas Edit', keys: [mod, 'Z'] },
        ],
      },
      {
        title: 'Markdown & Specs',
        items: [
          { label: 'Slash Command Menu', keys: ['/'] },
          { label: 'Cross-Link Canvas or Class', keys: ['[['] },
          { label: 'Bold / Italic Selection', keys: [mod, 'B'] },
          { label: 'Insert Markdown Link', keys: [mod, 'K'] },
          { label: 'Flush & Save Immediately', keys: [mod, 'S'] },
          { label: 'Indent / Outdent Line', keys: ['Tab'] },
        ],
      },
      {
        title: 'Modals, Drawers & Recovery',
        items: [
          { label: 'Close Active Modal or Drawer', keys: ['Esc'] },
          { label: 'Navigate Command Palette', keys: ['↑', '↓'] },
          { label: 'Confirm Focused Action', keys: ['Enter'] },
          { label: 'Flush Drafts on Room Switch', keys: ['Auto'] },
        ],
      },
    ],
    [mod]
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="studio-shortcuts-title"
      onClick={onClose}
      className="studio-backdrop-in fixed inset-0 z-[98] bg-black/50 backdrop-blur-[3px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-modal-in w-full max-w-[680px] max-h-[84vh] flex flex-col rounded-[16px] border border-black/10 dark:border-white/10 bg-white/96 dark:bg-[#151922]/96 backdrop-blur-xl shadow-[0_24px_68px_rgba(0,0,0,0.4)] overflow-hidden text-[#14171C] dark:text-[#F2F4F8]"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-black/8 dark:border-white/8">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-[8px] bg-blue-500/12 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Keyboard className="w-4 h-4" />
            </div>
            <div>
              <h2 id="studio-shortcuts-title" className="text-[14.5px] font-semibold tracking-[-0.01em] leading-tight">
                Keyboard Shortcuts
              </h2>
              <p className="text-[11.5px] text-[#5B6370] dark:text-[#8E98A8]">
                Navigate rooms, draft diagrams, and edit specs without leaving the keyboard.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="studio-press p-1.5 rounded-[8px] text-[#5B6370] dark:text-[#8E98A8] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] hover:text-[#14171C] dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
          {groups.map((group) => (
            <section
              key={group.title}
              className="rounded-[12px] border border-[#DFE1DC] dark:border-[#252A34] bg-[#FBFBFA] dark:bg-[#11141B] p-3.5"
            >
              <h3 className="text-[12px] font-semibold text-[#14171C] dark:text-[#ECEFF4] mb-2.5">
                {group.title}
              </h3>
              <div className="space-y-1.5">
                {group.items.map((item) => (
                  <div
                    key={`${group.title}-${item.label}`}
                    className="flex items-center justify-between gap-3 py-1 text-[12px]"
                  >
                    <span className="text-[#5B6370] dark:text-[#9AA3B2] truncate">{item.label}</span>
                    <span className="inline-flex items-center gap-1 shrink-0">
                      {item.keys.map((k, idx) => (
                        <kbd
                          key={`${item.label}-${idx}`}
                          className="inline-flex items-center justify-center min-w-[22px] px-1.5 py-0.5 rounded-[5px] border border-[#DFE1DC] dark:border-[#2C3340] bg-white dark:bg-[#1A1F29] text-[10.5px] font-mono text-[#14171C] dark:text-[#E2E8F0] shadow-[0_1px_0_rgba(0,0,0,0.06)]"
                        >
                          {k}
                        </kbd>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="px-5 py-2.5 border-t border-black/8 dark:border-white/8 flex items-center justify-between text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
          <span>Press ? anytime outside text fields to toggle this guide.</span>
          <span className="font-mono">Esc to close</span>
        </div>
      </div>
    </div>,
    document.body
  );
};
