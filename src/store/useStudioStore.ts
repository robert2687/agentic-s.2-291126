// cSpell:words webcontainer
import { isGenerationAsset } from '../../shared/projectAssets';
import type { GenerationMode, GenerationStage } from '../../shared/quality';
import { create } from 'zustand';
import { AUTO_MODEL_ID } from '../../shared/types';
import type {
  AgentConfig,
  AgentEvent,
  AgentId,
  AgentStatus,
  AttachmentPayload,
  NavSection,
  ProjectFile,
  ProjectState,
  ProjectVersion,
  ServerCapabilities,
  TemplateItem,
} from '../../shared/types';
import { STARTER_TEMPLATES } from '../data/templates';
import type { Attachment } from '../lib/attachments';
import {
  filesFromAssetUploads,
  sanitizeAssetFileName,
  toProjectFileArray,
} from '../lib/projectIO';
import { combineProjectUsage } from '../lib/projectUsage';
import { studioStorageKey } from '../lib/studioAccount';
import { clearPendingWorkbenchCommands } from '../lib/workbenchEvents';
import { ProjectConflict, studioApi } from '../services/api';
import type { ProjectFiles } from '../services/webcontainer';

const LS_PROJECTS_KEY = studioStorageKey('agentic-studio:projects');
const LS_PROJECT_CACHE_KEY = studioStorageKey('agentic-studio:project-cache');
const LS_AGENTS_KEY = studioStorageKey('agentic-studio:agents');

interface PendingProjectChange {
  revision: string;
  base: string | null;
}

interface ProjectCache {
  projects: ProjectState[];
  pending: Record<string, PendingProjectChange>;
}
const LS_THEME_KEY = 'agentic-studio:theme';
const LS_MODEL_KEY = 'agentic-studio:default-model';
const DEFAULT_MODEL = AUTO_MODEL_ID;
function readPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function getPreferredModel(): string {
  return readPreference(LS_MODEL_KEY) || DEFAULT_MODEL;
}

export const AVAILABLE_MODELS = [
  { id: AUTO_MODEL_ID, label: 'Auto · per-agent' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview' },
  {
    id: 'nvidia:nvidia/nemotron-3-ultra-550b-a55b',
    label: 'NVIDIA Nemotron 3 Ultra 550B',
  },
  {
    id: 'nvidia:stepfun-ai/step-5-preview',
    label: 'NVIDIA NIM Step 5 Preview',
  },
  {
    id: 'nvidia:nvidia/nemotron-3.5-bolt-e4b',
    label: 'NVIDIA Nemotron 3.5 Bolt E4B (Default)',
  },
  {
    id: 'nvidia:nvidia/nemotron-3.5-lightning-30b-a3b',
    label: 'NVIDIA Nemotron 3.5 Lightning 30B',
  },
  {
    id: 'nvidia:nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    label: 'NVIDIA Nemotron 3 Nano Omni 30B',
  },
  {
    id: 'nvidia:moonshotai/kimi-k3.1-pro',
    label: 'NVIDIA Kimi K3.1 Pro (Vision + Reasoning)',
  },
];

const DEFAULT_AGENT_STATUSES: Partial<Record<GenerationStage, AgentStatus>> = {
  planner: 'idle',
  designer: 'idle',
  architect: 'idle',
  coder: 'idle',
  patcher: 'idle',
};

let activePipelineAbort: AbortController | null = null;
let patchingLock = false;
let patchCooldownUntil = 0;

function mergeProviderModels(
  providerMap: Record<string, string[]> | null | undefined,
  providers?: string[]
): Array<{ id: string; label: string }> {
  // Only advertise models whose provider is configured on the server.
  const available = providers ? new Set(providers) : null;
  const merged = new Map<string, string>();
  const add = (id: string, label: string) => {
    if (!merged.has(id)) merged.set(id, label);
  };
  for (const m of AVAILABLE_MODELS) {
    const provider = getModelProvider(m.id);
    if (m.id !== AUTO_MODEL_ID && providerMap) {
      const raw = m.id.includes(':') ? m.id.slice(m.id.indexOf(':') + 1) : m.id;
      if (!providerMap[provider]?.includes(raw)) continue;
    }
    if (m.id !== AUTO_MODEL_ID && available && !available.has(provider)) continue;
    add(m.id, m.label);
  }
  if (providerMap) {
    for (const [provider, ids] of Object.entries(providerMap)) {
      if (available && !available.has(provider)) continue;
      for (const id of ids) {
        const spec = provider === 'gemini' ? id : `${provider}:${id}`;
        if (!merged.has(spec)) {
          add(
            spec,
            provider === 'gemini' ? id : `${provider.toUpperCase()} · ${id}`
          );
        }
      }
    }
  }
  return Array.from(merged.entries()).map(([id, label]) => ({ id, label }));
}

function getModelProvider(model: string): string {
  const separator = model.indexOf(':');
  if (separator >= 0) return model.slice(0, separator);
  return model.includes('/') && !model.startsWith('models/') ? 'nvidia' : 'gemini';
}

function resolveDefaultModel(
  preferredModel: string,
  availableModels: Array<{ id: string; label: string }>
): string {
  return availableModels.some((model) => model.id === preferredModel) ? preferredModel : AUTO_MODEL_ID;
}

export interface StudioProblem {
  id: string;
  source: 'bundler' | 'runtime';
  file: string;
  line: number;
  message: string;
  timestamp: string;
}

function loadFromLocalStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveToLocalStorage<T>(key: string, val: T): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(val));
    return true;
  } catch {
    return false;
  }
}

