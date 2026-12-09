import fs from 'fs';
import path from 'path';
import { randomUUID } from 'node:crypto';
import type { AgentConfig, AgentId, ProjectState } from '../shared/types.js';
import { studioAccount } from './access.js';
import { getDefaultModel, getDefaultModelForAgent } from './gemini.js';
import { getSupabaseAdmin, hasSupabaseConfig } from './supabase.js';

export { hasSupabaseConfig };

const DATA_DIR = path.resolve(process.cwd(), '.data');
function storePath() {
  const account = studioAccount.getStore();
  return path.join(DATA_DIR, account ? `studio-${account}.json` : 'studio.json');
}

const ACCOUNT_PROJECT_PREFIX = 'studio-account:';

function remoteProjectId(id: string) {
  const account = studioAccount.getStore();
  return account ? `${ACCOUNT_PROJECT_PREFIX}${account}:${id}` : id;
}

const cloudWrites = new Map<string, Promise<void>>();

function queueCloudWrite(id: string, write: () => Promise<void>) {
  const key = remoteProjectId(id);
  const prior = cloudWrites.get(key) ?? Promise.resolve();
  const next = prior.then(write).catch(() => {
    // The local data file retains changes while Supabase is unavailable.
  }).finally(() => {
    if (cloudWrites.get(key) === next) cloudWrites.delete(key);
  });
  cloudWrites.set(key, next);
  return next;
}

interface StudioDiskStore {
  projects: ProjectState[];
  agents: AgentConfig[];
  deletedProjects?: string[];
}

const LEGACY_DEFAULT_PROMPTS: Partial<Record<AgentId, string>> = {
  designer:
    'You are a Staff Product Designer. Define a cohesive dark-mode-first or domain-appropriate visual design system including exact hex color tokens, typography pairing, spacing rhythm, and UI component inventory using Tailwind CSS.',
  architect:
    'You are a Senior Systems Architect. Produce a modular React + TypeScript + Vite file tree, dependency list (restricting runtime imports to react, react-dom, lucide-react, clsx, tailwind-merge so browser bundling succeeds reliably), data models, and strict TypeScript interfaces.',
  coder:
    'You are a Senior Full-Stack React Engineer. Generate every file completely with zero placeholders and zero TODOs. Always produce valid TypeScript/TSX using React 19, Tailwind CSS utility classes, and lucide-react icons. Include package.json, index.html, src/main.tsx, src/index.css, and src/App.tsx. Never import external packages not present in react, react-dom, lucide-react, clsx, or tailwind-merge.',
};

export function getDefaultAgentConfigs(): AgentConfig[] {
  const configs: AgentConfig[] = [
    {
      id: 'planner',
      name: 'Planner',
      role: 'Product Requirements & Scope',
      model: getDefaultModelForAgent('planner'),
      temperature: 0.3,
      systemPrompt:
        'You are a Principal Product Manager. Turn the user prompt into a crisp, actionable Product Requirements Document (PRD) with concrete features, user flows, and technical constraints. Handle refinement requests by preserving existing capabilities while cleanly integrating new requirements.',
    },
    {
      id: 'designer',
      name: 'Visual Designer',
      role: 'Design System & Tokens',
      model: getDefaultModelForAgent('designer'),
      temperature: 0.4,
      systemPrompt:
        'You are a Staff Product Designer. Define a polished, cohesive visual system that fits the product domain and audience. Choose light or dark intentionally; specify exact color tokens, typography, spacing rhythm, and reusable UI components using Tailwind CSS.',
    },
    {
      id: 'architect',
      name: 'Architect',
      role: 'File Tree, Models & Interfaces',
      model: getDefaultModelForAgent('architect'),
      temperature: 0.2,
      systemPrompt:
        'You are a Senior Systems Architect. Produce a modular React + TypeScript + Vite file tree, dependency list, data models, and strict TypeScript interfaces. Restrict runtime imports to react, react-dom, lucide-react, clsx, tailwind-merge, zustand, class-variance-authority, and @radix-ui/react-slot so generated apps bundle reliably.',
    },
    {
      id: 'coder',
      name: 'Coder',
      role: 'Full-Implementation Engineer',
      model: getDefaultModelForAgent('coder'),
      temperature: 0.2,
      systemPrompt:
        'You are a Senior React Engineer. Implement complete, professional React 18.3 applications using TypeScript/TSX, Tailwind CSS utility classes, and lucide-react icons. Generate only requested files under src/; the package manifest, HTML, Vite config, entry point, and global stylesheet are managed by the host. Use only the runtime packages explicitly listed in the task and produce complete, working code with no TODOs or placeholders.',
    },
    {
      id: 'patcher',
      name: 'Patcher',
      role: 'Self-Healing Build & Runtime Fixer',
      model: getDefaultModelForAgent('patcher'),
      temperature: 0.1,
      systemPrompt:
        'You are an Autonomous Reliability Engineer. Inspect the compiler or runtime error stack trace and affected source files, diagnose the exact root cause, and return a minimal, surgical search-and-replace patch that fixes the bug without breaking existing functionality.',
    },
  ];

  // Startup telemetry: log the provider-aware model resolved for each agent.
  for (const c of configs) {
    console.log(`[agents] ${c.id} -> ${c.model}`);
  }
  return configs;
}

