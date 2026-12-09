import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GenerateRequestSchema, ProjectUpsertSchema } from '../shared/schemas';
import { generateText } from '../server/gemini';
import { runGenerationPipeline } from '../server/agents/pipeline';
import { initProviders, getProvider } from '../server/llm/registry';
import { routingStage } from '../server/llm/routing';
import { saveAIProviderPreferences, saveProviderCredential } from '../server/llm/providerConfigStore';
import { readServerEvents } from '../server/llm/stream';

test('SSE decoder handles split CRLF frames and provider usage', async () => {
  const parts = ['data: {"text":"a"}\r', '\n\r\ndata: {"usage":3}\n\n', 'data: [DONE]\n\n'];
  const stream = new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
      controller.close();
    },
  });
  const result = [];
  for await (const event of readServerEvents(new Response(stream))) result.push(event);
  expect(result).toEqual([{ text: 'a' }, { usage: 3 }]);
});

test('premium model routing validates discovered models and never downgrades to Bolt', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-provider-test-'));
  const originalDir = process.env.STUDIO_DATA_DIR;
  process.env.STUDIO_DATA_DIR = dir;
  saveAIProviderPreferences({ freeOnly: false, agentModels: {} });
  saveProviderCredential('nvidia', {
    providerType: 'nvidia',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    manualModels: [],
    allowProjectData: true,
    updatedAt: new Date().toISOString(),
  });
  initProviders({ NVIDIA_API_KEY: 'test-key' });
  const provider = getProvider('nvidia');
  const attempted = [];
  provider.listModels = async () => [
    'nvidia/nemotron-3.5-bolt-e4b', 'nvidia/nemotron-3.5-lightning-30b-a3b', 'moonshotai/kimi-k3.1-pro',
  ];
  provider.complete = async ({ model, onDelta }) => {
    attempted.push(model);
    onDelta?.('progress');
    if (model === 'moonshotai/kimi-k3.1-pro') throw new Error('Provider HTTP 503');
    return { text: 'completed' };
  };
  const events = [];
  const scope = { mode: 'premium', stage: 'coder', failed: new Set(), costConsent: true, report: (event) => events.push(event) };
  try {
    expect(await routingStage.run(scope, () => generateText({
      autoFallback: true, model: 'auto', prompt: 'Build a task list', systemInstruction: 'Code',
    }))).toBe('completed');
    expect(attempted).toEqual(['moonshotai/kimi-k3.1-pro', 'nvidia/nemotron-3.5-lightning-30b-a3b']);
    expect(events.some((event) => event.message.includes('after Provider HTTP 503'))).toBe(true);
    await expect(routingStage.run(scope, () => generateText({
      model: 'nvidia:missing', prompt: 'Build a task list', systemInstruction: 'Code',
    }))).rejects.toThrow('was not discovered');
  } finally {
    initProviders(process.env, { allowEmpty: true });
    if (originalDir === undefined) delete process.env.STUDIO_DATA_DIR;
    else process.env.STUDIO_DATA_DIR = originalDir;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Professional Auto planning starts with a qualified faster model and bounds retries', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-provider-test-'));
  const originalDir = process.env.STUDIO_DATA_DIR;
  process.env.STUDIO_DATA_DIR = dir;
  saveAIProviderPreferences({ freeOnly: false, agentModels: {} });
  saveProviderCredential('nvidia', {
    providerType: 'nvidia',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    manualModels: [],
    allowProjectData: true,
    updatedAt: new Date().toISOString(),
  });
  const previousTimeout = process.env.STUDIO_MODEL_TIMEOUT_MS;
  delete process.env.STUDIO_MODEL_TIMEOUT_MS;
  initProviders({ NVIDIA_API_KEY: 'test-key' });
  const provider = getProvider('nvidia');
  const lightning = 'nvidia/nemotron-3.5-lightning-30b-a3b';
  const ultra = 'nvidia/nemotron-3-ultra-550b-a55b';
  const step = 'stepfun-ai/step-5-preview';
  provider.listModels = async () => ['nvidia/nemotron-3.5-bolt-e4b', step, ultra, lightning];
  const attempts = [];
  provider.complete = async ({ model, concisePlanning, timeoutMs, maxTokens }) => {
    attempts.push({ model, concisePlanning, timeoutMs, maxTokens });
    if (model === lightning) throw new Error('Temporary service failure');
    return { text: 'Plan ready' };
  };
  const scope = { mode: 'professional', stage: 'planner', failed: new Set(), costConsent: true, report() {} };
  const request = () => generateText({
    autoFallback: true, model: 'auto', prompt: 'Build a task list', systemInstruction: 'Plan', maxTokens: 2048,
  });
  try {
    expect(await routingStage.run(scope, request)).toBe('Plan ready');
    expect(attempts.map(({ model }) => model)).toEqual([lightning, ultra]);
    expect(attempts.every(({ concisePlanning, timeoutMs, maxTokens }) =>
      concisePlanning && timeoutMs === 45_000 && maxTokens === 2_048)).toBe(true);
    await expect(routingStage.run({ ...scope, plannerDeadline: Date.now() - 1 }, request))
      .rejects.toThrow('90-second planning budget was exhausted');
    expect(attempts).toHaveLength(2);
  } finally {
    if (previousTimeout !== undefined) process.env.STUDIO_MODEL_TIMEOUT_MS = previousTimeout;
    initProviders(process.env, { allowEmpty: true });
    if (originalDir === undefined) delete process.env.STUDIO_DATA_DIR;
    else process.env.STUDIO_DATA_DIR = originalDir;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Free Only blocks unverified models and paid routing requires explicit consent', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-provider-test-'));
  const originalDir = process.env.STUDIO_DATA_DIR;
  process.env.STUDIO_DATA_DIR = dir;
  initProviders({ NVIDIA_API_KEY: 'test-key' });
  saveProviderCredential('nvidia', {
    providerType: 'nvidia',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    manualModels: [],
    allowProjectData: true,
    updatedAt: new Date().toISOString(),
  });
  const provider = getProvider('nvidia');
  provider.listModels = async () => ['moonshotai/kimi-k3.1-pro'];
  provider.complete = async () => ({ text: 'completed' });
  const request = () => generateText({
    autoFallback: true, model: 'auto', prompt: 'Build a task list', systemInstruction: 'Code',
  });
  const scope = { mode: 'fast', stage: 'coder', failed: new Set(), report() {} };
  try {
    saveAIProviderPreferences({ freeOnly: true, agentModels: {} });
    await expect(routingStage.run(scope, request)).rejects.toThrow('No verified zero-cost model');

    saveAIProviderPreferences({ freeOnly: false, agentModels: {} });
    await expect(routingStage.run(scope, request)).rejects.toThrow('explicit user confirmation');
    expect(await routingStage.run({ ...scope, costConsent: true }, request)).toBe('completed');
  } finally {
    initProviders(process.env, { allowEmpty: true });
    if (originalDir === undefined) delete process.env.STUDIO_DATA_DIR;
    else process.env.STUDIO_DATA_DIR = originalDir;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('provider credentials are authenticated-encrypted and hosted endpoints reject reserved addresses', async () => {
  const { encryptProviderKey, decryptProviderKey } = await import('../server/llm/credentials');
  const { validateProviderBaseUrl } = await import('../server/llm/providerHttp');
  const previousEncryptionKey = process.env.STUDIO_PROVIDER_ENCRYPTION_KEY;
  process.env.STUDIO_PROVIDER_ENCRYPTION_KEY = 'test-secret-with-more-than-thirty-two-characters';
  try {
    const encrypted = encryptProviderKey('provider-secret-value');
    expect(encrypted).not.toContain('provider-secret-value');
    expect(decryptProviderKey(encrypted)).toBe('provider-secret-value');
    expect(() => decryptProviderKey(`${encrypted.slice(0, -1)}x`)).toThrow();
    await expect(validateProviderBaseUrl('https://192.0.2.1')).rejects.toThrow('Private or reserved');
    await expect(validateProviderBaseUrl('http://127.0.0.1:11434', { local: true }))
      .resolves.toBe('http://127.0.0.1:11434');
  } finally {
    if (previousEncryptionKey === undefined) delete process.env.STUDIO_PROVIDER_ENCRYPTION_KEY;
    else process.env.STUDIO_PROVIDER_ENCRYPTION_KEY = previousEncryptionKey;
  }
});

const fixture = `import React, { useEffect, useState } from 'react';
import { apiRequest } from './lib/api';
export default function App() {
  const [tasks, setTasks] = useState([]);
  const [title, setTitle] = useState('');
  useEffect(() => { void apiRequest('/api/tasks').then(setTasks); }, []);
  return <main className="p-8">
    <h1>Task Board</h1>
    <form onSubmit={async (event) => {
      event.preventDefault();
      const task = await apiRequest('/api/tasks', { method: 'POST', body: { title } });
      setTasks([...tasks, task]); setTitle('');
    }}>
      <label htmlFor="title">Task title</label>
      <input id="title" value={title} onChange={(event) => setTitle(event.target.value)} required />
      <button type="submit">Add task</button>
    </form>
    <ul>{tasks.map((task) => <li key={task.id}>{task.title}</li>)}</ul>
  </main>;
}`;

const browserTest = process.env.STUDIO_TEST_BROWSER === '1' ? test : test.skip;
browserTest('premium generation builds a backend, runs Chromium QA and accepts a verified refinement', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-quality-test-'));
  const originalDir = process.env.STUDIO_DATA_DIR;
  process.env.STUDIO_DATA_DIR = dir;
  initProviders({ NVIDIA_API_KEY: 'test-key' });
  const provider = getProvider('nvidia');
  const observed = [];
  let reviews = 0;
  provider.listModels = async () => ['moonshotai/kimi-k3.1-pro'];
  provider.complete = async ({ messages }) => {
    const { stage } = routingStage.getStore();
    observed.push(stage);
    let response;
    switch (stage) {
      case 'planner':
        response = { appName: 'Task Board', tagline: 'Keep a short task list', summary: 'A small persistent task board.',
          features: ['Add tasks'], userFlows: ['Add a task'], constraints: ['Use the generated API'] };
        break;
      case 'designer':
        response = {
          palette: { background: '#ffffff', surface: '#fafafa', primary: '#196442', accent: '#996719', text: '#111111' },
          typography: { displayFont: 'Georgia', bodyFont: 'Arial', monoFont: 'Menlo' },
          spacingScale: '4, 8, 16, 24', components: ['Task form'],
          direction: {
            concept: 'An editorial planner with calm ink and green controls.',
            layout: 'A single responsive column with form and task list.',
            typographyScale: ['14px captions', '16px body', '32px headlines'],
            breakpoints: ['390px mobile', '820px tablet', '1440px desktop'],
            interaction: ['Use a labelled title input.', 'Confirm additions inline.'],
            iconography: 'Use meaningful icons only.', motion: 'Honor reduced motion.',
            themes: ['Light, warm surfaces and ink'],
            accessibility: ['Ensure visible focus.', 'Maintain AA contrast.'],
          },
        };
        break;
      case 'architect':
        response = { fileTree: ['src/App.tsx'], dependencies: {}, backendRequired: true, dataModels: [],
          interfaces: ['Task'] };
        break;
      case 'components':
        response = { selected: ['layout', 'primitives'], rationale: 'Simple form controls and responsive layout.' };
        break;
      case 'backend':
        response = { collections: [{ name: 'tasks', fields: [{ name: 'title', kind: 'string', required: true }],
          seed: [{ title: 'Review requirements' }] }] };
        break;
      case 'coder':
        return { text: '<<<FILE: src/App.tsx>>>\n' + fixture + '\n<<<END>>>' };
      case 'functional-qa':
        response = { scenarios: [{ name: 'Create a task', viewport: 'mobile', steps: [
          { action: 'fill', label: 'Task title', value: 'Ship the build' },
          { action: 'click', role: 'button', name: 'Add task' },
          { action: 'see', text: 'Ship the build' },
        ] }] };
        break;
      case 'visual-qa': {
        expect(messages.at(-1)?.images).toHaveLength(3);
        const score = ++reviews === 1 ? 70 : 92;
        response = { scores: Object.fromEntries(
          ['hierarchy', 'typography', 'spacing', 'alignment', 'responsiveness', 'accessibility', 'originality', 'polish']
            .map((key) => [key, score])),
          defects: score < 80 ? [{ viewport: 'desktop', issue: 'The heading needs more space.', remedy: 'Increase the bottom margin.' }] : [] };
        break;
      }
      case 'optimization':
        response = { files: [{ path: 'src/App.tsx', language: 'typescript',
          content: fixture.replace('<h1>', '<h1 className="mb-8">') }] };
        break;
      default:
        throw new Error('Unexpected stage ' + stage);
    }
    return { text: JSON.stringify(response), usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 } };
  };

  try {
    const request = GenerateRequestSchema.parse({
      prompt: 'Create a persistent task board', stack: ['React'], qualityMode: 'premium',
    });
    const project = await runGenerationPipeline({ ...request, onEvent() {} });
    expect(project.quality?.checks.filter((item) => item.status !== 'passed')).toEqual([]);
    expect(project.quality?.verdict).toBe('passed');
    expect(project.quality?.visual.score).toBe(92);
    expect(project.quality?.visual.attempts).toBe(2);
    expect(project.status).toBe('Live');
    expect(project.files.some((file) => file.path === 'server/index.mjs')).toBe(true);
    expect(project.files.find((file) => file.path === 'src/App.tsx')?.content).toContain('mb-8');
    expect(observed).toContain('optimization');
    expect(ProjectUpsertSchema.safeParse(project).success).toBe(true);
  } finally {
    if (originalDir === undefined) delete process.env.STUDIO_DATA_DIR;
    else process.env.STUDIO_DATA_DIR = originalDir;
    rmSync(dir, { recursive: true, force: true });
    initProviders(process.env, { allowEmpty: true });
  }
}, 90_000);

