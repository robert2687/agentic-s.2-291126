import type { KnowledgeArticle } from '../../shared/types';

export const KNOWLEDGE_ARTICLES: KnowledgeArticle[] = [
  {
    id: 'kb-langgraph-orchestration',
    title: 'Multi-Agent State Graphs with LangGraph.js',
    category: 'Architecture',
    readTime: '5 min read',
    summary:
      'How Planner, Visual Designer, Architect, Coder, and Patcher coordinate over typed state channels and conditional retry edges.',
    markdown: `# Multi-Agent State Graphs with LangGraph.js

Agentic Studio models software generation as a deterministic directed graph rather than a single monolithic prompt.

## Pipeline Topology
1. **Planner**: Converts natural language intent into a structured Product Requirements Document (PRD) with concrete user flows and constraints.
2. **Visual Designer**: Synthesizes palette tokens, typography pairings, spacing rhythm, and component inventory.
3. **Architect**: Maps the file tree, runtime dependencies, data models, and TypeScript interfaces.
4. **Coder**: Emits complete, strict-mode TypeScript and React modules with zero placeholders.
5. **Patcher (Closed Loop)**: Inspects compiler diagnostics or iframe runtime stack traces and applies minimal search/replace diffs.

## Conditional Retry Edges
After \`Coder\` emits files, \`validateBuild\` bundles the project via \`esbuild\`. Any compiler error routes back to \`Patcher\` up to **3 attempts** before escalating cleanly to the operator.`,
  },
  {
    id: 'kb-zustand-streaming',
    title: 'High-Frequency Agent Event Streaming with Zustand',
    category: 'State',
    readTime: '4 min read',
    summary:
      'Handling rapid SSE agent events, file mutations, and terminal logs without triggering unnecessary React tree re-renders.',
    markdown: `# High-Frequency Agent Event Streaming with Zustand

When five specialized agents emit status transitions and file diff lists over Server-Sent Events (SSE), UI responsiveness depends on selective subscriptions.

## Pattern
- Subscribe components to narrow slices (\`useStudioStore((s) => s.activeProject?.logs)\`) rather than the entire store object.
- Append immutable \`AgentEvent\` objects with monotonic ISO timestamps and \`filesChanged[]\` metadata.
- Mirror project state to the server store while maintaining an offline \`localStorage\` snapshot so sessions survive network drops.`,
  },
  {
    id: 'kb-webcontainers-coep',
    title: 'Cross-Origin Isolation & WebContainer Runtime',
    category: 'DevOps',
    readTime: '6 min read',
    summary:
      'Configuring COOP/COEP headers for SharedArrayBuffer in Vite and Vercel, plus sandboxed iframe fallback strategies.',
    markdown: `# Cross-Origin Isolation & WebContainer Runtime

WebContainers execute Node.js inside the browser via WebAssembly threads, which require \`SharedArrayBuffer\`.

## Required HTTP Headers
\`\`\`http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
\`\`\`

## Fallback Architecture
When the host page runs inside a third-party iframe that does not delegate \`cross-origin-isolated\`, Agentic Studio surfaces the **Browser Compatibility Issue** diagnostic panel and falls back seamlessly to the in-memory \`esbuild\` + Tailwind v4 Sandboxed Preview Runtime.`,
  },
  {
    id: 'kb-gemini-structured-json',
    title: 'Zod-Validated Structured Outputs with Gemini',
    category: 'AI Models',
    readTime: '4 min read',
    summary:
      'Combining Gemini responseSchema definitions with server-side Zod validation and exponential backoff retries.',
    markdown: `# Zod-Validated Structured Outputs with Gemini

Every agent step enforces a strict JSON boundary between the LLM and the workspace filesystem.

## Enforcement Layers
1. **Model Schema**: \`responseMimeType: "application/json"\` paired with \`responseSchema\` guides token generation.
2. **Runtime Contract**: Server-side \`zodSchema.parse()\` rejects missing fields or malformed file arrays before touching disk or preview state.
3. **Automatic Repair**: Validation exceptions are fed back into a bounded retry prompt so transient schema drift heals automatically.`,
  },
  {
    id: 'kb-command-center-design',
    title: 'Dark Slate Command Center Design System',
    category: 'Design',
    readTime: '3 min read',
    summary:
      'Typographic hierarchy, 60-30-10 surface contrast, and tabular numeric discipline for developer consoles.',
    markdown: `# Dark Slate Command Center Design System

Developer tools demand high legibility during long engineering sessions without visual fatigue.

## Core Tokens
- **Canvas**: \`slate-950\` (\`#020617\`) primary backdrop with \`slate-900\` (\`#0f172a\`) structural panels.
- **Borders**: Crisp \`1px\` \`slate-800\` hairlines separating panes without nested card shadows.
- **Typography**: \`Plus Jakarta Sans\` for navigation and prose, paired with \`JetBrains Mono\` and \`tabular-nums\` for logs, latency metrics, and diffs.`,
  },
  {
    id: 'kb-sandbox-security',
    title: 'Zero-Trust Preview Sandboxing & CSP Hardening',
    category: 'Security',
    readTime: '5 min read',
    summary:
      'Isolating untrusted AI-generated code inside sandboxed iframes, Zod-validated postMessage bridges, and server-only API keys.',
    markdown: `# Zero-Trust Preview Sandboxing & CSP Hardening

AI-generated application code must never execute with access to host cookies, localStorage, or API secrets.

## Defense-in-Depth Controls
- **Server-Only Secrets**: \`GEMINI_API_KEY\` and database credentials remain strictly inside server \`process.env\` and are never serialized to client bundles.
- **Sandboxed Execution**: Preview frames run with \`sandbox="allow-scripts"\` (without \`allow-same-origin\`) or inside isolated WebContainer origins.
- **Validated IPC**: Every \`postMessage\` runtime error event is parsed against \`PreviewMessageSchema\` with a per-session token before reaching the Patcher.`,
  },
];