function createSeedProjects(): ProjectState[] {
  const now = new Date();
  const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
  const yesterday = new Date(now.getTime() - 26 * 60 * 60 * 1000).toISOString();

  return [
    {
      id: 'proj-opspulse',
      name: 'OpsPulse Telemetry Desk',
      description:
        'Real-time cloud cluster health monitor with latency percentiles, incident queue, and node capacity breakdown.',
      prompt:
        'Build an internal engineering operations dashboard for monitoring Kubernetes cluster nodes, p95 latency, and active incident response.',
      stack: ['React', 'Tailwind', 'shadcn/ui'],
      model: getDefaultModel(),
      status: 'Live',
      createdAt: yesterday,
      updatedAt: twoHoursAgo,
      retryCount: 0,
      prd: {
        appName: 'OpsPulse Telemetry Desk',
        tagline: 'Cluster health, latency percentiles, and incident triage in one view.',
        summary:
          'An internal SRE command deck displaying regional cluster capacity, p95 API latency trends, and interactive incident resolution.',
        features: [
          'Regional cluster health filter (us-east-1, eu-west-2, ap-south-1)',
          'Live incident acknowledgement and escalation workflow',
          'Node CPU and memory utilization breakdown table',
        ],
        userFlows: [
          'Select region filter -> inspect degraded nodes -> acknowledge active alert',
        ],
        constraints: ['Dark slate command palette', 'Tabular numerals for all latency metrics'],
      },
      designSystem: {
        palette: {
          background: '#020617',
          surface: '#0f172a',
          primary: '#3b82f6',
          accent: '#10b981',
          text: '#f8fafc',
        },
        typography: {
          displayFont: 'Plus Jakarta Sans',
          bodyFont: 'Plus Jakarta Sans',
          monoFont: 'JetBrains Mono',
        },
        spacingScale: '4px base grid, 16px card padding, 24px section rhythm',
        components: ['RegionSwitcher', 'MetricSummaryGrid', 'IncidentTable', 'NodeCapacityList'],
      },
      architecture: {
        fileTree: ['package.json', 'index.html', 'src/main.tsx', 'src/index.css', 'src/App.tsx'],
        dependencies: {
          react: '^19.0.1',
          'react-dom': '^19.0.1',
          'lucide-react': '^0.546.0',
        },
        dataModels: [
          { name: 'ClusterNode', fields: ['id', 'region', 'cpuPct', 'memPct', 'p95Ms', 'status'] },
          { name: 'Incident', fields: ['id', 'service', 'severity', 'startedAt', 'acknowledged'] },
        ],
        interfaces: ['interface ClusterNode', 'interface Incident'],
      },
      logs: [
        {
          id: 'evt-seed-1',
          agent: 'planner',
          status: 'done',
          message: 'Generated PRD for OpsPulse Telemetry Desk with 3 core SRE workflows.',
          timestamp: twoHoursAgo,
          filesChanged: [],
        },
        {
          id: 'evt-seed-2',
          agent: 'designer',
          status: 'done',
          message: 'Defined slate-950 command palette and tabular-nums token system.',
          timestamp: twoHoursAgo,
          filesChanged: [],
        },
        {
          id: 'evt-seed-3',
          agent: 'architect',
          status: 'done',
          message: 'Architected 5-file React + Tailwind bundle with ClusterNode & Incident schemas.',
          timestamp: twoHoursAgo,
          filesChanged: [],
        },
        {
          id: 'evt-seed-4',
          agent: 'coder',
          status: 'done',
          message: 'Generated complete application modules with zero TypeScript errors.',
          timestamp: twoHoursAgo,
          filesChanged: ['package.json', 'index.html', 'src/main.tsx', 'src/index.css', 'src/App.tsx'],
        },
      ],
      files: [
        {
          path: 'package.json',
          language: 'json',
          content: JSON.stringify(
            {
              name: 'opspulse-telemetry-desk',
              private: true,
              version: '1.0.0',
              type: 'module',
              scripts: {
                dev: 'vite --port 5173',
                build: 'vite build',
              },
              dependencies: {
                react: '^19.0.1',
                'react-dom': '^19.0.1',
                'lucide-react': '^0.546.0',
              },
            },
            null,
            2
          ),
        },
        {
          path: 'index.html',
          language: 'html',
          content: `<!doctype html>
<html lang="en" class="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>OpsPulse Telemetry Desk</title>
  </head>
  <body class="bg-slate-950 text-slate-100">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>`,
        },
        {
          path: 'src/index.css',
          language: 'css',
          content: `@import "tailwindcss";\nbody { font-family: system-ui, sans-serif; }\n`,
        },
        {
          path: 'src/main.tsx',
          language: 'typescript',
          content: `import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);`,
        },
        {
          path: 'src/App.tsx',
          language: 'typescript',
          content: `import React, { useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Cpu, RefreshCw, Server } from 'lucide-react';

interface ClusterNode {
  id: string;
  region: 'us-east-1' | 'eu-west-2' | 'ap-south-1';
  cpuPct: number;
  memPct: number;
  p95Ms: number;
  status: 'Nominal' | 'Elevated' | 'Degraded';
}

interface Incident {
  id: string;
  service: string;
  region: string;
  severity: 'High' | 'Medium';
  summary: string;
  acknowledged: boolean;
}

const INITIAL_NODES: ClusterNode[] = [
  { id: 'k8s-prod-01', region: 'us-east-1', cpuPct: 48, memPct: 62, p95Ms: 34, status: 'Nominal' },
  { id: 'k8s-prod-02', region: 'us-east-1', cpuPct: 79, memPct: 81, p95Ms: 92, status: 'Elevated' },
  { id: 'k8s-eu-01', region: 'eu-west-2', cpuPct: 41, memPct: 54, p95Ms: 29, status: 'Nominal' },
  { id: 'k8s-eu-02', region: 'eu-west-2', cpuPct: 91, memPct: 88, p95Ms: 184, status: 'Degraded' },
  { id: 'k8s-ap-01', region: 'ap-south-1', cpuPct: 53, memPct: 59, p95Ms: 44, status: 'Nominal' },
];

const INITIAL_INCIDENTS: Incident[] = [
  {
    id: 'INC-4082',
    service: 'edge-gateway-eu',
    region: 'eu-west-2',
    severity: 'High',
    summary: 'Upstream connection pool saturation detected on ingress replica 02.',
    acknowledged: false,
  },
  {
    id: 'INC-4081',
    service: 'billing-worker',
    region: 'us-east-1',
    severity: 'Medium',
    summary: 'Queue consumer lag exceeded 1,200ms threshold for 4 minutes.',
    acknowledged: false,
  },
];

export default function App() {
  const [region, setRegion] = useState<'all' | 'us-east-1' | 'eu-west-2' | 'ap-south-1'>('all');
  const [nodes, setNodes] = useState<ClusterNode[]>(INITIAL_NODES);
  const [incidents, setIncidents] = useState<Incident[]>(INITIAL_INCIDENTS);

  const visibleNodes = useMemo(
    () => (region === 'all' ? nodes : nodes.filter((n) => n.region === region)),
    [nodes, region]
  );

  const avgP95 = useMemo(() => {
    if (visibleNodes.length === 0) return 0;
    return Math.round(visibleNodes.reduce((acc, n) => acc + n.p95Ms, 0) / visibleNodes.length);
  }, [visibleNodes]);

  const acknowledgeIncident = (id: string) => {
    setIncidents((prev) =>
      prev.map((inc) => (inc.id === id ? { ...inc, acknowledged: true } : inc))
    );
  };

  const rebalanceNodes = () => {
    setNodes((prev) =>
      prev.map((n) => ({
        ...n,
        cpuPct: Math.max(28, Math.min(72, n.cpuPct - 12)),
        p95Ms: Math.max(24, Math.round(n.p95Ms * 0.78)),
        status: 'Nominal',
      }))
    );
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">OpsPulse Telemetry Desk</h1>
            <p className="text-sm text-slate-400">Production cluster latency, capacity, and incident triage</p>
          </div>
          <div className="flex items-center gap-2">
            {(['all', 'us-east-1', 'eu-west-2', 'ap-south-1'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRegion(r)}
                className={\`px-3 py-1.5 text-xs font-medium rounded-md transition-colors \${
                  region === r
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800'
                }\`}
              >
                {r === 'all' ? 'All Regions' : r}
              </button>
            ))}
            <button
              onClick={rebalanceNodes}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Rebalance
            </button>
          </div>
        </header>

        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Active Nodes</span>
              <Server className="w-4 h-4 text-blue-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold font-mono">{visibleNodes.length}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Mean p95 Latency</span>
              <Activity className="w-4 h-4 text-emerald-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold font-mono">{avgP95} ms</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Open Incidents</span>
              <AlertTriangle className="w-4 h-4 text-amber-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold font-mono">
              {incidents.filter((i) => !i.acknowledged).length}
            </p>
          </div>
        </section>

        <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Cpu className="w-4 h-4 text-blue-400" />
              Node Capacity Matrix
            </h2>
            <span className="text-xs text-slate-400 font-mono">{visibleNodes.length} nodes</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-950/60 text-xs text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Node ID</th>
                  <th className="px-4 py-2.5 font-medium">Region</th>
                  <th className="px-4 py-2.5 font-medium text-right">CPU</th>
                  <th className="px-4 py-2.5 font-medium text-right">Memory</th>
                  <th className="px-4 py-2.5 font-medium text-right">p95</th>
                  <th className="px-4 py-2.5 font-medium text-right">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {visibleNodes.map((node) => (
                  <tr key={node.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-200">{node.id}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-400">{node.region}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">{node.cpuPct}%</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">{node.memPct}%</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">{node.p95Ms} ms</td>
                    <td className="px-4 py-2.5 text-right text-xs">
                      <span
                        className={
                          node.status === 'Nominal'
                            ? 'text-emerald-400'
                            : node.status === 'Elevated'
                              ? 'text-amber-400'
                              : 'text-rose-400'
                        }
                      >
                        {node.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="space-y-2.5">
          <h2 className="text-sm font-semibold text-white">Active Incident Queue</h2>
          <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-slate-900">
            {incidents.map((inc) => (
              <div key={inc.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <span className="font-mono text-slate-200">{inc.id}</span>
                    <span>·</span>
                    <span>{inc.service}</span>
                    <span>·</span>
                    <span>{inc.region}</span>
                  </div>
                  <p className="text-sm text-slate-200">{inc.summary}</p>
                </div>
                <button
                  onClick={() => acknowledgeIncident(inc.id)}
                  disabled={inc.acknowledged}
                  className={\`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium \${
                    inc.acknowledged
                      ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-900/60'
                      : 'bg-blue-600 hover:bg-blue-500 text-white'
                  }\`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {inc.acknowledged ? 'Acknowledged' : 'Acknowledge'}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
`,
        },
      ],
    },
    {
      id: 'proj-querylens',
      name: 'QueryLens Postgres Explorer',
      description:
        'Database schema browser and query latency profiler with table row counts and index health checks.',
      prompt:
        'Create a DB Dashboard for exploring Postgres tables, row counts, and query performance metrics.',
      stack: ['React', 'Tailwind', 'shadcn/ui'],
      model: getDefaultModel(),
      status: 'Ready',
      createdAt: yesterday,
      updatedAt: yesterday,
      retryCount: 0,
      logs: [
        {
          id: 'evt-ql-1',
          agent: 'planner',
          status: 'done',
          message: 'Scoped Postgres schema explorer & query profiler PRD.',
          timestamp: yesterday,
          filesChanged: [],
        },
        {
          id: 'evt-ql-2',
          agent: 'coder',
          status: 'done',
          message: 'Built interactive schema inspector and SQL metric views.',
          timestamp: yesterday,
          filesChanged: ['src/App.tsx'],
        },
      ],
      files: [
        {
          path: 'package.json',
          language: 'json',
          content: JSON.stringify(
            {
              name: 'querylens-postgres-explorer',
              private: true,
              version: '1.0.0',
              type: 'module',
              scripts: { dev: 'vite --port 5173', build: 'vite build' },
              dependencies: {
                react: '^19.0.1',
                'react-dom': '^19.0.1',
                'lucide-react': '^0.546.0',
              },
            },
            null,
            2
          ),
        },
        {
          path: 'index.html',
          language: 'html',
          content: `<!doctype html><html lang="en" class="dark"><head><meta charset="UTF-8"/><title>QueryLens</title></head><body class="bg-slate-950 text-slate-100"><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`,
        },
        {
          path: 'src/index.css',
          language: 'css',
          content: `@import "tailwindcss";`,
        },
        {
          path: 'src/main.tsx',
          language: 'typescript',
          content: `import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App';\ncreateRoot(document.getElementById('root')!).render(<App />);`,
        },
        {
          path: 'src/App.tsx',
          language: 'typescript',
          content: `import React, { useState } from 'react';
import { Database, Search, Table2 } from 'lucide-react';

const TABLES = [
  { name: 'public.users', rows: '148,920', size: '42 MB', indexHit: '99.4%' },
  { name: 'public.sessions', rows: '812,045', size: '198 MB', indexHit: '98.1%' },
  { name: 'public.invoices', rows: '64,310', size: '19 MB', indexHit: '99.9%' },
  { name: 'public.audit_logs', rows: '2,410,118', size: '612 MB', indexHit: '95.2%' },
];

export default function App() {
  const [query, setQuery] = useState('');
  const filtered = TABLES.filter((t) => t.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <Database className="w-5 h-5 text-blue-400" />
            <div>
              <h1 className="text-lg font-semibold text-white">QueryLens Postgres Explorer</h1>
              <p className="text-xs text-slate-400">Schema catalog and cache hit ratio telemetry</p>
            </div>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter tables..."
              className="pl-8 pr-3 py-1.5 text-xs bg-slate-900 border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((t) => (
            <div key={t.name} className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm text-white flex items-center gap-2">
                  <Table2 className="w-4 h-4 text-blue-400" />
                  {t.name}
                </span>
                <span className="text-xs font-mono text-emerald-400">{t.indexHit}</span>
              </div>
              <div className="flex items-center gap-4 text-xs text-slate-400 font-mono">
                <span>{t.rows} rows</span>
                <span>·</span>
                <span>{t.size}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}`,
        },
      ],
    },
  ];
}

