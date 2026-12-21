import { config as loadEnv } from 'dotenv';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import http from 'http';
import path from 'path';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer as createViteServer } from 'vite';
import {
  AgentConfigUpdateSchema,
  AIProviderPreferencesSchema,
  AIProviderUpsertSchema,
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
import {
  getProvider,
  getProviderAuthorization,
  getProviderConfiguration,
  getProviderDefinition,
  hasEnvironmentProvider,
  initProviders,
  listProviderDefinitions,
  listProviderIds,
} from './server/llm/registry.js';
import { discoverModels, providerHealth } from './server/llm/routing.js';
import { getProviderAnalytics } from './server/llm/analytics.js';
import {
  getAIProviderPreferences,
  getProviderCredential,
  removeProviderCredential,
  saveAIProviderPreferences,
  saveProviderCredential,
} from './server/llm/providerConfigStore.js';
import { encryptProviderKey } from './server/llm/credentials.js';
import { validateProviderBaseUrl } from './server/llm/providerHttp.js';
import { bundleProjectFiles } from './server/previewBundler.js';
import { configuredAccounts, requireStudioAccount, studioAccount } from './server/access.js';
import { hasSupabaseConfig, studioStore } from './server/store.js';
import { promptKnowledgeStore, type PromptAssignment } from './server/promptKnowledgeStore.js';
import { completeWith } from './server/llm/registry.js';

loadEnv({ path: ['.env.development.local', '.env'] });

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function initSse(res: Response) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const keepAlive = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) res.write(': heartbeat\n\n');
  }, 15_000);
  keepAlive.unref();
  res.once('close', () => clearInterval(keepAlive));
}

function writeSse(res: Response, event: string, data: unknown) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

