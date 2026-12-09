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
import { studioApi } from '../services/api';
import type { ProjectFiles } from '../services/webcontainer';

const LS_PROJECTS_KEY = 'agentic-studio:projects';
const LS_AGENTS_KEY = 'agentic-studio:agents';
const LS_THEME_KEY = 'agentic-studio:theme';
const LS_MODEL_KEY = 'agentic-studio:default-model';
const DEFAULT_MODEL = AUTO_MODEL_ID;
const PREVIOUS_DEFAULT_MODELS = new Set([
  'nvidia:stepfun-ai/step-5-preview',
  'nvidia:nvidia/nemotron-3-ultra-550b-a55b',
  'nvidia:nvidia/nemotron-3.5-bolt-e4b',
]);

function getPreferredModel(): string {
  if (typeof localStorage === 'undefined') return DEFAULT_MODEL;
  const stored = localStorage.getItem(LS_MODEL_KEY);
  if (!stored || PREVIOUS_DEFAULT_MODELS.has(stored)) {
    localStorage.setItem(LS_MODEL_KEY, DEFAULT_MODEL);
    return DEFAULT_MODEL;
  }
  return stored;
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
    label: 'NVIDIA NIM Step 5 Preview (Default)',
  },
  {
    id: 'nvidia:nvidia/nemotron-3.5-bolt-e4b',
    label: 'NVIDIA Nemotron 3.5 Bolt E4B (Fast)',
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

const DEFAULT_AGENT_STATUSES: Record<AgentId, AgentStatus> = {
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
  defaultModel?: string,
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
  if (defaultModel && !merged.has(defaultModel)) {
    merged.set(defaultModel, `Server default · ${defaultModel}`);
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
  providers: string[] | undefined,
  availableModels: Array<{ id: string; label: string }>
): string {
  if (preferredModel === AUTO_MODEL_ID) return AUTO_MODEL_ID;
  if (!providers?.length || providers.includes(getModelProvider(preferredModel))) {
    return preferredModel;
  }
  return (
    availableModels.find((model) => providers.includes(getModelProvider(model.id)))?.id ??
    preferredModel
  );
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

function saveToLocalStorage<T>(key: string, val: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore storage quota errors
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
  availableModels: Array<{ id: string; label: string }>;
  capabilities: ServerCapabilities | null;

  projects: ProjectState[];
  activeProjectId: string | null;
  agents: AgentConfig[];
  agentStatuses: Record<AgentId, AgentStatus>;
  currentAgent: AgentId | null;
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
  setTerminalVisible: (visible: boolean) => void;
  appendTerminalLine: (line: string) => void;
  appendOutputLine: (line: string) => void;
  clearTerminal: () => void;
  addProblem: (problem: Omit<StudioProblem, 'id' | 'timestamp'>) => void;
  clearProblems: () => void;
  dismissCompatModal: () => void;
  setRuntimeMode: (mode: 'sandbox' | 'webcontainer') => void;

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
    attachments?: Array<Attachment | AttachmentPayload>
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

export const useStudioStore = create<StudioStore>((set, get) => ({
  activeNav: 'home',
  sidebarCollapsed: false,
  theme: (typeof localStorage !== 'undefined' && localStorage.getItem(LS_THEME_KEY) === 'light'
    ? 'light'
    : 'dark') as 'dark' | 'light',
  defaultModel: getPreferredModel(),
  availableModels: AVAILABLE_MODELS,
  capabilities: null,

  projects: loadFromLocalStorage<ProjectState[]>(LS_PROJECTS_KEY, []),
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

  setActiveNav: (nav) => set({ activeNav: nav }),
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

  hydrate: async () => {
    const theme = get().theme;
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }

    try {
      const [caps, projects, agents, providerModels] = await Promise.all([
        studioApi.getCapabilities(),
        studioApi.listProjects(),
        studioApi.listAgents(),
        studioApi.listModels().catch(() => ({})),
      ]);

      const normalized = projects.map((p) => ({
        ...p,
        versions:
          p.versions && p.versions.length > 0
            ? p.versions
            : [makeVersion(p.files, 'v1 · Initial Snapshot', 'coder')],
        usage: p.usage ?? {
          inputTokens: 1850,
          outputTokens: 2420,
          totalTokens: 4270,
          estimatedCostUsd: 0.0144,
        },
      }));

      saveToLocalStorage(LS_PROJECTS_KEY, normalized);
      saveToLocalStorage(LS_AGENTS_KEY, agents);

      const preferredModel = getPreferredModel();
      const availableModels = mergeProviderModels(
        providerModels,
        caps.defaultModel,
        caps.providers
      );

      set((s) => ({
        capabilities: caps,
        availableModels,
        projects: normalized,
        agents,
        defaultModel: resolveDefaultModel(preferredModel, caps.providers, availableModels),
        activeProjectId: s.activeProjectId ?? normalized[0]?.id ?? null,
      }));
    } catch {
      const cachedProjects = loadFromLocalStorage<ProjectState[]>(LS_PROJECTS_KEY, []);
      if (cachedProjects.length > 0 && !get().activeProjectId) {
        set({ activeProjectId: cachedProjects[0].id });
      }
    }
  },

  openProject: (projectId) => {
    const project = get().projects.find((p) => p.id === projectId);
    if (!project) return;
    const statuses: Record<AgentId, AgentStatus> = { ...DEFAULT_AGENT_STATUSES };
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
    saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
    set((s) => ({
      projects: nextProjects,
      activeProjectId:
        s.activeProjectId === projectId ? (nextProjects[0]?.id ?? null) : s.activeProjectId,
    }));
    try {
      await studioApi.deleteProject(projectId);
    } catch {
      // offline tolerance
    }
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
    saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
    set({ projects: nextProjects });

    try {
      await studioApi.saveProject(updated);
      get().appendTerminalLine(`\x1b[32m[saved]\x1b[0m Persisted "${updated.name}" (${nextVer.label}).`);
      get().appendOutputLine(`Saved project "${updated.name}" snapshot (${nextVer.label}).`);
    } catch {
      get().appendTerminalLine(`\x1b[33m[offline]\x1b[0m Saved "${updated.name}" to localStorage fallback.`);
    }
  },

  createProjectFromTemplate: async (template) => {
    const now = new Date().toISOString();
    const id = `proj-${Date.now().toString(36)}`;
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
    saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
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

    try {
      await studioApi.saveProject(newProject);
    } catch {
      // offline fallback already persisted
    }
  },

  importProjectFromFiles: async (files, projectName, sourceLabel = 'Local Archive') => {
    const now = new Date().toISOString();
    const id = `proj-${Date.now().toString(36)}`;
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
    saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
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

    try {
      await studioApi.saveProject(newProject);
    } catch {
      // offline fallback already persisted
    }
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
    saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
    set({
      projects: nextProjects,
      problems: [],
    });
    get().appendTerminalLine(
      `\x1b[36m[pull]\x1b[0m Replaced workspace files (${nextFiles.length} files) from ${sourceLabel}.`
    );
    get().appendOutputLine(`Pulled ${nextFiles.length} files from ${sourceLabel}.`);

    try {
      await studioApi.saveProject(updatedProject);
    } catch {
      // offline fallback already persisted
    }
  },

  addProjectAssets: async (fileList) => {
    const { projects, activeProjectId } = get();
    if (!activeProjectId) return [];
    const assetMap = await filesFromAssetUploads(fileList, 'public/assets');
    const addedAssets = toProjectFileArray(assetMap);
    if (addedAssets.length === 0) return [];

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
    saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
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

    await studioApi.saveProject(updatedProject).catch(() => {});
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
    saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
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
        saveToLocalStorage(LS_PROJECTS_KEY, updatedProjects);
        set({ projects: updatedProjects });
      }, 1200);
      fileEditSnapshotTimers.set(timerKey, timer);
    }
  },

  setActiveProjectModel: (model) => {
    const { projects, activeProjectId } = get();
    if (!activeProjectId) return;
    const nextProjects = projects.map((p) =>
      p.id === activeProjectId ? { ...p, model } : p
    );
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
    saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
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
    saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
    set({ projects: nextProjects, pipelineError: null, problems: [] });
    get().appendTerminalLine(`\x1b[36m[versions]\x1b[0m Restored snapshot "${target.label}".`);
    get().appendOutputLine(`Restored snapshot "${target.label}" (${target.filesCount} files).`);
    studioApi.saveProject(updated).catch(() => {});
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
    saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
    set({ projects: nextProjects, pipelineError: null, problems: [] });
    get().appendTerminalLine(
      `\x1b[36m[versions]\x1b[0m Reverted ${filePath} to "${target.label}".`
    );
    get().appendOutputLine(`Reverted ${filePath} to "${target.label}".`);
    studioApi.saveProject(updated).catch(() => {});
  },

  generateApp: async (prompt, stack, modelOverride, attachments) => {
    const model = modelOverride || get().defaultModel;
    const projectId = `proj-${Date.now().toString(36)}`;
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
    get().appendOutputLine(`Started multi-agent generation pipeline (${model}).`);

    activePipelineAbort?.abort();
    const abort = new AbortController();
    activePipelineAbort = abort;

    try {
      const completed = await studioApi.runGeneratePipeline(
        {
          projectId,
          prompt: effectivePrompt,
          stack,
          model,
          attachments: cleanAttachments,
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

      let finalCompleted = completed;
      if (localAssetFiles.length > 0) {
        const mergedMap = new Map<string, ProjectFile>(completed.files.map((f) => [f.path, f]));
        for (const asset of localAssetFiles) {
          mergedMap.set(asset.path, asset);
        }
        const filesWithAssets = Array.from(mergedMap.values());
        const updatedVersions = (completed.versions ?? []).map((v, idx) =>
          idx === 0
            ? { ...v, filesCount: filesWithAssets.length, files: filesWithAssets.map((f) => ({ ...f })) }
            : v
        );
        finalCompleted = {
          ...completed,
          files: filesWithAssets,
          versions: updatedVersions,
        };
        await studioApi.saveProject(finalCompleted).catch(() => {});
      }

      set((s) => {
        const nextProjects = s.projects.map((p) => (p.id === projectId ? finalCompleted : p));
        saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
        return {
          projects: nextProjects,
          isPipelineRunning: false,
          currentAgent: null,
          pipelineError: finalCompleted.escalated ? 'Patcher escalated after 3 attempts.' : null,
        };
      });
      get().appendTerminalLine(
        `\x1b[32m[ready]\x1b[0m "${finalCompleted.name}" compiled cleanly (${finalCompleted.files.length} files).`
      );
      get().appendOutputLine(`Generation complete: "${finalCompleted.name}" (${finalCompleted.files.length} files).`);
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
          model: active.model,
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
      const prevUsage = active.usage ?? {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      };
      const addIn = Math.round(refinementPrompt.length * 1.4 + 1200);
      const addOut = Math.round(result.files.reduce((sum, f) => sum + f.content.length / 4, 0));
      const nextIn = prevUsage.inputTokens + addIn;
      const nextOut = prevUsage.outputTokens + addOut;

      const updated: ProjectState = {
        ...active,
        files: mergedFiles,
        prd: result.prd ?? active.prd,
        logs: [...active.logs, ...result.logs],
        versions: [snap, ...existingVersions].slice(0, 25),
        usage: {
          inputTokens: nextIn,
          outputTokens: nextOut,
          totalTokens: nextIn + nextOut,
          estimatedCostUsd: Number((nextIn * 0.00000125 + nextOut * 0.000005).toFixed(4)),
        },
        status: result.escalated ? 'Error' : 'Live',
        escalated: result.escalated,
        updatedAt: new Date().toISOString(),
      };

      const nextProjects = get().projects.map((p) => (p.id === active.id ? updated : p));
      saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
      set({ projects: nextProjects, isPipelineRunning: false, currentAgent: null });
      await studioApi.saveProject(updated).catch(() => {});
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
          files: textFiles,
          retryCount: active.retryCount,
          model: active.model,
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
      const prevUsage = active.usage ?? {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      };
      const addIn = 1400;
      const addOut = 650;
      const nextIn = prevUsage.inputTokens + addIn;
      const nextOut = prevUsage.outputTokens + addOut;

      const updated: ProjectState = {
        ...active,
        files: mergedUpdatedFiles,
        logs: [...active.logs, ...result.logs],
        versions: [snap, ...existingVersions].slice(0, 25),
        usage: {
          inputTokens: nextIn,
          outputTokens: nextOut,
          totalTokens: nextIn + nextOut,
          estimatedCostUsd: Number((nextIn * 0.00000125 + nextOut * 0.000005).toFixed(4)),
        },
        retryCount: result.retryCount,
        escalated: result.escalated,
        status: result.escalated ? 'Error' : 'Live',
        updatedAt: new Date().toISOString(),
      };

      const nextProjects = get().projects.map((p) => (p.id === active.id ? updated : p));
      saveToLocalStorage(LS_PROJECTS_KEY, nextProjects);
      set({
        projects: nextProjects,
        isPipelineRunning: false,
        currentAgent: null,
        problems: result.escalated ? get().problems : [],
        pipelineError: result.escalated
          ? 'Patcher exhausted 3 automated repair attempts. Please review the Code tab.'
          : null,
      });

      await studioApi.saveProject(updated).catch(() => {});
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
