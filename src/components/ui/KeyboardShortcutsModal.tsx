import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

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
        title: 'Navigation',
        items: [
          { label: 'Quick Jump', keys: [mod, 'K'] },
          { label: 'Keyboard Shortcuts', keys: ['?'] },
          { label: 'Overview', keys: ['Alt', '0'] },
          { label: 'Design Canvas', keys: ['Alt', '1'] },
          { label: 'Java Architecture', keys: ['Alt', '2'] },
          { label: 'Game Design', keys: ['Alt', '3'] },
          { label: 'Work Division', keys: ['Alt', '4'] },
          { label: 'Notebook', keys: ['Alt', '5'] },
        ],
      },
      {
        title: 'Design Canvas',
        items: [
          { label: 'Select Tool', keys: ['V'] },
          { label: 'Pan Canvas (or hold Space)', keys: ['H'] },
          { label: 'New UML Class', keys: ['C'] },
          { label: 'Connect Relationship', keys: ['L'] },
          { label: 'Sticky Note / Text', keys: ['N', 'T'] },
          { label: 'Fit Diagram to View', keys: [mod, '0'] },
          { label: 'Reset Zoom to 100%', keys: [mod, '1'] },
          { label: 'Focus Mode', keys: ['\\'] },
          { label: 'Undo Last Edit', keys: [mod, 'Z'] },
        ],
      },
      {
        title: 'Writing & Specs',
        items: [
          { label: 'Edit Document from Read Mode', keys: ['Double-click'] },
          { label: 'Slash Commands', keys: ['/'] },
          { label: 'Link Class or Canvas', keys: [mod, 'L'] },
          { label: 'Bold / Italic', keys: [mod, 'B', '/', 'I'] },
          { label: 'Save Immediately', keys: [mod, 'S'] },
          { label: 'Indent Line', keys: ['Tab'] },
        ],
      },
      {
        title: 'Dialogs & Safety',
        items: [
          { label: 'Dismiss Modal or Drawer', keys: ['Esc'] },
          { label: 'Move Selection', keys: ['↑', '↓'] },
          { label: 'Confirm Selection', keys: ['Enter'] },
          { label: 'Auto-Save on Room Switch', keys: ['On'] },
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
      className="studio-backdrop-in fixed inset-0 z-[98] bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-modal-in w-full max-w-[640px] max-h-[82vh] flex flex-col rounded-[14px] border border-[#E2E4DF] dark:border-[#242934] bg-white dark:bg-[#14171D] shadow-[0_24px_64px_rgba(0,0,0,0.28)] overflow-hidden text-[#14171C] dark:text-[#ECEFF4]"
      >
        <div className="flex items-center justify-between px-7 pt-6 pb-3">
          <h2 id="studio-shortcuts-title" className="text-[16px] font-semibold tracking-[-0.015em]">
            Keyboard Shortcuts
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="studio-btn-ghost p-1.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-7 pt-2 pb-7 grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-7">
          {groups.map((group) => (
            <section key={group.title}>
              <h3 className="text-[12px] font-semibold text-[#14171C] dark:text-[#ECEFF4] pb-2 mb-2 border-b border-[#ECEEE9] dark:border-[#20252F]">
                {group.title}
              </h3>
              <div className="space-y-1.5">
                {group.items.map((item) => (
                  <div
                    key={`${group.title}-${item.label}`}
                    className="flex items-center justify-between gap-3 py-1 text-[12.5px]"
                  >
                    <span className="text-[#5B6370] dark:text-[#98A2B2] truncate">{item.label}</span>
                    <span className="inline-flex items-center gap-1 shrink-0">
                      {item.keys.map((k, idx) => (
                        <kbd
                          key={`${item.label}-${idx}`}
                          className="inline-flex items-center justify-center min-w-[22px] px-1.5 py-0.5 rounded-[5px] border border-[#E2E4DF] dark:border-[#2A303C] bg-[#F8F8F6] dark:bg-[#1A1F28] text-[10.5px] font-mono text-[#1F242D] dark:text-[#DCE2EC]"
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
      </div>
    </div>,
    document.body
  );
};
