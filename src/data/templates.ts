import type { TemplateItem } from '../../shared/types';

export const STARTER_TEMPLATES: TemplateItem[] = [
  {
    id: 'tpl-web-app',
    title: 'Web App',
    category: 'Web App',
    description:
      'Modern responsive SaaS product workspace with interactive navigation, live filtering, and structured state.',
    stack: ['React', 'Tailwind', 'shadcn/ui'],
    prompt:
      'Build a sleek SaaS customer feedback & feature roadmap web app with status filtering, upvoting, and a submission modal.',
    files: [
      {
        path: 'package.json',
        language: 'json',
        content: JSON.stringify(
          {
            name: 'roadmap-web-app',
            private: true,
            version: '1.0.0',
            type: 'module',
            scripts: { dev: 'vite --port 5173', build: 'vite build' },
            dependencies: { react: '^19.0.1', 'react-dom': '^19.0.1', 'lucide-react': '^0.546.0' },
          },
          null,
          2
        ),
      },
      {
        path: 'index.html',
        language: 'html',
        content: `<!doctype html><html lang="en" class="dark"><head><meta charset="UTF-8"/><title>Feature Roadmap</title></head><body class="bg-slate-950 text-slate-100"><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`,
      },
      { path: 'src/index.css', language: 'css', content: `@import "tailwindcss";` },
      {
        path: 'src/main.tsx',
        language: 'typescript',
        content: `import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App';\ncreateRoot(document.getElementById('root')!).render(<App />);`,
      },
      {
        path: 'src/App.tsx',
        language: 'typescript',
        content: `import React, { useState } from 'react';
import { ChevronUp, MessageSquare, Plus } from 'lucide-react';

interface FeatureItem {
  id: string;
  title: string;
  category: string;
  status: 'Planned' | 'In Progress' | 'Shipped';
  votes: number;
  comments: number;
}

const INITIAL_ITEMS: FeatureItem[] = [
  { id: '1', title: 'SSO SAML 2.0 Enterprise Authentication', category: 'Security', status: 'In Progress', votes: 142, comments: 18 },
  { id: '2', title: 'Webhook Delivery Retry Inspector', category: 'Developer API', status: 'Planned', votes: 96, comments: 11 },
  { id: '3', title: 'Scheduled CSV & Parquet Exports', category: 'Analytics', status: 'Shipped', votes: 214, comments: 27 },
];

export default function App() {
  const [items, setItems] = useState<FeatureItem[]>(INITIAL_ITEMS);
  const [filter, setFilter] = useState<'All' | 'Planned' | 'In Progress' | 'Shipped'>('All');
  const [newTitle, setNewTitle] = useState('');

  const vote = (id: string) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, votes: it.votes + 1 } : it)));
  };

  const addRequest = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setItems((prev) => [
      { id: String(Date.now()), title: newTitle.trim(), category: 'Platform', status: 'Planned', votes: 1, comments: 0 },
      ...prev,
    ]);
    setNewTitle('');
  };

  const visible = filter === 'All' ? items : items.filter((i) => i.status === filter);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="max-w-3xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h1 className="text-xl font-semibold text-white">Product Feedback & Roadmap</h1>
            <p className="text-sm text-slate-400">Vote on upcoming capabilities or submit a request</p>
          </div>
          <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-md border border-slate-800">
            {(['All', 'Planned', 'In Progress', 'Shipped'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setFilter(tab)}
                className={\`px-2.5 py-1 text-xs rounded \${filter === tab ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}\`}
              >
                {tab}
              </button>
            ))}
          </div>
        </header>

        <form onSubmit={addRequest} className="flex gap-2">
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Suggest a capability..."
            className="flex-1 bg-slate-900 border border-slate-800 rounded-md px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
          />
          <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-md">
            <Plus className="w-4 h-4" />
            Submit
          </button>
        </form>

        <div className="space-y-3">
          {visible.map((item) => (
            <div key={item.id} className="bg-slate-900 border border-slate-800 rounded-lg p-4 flex items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-sm font-medium text-white">{item.title}</h2>
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>{item.category}</span>
                  <span>·</span>
                  <span>{item.status}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1"><MessageSquare className="w-3 h-3" /> {item.comments}</span>
                </div>
              </div>
              <button
                onClick={() => vote(item.id)}
                className="flex flex-col items-center justify-center min-w-12 py-1.5 px-2.5 rounded-md bg-slate-950 border border-slate-800 hover:border-blue-500 text-slate-200"
              >
                <ChevronUp className="w-4 h-4 text-blue-400" />
                <span className="text-xs font-mono">{item.votes}</span>
              </button>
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
  {
    id: 'tpl-internal-tool',
    title: 'Internal Tool',
    category: 'Internal Tool',
    description:
      'Operations console with bulk actions, role-based approval queue, audit trail, and live search.',
    stack: ['React', 'Tailwind', 'shadcn/ui'],
    prompt:
      'Create an internal support & billing refund approval console with customer lookup, risk flags, and one-click approve/decline actions.',
    files: [
      {
        path: 'package.json',
        language: 'json',
        content: JSON.stringify(
          {
            name: 'internal-refund-console',
            private: true,
            version: '1.0.0',
            type: 'module',
            scripts: { dev: 'vite --port 5173', build: 'vite build' },
            dependencies: { react: '^19.0.1', 'react-dom': '^19.0.1', 'lucide-react': '^0.546.0' },
          },
          null,
          2
        ),
      },
      {
        path: 'index.html',
        language: 'html',
        content: `<!doctype html><html lang="en" class="dark"><head><meta charset="UTF-8"/><title>Refund Ops Console</title></head><body class="bg-slate-950 text-slate-100"><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`,
      },
      { path: 'src/index.css', language: 'css', content: `@import "tailwindcss";` },
      {
        path: 'src/main.tsx',
        language: 'typescript',
        content: `import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App';\ncreateRoot(document.getElementById('root')!).render(<App />);`,
      },
      {
        path: 'src/App.tsx',
        language: 'typescript',
        content: `import React, { useState } from 'react';
import { Check, ShieldAlert, X } from 'lucide-react';

interface RefundCase {
  id: string;
  account: string;
  amount: string;
  reason: string;
  risk: 'Low' | 'Medium' | 'High';
  decision: 'Pending' | 'Approved' | 'Declined';
}

const INITIAL_CASES: RefundCase[] = [
  { id: 'RF-902', account: 'acme-corp.io', amount: '$420.00', reason: 'Duplicate annual renewal charge', risk: 'Low', decision: 'Pending' },
  { id: 'RF-903', account: 'northstar-labs.dev', amount: '$1,250.00', reason: 'Seat downgrade mid-cycle', risk: 'Medium', decision: 'Pending' },
  { id: 'RF-904', account: 'veloce-ai.com', amount: '$2,900.00', reason: 'Unrecognized API overage', risk: 'High', decision: 'Pending' },
];

export default function App() {
  const [cases, setCases] = useState<RefundCase[]>(INITIAL_CASES);

  const decide = (id: string, decision: 'Approved' | 'Declined') => {
    setCases((prev) => prev.map((c) => (c.id === id ? { ...c, decision } : c)));
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <header className="border-b border-slate-800 pb-4 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold text-white">Billing & Refund Approval Queue</h1>
            <p className="text-sm text-slate-400">Internal finance operations review desk</p>
          </div>
          <span className="text-xs font-mono text-slate-400">
            {cases.filter((c) => c.decision === 'Pending').length} pending review
          </span>
        </header>

        <div className="bg-slate-900 border border-slate-800 rounded-lg divide-y divide-slate-800">
          {cases.map((c) => (
            <div key={c.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs text-slate-400 font-mono">
                  <span className="text-white">{c.id}</span>
                  <span>·</span>
                  <span>{c.account}</span>
                  <span>·</span>
                  <span className="text-blue-400">{c.amount}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <ShieldAlert className="w-3 h-3" /> {c.risk} risk
                  </span>
                </div>
                <p className="text-sm text-slate-200">{c.reason}</p>
              </div>
              <div className="flex items-center gap-2">
                {c.decision === 'Pending' ? (
                  <>
                    <button
                      onClick={() => decide(c.id, 'Approved')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white"
                    >
                      <Check className="w-3.5 h-3.5" /> Approve
                    </button>
                    <button
                      onClick={() => decide(c.id, 'Declined')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium bg-slate-800 hover:bg-rose-600 text-slate-200 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" /> Decline
                    </button>
                  </>
                ) : (
                  <span className={\`text-xs font-medium \${c.decision === 'Approved' ? 'text-emerald-400' : 'text-rose-400'}\`}>
                    {c.decision}
                  </span>
                )}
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
  {
    id: 'tpl-db-dashboard',
    title: 'DB Dashboard',
    category: 'DB Dashboard',
    description:
      'Postgres & Supabase metrics workbench with table explorer, query latency histograms, and connection pool gauges.',
    stack: ['React', 'Tailwind', 'shadcn/ui'],
    prompt:
      'Build a Postgres database observability dashboard with active connection counts, slow query log, and table storage breakdown.',
    files: [
      {
        path: 'package.json',
        language: 'json',
        content: JSON.stringify(
          {
            name: 'postgres-observability-db',
            private: true,
            version: '1.0.0',
            type: 'module',
            scripts: { dev: 'vite --port 5173', build: 'vite build' },
            dependencies: { react: '^19.0.1', 'react-dom': '^19.0.1', 'lucide-react': '^0.546.0' },
          },
          null,
          2
        ),
      },
      {
        path: 'index.html',
        language: 'html',
        content: `<!doctype html><html lang="en" class="dark"><head><meta charset="UTF-8"/><title>DB Observability</title></head><body class="bg-slate-950 text-slate-100"><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`,
      },
      { path: 'src/index.css', language: 'css', content: `@import "tailwindcss";` },
      {
        path: 'src/main.tsx',
        language: 'typescript',
        content: `import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App';\ncreateRoot(document.getElementById('root')!).render(<App />);`,
      },
      {
        path: 'src/App.tsx',
        language: 'typescript',
        content: `import React, { useState } from 'react';
import { Database, HardDrive, Zap } from 'lucide-react';

const QUERIES = [
  { id: 'q1', sql: 'SELECT * FROM events WHERE org_id = $1 ORDER BY ts DESC LIMIT 50', meanMs: 12.4, calls: 48210 },
  { id: 'q2', sql: 'UPDATE subscriptions SET status = $2 WHERE stripe_id = $1', meanMs: 4.1, calls: 9120 },
  { id: 'q3', sql: 'SELECT count(*) FROM audit_logs WHERE created_at > now() - interval \'24h\'', meanMs: 148.9, calls: 612 },
];

export default function App() {
  const [thresholdMs, setThresholdMs] = useState(0);
  const filtered = QUERIES.filter((q) => q.meanMs >= thresholdMs);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <header className="border-b border-slate-800 pb-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Database className="w-5 h-5 text-blue-400" />
            <div>
              <h1 className="text-xl font-semibold text-white">Postgres Cluster Telemetry</h1>
              <p className="text-sm text-slate-400">Primary read/write pool and pg_stat_statements monitor</p>
            </div>
          </div>
          <button
            onClick={() => setThresholdMs((v) => (v === 0 ? 20 : 0))}
            className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 border border-slate-800 hover:bg-slate-800"
          >
            {thresholdMs === 0 ? 'Show Slow Queries (>20ms)' : 'Show All Queries'}
          </button>
        </header>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-400 flex items-center justify-between"><span>Active Connections</span><Zap className="w-4 h-4 text-emerald-400" /></div>
            <p className="mt-2 text-2xl font-mono font-semibold">42 / 100</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-400 flex items-center justify-between"><span>Buffer Cache Hit</span><Database className="w-4 h-4 text-blue-400" /></div>
            <p className="mt-2 text-2xl font-mono font-semibold">99.6%</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-400 flex items-center justify-between"><span>Allocated Storage</span><HardDrive className="w-4 h-4 text-slate-400" /></div>
            <p className="mt-2 text-2xl font-mono font-semibold">142 GB</p>
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-lg divide-y divide-slate-800">
          {filtered.map((q) => (
            <div key={q.id} className="p-4 space-y-1.5">
              <code className="block text-xs font-mono text-slate-200 break-all">{q.sql}</code>
              <div className="flex items-center gap-3 text-xs text-slate-400 font-mono">
                <span>mean: {q.meanMs} ms</span>
                <span>·</span>
                <span>{q.calls.toLocaleString()} calls</span>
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
