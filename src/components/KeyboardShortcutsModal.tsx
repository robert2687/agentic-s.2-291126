import React from 'react';
import { Keyboard } from 'lucide-react';
import { modKeyLabel } from '../lib/workbenchEvents';
import { useLayoutStore } from '../store/useLayoutStore';
import { Button, Modal } from './ui/primitives';

export function KeyboardShortcutsModal() {
  const open = useLayoutStore((s) => s.shortcutsModalOpen);
  const setOpen = useLayoutStore((s) => s.setShortcutsModalOpen);
  const mod = modKeyLabel();

  const groups = [
    {
      title: 'Workbench Panels',
      items: [
        { keys: `${mod}+B`, description: 'Toggle Primary Sidebar (Explorer / Nav / History)' },
        { keys: `${mod}+J`, description: 'Toggle Bottom Panel (Terminal / Problems / Output)' },
        { keys: `${mod}+Shift+A`, description: 'Toggle Agent Stream Panel' },
        { keys: `${mod}+Shift+M`, description: 'Maximize or restore the focused panel' },
      ],
    },
    {
      title: 'Focus & Commands',
      items: [
        { keys: `${mod}+K Z`, description: 'Toggle Zen Mode (focus editor & preview)' },
        { keys: 'Esc', description: 'Exit Zen Mode or dismiss active overlay' },
        { keys: `${mod}+Shift+P`, description: 'Open Command Palette' },
      ],
    },
    {
      title: 'Resize Handles (Accessibility)',
      items: [
        { keys: 'Tab', description: 'Focus a panel resize separator' },
        { keys: 'Arrow Keys', description: 'Resize adjacent panels smoothly via keyboard' },
        { keys: 'Double-Click', description: 'Toggle panel open or closed restoring last size' },
      ],
    },
  ];

  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      title="Keyboard Shortcuts"
      description="Agentic Studio workbench commands and accessible panel navigation."
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-5">
        {groups.map((group) => (
          <div key={group.title} className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-300">{group.title}</h3>
            <div className="rounded-md border border-slate-800 bg-slate-950 divide-y divide-slate-800/80">
              {group.items.map((item) => (
                <div
                  key={item.keys}
                  className="px-3 py-2 flex items-center justify-between gap-4 text-xs"
                >
                  <span className="text-slate-300">{item.description}</span>
                  <kbd className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 font-mono text-[11px] text-slate-200 whitespace-nowrap shrink-0">
                    {item.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        ))}

        <div className="flex items-center justify-between pt-2 border-t border-slate-800">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
            <Keyboard className="w-3.5 h-3.5 text-blue-400" />
            Browser-reserved shortcuts are never intercepted.
          </span>
          <Button variant="primary" size="sm" onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}