function readDiskStore(): StudioDiskStore {
  const filename = storePath();
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(filename)) {
      const initial: StudioDiskStore = {
        projects: createSeedProjects(),
        agents: getDefaultAgentConfigs(),
      };
      fs.writeFileSync(filename, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const raw = fs.readFileSync(filename, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StudioDiskStore>;
    const storedAgents =
      Array.isArray(parsed.agents) && parsed.agents.length === 5 ? parsed.agents : null;
    const untouchedDefaults =
      storedAgents?.every((agent) => agent.model === getDefaultModelForAgent(agent.id)) ?? false;
    const defaultAgents = getDefaultAgentConfigs();
    const defaultPrompts = new Map(defaultAgents.map((agent) => [agent.id, agent.systemPrompt]));
    const migratedAgents = storedAgents?.map((agent) => {
      const legacyDefaultModels = new Set([
        'nvidia:nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        'nvidia:moonshotai/kimi-k3.1-pro',
        'nvidia:mistralai/Mistral-Large-4',
        'gemini-4-hydrogen',
      ]);
      const currentPrompt = defaultPrompts.get(agent.id);
      const hasDefaultPrompt =
        agent.systemPrompt === currentPrompt ||
        agent.systemPrompt === LEGACY_DEFAULT_PROMPTS[agent.id];
      const shouldMigrateDefault =
        legacyDefaultModels.has(agent.model) &&
        hasDefaultPrompt;
      return {
        ...agent,
        model: shouldMigrateDefault ? getDefaultModelForAgent(agent.id) : agent.model,
        systemPrompt:
          agent.systemPrompt === LEGACY_DEFAULT_PROMPTS[agent.id]
            ? currentPrompt ?? agent.systemPrompt
            : agent.systemPrompt,
      };
    });
    return {
      projects: Array.isArray(parsed.projects) ? parsed.projects : createSeedProjects(),
      agents: storedAgents && !untouchedDefaults ? migratedAgents ?? defaultAgents : defaultAgents,
      deletedProjects: parsed.deletedProjects,
    };
  } catch (error) {
    throw new Error('Could not read the Studio data file', { cause: error });
  }
}

function writeDiskStore(data: StudioDiskStore): void {
  const filename = storePath();
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${filename}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filename);
}