async function startServer() {
  const accounts = configuredAccounts(process.env.STUDIO_USERS);
  const host = process.env.STUDIO_HOST ?? '127.0.0.1';
  const trustedProxyHops = Number(process.env.STUDIO_TRUST_PROXY ?? 0);
  if (!Number.isSafeInteger(trustedProxyHops) || trustedProxyHops < 0) {
    throw new Error('STUDIO_TRUST_PROXY must be a nonnegative integer');
  }
  if (accounts.length && !isProduction) {
    throw new Error('STUDIO_USERS requires the production server (build first, then run start)');
  }
  if (!accounts.length && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error('Set STUDIO_USERS before listening on a non-loopback address');
  }
  initProviders(process.env, { allowEmpty: true });
  if (accounts.length) {
    await Promise.all(accounts.map(({ id }) =>
      studioAccount.run(id, () => studioStore.hydrateFromSupabase())
    ));
  } else {
    await studioStore.hydrateFromSupabase();
  }
  const app = express();
  app.set('trust proxy', trustedProxyHops);

  // Security & Cross-Origin Isolation headers (required for SharedArrayBuffer / WebContainers)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (isProduction) {
      const nonce = randomBytes(18).toString('base64');
      res.locals.previewNonce = nonce;
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          `script-src 'self' 'unsafe-eval' blob: 'nonce-${nonce}'`,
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

  if (accounts.length) {
    app.use(rateLimit({ windowMs: 60_000, limit: 100, skipSuccessfulRequests: true }));
    app.use(requireStudioAccount(accounts));
  }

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
    keyGenerator: (req) => studioAccount.getStore() ?? ipKeyGenerator(req.ip ?? ''),
    message: { error: 'LLM pipeline rate limit exceeded. Please wait a minute before retrying.' },
  });
  app.use('/api', apiLimiter);
  app.use('/api/pipeline', pipelineLimiter);
  app.use(express.json({ limit: '25mb' })); // push sends the whole project (base64 for images)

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
    const models = await discoverModels();
    const preferences = getAIProviderPreferences();
    res.json(Object.fromEntries(Object.entries(models).map(([id, entries]) => [
      id,
      entries.filter((entry) =>
        getProviderAuthorization(id).allowProjectData &&
        (!preferences.freeOnly || entry.costClass === 'free' || entry.costClass === 'local')
      ).map((entry) => entry.id),
    ])));
  });

  app.get('/api/provider-health', async (_req: Request, res: Response) => {
    await discoverModels();
    res.json(providerHealth());
  });

  app.get('/api/ai/providers', async (_req: Request, res: Response) => {
    await discoverModels();
    const configured = new Set(listProviderIds());
    const providers = listProviderDefinitions().map((definition) => {
      const profile = getProviderConfiguration(definition.id);
      const authorization = getProviderAuthorization(definition.id);
      return {
        ...definition,
        configured: configured.has(definition.id),
        credentialSource: profile?.source === 'managed' && profile.encryptedApiKey
          ? 'managed'
          : hasEnvironmentProvider(definition.id) ? 'environment' : profile?.source ?? null,
        managedSettings: profile?.source === 'managed',
        hasCredential: hasEnvironmentProvider(definition.id) || Boolean(
          profile?.source === 'managed' && profile.encryptedApiKey
        ) || !definition.requiresApiKey && configured.has(definition.id),
        baseUrl: profile?.source === 'managed' ? profile.baseUrl ?? definition.baseUrl : definition.baseUrl,
        manualModels: profile?.source === 'managed' ? profile.manualModels : [],
        allowProjectData: authorization.allowProjectData,
        health: providerHealth()[definition.id] ?? { state: 'unknown' },
      };
    });
    res.json({
      providers,
      encryptionConfigured: (process.env.STUDIO_PROVIDER_ENCRYPTION_KEY?.length ?? 0) >= 32,
    });
  });

  app.put('/api/ai/providers/:id', async (req: Request, res: Response) => {
    const parsed = AIProviderUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid provider configuration', details: parsed.error.flatten() });
      return;
    }
    const id = String(req.params.id);
    const definition = getProviderDefinition(parsed.data.providerType);
    if (!definition || id !== definition.id) {
      res.status(400).json({ error: 'Provider type does not match the provider ID.' });
      return;
    }
    if (definition.requiresCustomUrl && !parsed.data.baseUrl) {
      res.status(400).json({ error: 'This provider requires its deployment endpoint URL.' });
      return;
    }
    let baseUrl: string | undefined;
    try {
      const candidate = parsed.data.baseUrl ?? definition.baseUrl;
      if (candidate) {
        baseUrl = await validateProviderBaseUrl(candidate, {
          local: definition.local,
          trustedBuiltIn: candidate === definition.baseUrl,
        });
      }
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid provider endpoint.' });
      return;
    }
    const current = getProviderCredential(id);
    const environmentConfigured = getProviderConfiguration(id)?.source === 'environment';
    const apiKey = parsed.data.apiKey?.trim();
    if (definition.requiresApiKey && !apiKey && !current?.encryptedApiKey && !environmentConfigured) {
      res.status(400).json({ error: 'Enter an API key to configure this provider.' });
      return;
    }
    let encryptedApiKey = current?.encryptedApiKey;
    if (apiKey) {
      try {
        encryptedApiKey = encryptProviderKey(apiKey);
      } catch (error) {
        res.status(503).json({ error: error instanceof Error ? error.message : 'Provider credential encryption is unavailable.' });
        return;
      }
    }
    saveProviderCredential(id, {
      providerType: definition.id,
      encryptedApiKey,
      baseUrl,
      manualModels: parsed.data.manualModels,
      allowProjectData: parsed.data.allowProjectData,
      updatedAt: new Date().toISOString(),
    });
    res.json({ saved: true });
  });

  app.delete('/api/ai/providers/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const removed = removeProviderCredential(id);
    res.json({ removed });
  });

  app.post('/api/ai/providers/:id/test', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!getProviderConfiguration(id)) {
      res.status(404).json({ error: 'Provider is not configured.' });
      return;
    }
    try {
      const provider = getProvider(id);
      const timeout = AbortSignal.timeout(10_000);
      const testConnection = (provider as typeof provider & { testConnection?: (signal?: AbortSignal) => Promise<number> }).testConnection;
      const count = testConnection
        ? await testConnection.call(provider, timeout)
        : (await provider.listModelDetails?.(timeout) ?? await provider.listModels?.(timeout) ?? []).length;
      res.json({ ok: true, modelCount: count, verifiedAt: new Date().toISOString() });
    } catch {
      res.status(502).json({ error: 'Connection test failed. Verify the endpoint, credentials, and provider availability.' });
    }
  });

  app.get('/api/ai/models', async (_req: Request, res: Response) => {
    const models = await discoverModels();
    res.json({ models: Object.values(models).flat() });
  });

  app.get('/api/ai/analytics', (_req: Request, res: Response) => {
    res.json(getProviderAnalytics());
  });

  app.get('/api/ai/preferences', (_req: Request, res: Response) => {
    res.json(getAIProviderPreferences());
  });

  app.put('/api/ai/preferences', (req: Request, res: Response) => {
    const parsed = AIProviderPreferencesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid AI provider preferences', details: parsed.error.flatten() });
      return;
    }
    if (!parsed.data.freeOnly && !parsed.data.confirmPaidAccess) {
      res.status(409).json({ error: 'Confirm that potentially billable models may be used before disabling Free Only Mode.' });
      return;
    }
    const { confirmPaidAccess: _confirmPaidAccess, ...preferences } = parsed.data;
    res.json(saveAIProviderPreferences(preferences));
  });

  // Projects CRUD
  app.get('/api/projects', (_req: Request, res: Response) => {
    res.json({ projects: studioStore.listProjects() });
  });

  app.post('/api/projects', async (req: Request, res: Response, next: NextFunction) => {
    const parsed = ProjectUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid project payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const saved = await studioStore.upsertProject({ ...parsed.data, revision: undefined });
      res.json({ project: saved });
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/projects/:id', async (req: Request, res: Response, next: NextFunction) => {
    const parsed = ProjectUpsertSchema.safeParse({ ...req.body, id: req.params.id });
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid project payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const expected = req.get('X-Studio-Base-Revision');
      if (expected !== undefined) {
        const current = studioStore.getProject(parsed.data.id);
        if (parsed.data.revision && current?.revision === parsed.data.revision) {
          res.json({ project: current });
          return;
        }
        if (expected !== (current?.revision ?? current?.updatedAt ?? '')) {
          res.status(409).json({ project: current ?? null });
          return;
        }
      }
      const saved = await studioStore.upsertProject({
        ...parsed.data,
        revision: expected === undefined ? undefined : parsed.data.revision,
      });
      res.json({ project: saved });
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/projects/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const expected = req.get('X-Studio-Base-Revision');
    const current = studioStore.getProject(id);
    if (current && expected !== undefined && expected !== (current.revision ?? current.updatedAt)) {
      res.status(409).json({ project: current });
      return;
    }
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

  app.get('/api/prompts', (_req: Request, res: Response) => {
    res.json({ prompts: promptKnowledgeStore.listPrompts() });
  });

  app.post('/api/prompts', (req: Request, res: Response) => {
    const { name, description, content, tags } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim() || typeof content !== 'string') {
      res.status(400).json({ error: 'Name and content are required.' });
      return;
    }
    res.status(201).json({ prompt: promptKnowledgeStore.createPrompt({ name: name.trim(), description, content, tags }) });
  });

  app.put('/api/prompts/:id', (req: Request, res: Response) => {
    const prompt = promptKnowledgeStore.updatePrompt(req.params.id, req.body ?? {});
    if (!prompt) {
      res.status(404).json({ error: 'Prompt not found' });
      return;
    }
    res.json({ prompt });
  });

  app.post('/api/prompts/:id/duplicate', (req: Request, res: Response) => {
    const prompt = promptKnowledgeStore.duplicatePrompt(req.params.id);
    if (!prompt) {
      res.status(404).json({ error: 'Prompt not found' });
      return;
    }
    res.status(201).json({ prompt });
  });

  app.delete('/api/prompts/:id', (req: Request, res: Response) => {
    if (!promptKnowledgeStore.deletePrompt(req.params.id)) {
      res.status(404).json({ error: 'Prompt not found' });
      return;
    }
    res.status(204).end();
  });

  app.post('/api/prompts/:id/restore/:version', (req: Request, res: Response) => {
    const prompt = promptKnowledgeStore.restorePromptVersion(req.params.id, Number(req.params.version));
    if (!prompt) {
      res.status(404).json({ error: 'Prompt or version not found' });
      return;
    }
    res.json({ prompt });
  });

  app.get('/api/knowledge/:projectId', (req: Request, res: Response) => {
    res.json({ documents: promptKnowledgeStore.listDocuments(req.params.projectId) });
  });

  app.put('/api/knowledge/:projectId', (req: Request, res: Response) => {
    const document = promptKnowledgeStore.upsertDocument({ ...req.body, projectId: req.params.projectId });
    if (!document) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.json({ document });
  });

  app.post('/api/knowledge/:projectId', (req: Request, res: Response) => {
    const { title, content, type } = req.body ?? {};
    if (typeof title !== 'string' || typeof content !== 'string' || typeof type !== 'string') {
      res.status(400).json({ error: 'Title, content and type are required.' });
      return;
    }
    const document = promptKnowledgeStore.upsertDocument({
      projectId: req.params.projectId,
      title,
      content,
      type,
      permissions: req.body.permissions,
    } as Parameters<typeof promptKnowledgeStore.upsertDocument>[0]);
    res.status(201).json({ document });
  });

  app.delete('/api/knowledge/:projectId/:id', (req: Request, res: Response) => {
    if (!promptKnowledgeStore.deleteDocument(req.params.id, req.params.projectId)) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.status(204).end();
  });

  app.get('/api/knowledge/:projectId/search', (req: Request, res: Response) => {
    res.json({
      results: promptKnowledgeStore.searchDocuments(req.params.projectId, String(req.query.q ?? '')),
    });
  });

  app.get('/api/prompt-assignments', (_req: Request, res: Response) => {
    res.json({ assignments: promptKnowledgeStore.assignments() });
  });

  app.put('/api/prompt-assignments', (req: Request, res: Response) => {
    const { agentId, promptId, promptVersion, kind } = req.body ?? {};
    const prompt = promptKnowledgeStore.getPrompt(promptId);
    if (!prompt || typeof agentId !== 'string' || typeof kind !== 'string') {
      res.status(400).json({ error: 'Valid prompt, agent and instruction kind are required.' });
      return;
    }
    const validKinds = ['System Instructions', 'Task Instructions', 'Tool Instructions', 'Output Format', 'Safety Constraints'];
    if (!validKinds.includes(kind)) {
      res.status(400).json({ error: 'Invalid instruction kind.' });
      return;
    }
    const assignments = promptKnowledgeStore.assign({
      agentId,
      promptId,
      promptVersion: Number(promptVersion ?? prompt.version),
      kind: kind as PromptAssignment['kind'],
    });
    if (kind === 'System Instructions' && ['planner', 'designer', 'architect', 'coder', 'patcher'].includes(agentId)) {
      const agent = studioStore.listAgents().find((item) => item.id === agentId);
      if (agent) {
        studioStore.updateAgent(agentId as AgentId, {
          systemPrompt: prompt.content,
          model: agent.model,
          temperature: agent.temperature,
        });
      }
    }
    res.json({ assignments });
  });

  app.post('/api/prompts/test', async (req: Request, res: Response) => {
    const { prompt, model, variables } = req.body ?? {};
    if (typeof prompt !== 'string' || typeof model !== 'string') {
      res.status(400).json({ error: 'Prompt and model are required.' });
      return;
    }
    let rendered = prompt;
    for (const [key, value] of Object.entries(variables ?? {})) {
      rendered = rendered.split(`{{${key}}}`).join(String(value));
      rendered = rendered.split(`{{ ${key} }}`).join(String(value));
    }
    const started = Date.now();
    try {
      const result = await completeWith(model, {
        messages: [{ role: 'user', content: rendered }],
        temperature: 0.2,
        timeoutMs: 120_000,
      });
      const test = {
        prompt,
        model,
        rendered,
        response: result.text,
        executionTimeMs: Date.now() - started,
        usage: result.usage ?? null,
      };
      promptKnowledgeStore.recordTest(test);
      res.json(test);
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : 'Prompt test failed',
        executionTimeMs: Date.now() - started,
        model,
      });
    }
  });

  app.use('/api/github', githubRouter);
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found' });
  });
  app.use('/api', (error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const status = (error as { status?: number } | null)?.status;
    if (status === 400 || status === 413) {
      res.status(status).json({ error: status === 413 ? 'Request too large' : 'Invalid request body' });
      return;
    }
    console.error('Studio API request failed:', error);
    res.status(500).json({ error: 'Studio could not complete this request' });
  });

  const httpServer = http.createServer(app);
  const listen = () => new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(PORT, host, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  // Frontend middleware / static serving
  if (!isProduction) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    // Claim the port before starting Vite, so a failed second launch cannot touch the cache.
    const vite = listen().then(() => {
      const address = httpServer.address();
      const port = address && typeof address !== 'string' ? address.port : PORT;
      return createViteServer({
        cacheDir: path.resolve('node_modules/.vite', `studio-${port}`),
        server: {
          middlewareMode: true,
          ws: hmrDisabled ? false : { server: httpServer },
          ...(hmrDisabled ? { hmr: false } : {}),
        },
        appType: 'spa',
      });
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

    app.use((req: Request, res: Response, next: NextFunction) => {
      void vite.then((server) => server.middlewares(req, res, next)).catch(next);
    });
    await vite;
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = await readFile(path.join(distDir, 'index.html'), 'utf8');
    const sendIndex = (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'private, no-store');
      res.type('html').send(indexHtml
        .replace('data-studio-account=""', `data-studio-account="${studioAccount.getStore() ?? ''}"`)
        .replace('data-studio-preview-nonce=""', `data-studio-preview-nonce="${res.locals.previewNonce}"`));
    };
    app.get(['/index.html', '/'], sendIndex);
    app.use(express.static(distDir, { index: false }));
    app.get('*', sendIndex);
    await listen();
  }

  console.log(`Agentic Studio server listening on http://localhost:${PORT}`);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
