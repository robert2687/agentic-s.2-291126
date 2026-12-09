import { expect, test } from 'bun:test';
import { z } from 'zod';
import { runPatcherPipeline } from '../server/agents/pipeline';
import { SHADCN_FILES } from '../server/agents/shadcn';
import { baseTemplate } from '../server/agents/template';
import { generateStructuredJson, generateText } from '../server/gemini';
import { getProvider, initProviders } from '../server/llm/registry';
import { bundleProjectFiles } from '../server/previewBundler';

test('Auto reuses a timeout fallback across agents and output formats', async () => {
  const calls = [];
  const fallbackEvents = [];
  initProviders({ NVIDIA_API_KEY: 'test-key' });
  getProvider('nvidia').complete = async ({ model, messages, responseMimeType }) => {
    calls.push({ model, images: messages[1].images?.length ?? 0 });
    if (model === 'stepfun-ai/step-5-preview') throw new Error('NVIDIA request timed out after 10 ms');
    return { text: responseMimeType ? '{"ok":true}' : 'done' };
  };

  try {
    const autoFallbacks = new Map();
    const options = {
      model: 'stepfun-ai/step-5-preview',
      autoFallback: true,
      autoFallbacks,
      prompt: 'Build a task list',
      systemInstruction: 'Generate an application',
      onAutoFallback: (failed, fallback) => fallbackEvents.push([failed, fallback]),
    };
    expect(await generateStructuredJson({ ...options, zodSchema: z.object({ ok: z.boolean() }) })).toEqual({ ok: true });
    expect(await generateText({ ...options, model: 'nvidia:stepfun-ai/step-5-preview' })).toBe('done');
    expect(calls.map(({ model }) => model)).toEqual([
      'stepfun-ai/step-5-preview',
      'nvidia/nemotron-3.5-bolt-e4b',
      'nvidia/nemotron-3.5-bolt-e4b',
    ]);
    expect(fallbackEvents).toHaveLength(1);

    await generateText({
      ...options,
      model: 'nvidia:nvidia/nemotron-3.5-bolt-e4b',
      attachments: [{ kind: 'image', data: 'AA==', mimeType: 'image/png', name: 'example.png' }],
    });
    expect(calls.at(-1)).toEqual({ model: 'moonshotai/kimi-k3.1-pro', images: 1 });
    await expect(generateText({ ...options, autoFallback: false })).rejects.toThrow('timed out');
    expect(calls.at(-1).model).toBe('stepfun-ai/step-5-preview');
  } finally {
    initProviders(process.env, { allowEmpty: true });
  }
});

test('the Patcher restores Select and its dependency without calling a model', async () => {
  const files = baseTemplate().map((file) => {
    if (file.path !== 'package.json') return file;
    const manifest = JSON.parse(file.content);
    delete manifest.dependencies['@radix-ui/react-select'];
    return { ...file, content: JSON.stringify(manifest) };
  });
  const app = {
    path: 'src/App.tsx',
    language: 'typescript',
    content: `import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
export default function App() {
  return <Select defaultValue="low"><SelectTrigger><SelectValue /></SelectTrigger>
    <SelectContent><SelectItem value="low">Low</SelectItem><SelectItem value="high">High</SelectItem></SelectContent>
  </Select>;
}`,
  };
  files.push(app, { path: 'src/lib/utils.js', content: SHADCN_FILES['src/lib/utils.js'], language: 'javascript' });
  const repaired = await runPatcherPipeline({
    projectId: 'select-regression',
    files,
    retryCount: 1,
    errorMessage: 'virtual-file:src/App.tsx:1:67 - Could not resolve "@/components/ui/select"',
    onEvent() {},
  });
  expect(repaired.retryCount).toBe(1);
  expect(repaired.escalated).toBe(false);
  expect(repaired.updatedFiles.find((file) => file.path === app.path)).toEqual(app);
  const manifest = JSON.parse(repaired.updatedFiles.find((file) => file.path === 'package.json').content);
  expect(manifest.dependencies['@radix-ui/react-select']).toBeTruthy();
  expect((await bundleProjectFiles(repaired.updatedFiles)).ok).toBe(true);
});