test('strict builds reject undeclared runtime dependencies', async () => {
  const { baseTemplate } = await import('../server/agents/template');
  const { bundleProjectFiles } = await import('../server/previewBundler');
  const files = [...baseTemplate(), {
    path: 'src/App.tsx', language: 'typescript',
    content: "import { motion } from 'motion/react'; export default function App() { return <motion.main>Ready</motion.main>; }",
  }];
  const output = await bundleProjectFiles(files, { strict: true });
  expect(output.ok).toBe(false);
  expect(output.errors?.[0]?.text).toContain('Declare "motion"');
});

test('exported data transaction layer validates and persists accepted records in its store', async () => {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const { pathToFileURL } = await import('node:url');
  const { BackendPlanSchema, materializeBackend } = await import('../server/agents/backend');
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-backend-test-'));
  const plan = BackendPlanSchema.parse({
    collections: [{ name: 'tasks', fields: [{ name: 'title', kind: 'string', required: true }], seed: [] }],
  });
  try {
    writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
    for (const file of materializeBackend(plan)) {
      const target = path.join(dir, file.path);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, file.content);
    }
    const { createData, transact } = await import(pathToFileURL(path.join(dir, 'src/lib/api-service.js')).href);
    const store = createData();
    expect(transact(store, 'POST', '/api/tasks', { title: '' }).status).toBe(400);
    expect(transact(store, 'POST', '/api/tasks', { title: 'Ship' }).status).toBe(201);
    expect(transact(store, 'GET', '/api/tasks').body[0].title).toBe('Ship');
    expect(transact(store, 'DELETE', '/api/tasks/' + store.tasks[0].id).status).toBe(200);
    expect(store.tasks).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('OpenRouter and Anthropic stream real protocol shapes and normalize usage', async () => {
  const { AnthropicProvider, ChatApiProvider } = await import('../server/llm/httpProviders');
  const originalFetch = globalThis.fetch;
  const output = (events) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });
  const image = { mimeType: 'image/png', data: 'AA==' };
  const deltas = [];
  const common = {
    messages: [{ role: 'user', content: 'Review the screenshot', images: [image] }],
    onDelta: (delta) => deltas.push(delta),
  };
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    expect(body.stream).toBe(true);
    if (url.startsWith('https://api.anthropic.com')) {
      expect(body.messages[0].content[1].source.media_type).toBe('image/png');
      return output([
        { type: 'message_start', message: { usage: { input_tokens: 40 } } },
        { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Claude result' } },
        { type: 'message_delta', usage: { output_tokens: 12 } },
      ]);
    }
    expect(body.messages[0].content[1].image_url.url).toBe('data:image/png;base64,AA==');
    return output([
      { choices: [{ delta: { content: 'Router result' } }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14, cost: 0.003 } },
    ]);
  };
  try {
    const router = await new ChatApiProvider('openrouter', 'test-key').complete({ ...common, model: 'provider/model' });
    const claude = await new AnthropicProvider('test-key').complete({ ...common, model: 'claude-test' });
    expect(router.usage?.reportedCostUsd).toBe(0.003);
    expect(claude.usage?.totalTokens).toBe(52);
    expect(deltas).toEqual(['Router result', 'Claude result']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
