import type { GenerationMode } from '../../shared/quality';
import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Database,
  Github,
  Globe,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { STARTER_TEMPLATES } from '../data/templates';
import { type Attachment } from '../lib/attachments';
import { cn } from '../lib/utils';
import { useStudioStore } from '../store/useStudioStore';
import { AttachmentBar, type AttachmentBarHandle } from './AttachmentBar';
import { GitHubPanel } from './GitHubPanel';
import { ProjectToolbar } from './ProjectToolbar';
import { Button, Card, Modal, Textarea } from './ui/primitives';

const STACK_OPTIONS = ['React', 'Tailwind', 'shadcn/ui'];

const EXAMPLE_PROMPTS = [
  'Build an interactive Cloud FinOps cost-allocation dashboard with monthly spend breakdown, idle instance recommendations, and team budget alerts.',
  'Create an internal API rate-limit & webhook delivery monitor with status filtering, retry controls, and payload inspection.',
  'Build a release readiness checklist portal for engineering teams with deployment gates, owner assignments, and sign-off toggles.',
];

const TEMPLATE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  'Web App': Globe,
  'Internal Tool': Wrench,
  'DB Dashboard': Database,
};

export function HomeView() {
  const defaultModel = useStudioStore((s) => s.defaultModel);
  const availableModels = useStudioStore((s) => s.availableModels);
  const generateApp = useStudioStore((s) => s.generateApp);
  const stopPipeline = useStudioStore((s) => s.stopPipeline);
  const createProjectFromTemplate = useStudioStore((s) => s.createProjectFromTemplate);
  const importProjectFromFiles = useStudioStore((s) => s.importProjectFromFiles);
  const isPipelineRunning = useStudioStore((s) => s.isPipelineRunning);

  const [prompt, setPrompt] = useState('');
  const [selectedStack, setSelectedStack] = useState<string[]>(['React', 'Tailwind', 'shadcn/ui']);
  const [model, setModel] = useState(defaultModel);
  const [qualityMode, setQualityMode] = useState<GenerationMode>('professional');
  const [exampleIdx, setExampleIdx] = useState(0);
  const [importError, setImportError] = useState<string | null>(null);
  const [githubModalOpen, setGithubModalOpen] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);

  const attachmentBarRef = useRef<AttachmentBarHandle>(null);

  useEffect(() => {
    setModel(defaultModel);
  }, [defaultModel]);

  const toggleStack = (chip: string) => {
    setSelectedStack((prev) => {
      if (prev.includes(chip)) {
        return prev.length > 1 ? prev.filter((c) => c !== chip) : prev;
      }
      return [...prev, chip];
    });
  };

  const handleTryExample = () => {
    setPrompt(EXAMPLE_PROMPTS[exampleIdx % EXAMPLE_PROMPTS.length]);
    setExampleIdx((i) => i + 1);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || isPipelineRunning) return;
    const currentAttachments = attachments;
    setAttachments([]);
    await generateApp(prompt.trim(), selectedStack, model, currentAttachments, qualityMode);
  };

  return (
    <div className="min-h-full p-6 lg:p-10 max-w-5xl mx-auto space-y-8">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
            How do you want to start?
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-2xl">
            Describe an application in natural language. Five specialized LangGraph agents will plan,
            design, architect, generate, and verify a running build.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <ProjectToolbar
            files={{}}
            projectName="agentic-project"
            showExport={false}
            disabled={isPipelineRunning}
            onImport={(files, meta) => {
              setImportError(null);
              void importProjectFromFiles(
                files,
                meta?.name ?? '',
                meta?.source ?? 'Local Archive'
              );
            }}
            onError={setImportError}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isPipelineRunning}
            onClick={() => setGithubModalOpen(true)}
          >
            <Github className="w-3.5 h-3.5" />
            Clone GitHub
          </Button>
        </div>
      </header>

      {importError && (
        <div className="rounded-lg bg-rose-950/50 border border-rose-800/70 px-4 py-3 flex items-center justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{importError}</span>
          </div>
          <button
            type="button"
            onClick={() => setImportError(null)}
            className="text-rose-300 hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Self-Healing Patcher Notice Banner */}
      <div className="rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex items-start gap-3">
        <div className="p-2 rounded-md bg-emerald-500/15 text-emerald-500 shrink-0">
          <ShieldCheck className="w-4 h-4" />
        </div>
        <div className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          <span className="font-semibold text-slate-900 dark:text-white">
            Autonomous Self-Healing Patcher Active:
          </span>{' '}
          Build errors and live preview runtime exceptions are intercepted automatically. The
          Patcher agent inspects stack traces, synthesizes minimal diffs, and hot-reloads up to 3
          times before escalating.
        </div>
      </div>

      {/* Main Prompt Composer */}
      <form onSubmit={handleGenerate}>
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <label
              htmlFor="app-prompt-input"
              className="text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Application Specification
            </label>
            <button
              type="button"
              onClick={handleTryExample}
              className="px-2.5 py-1 rounded text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
            >
              Try Example
            </button>
          </div>

          <Textarea
            id="app-prompt-input"
            rows={5}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files);
              if (files.length) {
                e.preventDefault();
                void attachmentBarRef.current?.addFiles(files);
              }
            }}
            placeholder="Describe the screens, data tables, interactions, and workflows you want engineered (or paste/drop screenshots, specs, CSV/JSON files)..."
            className="text-sm sm:text-base resize-y min-h-[130px]"
          />

          <AttachmentBar
            ref={attachmentBarRef}
            items={attachments}
            onChange={setAttachments}
          />

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            {/* Stack chips */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">Stack:</span>
              {STACK_OPTIONS.map((chip) => {
                const active = selectedStack.includes(chip);
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => toggleStack(chip)}
                    className={cn(
                      'px-3 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap',
                      active
                        ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400 border-blue-500/40'
                        : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-slate-200'
                    )}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3 ml-auto">
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                Quality
                <select
                  value={qualityMode}
                  onChange={(event) => setQualityMode(event.target.value as GenerationMode)}
                  className="h-10 rounded-md border border-slate-300 bg-slate-100 px-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="fast">Fast</option>
                  <option value="professional">Professional</option>
                  <option value="premium">Premium</option>
                </select>
              </label>
              <select
                aria-label="Select model"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="h-10 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {availableModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>

              {isPipelineRunning && (
                <Button type="button" variant="danger" size="md" onClick={stopPipeline}>
                  Stop
                </Button>
              )}

              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={!prompt.trim() || isPipelineRunning}
              >
                {isPipelineRunning ? 'Generating...' : 'Generate App'}
                <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </Card>
      </form>

      {/* Starter Template Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Start from a Blueprint
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Click to prefill prompt or launch directly
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {STARTER_TEMPLATES.map((tpl) => {
            const Icon = TEMPLATE_ICONS[tpl.title] || Globe;
            return (
              <Card
                key={tpl.id}
                className="p-4 flex flex-col justify-between gap-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-md bg-slate-100 dark:bg-slate-800 text-blue-500">
                      <Icon className="w-4 h-4" />
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {tpl.title}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {tpl.description}
                  </p>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {tpl.stack.join(' · ')}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <Button
                    variant="secondary"
                    size="sm"
                    className="flex-1"
                    onClick={() => setPrompt(tpl.prompt)}
                  >
                    Use Prompt
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => createProjectFromTemplate(tpl)}
                  >
                    Launch
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      </section>
      <Modal
        open={githubModalOpen}
        onClose={() => setGithubModalOpen(false)}
        title="Clone from GitHub"
        description="Import a Vite or React repository from GitHub directly into a live engineering session."
      >
        <GitHubPanel
          initialTab="clone"
          onCloned={() => setGithubModalOpen(false)}
        />
      </Modal>
    </div>
  );
}
