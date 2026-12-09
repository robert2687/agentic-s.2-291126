import React, { lazy, Suspense, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Circle,
  Code2,
  Coins,
  Eye,
  FileCode2,
  FilePlus2,
  FlaskConical,
  Github,
  History,
  ImagePlus,
  Loader2,
  Minimize2,
  Save,
  ShieldAlert,
  Sliders,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import { formatProjectUsage } from '../lib/projectUsage';
import type { GenerationStage } from '../../shared/quality';
import type { AgentId, AgentStatus } from '../../shared/types';
import { cn } from '../lib/utils';
import { toProjectFiles } from '../services/webcontainer';
import { useLayoutStore } from '../store/layoutStore';
import { useLayoutStore as useWorkbenchUiStore } from '../store/useLayoutStore';
import { useStudioStore } from '../store/useStudioStore';
import { FileVersionHistorySidebar } from './FileVersionHistorySidebar';
import { GitHubPanel } from './GitHubPanel';
import { PreviewFrame } from './PreviewFrame';
import { ProjectToolbar } from './ProjectToolbar';
import { TerminalPanel } from './TerminalPanel';
import { TestsTab } from './TestsTab';
import { VersionsTab } from './VersionsTab';
import { Badge, Button, Modal, Textarea } from './ui/primitives';
import { Workbench } from './workbench/Workbench';

const CodeEditorPanel = lazy(async () => ({
  default: (await import('./CodeEditorPanel')).CodeEditorPanel,
}));

const PIPELINE_STEPS: Array<{ id: GenerationStage; label: string }> = [
  { id: 'planner', label: 'Product Planner' },
  { id: 'designer', label: 'Design Director' },
  { id: 'architect', label: 'Architect' },
  { id: 'components', label: 'Component Specialist' },
  { id: 'backend', label: 'Backend Engineer' },
  { id: 'coder', label: 'Frontend Engineer' },
  { id: 'validator', label: 'Build Validator' },
  { id: 'patcher', label: 'Automated Repair' },
  { id: 'functional-qa', label: 'Functional QA' },
  { id: 'visual-qa', label: 'Visual QA' },
  { id: 'optimization', label: 'Optimization' },
];

const AGENT_LOG_COLOR: Partial<Record<GenerationStage, string>> = {
  planner: 'text-sky-400',
  designer: 'text-violet-400',
  architect: 'text-amber-400',
  coder: 'text-emerald-400',
  patcher: 'text-rose-400',
};

function StepStatusIcon({ status }: { status: AgentStatus }) {
  if (status === 'running') return <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />;
  if (status === 'done') return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />;
  if (status === 'error') return <AlertCircle className="w-3.5 h-3.5 text-rose-400" />;
  return <Circle className="w-3.5 h-3.5 text-slate-600" />;
}

export function ActiveSessionView() {
  const projects = useStudioStore((s) => s.projects);
  const activeProjectId = useStudioStore((s) => s.activeProjectId);
  const agentStatuses = useStudioStore((s) => s.agentStatuses);
  const currentAgent = useStudioStore((s) => s.currentAgent);
  const isPipelineRunning = useStudioStore((s) => s.isPipelineRunning);
  const agents = useStudioStore((s) => s.agents);
  const problems = useStudioStore((s) => s.problems);
  const clearProblems = useStudioStore((s) => s.clearProblems);
  const outputLines = useStudioStore((s) => s.outputLines);

  const saveActiveProject = useStudioStore((s) => s.saveActiveProject);
  const pendingProjectChanges = useStudioStore((s) => s.pendingProjectChanges);
  const closeActiveProject = useStudioStore((s) => s.closeActiveProject);
  const setActiveProjectModel = useStudioStore((s) => s.setActiveProjectModel);
  const availableModels = useStudioStore((s) => s.availableModels);
  const stopPipeline = useStudioStore((s) => s.stopPipeline);
  const setActiveNav = useStudioStore((s) => s.setActiveNav);
  const updateAgentConfig = useStudioStore((s) => s.updateAgentConfig);
  const updateActiveFile = useStudioStore((s) => s.updateActiveFile);
  const addProjectAssets = useStudioStore((s) => s.addProjectAssets);
  const importProjectFromFiles = useStudioStore((s) => s.importProjectFromFiles);
  const replaceActiveProjectFiles = useStudioStore((s) => s.replaceActiveProjectFiles);

  const open = useLayoutStore((s) => s.open);
  const zen = useLayoutStore((s) => s.zen);
  const toggleLayout = useLayoutStore((s) => s.toggle);
  const toggleZen = useLayoutStore((s) => s.toggleZen);

  const centerTab = useWorkbenchUiStore((s) => s.centerTab);
  const setCenterTab = useWorkbenchUiStore((s) => s.setCenterTab);
  const bottomTab = useWorkbenchUiStore((s) => s.bottomTab);
  const setBottomTab = useWorkbenchUiStore((s) => s.setBottomTab);
  const sidebarTab = useWorkbenchUiStore((s) => s.sidebarTab);
  const setSidebarTab = useWorkbenchUiStore((s) => s.setSidebarTab);
  const selectedFilePath = useWorkbenchUiStore((s) => s.selectedFilePath);
  const setSelectedFilePath = useWorkbenchUiStore((s) => s.setSelectedFilePath);
  const setInspectedVersionId = useWorkbenchUiStore((s) => s.setInspectedVersionId);

  const assetUploadRef = useRef<HTMLInputElement>(null);
  const [streamTab, setStreamTab] = useState<'stream' | 'artifacts'>('stream');
  const [promptModalOpen, setPromptModalOpen] = useState(false);
  const [githubModalOpen, setGithubModalOpen] = useState(false);
  const [selectedAgentForEdit, setSelectedAgentForEdit] = useState<AgentId>('coder');
  const [promptDraft, setPromptDraft] = useState('');
  const [toolbarError, setToolbarError] = useState<string | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId]
  );

  const activeProjectFiles = useMemo(
    () => (activeProject ? toProjectFiles(activeProject.files) : {}),
    [activeProject?.files]
  );

  const openSystemPromptEditor = () => {
    const ag = agents.find((a) => a.id === selectedAgentForEdit) ?? agents[0];
    setPromptDraft(ag?.systemPrompt ?? '');
    setPromptModalOpen(true);
  };

  const handleSavePrompt = async () => {
    const ag = agents.find((a) => a.id === selectedAgentForEdit);
    if (!ag) return;
    await updateAgentConfig(ag.id, {
      systemPrompt: promptDraft,
      model: ag.model,
      temperature: ag.temperature,
    });
    setPromptModalOpen(false);
  };


  if (!activeProject) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-4">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
          No Active Engineering Session
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md">
          Start a new multi-agent build from the Home screen or open an existing project.
        </p>
        <Button variant="primary" onClick={() => setActiveNav('home')}>
          Go to Home
        </Button>
      </div>
    );
  }


  const versions = activeProject.versions ?? [];

  const handleOpenFile = (path: string) => {
    setSelectedFilePath(path);
    setInspectedVersionId(null);
    setCenterTab('code');
  };

  const handleOpenFileHistory = (path: string) => {
    setSelectedFilePath(path);
    setSidebarTab('history');
  };

  const handleNewFile = () => {
    const candidate = `src/Module${activeProject.files.length + 1}.tsx`;
    updateActiveFile(
      candidate,
      `import React from 'react';\n\nexport function Module${activeProject.files.length + 1}() {\n  return <div className="p-4 text-sm text-slate-200">New module</div>;\n}\n`
    );
    handleOpenFile(candidate);
  };

  const sidebarNode = (
    <div className="p-2 space-y-2 text-xs">
      <div className="flex items-center justify-between gap-1 border-b border-slate-800 pb-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSidebarTab('explorer')}
            className={cn(
              'px-2 py-1 rounded font-medium cursor-pointer',
              sidebarTab === 'explorer' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
            )}
          >
            Files
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab('history')}
            className={cn(
              'inline-flex items-center gap-1 px-2 py-1 rounded font-medium cursor-pointer whitespace-nowrap',
              sidebarTab === 'history' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
            )}
          >
            <History className="w-3 h-3" />
            File History
          </button>
        </div>
        <span className="font-mono text-[10px] text-slate-500 tabular-nums">
          {versions.length}v
        </span>
      </div>

      {sidebarTab === 'history' ? (
        <FileVersionHistorySidebar project={activeProject} />
      ) : (
        <div className="space-y-1">
          <div className="flex items-center justify-between px-1.5 py-1 text-slate-400">
            <span className="font-medium truncate">{activeProject.name}</span>
            <div className="flex items-center gap-0.5 shrink-0">
              <input
                ref={assetUploadRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  const list = e.target.files;
                  if (list?.length) {
                    void addProjectAssets(list).then((added) => {
                      if (added[0]) handleOpenFile(added[0]);
                    });
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => assetUploadRef.current?.click()}
                title="Upload image asset to public/assets/"
                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <ImagePlus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleNewFile}
                title="New file"
                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          {activeProject.files.map((file) => {
            const active = file.path === selectedFilePath;
            return (
              <div
                key={file.path}
                className={cn(
                  'group flex items-center rounded border',
                  active
                    ? 'bg-blue-600/20 text-blue-300 border-blue-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 border-transparent'
                )}
              >
                <button
                  type="button"
                  onClick={() => handleOpenFile(file.path)}
                  className="flex-1 min-w-0 px-2 py-1.5 text-left font-mono flex items-center gap-2 truncate cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                  <span className="truncate">{file.path}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenFileHistory(file.path)}
                  title={`View version history for ${file.path}`}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 mr-1 rounded hover:bg-slate-700/70 text-slate-400 hover:text-white cursor-pointer shrink-0 transition-opacity"
                >
                  <History className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const agentStreamNode = (
    <div className="p-3 space-y-3 text-xs">
      <div className="flex items-center justify-between border-b border-slate-800 pb-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setStreamTab('stream')}
            className={cn(
              'px-2 py-1 rounded font-medium cursor-pointer',
              streamTab === 'stream' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
            )}
          >
            Event Log
          </button>
          <button
            type="button"
            onClick={() => setStreamTab('artifacts')}
            className={cn(
              'px-2 py-1 rounded font-medium cursor-pointer',
              streamTab === 'artifacts'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-white'
            )}
          >
            Specs & Plan
          </button>
        </div>
        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
          {activeProject.logs.length} events
        </span>
      </div>

      {streamTab === 'stream' ? (
        activeProject.logs.length === 0 ? (
          <p className="text-slate-500 p-1">Waiting for agent pipeline events...</p>
        ) : (
          <div className="space-y-2">
            {activeProject.logs.map((ev) => (
              <div
                key={ev.id}
                className="rounded-md bg-slate-950 border border-slate-800/90 p-2.5 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={cn('font-mono font-semibold', AGENT_LOG_COLOR[ev.agent])}>
                    {ev.agent}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                    {new Date(ev.timestamp).toLocaleTimeString()} · {ev.status}
                  </span>
                </div>
                <p className="text-slate-300 leading-relaxed">{ev.message}</p>
                {ev.model && (
                  <p className="break-all font-mono text-[10px] text-slate-400">
                    {ev.model}{ev.attempt ? ` · Attempt ${ev.attempt}` : ''}
                    {ev.durationMs !== undefined ? ` · ${(ev.durationMs / 1000).toFixed(1)}s` : ''}
                  </p>
                )}
                {ev.filesChanged.length > 0 && (
                  <div className="pt-1 flex flex-wrap gap-1 text-[10px] font-mono text-slate-400">
                    {ev.filesChanged.map((f) => (
                      <span
                        key={f}
                        className="bg-slate-900 px-1.5 py-0.5 rounded border border-slate-800"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-4">
          {activeProject.prd ? (
            <div className="space-y-1.5">
              <h3 className="font-semibold text-white">PRD — {activeProject.prd.appName}</h3>
              <p className="text-slate-400">{activeProject.prd.summary}</p>
              <ul className="list-disc pl-4 space-y-1 text-slate-300">
                {activeProject.prd.features.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-slate-500">No PRD artifact recorded for this session.</p>
          )}

          {activeProject.architecture && (
            <div className="space-y-1.5 pt-3 border-t border-slate-800">
              <h3 className="font-semibold text-white">Architecture File Tree</h3>
              <ul className="font-mono text-[11px] text-slate-400 space-y-0.5">
                {activeProject.architecture.fileTree.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const mainNode = (
    <div className="h-full flex flex-col min-h-0 bg-slate-950">
      <div className="h-9 px-3 flex items-center justify-between gap-2 bg-slate-900 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setCenterTab('preview')}
            className={cn(
              'inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap',
              centerTab === 'preview' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
            )}
          >
            <Eye className="w-3.5 h-3.5" />
            Preview
          </button>
          <button
            type="button"
            onClick={() => setCenterTab('code')}
            className={cn(
              'inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap',
              centerTab === 'code' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
            )}
          >
            <Code2 className="w-3.5 h-3.5" />
            Code
          </button>
          <button
            type="button"
            onClick={() => setCenterTab('tests')}
            className={cn(
              'inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap',
              centerTab === 'tests' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
            )}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            Tests
          </button>
          <button
            type="button"
            onClick={() => setCenterTab('versions')}
            className={cn(
              'inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap',
              centerTab === 'versions'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-white'
            )}
          >
            <History className="w-3.5 h-3.5" />
            Versions
          </button>
        </div>

        <span className="text-[11px] font-mono text-slate-500 tabular-nums">
          Retries: {activeProject.retryCount}/3
        </span>
      </div>

      <div className="flex-1 flex min-h-0">
        {centerTab === 'preview' && <PreviewFrame project={activeProject} />}
        {centerTab === 'code' && (
          <Suspense fallback={<p role="status" className="p-4 text-sm">Loading editor…</p>}>
            <CodeEditorPanel files={activeProject.files} />
          </Suspense>
        )}
        {centerTab === 'tests' && <TestsTab project={activeProject} />}
        {centerTab === 'versions' && <VersionsTab project={activeProject} />}
      </div>
    </div>
  );

  const bottomNode = (
    <div className="h-full flex flex-col min-h-0 bg-slate-950">
      <div className="h-8 px-3 flex items-center gap-1 bg-slate-900/70 border-b border-slate-800 shrink-0 text-[11px]">
        <button
          type="button"
          onClick={() => setBottomTab('terminal')}
          className={cn(
            'inline-flex items-center gap-1 px-2 py-0.5 rounded font-medium cursor-pointer',
            bottomTab === 'terminal' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
          )}
        >
          <TerminalIcon className="w-3 h-3" />
          Terminal
        </button>
        <button
          type="button"
          onClick={() => setBottomTab('problems')}
          className={cn(
            'inline-flex items-center gap-1 px-2 py-0.5 rounded font-medium cursor-pointer',
            bottomTab === 'problems' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
          )}
        >
          <AlertTriangle className="w-3 h-3" />
          Problems ({problems.length})
        </button>
        <button
          type="button"
          onClick={() => setBottomTab('output')}
          className={cn(
            'inline-flex items-center gap-1 px-2 py-0.5 rounded font-medium cursor-pointer',
            bottomTab === 'output' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
          )}
        >
          Output
        </button>
      </div>

      <div className="flex-1 min-h-0 flex flex-col">
        <div id="terminal-host" className={bottomTab === 'terminal' ? 'h-full' : 'hidden'}>
          <TerminalPanel />
        </div>
        {bottomTab === 'problems' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs font-mono">
            {problems.length === 0 ? (
              <div className="flex items-center gap-2 text-emerald-400 p-2">
                <CheckCircle2 className="w-4 h-4" />
                <span>No bundler or runtime problems detected.</span>
              </div>
            ) : (
              <>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={clearProblems}
                    className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
                  >
                    Clear problems
                  </button>
                </div>
                {problems.map((p) => (
                  <div
                    key={p.id}
                    className="rounded bg-rose-950/40 border border-rose-800/60 p-2 text-rose-200"
                  >
                    <div className="text-[11px] text-rose-400">
                      {p.source} · {p.file}:{p.line}
                    </div>
                    <div className="mt-0.5">{p.message}</div>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
        {bottomTab === 'output' && (
          <div className="flex-1 overflow-y-auto p-3 font-mono text-xs text-slate-300 space-y-1">
            {outputLines.length === 0 ? (
              <p className="text-slate-500">No output events yet.</p>
            ) : (
              outputLines.map((line, idx) => <div key={idx}>{line}</div>)
            )}
          </div>
        )}
      </div>
    </div>
  );

  const runStatus = isPipelineRunning ? 'Generating' : activeProject.status === 'Error' ? 'Build error'
    : activeProject.quality && activeProject.quality.verdict !== 'passed' ? 'Needs review' : activeProject.status;
  const lastModel = [...activeProject.logs].reverse().find((event) => event.model && event.agent === currentAgent);
  const pipelineSteps = PIPELINE_STEPS.filter(({ id }) =>
    isPipelineRunning || agentStatuses[id] || ['planner', 'designer', 'architect', 'coder', 'patcher'].includes(id)
  );
  const statusInfoNode = (
    <>
      <span
        className={cn(
          'inline-flex items-center gap-1 font-medium',
          isPipelineRunning
            ? 'text-amber-400'
            : activeProject.status === 'Error'
              ? 'text-rose-400'
              : 'text-emerald-400'
        )}
      >
        <Activity className="w-3 h-3" />
        {runStatus}
      </span>
      <span className="inline-flex items-center gap-1 text-slate-400">
        <Bot className="w-3 h-3 text-blue-400" />
        {PIPELINE_STEPS.find((step) => step.id === currentAgent)?.label ?? 'Idle'}
      </span>
      <span className="hidden sm:inline-flex items-center gap-1 font-mono tabular-nums text-slate-400">
        <Coins className="w-3 h-3 text-slate-500" />
        {formatProjectUsage(activeProject.usage)}
      </span>
      {lastModel?.model && (
        <span className="hidden max-w-48 truncate font-mono text-slate-400 lg:inline" title={lastModel.model}>
          {lastModel.model}
        </span>
      )}
      {activeProject.revision && pendingProjectChanges === 0 && (
        <span className="hidden sm:inline-flex items-center gap-1 text-slate-400">
          <CheckCircle2 className="w-3 h-3 text-emerald-500" />
          Synced
        </span>
      )}
      <span className="hidden md:inline-flex items-center gap-1 font-mono tabular-nums text-slate-400">
        <ShieldAlert className="w-3 h-3" />
        Patcher {activeProject.retryCount}/3
      </span>
    </>
  );

  return (
    <div className="h-full flex flex-col overflow-hidden bg-slate-950 text-slate-100 relative">
      {zen && (
        <button
          type="button"
          onClick={toggleZen}
          className="absolute top-2.5 right-3 z-40 inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-900/90 border border-slate-700 text-[11px] font-medium text-slate-200 hover:bg-slate-800 cursor-pointer shadow-lg"
        >
          <Minimize2 className="w-3 h-3 text-blue-400" />
          Exit Zen Mode (Esc)
        </button>
      )}

      {/* Top Bar (hidden in Zen Mode) */}
      {!zen && (
        <header className="h-14 px-4 flex items-center justify-between gap-4 bg-slate-900 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-sm sm:text-base font-semibold text-white truncate max-w-[220px] sm:max-w-xs">
              {activeProject.name}
            </h1>
            <Badge
              variant={
                isPipelineRunning
                  ? 'warning'
                  : activeProject.status === 'Error'
                    ? 'danger'
                    : 'success'
              }
            >
              {runStatus}
            </Badge>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto">
            {isPipelineRunning && (
              <Button variant="danger" size="sm" onClick={stopPipeline}>
                Stop
              </Button>
            )}
            <select
              aria-label="Session Model"
              value={activeProject.model}
              onChange={(e) => setActiveProjectModel(e.target.value)}
              className="h-8 rounded-md bg-slate-950 border border-slate-800 px-2.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
            >
              {availableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>

            <Button variant="outline" size="sm" onClick={() => toggleLayout('bottom')}>
              <TerminalIcon className="w-3.5 h-3.5" />
              {open.bottom ? 'Hide Terminal' : 'Show Terminal'}
            </Button>

            <Button variant="outline" size="sm" onClick={openSystemPromptEditor}>
              <Sliders className="w-3.5 h-3.5" />
              System Prompt
            </Button>

            <ProjectToolbar
              files={toProjectFiles(activeProject.files)}
              projectName={activeProject.name}
              disabled={isPipelineRunning}
              onImport={(files, meta) => {
                setToolbarError(null);
                void importProjectFromFiles(
                  files,
                  meta?.name ?? '',
                  meta?.source ?? 'Local Archive'
                );
              }}
              onError={setToolbarError}
            />

            <Button
              variant="outline"
              size="sm"
              disabled={isPipelineRunning}
              onClick={() => setGithubModalOpen(true)}
              title="Clone from GitHub or commit & open a Pull Request"
            >
              <Github className="w-3.5 h-3.5" />
              GitHub
            </Button>

            <Button variant="secondary" size="sm" onClick={() => void saveActiveProject()}>
              <Save className="w-3.5 h-3.5" />
              Save
            </Button>

            <Button variant="ghost" size="sm" onClick={closeActiveProject}>
              <X className="w-3.5 h-3.5" />
              Close
            </Button>
          </div>
        </header>
      )}

      {!zen && toolbarError && (
        <div className="px-4 py-2 bg-rose-950/60 border-b border-rose-800/70 flex items-center justify-between gap-3 text-xs text-rose-200 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="truncate">{toolbarError}</span>
          </div>
          <button
            type="button"
            onClick={() => setToolbarError(null)}
            className="text-rose-300 hover:text-white shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Agent Pipeline Stepper (hidden in Zen Mode) */}
      {!zen && (
        <div className="px-4 py-2.5 bg-slate-900/60 border-b border-slate-800 flex items-center gap-2 overflow-x-auto shrink-0">
          {pipelineSteps.map((step, idx) => {
            const st = agentStatuses[step.id] ?? 'idle';
            return (
              <React.Fragment key={step.id}>
                <div
                  className={cn(
                    'inline-flex items-center gap-2 px-3 py-1 rounded-md border text-xs whitespace-nowrap shrink-0',
                    st === 'running'
                      ? 'bg-blue-600/15 border-blue-500/40 text-blue-200'
                      : st === 'done'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : st === 'error'
                          ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                          : 'bg-slate-900 border-slate-800 text-slate-400'
                  )}
                >
                  <StepStatusIcon status={st} />
                  <span className="font-medium">{step.label}</span>
                  <span className="text-[10px] font-mono opacity-75">{st}</span>
                </div>
                {idx < pipelineSteps.length - 1 && (
                  <span className="text-slate-700 text-xs shrink-0">→</span>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}

      {/* Resizable Workbench Workspace */}
      <div className="flex-1 min-h-0">
        <Workbench
          sidebar={sidebarNode}
          agentStream={agentStreamNode}
          main={mainNode}
          bottom={bottomNode}
          statusInfo={statusInfoNode}
        />
      </div>

      {/* System Prompt Editor Modal */}
      <Modal
        open={promptModalOpen}
        onClose={() => setPromptModalOpen(false)}
        title="Edit Agent System Prompt"
        description="Update instructions for the selected pipeline agent."
      >
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            {agents.map((ag) => (
              <button
                key={ag.id}
                type="button"
                onClick={() => {
                  setSelectedAgentForEdit(ag.id);
                  setPromptDraft(ag.systemPrompt);
                }}
                className={cn(
                  'px-2.5 py-1.5 rounded text-xs font-medium cursor-pointer',
                  selectedAgentForEdit === ag.id
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:text-white'
                )}
              >
                {ag.name}
              </button>
            ))}
          </div>

          <Textarea
            rows={6}
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
            className="font-mono text-xs"
          />

          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setPromptModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleSavePrompt}>
              Save Prompt
            </Button>
          </div>
        </div>
      </Modal>

      {/* GitHub Clone / Commit / PR Modal */}
      <Modal
        open={githubModalOpen}
        onClose={() => setGithubModalOpen(false)}
        title="GitHub Repository Sync"
        description="Clone a repository into a live session or commit changes and open a Pull Request."
      >
        <GitHubPanel
          files={activeProjectFiles}
          projectName={activeProject.name}
          onLoad={async (loadedFiles, meta) => {
            if (meta?.mode === 'pull') {
              await replaceActiveProjectFiles(
                loadedFiles,
                `${meta.repo}@${meta.branch}`
              );
            } else {
              await importProjectFromFiles(
                loadedFiles,
                meta?.repo || activeProject.name,
                meta ? `GitHub (${meta.branch})` : 'GitHub'
              );
            }
          }}
          onCloned={() => setGithubModalOpen(false)}
        />
      </Modal>
    </div>
  );
}
