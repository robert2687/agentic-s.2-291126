import React from 'react';
import { ArrowUpRight, Database, Globe, Wrench } from 'lucide-react';
import { STARTER_TEMPLATES } from '../data/templates';
import { useStudioStore } from '../store/useStudioStore';
import { Button, Card } from './ui/primitives';

const CATEGORY_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  'Web App': Globe,
  'Internal Tool': Wrench,
  'DB Dashboard': Database,
};

export function TemplatesView() {
  const createProjectFromTemplate = useStudioStore((s) => s.createProjectFromTemplate);
  const generateApp = useStudioStore((s) => s.generateApp);
  const isPipelineRunning = useStudioStore((s) => s.isPipelineRunning);

  return (
    <div className="p-6 lg:p-10 max-w-6xl mx-auto space-y-6">
      <header className="border-b border-slate-200 dark:border-slate-800 pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Templates
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Verified multi-file React + Tailwind blueprints ready to run immediately or regenerate
          with Gemini.
        </p>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {STARTER_TEMPLATES.map((tpl) => {
          const Icon = CATEGORY_ICON[tpl.category] || Globe;
          return (
            <Card key={tpl.id} className="p-5 flex flex-col justify-between gap-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="p-2 rounded-md bg-blue-600/15 text-blue-500">
                    <Icon className="w-4 h-4" />
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {tpl.files.length} files
                  </span>
                </div>

                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    {tpl.title}
                  </h2>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {tpl.description}
                  </p>
                </div>

                <div className="rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 line-clamp-3">
                    {tpl.prompt}
                  </p>
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {tpl.stack.join(' · ')}
                </div>
              </div>

              <div className="flex items-center gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <Button
                  variant="primary"
                  size="sm"
                  className="flex-1"
                  onClick={() => createProjectFromTemplate(tpl)}
                >
                  Open Blueprint
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isPipelineRunning}
                  onClick={() => generateApp(tpl.prompt, tpl.stack)}
                >
                  Regenerate
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