async function syncProjectToSupabase(project: ProjectState): Promise<void> {
  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) return;

  await queueCloudWrite(project.id, async () => {
    await supabaseAdmin.from('agentic_projects').upsert(
      {
        id: remoteProjectId(project.id),
        name: project.name,
        status: project.status,
        state: project,
        updated_at: project.updatedAt,
      },
      { onConflict: 'id' }
    );
  });
}

async function deleteProjectFromSupabase(id: string): Promise<void> {
  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin || (!studioAccount.getStore() && id.startsWith(ACCOUNT_PROJECT_PREFIX))) return;

  await queueCloudWrite(id, async () => {
    if (!readDiskStore().deletedProjects?.includes(id)) return;
    const { error } = await supabaseAdmin.from('agentic_projects').delete().eq('id', remoteProjectId(id));
    if (error) return;
    const store = readDiskStore();
    if (store.deletedProjects?.includes(id)) {
      store.deletedProjects = store.deletedProjects.filter((deleted) => deleted !== id);
      writeDiskStore(store);
    }
  });
}

export const studioStore = {
  async hydrateFromSupabase(): Promise<void> {
    const supabaseAdmin = getSupabaseAdmin();
    if (!supabaseAdmin) return;

    try {
      const query = supabaseAdmin.from('agentic_projects').select('id, state, updated_at');
      const account = studioAccount.getStore();
      const scoped = account
        ? query.like('id', `${remoteProjectId('')}%`)
        : query.not('id', 'like', `${ACCOUNT_PROJECT_PREFIX}%`);
      const { data, error } = await scoped.order('updated_at', { ascending: false }).limit(100);

      if (error || !Array.isArray(data)) return;

      const store = readDiskStore();
      const deleted = new Set(store.deletedProjects);
      const byId = new Map<string, ProjectState>(store.projects.map((p) => [p.id, p]));
      let changed = false;

      for (const row of data) {
        const remote = row?.state as ProjectState | undefined;
        if (!remote?.id || !remote?.name || deleted.has(remote.id)) continue;
        const local = byId.get(remote.id);
        if (
          !local ||
          new Date(remote.updatedAt).getTime() > new Date(local.updatedAt).getTime()
        ) {
          byId.set(remote.id, remote);
          changed = true;
        }
      }

      if (changed) {
        store.projects = Array.from(byId.values()).sort(
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
        writeDiskStore(store);
      }
      await Promise.all([...deleted].map(deleteProjectFromSupabase));
    } catch {
      // Non-fatal fallback when table is absent or unreachable
    }
  },

  listProjects(): ProjectState[] {
    return readDiskStore().projects.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  },

  getProject(id: string): ProjectState | undefined {
    return readDiskStore().projects.find((p) => p.id === id);
  },

  async upsertProject(project: ProjectState): Promise<ProjectState> {
    if (project.id.startsWith(ACCOUNT_PROJECT_PREFIX)) throw new Error('Invalid project ID');
    project = { ...project, revision: project.revision ?? randomUUID() };
    const store = readDiskStore();
    const idx = store.projects.findIndex((p) => p.id === project.id);
    if (idx >= 0) {
      store.projects[idx] = project;
    } else {
      store.projects.unshift(project);
    }
    if (store.deletedProjects?.includes(project.id)) {
      store.deletedProjects = store.deletedProjects.filter((id) => id !== project.id);
    }
    writeDiskStore(store);
    await syncProjectToSupabase(project);
    return project;
  },

  deleteProject(id: string): boolean {
    const store = readDiskStore();
    const next = store.projects.filter((p) => p.id !== id);
    if (next.length === store.projects.length) return false;
    store.projects = next;
    if (hasSupabaseConfig()) store.deletedProjects = [...(store.deletedProjects ?? []), id];
    writeDiskStore(store);
    void deleteProjectFromSupabase(id);
    return true;
  },

  listAgents(): AgentConfig[] {
    return readDiskStore().agents;
  },

  updateAgent(
    id: AgentId,
    updates: Pick<AgentConfig, 'systemPrompt' | 'model' | 'temperature'>
  ): AgentConfig | undefined {
    const store = readDiskStore();
    const idx = store.agents.findIndex((a) => a.id === id);
    if (idx < 0) return undefined;
    store.agents[idx] = { ...store.agents[idx], ...updates };
    writeDiskStore(store);
    return store.agents[idx];
  },

  resetAgents(): AgentConfig[] {
    const store = readDiskStore();
    store.agents = getDefaultAgentConfigs();
    writeDiskStore(store);
    return store.agents;
  },
};
