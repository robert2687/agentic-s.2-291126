import { config as loadEnv } from 'dotenv';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  AgentConfigUpdateSchema,
  BundleRequestSchema,
  GenerateRequestSchema,
  PatchRequestSchema,
  ProjectUpsertSchema,
  RefineRequestSchema,
} from './shared/schemas.js';
import type { AgentEvent, AgentId } from './shared/types.js';
import {
  runGenerationPipeline,
  runPatcherPipeline,
  runRefinementPipeline,
} from './server/agents/pipeline.js';
import { getDefaultModel, hasGeminiApiKey, hasNvidiaApiKey } from './server/gemini.js';
import { githubRouter } from './server/github/routes.js';
import { getProvider, initProviders, listProviderIds } from './server/llm/registry.js';
import { bundleProjectFiles } from './server/previewBundler.js';
import { hasSupabaseConfig, studioStore } from './server/store.js';

loadEnv({ path: ['.env.development.local', '.env'] });

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function initSse(res: Response) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
}

function writeSse(res: Response, event: string, data: unknown) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

async function startServer() {
  initProviders(process.env, { allowEmpty: true });
  await studioStore.hydrateFromSupabase();
  const app = express();
  app.set('trust proxy', 1);

  // Security & Cross-Origin Isolation headers (required for SharedArrayBuffer / WebContainers)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (isProduction) {
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "script-src 'self' 'unsafe-eval' blob:",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' https://fonts.gstatic.com data:",
          "img-src 'self' data: blob:",
          "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.webcontainer.io wss://*.webcontainer.io",
          "worker-src 'self' blob:",
          "frame-src 'self' blob: https://*.webcontainer.io https://*.stackblitz.io",
        ].join('; ')
      );
    }
    next();
  });

  const allowedOrigins = new Set(
    [
      ...(process.env.CORS_ORIGIN ?? 'http://localhost:3000,http://localhost:5173')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      process.env.APP_URL?.trim(),
    ].filter((v): v is string => Boolean(v))
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '25mb' })); // push sends the whole project (base64 for images)

  // Rate limit API endpoints (stricter limit on LLM pipeline routes to protect API keys & quotas)
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a moment before retrying.' },
  });
  const pipelineLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'LLM pipeline rate limit exceeded. Please wait a minute before retrying.' },
  });
  app.use('/api', apiLimiter);
  app.use('/api/pipeline', pipelineLimiter);

  // Health & capabilities (never returns API keys or secrets)
  app.get('/api/health', (_req: Request, res: Response) => {
    const hasSupabase = hasSupabaseConfig();
    res.json({
      hasGeminiKey: hasGeminiApiKey(),
      hasNvidiaKey: hasNvidiaApiKey(),
      providers: listProviderIds(),
      hasSupabase,
      defaultModel: getDefaultModel(),
      persistenceMode: hasSupabase ? 'supabase' : 'local-file',
    });
  });

  // Configured providers and available model IDs
  app.get('/api/models', async (_req: Request, res: Response) => {
    const result: Record<string, string[]> = {};
    for (const id of listProviderIds()) {
      try {
        result[id] = (await getProvider(id).listModels?.()) ?? [];
      } catch {
        result[id] = [];
      }
    }
    res.json(result);
  });

  // Projects CRUD
  app.get('/api/projects', (_req: Request, res: Response) => {
    res.json({ projects: studioStore.listProjects() });
  });

  app.post('/api/projects', async (req: Request, res: Response) => {
    const parsed = ProjectUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid project payload', details: parsed.error.flatten() });
      return;
    }
    const saved = await studioStore.upsertProject(parsed.data);
    res.json({ project: saved });
  });

  app.put('/api/projects/:id', async (req: Request, res: Response) => {
    const parsed = ProjectUpsertSchema.safeParse({ ...req.body, id: req.params.id });
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid project payload', details: parsed.error.flatten() });
      return;
    }
    const saved = await studioStore.upsertProject(parsed.data);
    res.json({ project: saved });
  });

  app.delete('/api/projects/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const deleted = studioStore.deleteProject(id);
    if (!deleted) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    res.json({ deleted: true });
  });

  // Agents configuration
  app.get('/api/agents', (_req: Request, res: Response) => {
    res.json({ agents: studioStore.listAgents() });
  });

  app.put('/api/agents/:id', (req: Request, res: Response) => {
    const agentId = req.params.id as AgentId;
    if (!['planner', 'designer', 'architect', 'coder', 'patcher'].includes(agentId)) {
      res.status(400).json({ error: 'Unknown agent id' });
      return;
    }
    const parsed = AgentConfigUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid agent config', details: parsed.error.flatten() });
      return;
    }
    const updated = studioStore.updateAgent(agentId, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'Agent not found' });
      return;
    }
    res.json({ agent: updated });
  });

  app.post('/api/agents/reset', (_req: Request, res: Response) => {
    const agents = studioStore.resetAgents();
    res.json({ agents });
  });

  // Preview in-memory bundler (esbuild + Tailwind v4)
  app.post('/api/preview/bundle', async (req: Request, res: Response) => {
    const parsed = BundleRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, errors: [{ file: 'input', line: 1, column: 1, text: 'Invalid files payload' }] });
      return;
    }
    const result = await bundleProjectFiles(parsed.data.files);
    res.json(result);
  });

  // LangGraph Multi-Agent Generation Pipeline (SSE)
  app.post('/api/pipeline/generate', async (req: Request, res: Response) => {
    const parsed = GenerateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid generation request', details: parsed.error.flatten() });
      return;
    }

    initSse(res);
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });

    try {
      const project = await runGenerationPipeline({
        ...parsed.data,
        signal: abort.signal,
        onEvent: (event: AgentEvent) => {
          writeSse(res, 'agent_event', event);
        },
      });
      writeSse(res, 'complete', { project });
      if (!res.writableEnded) res.end();
    } catch (err) {
      if (!abort.signal.aborted) {
        const message = err instanceof Error ? err.message : 'Pipeline execution failed';
        writeSse(res, 'pipeline_error', { error: message });
      }
      if (!res.writableEnded) res.end();
    }
  });

  // Refinement Pipeline (SSE)
  app.post('/api/pipeline/refine', async (req: Request, res: Response) => {
    const parsed = RefineRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid refinement request', details: parsed.error.flatten() });
      return;
    }

    initSse(res);
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });

    try {
      const result = await runRefinementPipeline({
        ...parsed.data,
        signal: abort.signal,
        onEvent: (event: AgentEvent) => {
          writeSse(res, 'agent_event', event);
        },
      });
      writeSse(res, 'complete', result);
      if (!res.writableEnded) res.end();
    } catch (err) {
      if (!abort.signal.aborted) {
        const message = err instanceof Error ? err.message : 'Refinement execution failed';
        writeSse(res, 'pipeline_error', { error: message });
      }
      if (!res.writableEnded) res.end();
    }
  });

  // Self-Healing Patcher Closed-Loop Pipeline (SSE)
  app.post('/api/pipeline/patch', async (req: Request, res: Response) => {
    const parsed = PatchRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid patch request', details: parsed.error.flatten() });
      return;
    }

    initSse(res);
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });

    try {
      const result = await runPatcherPipeline({
        ...parsed.data,
        signal: abort.signal,
        onEvent: (event: AgentEvent) => {
          writeSse(res, 'agent_event', event);
        },
      });
      writeSse(res, 'complete', result);
      if (!res.writableEnded) res.end();
    } catch (err) {
      if (!abort.signal.aborted) {
        const message = err instanceof Error ? err.message : 'Patcher failed';
        writeSse(res, 'pipeline_error', { error: message });
      }
      if (!res.writableEnded) res.end();
    }
  });

  app.use('/api/github', githubRouter);

  const httpServer = http.createServer(app);

  // Frontend middleware / static serving
  if (!isProduction) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: hmrDisabled ? false : undefined,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`).forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Agentic Studio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