function makeVersion(
  files: ProjectFile[],
  label: string,
  authorAgent: AgentId | 'user'
): ProjectVersion {
  return {
    id: `ver-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    label,
    authorAgent,
    timestamp: new Date().toISOString(),
    filesCount: files.length,
    files: files.map((f) => ({ ...f })),
  };
}

function filesMatchSnapshot(a: ProjectFile[], b: ProjectFile[] | undefined): boolean {
  if (!b || a.length !== b.length) return false;
  const byPath = new Map(b.map((f) => [f.path, f.content]));
  return a.every((f) => byPath.get(f.path) === f.content);
}

const fileEditSnapshotTimers = new Map<string, ReturnType<typeof setTimeout>>();

interface StudioStore {
  activeNav: NavSection;
  sidebarCollapsed: boolean;
  theme: 'dark' | 'light';
  defaultModel: string;
  freeOnlyMode: boolean;
  availableModels: Array<{ id: string; label: string }>;
  capabilities: ServerCapabilities | null;

  projects: ProjectState[];
  activeProjectId: string | null;
  agents: AgentConfig[];
  agentStatuses: Partial<Record<GenerationStage, AgentStatus>>;
  currentAgent: GenerationStage | null;
  isPipelineRunning: boolean;
  pipelineError: string | null;

  terminalVisible: boolean;
  terminalLines: string[];
  outputLines: string[];
  problems: StudioProblem[];

  compatModalDismissed: boolean;
  runtimeMode: 'sandbox' | 'webcontainer';

  setActiveNav: (nav: NavSection) => void;
  toggleSidebar: () => void;
  setTheme: (theme: 'dark' | 'light') => void;
  setDefaultModel: (model: string) => void;
  setFreeOnlyMode: (enabled: boolean) => void;
  setTerminalVisible: (visible: boolean) => void;
  appendTerminalLine: (line: string) => void;
  appendOutputLine: (line: string) => void;
  clearTerminal: () => void;
  addProblem: (problem: Omit<StudioProblem, 'id' | 'timestamp'>) => void;
  clearProblems: () => void;
  dismissCompatModal: () => void;
  setRuntimeMode: (mode: 'sandbox' | 'webcontainer') => void;

  projectCacheFailed: boolean;
  pendingProjectChanges: number;
  projectSyncNotice: string | null;
  syncProjects: () => Promise<void>;
  dismissProjectSyncNotice: () => void;
  hydrate: () => Promise<void>;
  openProject: (projectId: string) => void;
  closeActiveProject: () => void;
  deleteProject: (projectId: string) => Promise<void>;
  saveActiveProject: () => Promise<void>;
  createProjectFromTemplate: (template: TemplateItem) => Promise<void>;
  importProjectFromFiles: (
    files: ProjectFiles,
    projectName: string,
    sourceLabel?: string
  ) => Promise<void>;
  replaceActiveProjectFiles: (
    files: ProjectFiles,
    sourceLabel?: string
  ) => Promise<void>;

  updateActiveFile: (path: string, content: string) => void;
  addProjectAssets: (files: FileList | File[]) => Promise<string[]>;
  setActiveProjectModel: (model: string) => void;
  createSnapshot: (label?: string, authorAgent?: AgentId | 'user') => void;
  restoreSnapshot: (versionId: string) => void;
  restoreFileSnapshot: (versionId: string, filePath: string) => void;

  generateApp: (
    prompt: string,
    stack: string[],
    model?: string,
    attachments?: Array<Attachment | AttachmentPayload>,
    qualityMode?: GenerationMode
  ) => Promise<void>;
  refineActiveApp: (
    refinementPrompt: string,
    attachments?: Array<Attachment | AttachmentPayload>
  ) => Promise<void>;
  triggerPatcher: (
    errorMessage: string,
    stackTrace?: string,
    options?: { autoHeal?: boolean }
  ) => Promise<boolean>;
  stopPipeline: () => void;

  updateAgentConfig: (
    id: AgentId,
    updates: Pick<AgentConfig, 'systemPrompt' | 'model' | 'temperature'>
  ) => Promise<void>;
  resetAgentConfigs: () => Promise<void>;
}

const cached = loadFromLocalStorage<ProjectCache | null>(LS_PROJECT_CACHE_KEY, null);
const legacy = loadFromLocalStorage<ProjectState[]>(LS_PROJECTS_KEY, []);
const pending = new Map(Object.entries(cached?.pending ?? {}));
let legacyPending = legacy.length > 0;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | undefined;
let syncAgain = false;

function persistProjects(projects: ProjectState[]) {
  const saved = saveToLocalStorage(LS_PROJECT_CACHE_KEY, {
    projects,
    pending: Object.fromEntries(pending),
  });
  if (saved && !legacyPending) {
    try {
      localStorage.removeItem(LS_PROJECTS_KEY);
    } catch {
      // The current cache already contains the projects.
    }
  }
  useStudioStore.setState({ projectCacheFailed: !saved, pendingProjectChanges: pending.size });
}

function stageProject(projects: ProjectState[], id: string, baseProject?: ProjectState) {
  // The generation request owns its draft until the first completed build arrives.
  if (projects.find((project) => project.id === id)?.status === 'Building') {
    persistProjects(projects);
    return;
  }
  const previous = pending.get(id);
  const base = baseProject ?? useStudioStore.getState().projects.find((project) => project.id === id);
  pending.set(id, {
    revision: crypto.randomUUID(),
    base: previous ? previous.base : base?.revision ?? base?.updatedAt ?? null,
  });
  persistProjects(projects);
  if (inFlight) syncAgain = true;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void useStudioStore.getState().syncProjects(), 700);
}

export const useStudioStore = create<StudioStore>((set, get) => ({
  activeNav: 'home',
  sidebarCollapsed: false,
  theme: readPreference(LS_THEME_KEY) === 'light' ? 'light' : 'dark',
  defaultModel: getPreferredModel(),
  freeOnlyMode: true,
  availableModels: AVAILABLE_MODELS,
  capabilities: null,

  projects: cached?.projects ?? legacy,
  projectCacheFailed: false,
  pendingProjectChanges: pending.size,
  projectSyncNotice: null,
  activeProjectId: null,
  agents: loadFromLocalStorage<AgentConfig[]>(LS_AGENTS_KEY, []),
  agentStatuses: { ...DEFAULT_AGENT_STATUSES },
  currentAgent: null,
  isPipelineRunning: false,
  pipelineError: null,

  terminalVisible: true,
  terminalLines: [
    '\x1b[36mAgentic Studio Runtime Terminal\x1b[0m — Type `help` for local commands.',
  ],
  outputLines: [
    '[output] Agentic Studio bundler & LangGraph runtime initialized.',
  ],
  problems: [],

  compatModalDismissed: false,
  runtimeMode: 'sandbox',

  setActiveNav: (nav) => {
    if (nav !== 'session') clearPendingWorkbenchCommands();
    set({ activeNav: nav });
  },
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  setTheme: (theme) => {
    try {
      localStorage.setItem(LS_THEME_KEY, theme);
    } catch {
      // ignore
    }
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
    set({ theme });
  },

  setDefaultModel: (model) => {
    try {
      localStorage.setItem(LS_MODEL_KEY, model);
    } catch {
      // ignore
    }
    set({ defaultModel: model });
  },
  setFreeOnlyMode: (enabled) => set({ freeOnlyMode: enabled }),

  setTerminalVisible: (visible) => set({ terminalVisible: visible }),

  appendTerminalLine: (line) =>
    set((s) => ({
      terminalLines: [...s.terminalLines.slice(-250), line],
    })),

  appendOutputLine: (line) =>
    set((s) => ({
      outputLines: [
        ...s.outputLines.slice(-250),
        `[${new Date().toLocaleTimeString()}] ${line}`,
      ],
    })),

  clearTerminal: () =>
    set({
      terminalLines: ['\x1b[36mTerminal cleared.\x1b[0m'],
    }),

  addProblem: (problem) =>
    set((s) => {
      const exists = s.problems.some(
        (p) => p.file === problem.file && p.message === problem.message && p.line === problem.line
      );
      if (exists) return s;
      return {
        problems: [
          ...s.problems,
          {
            ...problem,
            id: `prob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            timestamp: new Date().toISOString(),
          },
        ],
      };
    }),

  clearProblems: () => set({ problems: [] }),

  dismissCompatModal: () => set({ compatModalDismissed: true }),
  setRuntimeMode: (mode) => set({ runtimeMode: mode }),

  dismissProjectSyncNotice: () => set({ projectSyncNotice: null }),

  syncProjects: () => {
    if (inFlight) return inFlight;
    if (!pending.size) return Promise.resolve();
    clearTimeout(syncTimer);

    inFlight = (async () => {
      for (const [id, change] of pending) {
        const project = get().projects.find((candidate) => candidate.id === id);
        try {
          const saved = project
            ? await studioApi.saveProject({ ...project, revision: change.revision }, change.base)
            : await studioApi.deleteProject(id, change.base);
          const latest = pending.get(id);
          if (latest === change) {
            pending.delete(id);
            if (saved) {
              set((state) => ({
                projects: state.projects.map((candidate) => candidate.id === id ? saved : candidate),
              }));
            }
          } else if (latest) {
            latest.base = saved?.revision ?? saved?.updatedAt ?? null;
          }
          persistProjects(get().projects);
        } catch (error) {
          if (!(error instanceof ProjectConflict)) {
            continue;
          }
          const current = get().projects.find((candidate) => candidate.id === id);
          pending.delete(id);
          const remote = error.project;
          const projects = get().projects.filter((candidate) => candidate.id !== id);
          if (remote) projects.unshift(remote);
          if (current) {
            const copy = {
              ...current,
              id: `proj-${crypto.randomUUID()}`,
              name: `${current.name.slice(0, 144)} (recovered)`,
              revision: undefined,
              updatedAt: new Date().toISOString(),
            };
            projects.unshift(copy);
            pending.set(copy.id, { revision: crypto.randomUUID(), base: null });
            set((state) => ({
              projects,
              activeProjectId: state.activeProjectId === id ? copy.id : state.activeProjectId,
              projectSyncNotice: 'The server version changed. Your edits are in a recovered project.',
            }));
          } else {
            set({
              projects,
              projectSyncNotice: 'The project changed on the server and was kept.',
            });
          }
          persistProjects(projects);
        }
      }
    })().finally(() => {
      inFlight = undefined;
      if (syncAgain) {
        syncAgain = false;
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => void get().syncProjects(), 700);
      }
    });
    return inFlight;
  },

  hydrate: async () => {
    const before = new Map(get().projects.map((project) => [project.id, project]));
    const otherRequests = Promise.allSettled([
      studioApi.getCapabilities(),
      studioApi.listAgents(),
      studioApi.listModels(),
      studioApi.getAIProviderPreferences(),
    ] as const);

    try {
      const projects = await studioApi.listProjects();
      const normalized = projects.map((project) => ({
        ...project,
        versions: project.versions?.length
          ? project.versions
          : [makeVersion(project.files, 'v1 · Initial Snapshot', 'coder')],
      }));
      const merged = new Map<string, ProjectState>(normalized.map((project) => [project.id, project]));
      const local = new Map(get().projects.map((project) => [project.id, project]));

      if (legacyPending) {
        for (const project of legacy) {
          const remote = merged.get(project.id);
          if (
            project.status !== 'Building' && local.has(project.id) && !pending.has(project.id) &&
            (!remote || Date.parse(project.updatedAt) > Date.parse(remote.updatedAt))
          ) {
            pending.set(project.id, { revision: crypto.randomUUID(), base: remote
              ? project.revision ?? project.updatedAt
              : null });
          }
        }
        legacyPending = false;
      }

      for (const [id, project] of local) {
        if (pending.has(id) || project.status === 'Building' || before.get(id) !== project) {
          merged.set(id, project);
        }
      }
      for (const id of new Set([...before.keys(), ...pending.keys()])) {
        if (!local.has(id)) merged.delete(id);
      }

      const nextProjects = Array.from(merged.values()).sort(
        (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
      );
      persistProjects(nextProjects);
      set((state) => ({
        projects: nextProjects,
        activeProjectId: state.activeProjectId && merged.has(state.activeProjectId)
          ? state.activeProjectId
          : nextProjects[0]?.id ?? null,
      }));
    } catch {
      const projects = get().projects;
      if (projects.length && !get().activeProjectId) set({ activeProjectId: projects[0].id });
    }

    void get().syncProjects();
    const [caps, agents, models, preferences] = await otherRequests;
    if (preferences.status === 'fulfilled') set({ freeOnlyMode: preferences.value.freeOnly });
    if (agents.status === 'fulfilled') {
      saveToLocalStorage(LS_AGENTS_KEY, agents.value);
      set({ agents: agents.value });
    }
    if (caps.status === 'fulfilled') {
      const capabilities = caps.value;
      const availableModels = mergeProviderModels(
        models.status === 'fulfilled' ? models.value : {},
        capabilities.providers
      );
      set({
        capabilities,
        availableModels,
        defaultModel: resolveDefaultModel(getPreferredModel(), availableModels),
      });
    }
  },

  openProject: (projectId) => {
    const project = get().projects.find((p) => p.id === projectId);
    if (!project) return;
    const statuses: Partial<Record<GenerationStage, AgentStatus>> = { ...DEFAULT_AGENT_STATUSES };
    for (const ev of project.logs) {
      statuses[ev.agent] = ev.status;
    }
    set({
      activeProjectId: projectId,
      activeNav: 'session',
      agentStatuses: statuses,
      currentAgent: null,
      pipelineError: null,
      problems: [],
    });
  },

  closeActiveProject: () => {
    set({ activeNav: 'projects' });
  },

  deleteProject: async (projectId) => {
    const nextProjects = get().projects.filter((p) => p.id !== projectId);
    stageProject(nextProjects, projectId);
    set((s) => ({
      projects: nextProjects,
      activeProjectId:
        s.activeProjectId === projectId ? (nextProjects[0]?.id ?? null) : s.activeProjectId,
    }));
    await get().syncProjects();
  },

  saveActiveProject: async () => {
    const { projects, activeProjectId } = get();
    const active = projects.find((p) => p.id === activeProjectId);
    if (!active) return;

    const existingVersions = active.versions ?? [];
    const nextVer = makeVersion(
      active.files,
      `v${existingVersions.length + 1} · Manual Save`,
      'user'
    );

    const updated: ProjectState = {
      ...active,
      versions: [nextVer, ...existingVersions].slice(0, 25),
      updatedAt: new Date().toISOString(),
    };
    const nextProjects = projects.map((p) => (p.id === updated.id ? updated : p));
    stageProject(nextProjects, updated.id);
    set({ projects: nextProjects });

    await get().syncProjects();
  },

  createProjectFromTemplate: async (template) => {
    const now = new Date().toISOString();
    const id = `proj-${crypto.randomUUID()}`;
    const filesCopy = template.files.map((f) => ({ ...f }));
    const newProject: ProjectState = {
      id,
      name: `${template.title} Starter`,
      description: template.description,
      prompt: template.prompt,
      stack: template.stack,
      model: get().defaultModel,
      status: 'Live',
      createdAt: now,
      updatedAt: now,
      files: filesCopy,
      versions: [makeVersion(filesCopy, `v1 · ${template.title} Blueprint`, 'coder')],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 },
      logs: [
        {
          id: `evt-tpl-${Date.now()}`,
          agent: 'coder',
          status: 'done',
          message: `Initialized workspace from "${template.title}" template.`,
          timestamp: now,
          filesChanged: template.files.map((f) => f.path),
        },
      ],
      retryCount: 0,
    };

    const nextProjects = [newProject, ...get().projects];
    stageProject(nextProjects, newProject.id);
    set({
      projects: nextProjects,
      activeProjectId: id,
      activeNav: 'session',
      agentStatuses: {
        planner: 'done',
        designer: 'done',
        architect: 'done',
        coder: 'done',
        patcher: 'idle',
      },
      currentAgent: null,
      pipelineError: null,
      problems: [],
    });
    get().appendTerminalLine(`\x1b[36m[template]\x1b[0m Loaded "${template.title}" starter bundle.`);
    get().appendOutputLine(`Initialized workspace from "${template.title}" template.`);

    await get().syncProjects();
  },

  importProjectFromFiles: async (files, projectName, sourceLabel = 'Local Archive') => {
    const now = new Date().toISOString();
    const id = `proj-${crypto.randomUUID()}`;
    const projectFiles = toProjectFileArray(files);

    let inferredName = projectName.trim() || 'Imported Project';
    const stack: string[] = ['React', 'Vite'];
    const rawPkg = files['package.json'];
    if (typeof rawPkg === 'string') {
      try {
        const pkg = JSON.parse(rawPkg) as {
          name?: string;
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        if (pkg.name && pkg.name !== 'generated-app' && !projectName.trim()) {
          inferredName = pkg.name;
        }
        const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
        if (allDeps.tailwindcss) stack.push('Tailwind');
        if (allDeps.typescript) stack.push('TypeScript');
      } catch {
        // ignore invalid package.json metadata
      }
    }

    const newProject: ProjectState = {
      id,
      name: inferredName,
      description: `Imported from ${sourceLabel} (${projectFiles.length} files).`,
      prompt: `Imported project "${inferredName}"`,
      stack,
      model: get().defaultModel,
      status: 'Live',
      createdAt: now,
      updatedAt: now,
      files: projectFiles,
      versions: [makeVersion(projectFiles, `v1 · Imported (${sourceLabel})`, 'user')],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 },
      logs: [
        {
          id: `evt-imp-${Date.now()}`,
          agent: 'coder',
          status: 'done',
          message: `Imported "${inferredName}" from ${sourceLabel} (${projectFiles.length} files).`,
          timestamp: now,
          filesChanged: projectFiles.slice(0, 12).map((f) => f.path),
        },
      ],
      retryCount: 0,
    };

    const nextProjects = [newProject, ...get().projects];
    stageProject(nextProjects, newProject.id);
    set({
      projects: nextProjects,
      activeProjectId: id,
      activeNav: 'session',
      agentStatuses: { ...DEFAULT_AGENT_STATUSES },
      currentAgent: null,
      pipelineError: null,
      problems: [],
    });
    get().appendTerminalLine(
      `\x1b[36m[import]\x1b[0m Loaded "${inferredName}" (${projectFiles.length} files) from ${sourceLabel}.`
    );
    get().appendOutputLine(`Imported project "${inferredName}" from ${sourceLabel}.`);

    await get().syncProjects();
  },

  replaceActiveProjectFiles: async (files, sourceLabel = 'GitHub Pull') => {
    const { projects, activeProjectId } = get();
    if (!activeProjectId) {
      await get().importProjectFromFiles(files, sourceLabel, sourceLabel);
      return;
    }
    const nextFiles = toProjectFileArray(files);
    const now = new Date().toISOString();
    let updatedProject: ProjectState | null = null;

    const nextProjects = projects.map((p) => {
      if (p.id !== activeProjectId) return p;
      const existingVersions = p.versions ?? [];
      const snap = makeVersion(
        nextFiles,
        `v${existingVersions.length + 1} · Pulled (${sourceLabel})`,
        'user'
      );
      updatedProject = {
        ...p,
        files: nextFiles,
        versions: [snap, ...existingVersions].slice(0, 25),
        updatedAt: now,
      };
      return updatedProject;
    });

    if (!updatedProject) return;
    stageProject(nextProjects, activeProjectId);
    set({
      projects: nextProjects,
      problems: [],
    });
    get().appendTerminalLine(
      `\x1b[36m[pull]\x1b[0m Replaced workspace files (${nextFiles.length} files) from ${sourceLabel}.`
    );
    get().appendOutputLine(`Pulled ${nextFiles.length} files from ${sourceLabel}.`);

    await get().syncProjects();
  },

  addProjectAssets: async (fileList) => {
    const { activeProjectId } = get();
    if (!activeProjectId) return [];
    const assetMap = await filesFromAssetUploads(fileList, 'public/assets');
    const addedAssets = toProjectFileArray(assetMap);
    if (addedAssets.length === 0) return [];

    const { projects } = get();
    let updatedProject: ProjectState | null = null;
    const nextProjects = projects.map((p) => {
      if (p.id !== activeProjectId) return p;
      const mergedMap = new Map<string, ProjectFile>(p.files.map((f) => [f.path, f]));
      for (const asset of addedAssets) {
        mergedMap.set(asset.path, asset);
      }
      const nextFiles = Array.from(mergedMap.values());
      const existingVersions = p.versions ?? [];
      const snap = makeVersion(
        nextFiles,
        `v${existingVersions.length + 1} · Added ${addedAssets.length} asset${addedAssets.length > 1 ? 's' : ''}`,
        'user'
      );
      updatedProject = {
        ...p,
        files: nextFiles,
        versions: [snap, ...existingVersions].slice(0, 25),
        updatedAt: new Date().toISOString(),
      };
      return updatedProject;
    });

    if (!updatedProject) return [];
    stageProject(nextProjects, activeProjectId);
    set({ projects: nextProjects });

    for (const asset of addedAssets) {
      const publicUrl = asset.path.startsWith('public/')
        ? `/${asset.path.slice('public/'.length)}`
        : `/${asset.path}`;
      get().appendTerminalLine(
        `\x1b[36m[assets]\x1b[0m Added ${asset.path} (use <img src="${publicUrl}" />)`
      );
      get().appendOutputLine(`Added project asset ${asset.path} -> ${publicUrl}`);
    }

    await get().syncProjects();
    return addedAssets.map((a) => a.path);
  },

  updateActiveFile: (path, content) => {
    const { projects, activeProjectId } = get();
    if (!activeProjectId) return;
    const active = projects.find((p) => p.id === activeProjectId);
    if (!active) return;

    const existingFile = active.files.find((f) => f.path === path);
    if (existingFile && existingFile.content === content) return;

    const isNewFile = !existingFile;
    const shortName = path.split('/').pop() || path;
    const nextProjects = projects.map((p) => {
      if (p.id !== activeProjectId) return p;
      const nextFiles: ProjectFile[] = existingFile
        ? p.files.map((f) => (f.path === path ? { ...f, content } : f))
        : [...p.files, { path, content, language: 'typescript' }];
      const existingVersions = p.versions ?? [];
      const nextVersions = isNewFile
        ? [
            makeVersion(nextFiles, `v${existingVersions.length + 1} · Created ${shortName}`, 'user'),
            ...existingVersions,
          ].slice(0, 25)
        : existingVersions;
      return {
        ...p,
        files: nextFiles,
        versions: nextVersions,
        updatedAt: new Date().toISOString(),
      };
    });
    stageProject(nextProjects, activeProjectId);
    set({ projects: nextProjects });

    const timerKey = `${activeProjectId}:${path}`;
    const prevTimer = fileEditSnapshotTimers.get(timerKey);
    if (prevTimer) clearTimeout(prevTimer);

    if (!isNewFile) {
      const timer = setTimeout(() => {
        fileEditSnapshotTimers.delete(timerKey);
        const currentProjects = get().projects;
        const target = currentProjects.find((p) => p.id === activeProjectId);
        if (!target) return;
        const existingVersions = target.versions ?? [];
        if (filesMatchSnapshot(target.files, existingVersions[0]?.files)) return;
        const snap = makeVersion(
          target.files,
          `v${existingVersions.length + 1} · Edited ${shortName}`,
          'user'
        );
        const updatedProjects = currentProjects.map((p) =>
          p.id === activeProjectId
            ? { ...p, versions: [snap, ...existingVersions].slice(0, 25) }
            : p
        );
        stageProject(updatedProjects, activeProjectId);
        set({ projects: updatedProjects });
      }, 1200);
      fileEditSnapshotTimers.set(timerKey, timer);
    }
  },

  setActiveProjectModel: (model) => {
    const { projects, activeProjectId } = get();
    if (!activeProjectId) return;
    const active = projects.find((project) => project.id === activeProjectId);
    if (!active || active.model === model) return;
    const updated = { ...active, model, updatedAt: new Date().toISOString() };
    const nextProjects = projects.map((project) => project.id === updated.id ? updated : project);
    stageProject(nextProjects, updated.id);
    set({ projects: nextProjects });
  },

  createSnapshot: (label, authorAgent = 'user') => {
    const { projects, activeProjectId } = get();
    const active = projects.find((p) => p.id === activeProjectId);
    if (!active) return;
    const existing = active.versions ?? [];
    const snap = makeVersion(
      active.files,
      label || `v${existing.length + 1} · Checkpoint`,
      authorAgent
    );
    const updated: ProjectState = {
      ...active,
      versions: [snap, ...existing].slice(0, 25),
      updatedAt: new Date().toISOString(),
    };
    const nextProjects = projects.map((p) => (p.id === updated.id ? updated : p));
    stageProject(nextProjects, updated.id);
    set({ projects: nextProjects });
    get().appendOutputLine(`Created version snapshot "${snap.label}".`);
  },

  restoreSnapshot: (versionId) => {
    const { projects, activeProjectId } = get();
    const active = projects.find((p) => p.id === activeProjectId);
    if (!active) return;
    const existing = active.versions ?? [];
    const target = existing.find((v) => v.id === versionId);
    if (!target) return;

    const versions = filesMatchSnapshot(active.files, existing[0]?.files)
      ? existing
      : [
          makeVersion(active.files, `v${existing.length + 1} · Pre-Restore Backup`, 'user'),
          ...existing,
        ].slice(0, 25);

    const updated: ProjectState = {
      ...active,
      files: target.files.map((f) => ({ ...f })),
      versions,
      status: 'Live',
      escalated: false,
      updatedAt: new Date().toISOString(),
    };
    const nextProjects = projects.map((p) => (p.id === updated.id ? updated : p));
    stageProject(nextProjects, updated.id);
    set({ projects: nextProjects, pipelineError: null, problems: [] });
    get().appendTerminalLine(`\x1b[36m[versions]\x1b[0m Restored snapshot "${target.label}".`);
    get().appendOutputLine(`Restored snapshot "${target.label}" (${target.filesCount} files).`);
    void get().syncProjects();
  },

  restoreFileSnapshot: (versionId, filePath) => {
    const { projects, activeProjectId } = get();
    const active = projects.find((p) => p.id === activeProjectId);
    if (!active) return;
    const existing = active.versions ?? [];
    const target = existing.find((v) => v.id === versionId);
    if (!target) return;
    const targetFile = target.files.find((f) => f.path === filePath);
    if (!targetFile) return;

    const currentFile = active.files.find((f) => f.path === filePath);
    if (currentFile && currentFile.content === targetFile.content) return;

    const timerKey = `${active.id}:${filePath}`;
    const pendingTimer = fileEditSnapshotTimers.get(timerKey);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      fileEditSnapshotTimers.delete(timerKey);
    }

    const shortName = filePath.split('/').pop() || filePath;
    let nextVersions = existing;
    if (!filesMatchSnapshot(active.files, existing[0]?.files)) {
      const preBackup = makeVersion(
        active.files,
        `v${existing.length + 1} · Before Revert (${shortName})`,
        'user'
      );
      nextVersions = [preBackup, ...existing].slice(0, 25);
    }

    const nextFiles: ProjectFile[] = currentFile
      ? active.files.map((f) => (f.path === filePath ? { ...targetFile } : f))
      : [...active.files, { ...targetFile }];

    const revertCheckpoint = makeVersion(
      nextFiles,
      `v${nextVersions.length + 1} · Reverted ${shortName}`,
      'user'
    );

    const updated: ProjectState = {
      ...active,
      files: nextFiles,
      versions: [revertCheckpoint, ...nextVersions].slice(0, 25),
      status: 'Live',
      escalated: false,
      updatedAt: new Date().toISOString(),
    };

    const nextProjects = projects.map((p) => (p.id === updated.id ? updated : p));
    stageProject(nextProjects, updated.id);
    set({ projects: nextProjects, pipelineError: null, problems: [] });
    get().appendTerminalLine(
      `\x1b[36m[versions]\x1b[0m Reverted ${filePath} to "${target.label}".`
    );
    get().appendOutputLine(`Reverted ${filePath} to "${target.label}".`);
    void get().syncProjects();
  },

  generateApp: async (prompt, stack, modelOverride, attachments, qualityMode = 'professional') => {
    const freeOnlyMode = get().freeOnlyMode;
    if (!freeOnlyMode && typeof window !== 'undefined' && !window.confirm(
      'This run may send project content to paid or price-unverified models and may incur charges across multiple agent requests. Continue?'
    )) return;
    const model = modelOverride || get().defaultModel;
    const projectId = `proj-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const cleanAttachments = attachments?.map(({ id, name, kind, mimeType, data }) => ({
      id,
      name,
      kind,
      mimeType,
      data,
    }));

    const localAssetMap: ProjectFiles = {};
    const localPublicUrls: string[] = [];
    for (const att of attachments ?? []) {
      const candidate = att as Attachment;
      if (candidate.kind === 'image' && candidate.saveAsAsset && candidate.assetBytes) {
        const safeName = sanitizeAssetFileName(candidate.name);
        localAssetMap[`public/assets/${safeName}`] = candidate.assetBytes;
        localPublicUrls.push(`/assets/${safeName}`);
      }
    }
    const localAssetFiles = toProjectFileArray(localAssetMap);
    const effectivePrompt =
      localPublicUrls.length > 0
        ? `${prompt}\n\nLocal static image assets pre-loaded in public/ (reference directly via ${localPublicUrls
            .map((u) => `<img src="${u}" />`)
            .join(', ')}).`
        : prompt;

    const draftProject: ProjectState = {
      id: projectId,
      name: 'Generating App...',
      description: prompt.slice(0, 120),
      prompt,
      stack,
      model,
      status: 'Building',
      createdAt: now,
      updatedAt: now,
      files: [...STARTER_TEMPLATES[0].files, ...localAssetFiles],
      logs: [],
      versions: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 },
      retryCount: 0,
    };

    const agentOverrides: Record<
      string,
      { systemPrompt?: string; model?: string; temperature?: number }
    > = {};
    for (const ag of get().agents) {
      agentOverrides[ag.id] = {
        systemPrompt: ag.systemPrompt,
        model: model === AUTO_MODEL_ID ? AUTO_MODEL_ID : model,
        temperature: ag.temperature,
      };
    }

    set((s) => ({
      projects: [draftProject, ...s.projects],
      activeProjectId: projectId,
      activeNav: 'session',
      isPipelineRunning: true,
      currentAgent: 'planner',
      pipelineError: null,
      problems: [],
      agentStatuses: { ...DEFAULT_AGENT_STATUSES, planner: 'running' },
    }));

    get().appendTerminalLine(
      `\x1b[36m[pipeline]\x1b[0m Starting LangGraph pipeline on model ${model}${
        cleanAttachments?.length ? ` (${cleanAttachments.length} attachment(s))` : ''
      }...`
    );
    get().appendOutputLine(`Started ${qualityMode} generation (${model}).`);

    activePipelineAbort?.abort();
    const abort = new AbortController();
    activePipelineAbort = abort;

    try {
      const completed = await studioApi.runGeneratePipeline(
        {
          projectId,
          prompt: effectivePrompt,
          stack,
          costConsent: !freeOnlyMode,
          model,
          qualityMode,
          attachments: cleanAttachments,
          projectAssets: localAssetFiles.filter(isGenerationAsset),
          agentOverrides,
        },
        (event) => {
          get().appendTerminalLine(
            `\x1b[35m[${event.agent}]\x1b[0m (${event.status}) ${event.message}`
          );
          get().appendOutputLine(`[${event.agent}] ${event.message}`);
          set((s) => ({
            currentAgent: event.status === 'running' ? event.agent : s.currentAgent,
            agentStatuses: { ...s.agentStatuses, [event.agent]: event.status },
            projects: s.projects.map((p) =>
              p.id === projectId
                ? { ...p, logs: [...p.logs, event], updatedAt: event.timestamp }
                : p
            ),
          }));
        },
        abort.signal
      );

      const currentDraft = get().projects.find((project) => project.id === projectId);
      if (!currentDraft) return;
      const initialFiles = new Map(draftProject.files.map((file) => [file.path, file.content]));
      const editedFiles = currentDraft.files.filter((file) =>
        initialFiles.get(file.path) !== file.content
      );
      const unbundledAssets = localAssetFiles.filter((file) =>
        !completed.files.some((saved) => saved.path === file.path && saved.content === file.content)
      );
      const needsSave = unbundledAssets.length > 0 || editedFiles.length > 0 || currentDraft.model !== model;
      let finalCompleted = completed;
      if (needsSave) {
        const mergedMap = new Map<string, ProjectFile>(completed.files.map((f) => [f.path, f]));
        for (const file of [...unbundledAssets, ...editedFiles]) {
          mergedMap.set(file.path, file);
        }
        const filesWithAssets = Array.from(mergedMap.values());
        const updatedVersions = (completed.versions ?? []).map((v, idx) =>
          idx === 0
            ? { ...v, filesCount: filesWithAssets.length, files: filesWithAssets.map((f) => ({ ...f })) }
            : v
        );
        finalCompleted = {
          ...completed,
          model: currentDraft.model,
          files: filesWithAssets,
          versions: updatedVersions,
        };
      }

      set((s) => {
        const nextProjects = s.projects.map((p) => (p.id === projectId ? finalCompleted : p));

        return {
          projects: nextProjects,
          isPipelineRunning: false,
          currentAgent: null,
          pipelineError: finalCompleted.escalated ? 'Build could not be repaired. Review the build errors.' : null,
        };
      });
      if (needsSave) {
        stageProject(get().projects, projectId, completed);
      } else {
        persistProjects(get().projects);
      }
      const fileCount = `${finalCompleted.files.length} files`;
      if (finalCompleted.status === 'Error') {
        const detail = `Generation saved with build errors: "${finalCompleted.name}" (${fileCount}).`;
        get().appendTerminalLine(`\x1b[31m[build error]\x1b[0m ${detail}`);
        get().appendOutputLine(detail);
      } else if (finalCompleted.quality?.verdict && finalCompleted.quality.verdict !== 'passed') {
        const detail = `Build passed. Review the functional and visual results in Tests for "${finalCompleted.name}".`;
        get().appendTerminalLine(`\x1b[33m[review]\x1b[0m ${detail}`);
        get().appendOutputLine(detail);
      } else {
        get().appendTerminalLine(
          `\x1b[32m[ready]\x1b[0m "${finalCompleted.name}" compiled cleanly (${fileCount}).`
        );
        get().appendOutputLine(`Generation complete: "${finalCompleted.name}" (${fileCount}).`);
      }
    } catch (err) {
      const aborted = abort.signal.aborted;
      const msg = aborted
        ? 'Generation stopped by user.'
        : err instanceof Error
          ? err.message
          : 'Generation failed';
      get().appendTerminalLine(`\x1b[${aborted ? '33' : '31'}m[${aborted ? 'stopped' : 'error'}]\x1b[0m ${msg}`);
      get().appendOutputLine(aborted ? msg : `Pipeline error: ${msg}`);
      set((s) => ({
        isPipelineRunning: false,
        currentAgent: null,
        pipelineError: aborted ? null : msg,
        projects: s.projects.map((p) =>
          p.id === projectId ? { ...p, status: aborted ? 'Ready' : 'Error' } : p
        ),
      }));
    } finally {
      if (activePipelineAbort === abort) activePipelineAbort = null;
    }
  },

  refineActiveApp: async (refinementPrompt, attachments) => {
    const freeOnlyMode = get().freeOnlyMode;
    if (!freeOnlyMode && typeof window !== 'undefined' && !window.confirm(
      'This refinement may use paid or price-unverified models and may incur charges. Continue?'
    )) return;
    const { projects, activeProjectId, isPipelineRunning } = get();
    if (isPipelineRunning || !activeProjectId) return;
    const active = projects.find((p) => p.id === activeProjectId);
    if (!active) return;

    const cleanAttachments = attachments?.map(({ id, name, kind, mimeType, data }) => ({
      id,
      name,
      kind,
      mimeType,
      data,
    }));

    set({
      isPipelineRunning: true,
      currentAgent: 'planner',
      pipelineError: null,
      problems: [],
      agentStatuses: { ...get().agentStatuses, planner: 'running' },
    });

    get().appendTerminalLine(`\x1b[36m[refine]\x1b[0m "${refinementPrompt}"`);
    get().appendOutputLine(`Refinement requested: "${refinementPrompt}"`);

    activePipelineAbort?.abort();
    const abort = new AbortController();
    activePipelineAbort = abort;

    const localAssetMap: ProjectFiles = {};
    const localPublicUrls: string[] = [];
    for (const att of attachments ?? []) {
      const candidate = att as Attachment;
      if (candidate.kind === 'image' && candidate.saveAsAsset && candidate.assetBytes) {
        const safeName = sanitizeAssetFileName(candidate.name);
        localAssetMap[`public/assets/${safeName}`] = candidate.assetBytes;
        localPublicUrls.push(`/assets/${safeName}`);
      }
    }
    const localAssetFiles = toProjectFileArray(localAssetMap);
    const effectiveRefinePrompt =
      localPublicUrls.length > 0
        ? `${refinementPrompt}\n\nLocal static image assets pre-loaded in public/ (reference directly via ${localPublicUrls
            .map((u) => `<img src="${u}" />`)
            .join(', ')}).`
        : refinementPrompt;

    const isBinaryFile = (f: ProjectFile) =>
      f.language === 'binary' || f.content.startsWith('data:');
    const textFiles = active.files.filter((f) => !isBinaryFile(f));
    const localBinaryFiles = active.files.filter(isBinaryFile);

    try {
      const result = await studioApi.runRefinePipeline(
        {
          projectId: active.id,
          refinementPrompt: effectiveRefinePrompt,
          costConsent: !freeOnlyMode,
          model: active.model,
          qualityMode: active.quality?.mode,
          currentFiles: textFiles,
          prd: active.prd,
          attachments: cleanAttachments,
        },
        (event: AgentEvent) => {
          get().appendTerminalLine(
            `\x1b[35m[${event.agent}]\x1b[0m (${event.status}) ${event.message}`
          );
          get().appendOutputLine(`[${event.agent}] ${event.message}`);
          set((s) => ({
            currentAgent: event.status === 'running' ? event.agent : s.currentAgent,
            agentStatuses: { ...s.agentStatuses, [event.agent]: event.status },
            projects: s.projects.map((p) =>
              p.id === active.id ? { ...p, logs: [...p.logs, event] } : p
            ),
          }));
        },
        abort.signal
      );

      const mergedFilesMap = new Map<string, ProjectFile>(
        localBinaryFiles.map((f) => [f.path, f])
      );
      for (const f of result.files) {
        mergedFilesMap.set(f.path, f);
      }
      for (const asset of localAssetFiles) {
        mergedFilesMap.set(asset.path, asset);
      }
      const mergedFiles = Array.from(mergedFilesMap.values());

      const existingVersions = active.versions ?? [];
      const snap = makeVersion(
        mergedFiles,
        `v${existingVersions.length + 1} · Refinement`,
        'coder'
      );
      const updated: ProjectState = {
        ...active,
        files: mergedFiles,
        prd: result.prd ?? active.prd,
        logs: [...active.logs, ...result.logs],
        versions: [snap, ...existingVersions].slice(0, 25),
        usage: combineProjectUsage(active.usage, result.usage),
        status: result.escalated ? 'Error' : 'Live',
        escalated: result.escalated,
        updatedAt: new Date().toISOString(),
      };

      const nextProjects = get().projects.map((p) => (p.id === active.id ? updated : p));
      stageProject(nextProjects, active.id);
      set({ projects: nextProjects, isPipelineRunning: false, currentAgent: null });
      await get().syncProjects();
    } catch (err) {
      const aborted = abort.signal.aborted;
      const msg = aborted
        ? 'Refinement stopped by user.'
        : err instanceof Error
          ? err.message
          : 'Refinement failed';
      get().appendTerminalLine(`\x1b[${aborted ? '33' : '31'}m[${aborted ? 'stopped' : 'error'}]\x1b[0m ${msg}`);
      set({ isPipelineRunning: false, currentAgent: null, pipelineError: aborted ? null : msg });
    } finally {
      if (activePipelineAbort === abort) activePipelineAbort = null;
    }
  },

  triggerPatcher: async (errorMessage, stackTrace, options) => {
    const freeOnlyMode = get().freeOnlyMode;
    if (!freeOnlyMode && typeof window !== 'undefined' && !window.confirm(
      'This repair may use paid or price-unverified models and may incur charges. Continue?'
    )) return false;
    const { projects, activeProjectId, isPipelineRunning } = get();
    if (isPipelineRunning || !activeProjectId || patchingLock) return false;
    if (options?.autoHeal && Date.now() < patchCooldownUntil) return false;
    const active = projects.find((p) => p.id === activeProjectId);
    if (!active) return false;

    if (active.retryCount >= 3) {
      const escMsg = 'Patcher retry cap (3/3) reached. Manual intervention required.';
      get().appendTerminalLine(`\x1b[31m[patcher]\x1b[0m ${escMsg}`);
      get().appendOutputLine(escMsg);
      set((s) => ({
        pipelineError: escMsg,
        currentAgent: null,
        projects: s.projects.map((p) =>
          p.id === active.id ? { ...p, status: 'Error', escalated: true } : p
        ),
      }));
      return false;
    }

    patchingLock = true;
    set((s) => ({
      isPipelineRunning: true,
      currentAgent: 'patcher',
      pipelineError: null,
      agentStatuses: { ...s.agentStatuses, patcher: 'running' },
    }));

    get().appendTerminalLine(`\x1b[33m[patcher]\x1b[0m Self-healing loop engaged: ${errorMessage}`);
    get().appendOutputLine(`Patcher invoked: ${errorMessage}`);

    activePipelineAbort?.abort();
    const abort = new AbortController();
    activePipelineAbort = abort;

    const isBinaryFile = (f: ProjectFile) =>
      f.language === 'binary' || f.content.startsWith('data:');
    const textFiles = active.files.filter((f) => !isBinaryFile(f));
    const localBinaryFiles = active.files.filter(isBinaryFile);

    try {
      const result = await studioApi.runPatchPipeline(
        {
          projectId: active.id,
          errorMessage,
          stackTrace,
          costConsent: !freeOnlyMode,
          files: textFiles,
          retryCount: active.retryCount,
          model: active.model,
          qualityMode: active.quality?.mode,
        },
        (event) => {
          get().appendTerminalLine(
            `\x1b[33m[${event.agent}]\x1b[0m (${event.status}) ${event.message}`
          );
          get().appendOutputLine(`[patcher] ${event.message}`);
          set((s) => ({
            agentStatuses: { ...s.agentStatuses, [event.agent]: event.status },
            projects: s.projects.map((p) =>
              p.id === active.id ? { ...p, logs: [...p.logs, event] } : p
            ),
          }));
        },
        abort.signal
      );

      const mergedFilesMap = new Map<string, ProjectFile>(
        localBinaryFiles.map((f) => [f.path, f])
      );
      for (const f of result.updatedFiles) {
        mergedFilesMap.set(f.path, f);
      }
      const mergedUpdatedFiles = Array.from(mergedFilesMap.values());

      const existingVersions = active.versions ?? [];
      const snap = makeVersion(
        mergedUpdatedFiles,
        `v${existingVersions.length + 1} · Patcher Fix #${result.retryCount}`,
        'patcher'
      );
      const updated: ProjectState = {
        ...active,
        files: mergedUpdatedFiles,
        logs: [...active.logs, ...result.logs],
        versions: [snap, ...existingVersions].slice(0, 25),
        usage: combineProjectUsage(active.usage, result.usage),
        retryCount: result.retryCount,
        escalated: result.escalated,
        status: result.escalated ? 'Error' : 'Live',
        updatedAt: new Date().toISOString(),
      };

      const nextProjects = get().projects.map((p) => (p.id === active.id ? updated : p));
      stageProject(nextProjects, active.id);
      set({
        projects: nextProjects,
        isPipelineRunning: false,
        currentAgent: null,
        problems: result.escalated ? get().problems : [],
        pipelineError: result.escalated
          ? 'Patcher exhausted 3 automated repair attempts. Please review the Code tab.'
          : null,
      });

      await get().syncProjects();
      return !result.escalated;
    } catch (err) {
      const aborted = abort.signal.aborted;
      const msg = aborted
        ? 'Patcher stopped by user.'
        : err instanceof Error
          ? err.message
          : 'Patcher failed';
      get().appendTerminalLine(`\x1b[${aborted ? '33' : '31'}m[patcher-${aborted ? 'stopped' : 'error'}]\x1b[0m ${msg}`);
      set({
        isPipelineRunning: false,
        currentAgent: null,
        pipelineError: aborted ? null : msg,
        agentStatuses: { ...get().agentStatuses, patcher: aborted ? 'idle' : 'error' },
      });
      return false;
    } finally {
      if (activePipelineAbort === abort) activePipelineAbort = null;
      // Cool-down so one error burst does not trigger multiple rapid patches.
      patchCooldownUntil = Date.now() + 4000;
      patchingLock = false;
    }
  },

  stopPipeline: () => {
    if (activePipelineAbort) {
      activePipelineAbort.abort();
      activePipelineAbort = null;
    }
  },

  updateAgentConfig: async (id, updates) => {
    const nextAgents = get().agents.map((a) => (a.id === id ? { ...a, ...updates } : a));
    saveToLocalStorage(LS_AGENTS_KEY, nextAgents);
    set({ agents: nextAgents });
    try {
      await studioApi.updateAgent(id, updates);
    } catch {
      // local fallback preserved
    }
  },

  resetAgentConfigs: async () => {
    try {
      const agents = await studioApi.resetAgents();
      saveToLocalStorage(LS_AGENTS_KEY, agents);
      set({ agents });
    } catch {
      // ignore
    }
  },
}));
