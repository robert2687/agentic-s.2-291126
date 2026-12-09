import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import crypto from 'crypto';
import { z } from 'zod';
import { DesignPaletteSchema, VisualDirectionSchema, projectFingerprint, type GenerationMode, type GenerationStage, type QualityReport } from '../../shared/quality.js';
import { getEnvironmentValue } from '../llm/registry.js';
import { routingStage } from '../llm/routing.js';
import { reviewProject } from '../qa/review.js';
import { BackendPlanSchema, materializeBackend, type BackendPlan } from './backend.js';
import { componentPlanSchema, components, loadComponentRegistry, materializeComponents, type ComponentPlan, type ComponentRegistry } from './components.js';
import {
  ArchitectureArtifactSchema,
  DesignSystemArtifactSchema,
  GeneratedFilesOutputSchema,
  PatchOutputSchema,
  PrdArtifactSchema,
  repairArchitecture,
  repairDesignSystem,
} from '../../shared/schemas.js';
import type {
  AgentConfig,
  AgentEvent,
  AgentId,
  AgentStatus,
  ArchitectureArtifact,
  AttachmentPayload,
  DesignSystemArtifact,
  PatchResult,
  PrdArtifact,
  ProjectFile,
  ProjectState,
  TokenUsage,
  BundleResponse,
} from '../../shared/types.js';
import { AUTO_MODEL_ID } from '../../shared/types.js';
import {
  generateStructuredJson,
  generateText,
  getDefaultModelForAgent,
  Type,
  AGENT_MODEL_ENV,
} from '../gemini.js';
import { bundleProjectFiles, repairRelativeImports } from '../previewBundler.js';
import { studioStore } from '../store.js';
import { isSafePath, parseFiles } from './parse.js';
import { restoreMissingSelect, SHADCN_FILES } from './shadcn.js';
import { ALLOWED_DEPS, baseTemplate, inferLanguage } from './template.js';

export type EventEmitterFn = (event: AgentEvent) => void;

type ResolvedAgentConfig = AgentConfig & { autoFallback: boolean };

function makeEvent(
  agent: GenerationStage,
  status: AgentStatus,
  message: string,
  filesChanged: string[] = []
): AgentEvent {
  return {
    id: `evt-${crypto.randomUUID().slice(0, 8)}`,
    agent,
    status,
    message,
    timestamp: new Date().toISOString(),
    filesChanged,
  };
}

function isStructuredOutputFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'ZodError' ||
    err.name === 'SyntaxError' ||
    err.message === 'Model did not return JSON'
  );
}

function getAgentConfig(
  agentId: AgentId,
  overrides?: Record<string, { systemPrompt?: string; model?: string; temperature?: number }>,
  fallbackModel?: string
): ResolvedAgentConfig {
  const base = studioStore.listAgents().find((a) => a.id === agentId)!;
  const ov = overrides?.[agentId];
  const requestedModel = ov?.model ?? fallbackModel ?? base.model;
  const resolvedModel =
    !requestedModel || requestedModel === AUTO_MODEL_ID
      ? base.model && base.model !== AUTO_MODEL_ID
        ? base.model
        : getDefaultModelForAgent(agentId)
      : requestedModel;
  return {
    ...base,
    systemPrompt: ov?.systemPrompt ?? base.systemPrompt,
    model: resolvedModel,
    autoFallback: requestedModel === AUTO_MODEL_ID,
    temperature: ov?.temperature ?? base.temperature,
  };
}

function applyPatchesToFiles(
  files: ProjectFile[],
  patchOutput: {
    patches: Array<{ path: string; search: string; replace: string; explanation: string }>;
    updatedFiles?: ProjectFile[];
  }
): { nextFiles: ProjectFile[]; changedPaths: string[] } {
  const fileMap = new Map<string, ProjectFile>(files.map((f) => [f.path, { ...f }]));
  const changedPaths = new Set<string>();

  for (const patch of patchOutput.patches) {
    const cleanPath = patch.path.trim().replace(/^\.?\//, '');
    if (!isSafePath(cleanPath) || /^src\/lib\/api[.-]/.test(cleanPath)) continue;
    const existing = fileMap.get(cleanPath);
    if (existing && patch.search && existing.content.includes(patch.search)) {
      existing.content = existing.content.replace(patch.search, patch.replace);
      fileMap.set(cleanPath, existing);
      changedPaths.add(cleanPath);
    }
  }

  if (Array.isArray(patchOutput.updatedFiles)) {
    for (const updated of patchOutput.updatedFiles) {
      const cleanPath = updated.path.trim().replace(/^\.?\//, '');
      if (!isSafePath(cleanPath) || /^src\/lib\/api[.-]/.test(cleanPath)) continue;
      fileMap.set(cleanPath, { ...updated, path: cleanPath });
      changedPaths.add(cleanPath);
    }
  }

  return {
    nextFiles: Array.from(fileMap.values()),
    changedPaths: Array.from(changedPaths),
  };
}

function mergeGeneratedWithTemplate(
  parsedMap: Record<string, string>,
  title?: string,
  requestedDeps?: Record<string, string>,
  plan?: ComponentPlan,
  backend?: BackendPlan,
  design?: DesignSystemArtifact,
  registry: ComponentRegistry = components
): ProjectFile[] {
  const safeExtraDeps: Record<string, string> = {};
  if (requestedDeps) {
    for (const name of Object.keys(requestedDeps)) {
      if (ALLOWED_DEPS[name]) {
        safeExtraDeps[name] = ALLOWED_DEPS[name];
      }
    }
  }

  const curated = materializeComponents(plan, registry);
  for (const name of curated.dependencies) safeExtraDeps[name] = ALLOWED_DEPS[name];
  if (safeExtraDeps.recharts) safeExtraDeps['react-is'] = ALLOWED_DEPS['react-is'];

  const entryExt = parsedMap['src/App.jsx'] && !parsedMap['src/App.tsx'] ? 'jsx' : 'tsx';
  const templateFiles = baseTemplate({ title, extraDeps: safeExtraDeps, entryExt, backend: Boolean(backend) });
  const fileMap = new Map<string, ProjectFile>(templateFiles.map((f) => [f.path, f]));
  const stylesheet = fileMap.get('src/index.css');
  if (stylesheet && design) {
    stylesheet.content += designTokens(design);
  }
  for (const file of [...curated.files, ...(backend ? materializeBackend(backend) : [])]) {
    fileMap.set(file.path, file);
  }

  for (const [filePath, content] of Object.entries(SHADCN_FILES)) {
    if (!isSafePath(filePath)) continue;
    fileMap.set(filePath, {
      path: filePath,
      language: inferLanguage(filePath),
      content,
    });
  }

  for (const [filePath, content] of Object.entries(parsedMap)) {
    if (!isSafePath(filePath) || (filePath !== 'src/App.tsx' && filePath !== 'src/App.jsx' &&
      (!filePath.startsWith('src/') || fileMap.has(filePath)))) continue;
    fileMap.set(filePath, {
      path: filePath,
      language: inferLanguage(filePath),
      content,
    });
  }

  return Array.from(fileMap.values());
}

function designTokens(design: DesignSystemArtifact) {
  function channels(color: string) {
    const hex = color.slice(1);
    const [r, g, b] = [0, 2, 4].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    const lightness = (max + min) / 2;
    const hue = !delta ? 0 : max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    const saturation = delta ? delta / (1 - Math.abs(2 * lightness - 1)) : 0;
    return `${Math.round((hue * 60 + 360) % 360)} ${Math.round(saturation * 100)}% ${Math.round(lightness * 100)}%`;
  }
  function foreground(hex: string) {
    const channels = hex.slice(1).match(/../g)?.map((pair) => {
      const value = Number.parseInt(pair, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }) ?? [0, 0, 0];
    const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    return luminance > 0.179 ? '0 0% 6%' : '0 0% 100%';
  }
  function colorRule(selector: string, value: DesignSystemArtifact['palette']) {
    const palette = DesignPaletteSchema.safeParse(value);
    if (!palette.success) return '';
    const { background, surface, text, primary, accent } = palette.data;
    const tokens = {
      background: channels(background), foreground: channels(text),
      card: channels(surface), 'card-foreground': channels(text),
      primary: channels(primary), 'primary-foreground': foreground(primary),
      ring: channels(primary), accent: channels(accent), 'accent-foreground': foreground(accent),
    };
    return `${selector} {
${Object.entries(tokens).map(([key, channels]) => `  --${key}: ${channels};`).join('\n')}
}`;
  }
  const fonts = [design.typography.bodyFont, design.typography.displayFont, design.typography.monoFont];
  const families = fonts.map((font, index) => {
    const fallback = ['system-ui, sans-serif', 'system-ui, sans-serif', 'ui-monospace, monospace'][index];
    return /^[a-z0-9][a-z0-9 -]{0,50}$/i.test(font) ? `"${font}", ${fallback}` : fallback;
  });
  const alternate = design.direction?.themePalettes?.map(({ scheme, palette }) =>
    colorRule(`.${scheme}, [data-theme="${scheme}"]`, palette)
  ).join('\n') ?? '';
  return `
${colorRule(':root', design.palette)}
${alternate}
:root {
  --studio-body-font: ${families[0]};
  --studio-display-font: ${families[1]};
  --studio-mono-font: ${families[2]};
}
body { font-family: var(--studio-body-font); }
h1, h2, h3 { font-family: var(--studio-display-font); }
code, pre { font-family: var(--studio-mono-font); }
`;

}

const PipelineAnnotation = Annotation.Root({
  projectId: Annotation<string>,
  mode: Annotation<GenerationMode>,
  componentPlan: Annotation<ComponentPlan | undefined>,
  backend: Annotation<BackendPlan | undefined>,
  bundle: Annotation<BundleResponse | undefined>,
  quality: Annotation<QualityReport | undefined>,
  prompt: Annotation<string>,
  stack: Annotation<string[]>,
  model: Annotation<string>,
  attachments: Annotation<AttachmentPayload[] | undefined>,
  projectAssets: Annotation<ProjectFile[] | undefined>,
  prd: Annotation<PrdArtifact | undefined>,
  designSystem: Annotation<DesignSystemArtifact | undefined>,
  architecture: Annotation<ArchitectureArtifact | undefined>,
  files: Annotation<ProjectFile[]>,
  logs: Annotation<AgentEvent[]>,
  buildErrors: Annotation<string[]>,
  retryCount: Annotation<number>,
  escalated: Annotation<boolean>,
  lastPatchResult: Annotation<PatchResult | undefined>,
});

type PipelineState = typeof PipelineAnnotation.State;

const PREVIEW_STATE_RULE =
  'Render usable content or an empty state on first load. Local-only stores need no loading screen. If initialization is asynchronous, handle success and failure and always leave the loading state. Browser storage can be unavailable in the sandboxed preview, so keep the UI usable with in-memory state.';

const CONCISE_PRD_RULE = 'Return only the PRD JSON. Use short, specific statements for features, user flows, and constraints. Include every essential requirement. Omit implementation plans and commentary.';

function trackUsage() {
  const usage: TokenUsage = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    source: 'provider',
  };
  let pricingMissing = false;
  return {
    usage,
    onUsage(reported?: Pick<TokenUsage, 'inputTokens' | 'outputTokens' | 'totalTokens' | 'estimatedCostUsd'>) {
      if (reported?.estimatedCostUsd === undefined) {
        pricingMissing = true;
        delete usage.estimatedCostUsd;
      } else if (!pricingMissing) {
        usage.estimatedCostUsd = (usage.estimatedCostUsd ?? 0) + reported.estimatedCostUsd;
      }
      if (!reported) {
        usage.partial = true;
        return;
      }
      usage.inputTokens += reported.inputTokens;
      usage.outputTokens += reported.outputTokens;
      usage.totalTokens += reported.totalTokens;
    },
  };
}

function createGraphNodes(
  emit: EventEmitterFn,
  overrides?: Record<string, { systemPrompt?: string; model?: string; temperature?: number }>,
  signal?: AbortSignal,
  autoFallbacks = new Map<string, string>(),
  onUsage?: ReturnType<typeof trackUsage>['onUsage'],
  registry: ComponentRegistry = components
) {
  const recordEvent = (state: PipelineState, event: AgentEvent): AgentEvent[] => {
    emit(event);
    return [...state.logs, event];
  };
  const reportAutoFallback =
    (agent: AgentId, record: (event: AgentEvent) => void) =>
    (timedOutModel: string, fallbackModel: string) => {
      const event = makeEvent(
        agent,
        'running',
        `Timed out using ${timedOutModel}; retrying with ${fallbackModel}.`
      );
      emit(event);
      record(event);
    };

  const plannerNode = async (state: PipelineState): Promise<Partial<PipelineState>> => {
    const cfg = getAgentConfig('planner', overrides, state.model);
    let logs = recordEvent(
      state,
      makeEvent('planner', 'running', 'Analyzing prompt and defining PRD...')
    );

    try {
      const prd = await generateStructuredJson({
        onUsage,
        model: cfg.model,
        systemInstruction: `${cfg.systemPrompt}\n${CONCISE_PRD_RULE}`,
        attachments: state.attachments,
        temperature: cfg.temperature,
        maxTokens: state.mode === 'premium' ? 4_096 : 2_048,
        signal,
        autoFallback: cfg.autoFallback,
        autoFallbacks,
        onAutoFallback: reportAutoFallback('planner', (event) => {
          logs = [...logs, event];
        }),
        zodSchema: PrdArtifactSchema,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            appName: { type: Type.STRING },
            tagline: { type: Type.STRING },
            summary: { type: Type.STRING },
            features: { type: Type.ARRAY, items: { type: Type.STRING } },
            userFlows: { type: Type.ARRAY, items: { type: Type.STRING } },
            constraints: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['appName', 'tagline', 'summary', 'features', 'userFlows', 'constraints'],
        },
        prompt: `Target stack: ${state.stack.join(', ')}.\nProduce a focused, buildable PRD for a rich single-page React web application.${
          state.attachments?.length
            ? `\nIncorporate details from the ${state.attachments.length} attached reference file(s)/image(s).`
            : ''
        }\n\n<user_idea>\n${state.prompt}\n</user_idea>`,
      });

      logs = [
        ...logs,
        (() => {
          const ev = makeEvent(
            'planner',
            'done',
            `PRD finalized for "${prd.appName}" (${prd.features.length} features, ${prd.userFlows.length} user flows).`
          );
          emit(ev);
          return ev;
        })(),
      ];

      return { prd, logs };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logs = [
        ...logs,
        (() => {
          const ev = makeEvent('planner', 'error', `Planner failed: ${msg}`);
          emit(ev);
          return ev;
        })(),
      ];
      throw err;
    }
  };

  const designerNode = async (state: PipelineState): Promise<Partial<PipelineState>> => {
    const cfg = getAgentConfig('designer', overrides, state.model);
    let logs = recordEvent(
      state,
      makeEvent('designer', 'running', `Synthesizing visual design tokens and component kit...`)
    );
    let designerRepairs: string[] = [];

    try {
      const designSystem = await generateStructuredJson({
        onUsage,
        model: cfg.model,
        systemInstruction: cfg.systemPrompt,
        attachments: state.attachments?.filter((a) => a.kind === 'image'),
        temperature: cfg.temperature,
        signal,
        autoFallback: cfg.autoFallback,
        autoFallbacks,
        onAutoFallback: reportAutoFallback('designer', (event) => {
          logs = [...logs, event];
        }),
        zodSchema: DesignSystemArtifactSchema.extend({ direction: VisualDirectionSchema, palette: DesignPaletteSchema }),
        repair: state.mode === 'fast' ? (raw) => repairDesignSystem(raw) : undefined,
        onRepair: (repairs) => {
          designerRepairs = repairs;
        },
        prompt: `PRD:\n${JSON.stringify(state.prd, null, 2)}\nStack: ${state.stack.join(', ')}\nDesign a distinctive, production-grade visual system for this product and its real use scene. Choose light or dark intentionally; define accessible, high-contrast color tokens, a coherent type hierarchy, a consistent spacing rhythm, and reusable components that serve the actual user flows. Avoid a generic dark-dashboard look unless the product context calls for it.${
          state.attachments?.some((a) => a.kind === 'image')
            ? ' matching the visual style and layout of any attached reference images'
            : ''
        }.

You are the Design Director. Develop a product-specific visual identity grounded in user needs and reference imagery. Use an intentional light or dark theme, meaningful hierarchy, practical breakpoints, keyboard focus, readable contrast, and restrained motion. Avoid generic blue palettes, decorative controls, repeated cards, and unmotivated effects. Return all fields in this JSON schema: ${JSON.stringify(z.toJSONSchema(DesignSystemArtifactSchema.extend({ direction: VisualDirectionSchema, palette: DesignPaletteSchema })))}.`,
      });

      const doneEv = makeEvent(
        'designer',
        'done',
        `Design system ready${designerRepairs.length ? ` · auto-repaired fields: ${designerRepairs.join(', ')}` : ''} (${designSystem.components.length} components, primary ${designSystem.palette.primary}).`
      );
      emit(doneEv);
      logs = [...logs, doneEv];
      return { designSystem, logs };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const errEv = makeEvent('designer', 'error', `Visual Designer failed: ${msg}`);
      emit(errEv);
      if (!isStructuredOutputFailure(err)) {
        throw err;
      }
      // Last-resort fallback: never let a partially-valid Visual Designer response stop the whole
      // pipeline after repeated malformed model output. Provider, authentication, and abort
      // failures remain fatal and are surfaced to the caller.
      console.warn('[designer] Repeated validation failures; continuing with fallback design-system defaults.', {
        reason: msg,
      });
      const { value: fallbackDesignSystem } = repairDesignSystem({});
      const doneEv = makeEvent(
        'designer',
        'done',
        'Design system ready (fallback defaults applied after repeated validation failures).'
      );
      emit(doneEv);
      logs = [...logs, errEv, doneEv];
      return { designSystem: fallbackDesignSystem, logs };
    }
  };

  const architectNode = async (state: PipelineState): Promise<Partial<PipelineState>> => {
    const cfg = getAgentConfig('architect', overrides, state.model);
    let logs = recordEvent(
      state,
      makeEvent('architect', 'running', `Mapping file tree, dependencies, and TypeScript schemas...`)
    );

    try {
      const architecture = await generateStructuredJson({
        onUsage,
        model: cfg.model,
        systemInstruction: cfg.systemPrompt,
        temperature: cfg.temperature,
        signal,
        autoFallback: cfg.autoFallback,
        autoFallbacks,
        onAutoFallback: reportAutoFallback('architect', (event) => {
          logs = [...logs, event];
        }),
        zodSchema: ArchitectureArtifactSchema,
        repair: (raw) => repairArchitecture(raw),
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            backendRequired: { type: Type.BOOLEAN },
            fileTree: { type: Type.ARRAY, items: { type: Type.STRING } },
            dependencies: {
              type: Type.OBJECT,
              properties: {
                react: { type: Type.STRING },
                'react-dom': { type: Type.STRING },
                'lucide-react': { type: Type.STRING },
              },
            },
            dataModels: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  fields: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['name', 'fields'],
              },
            },
            interfaces: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['backendRequired', 'fileTree', 'dependencies', 'dataModels', 'interfaces'],
        },
        prompt: `PRD:\n${JSON.stringify(state.prd, null, 2)}\nDesign System:\n${JSON.stringify(state.designSystem, null, 2)}\nDefine a clean modular React + Vite + TypeScript file tree. Set backendRequired to true for requested persistent server data or CRUD APIs. Browser-local persistence alone does not require a backend. The host supplies these files: ${Object.keys(SHADCN_FILES).join(', ')}. Add any other component used by the app to the file tree. Keep runtime package imports limited to react, react-dom, and ${Object.keys(ALLOWED_DEPS).join(', ')}.`,
      });

      const doneEv = makeEvent(
        'architect',
        'done',
        `Architecture mapped (${architecture.fileTree.length} files, ${architecture.dataModels.length} data models).`
      );
      emit(doneEv);
      logs = [...logs, doneEv];
      return { architecture, logs };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const errEv = makeEvent('architect', 'error', `Architect failed: ${msg}`);
      emit(errEv);
      throw err;
    }
  };

  const coderNode = async (state: PipelineState): Promise<Partial<PipelineState>> => {
    const cfg = getAgentConfig('coder', overrides, state.model);
    let logs = recordEvent(
      state,
      makeEvent('coder', 'running', `Generating complete TypeScript, React, and Tailwind modules...`)
    );

    const allowedList = ['react', 'react-dom', 'react-dom/client', ...Object.keys(ALLOWED_DEPS)].join(', ');
    const coderSystem = `${cfg.systemPrompt}

Output format (strict). For EVERY file under src/ (except src/main.tsx and src/index.css, which already exist), output:
<<<FILE: src/App.tsx>>>
...full file contents...
<<<END>>>
No markdown fences, no prose outside <<<FILE: ...>>> blocks.`;

    const coderPrompt = `Generate the COMPLETE runnable React + TypeScript + Tailwind application modules under src/.
Available packages: ${allowedList}. Do NOT import any other external package!
The host supplies these files: ${Object.keys(SHADCN_FILES).join(', ')}. Any other local component you import must be included in your output.

Component plan:
${JSON.stringify(state.componentPlan)}
Selected registry modules:
${materializeComponents(state.componentPlan, registry).files.map((file) => file.path).join(', ')}
${state.backend ? `Use apiRequest from "@/lib/api" for backend data. It accepts /api/<collection> for GET or POST and /api/<collection>/<id> for GET, PATCH or DELETE. POST/PATCH options are { method, body }. Wire real user interactions and render loading, empty and error states. The validated API contract is: ${JSON.stringify(state.backend)}` : ''}

PRD:
${JSON.stringify(state.prd, null, 2)}

Design System:
${JSON.stringify(state.designSystem, null, 2)}

Architecture:
${JSON.stringify(state.architecture, null, 2)}

Original idea:
<user_idea>
${state.prompt}
</user_idea>

STRICT RULES:
1. Must output src/App.tsx exporting default function App() cleanly (plus modular components under src/components/* if needed).
2. src/main.tsx, src/index.css, index.html, vite.config.ts, and package.json are managed automatically; do NOT output them.
3. Every file must be 100% complete with realistic domain data, working state, interactive controls, filters, forms/actions, and zero TODOs or placeholders.
4. Build a production-quality, product-specific interface with a clear information hierarchy, deliberate spacing, responsive layouts, accessible labels and keyboard focus, and meaningful empty/loading/error states.
5. Treat the Design System as the visual contract: apply its palette, typography, and spacing consistently. Make the primary task and action immediately clear; use density and navigation appropriate to the product rather than adding an app shell by default. If choosing dark, scope the \`dark\` class to the app root; the host theme starts light.
6. Give the product a distinct, cohesive composition. Avoid generic dashboard scaffolds, repeated same-size card grids, oversized KPI tiles, nested cards, decorative gradients/glows, and a dark theme unless the brief earns them. Use realistic, internally consistent data and a restrained accent color.
7. Calculate every relative import from the importing file's directory, match file-name casing exactly, and ensure the target exists in the Architecture file tree. For example, \`src/components/layout/AppLayout.tsx\` reaches \`src/store/useAppStore.ts\` with \`../../store/useAppStore\`.
8. Build crisp inline SVG charts or Tailwind UI directly—never import chart libraries.
9. ${PREVIEW_STATE_RULE}`;

    try {
      let parsedMap: Record<string, string> = {};
      for (let attempt = 1; attempt <= 2 && !parsedMap['src/App.tsx'] && !parsedMap['src/App.jsx']; attempt++) {
        const raw = await generateText({
          onUsage,
          model: cfg.model,
          systemInstruction: coderSystem,
          prompt: coderPrompt,
          attachments: state.attachments,
          temperature: cfg.temperature,
          maxTokens: 24000,
          signal,
          autoFallback: cfg.autoFallback,
          autoFallbacks,
          onAutoFallback: reportAutoFallback('coder', (event) => {
            logs = [...logs, event];
          }),
        });
        parsedMap = parseFiles(raw);
      }

      if (!parsedMap['src/App.tsx'] && !parsedMap['src/App.jsx']) {
        // Fallback to structured JSON output if model returned JSON instead of <<<FILE: ...>>> blocks
        const output = await generateStructuredJson({
          onUsage,
          model: cfg.model,
          systemInstruction: cfg.systemPrompt,
          attachments: state.attachments,
          temperature: cfg.temperature,
          maxTokens: 24000,
          signal,
          autoFallback: cfg.autoFallback,
          autoFallbacks,
          onAutoFallback: reportAutoFallback('coder', (event) => {
            logs = [...logs, event];
          }),
          zodSchema: GeneratedFilesOutputSchema,
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              files: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    path: { type: Type.STRING },
                    language: { type: Type.STRING },
                    content: { type: Type.STRING },
                  },
                  required: ['path', 'language', 'content'],
                },
              },
            },
            required: ['files'],
          },
          prompt: `${coderPrompt}\nReturn JSON { "files": [{ "path": "src/App.tsx", "language": "typescript", "content": "..." }] }.`,
        });
        for (const f of output.files) {
          const clean = f.path.trim().replace(/^\.?\//, '');
          if (isSafePath(clean)) {
            parsedMap[clean] = f.content;
          }
        }
      }

      if (!parsedMap['src/App.tsx'] && !parsedMap['src/App.jsx']) {
        throw new Error('Coder did not produce src/App.tsx.');
      }

      const files = mergeGeneratedWithTemplate(
        parsedMap,
        state.prd?.appName,
        state.architecture?.dependencies,
        state.componentPlan,
        state.backend,
        state.designSystem,
        registry
      ).concat(state.projectAssets ?? []);
      const changed = files.map((f) => f.path);
      const doneEv = makeEvent(
        'coder',
        'done',
        `Generated ${files.length} complete project files.`,
        changed
      );
      emit(doneEv);
      logs = [...logs, doneEv];
      return { files, logs };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const errEv = makeEvent('coder', 'error', `Coder failed: ${msg}`);
      emit(errEv);
      throw err;
    }
  };

  const validateBuildNode = async (state: PipelineState): Promise<Partial<PipelineState>> => {
    const restored = restoreMissingSelect(state.files);
    const importRepair = repairRelativeImports(restored.files);
    let logs = state.logs;
    if (restored.changedPaths.length > 0) {
      logs = recordEvent(
        state,
        makeEvent('coder', 'done', 'Restored the bundled Select component.', restored.changedPaths)
      );
    }
    if (importRepair.repairedCount > 0) {
      const event = makeEvent(
        'coder',
        'done',
        `Corrected ${importRepair.repairedCount} relative import path(s) to match existing project files.`,
        importRepair.changedPaths
      );
      emit(event);
      logs = [...logs, event];
    }

    const bundle = await bundleProjectFiles(importRepair.files, { production: Boolean(state.mode), strict: Boolean(state.mode) });
    if (bundle.ok) {
      return { files: importRepair.files, logs, buildErrors: [], escalated: false, bundle };
    }
    const formattedErrors = (bundle.errors ?? []).map(
      (e) => `${e.file}:${e.line}:${e.column} - ${e.text}`
    );
    const repeatedErrors =
      state.retryCount > 0 &&
      state.buildErrors.length === formattedErrors.length &&
      state.buildErrors.every((error, index) => error === formattedErrors[index]);
    let escalated = state.escalated;
    if (repeatedErrors && !escalated) {
      escalated = true;
      const event = makeEvent(
        'patcher',
        'error',
        'Stopping retries because the build errors did not change after a patch attempt.'
      );
      emit(event);
      logs = [...logs, event];
    }
    return { files: importRepair.files, logs, buildErrors: formattedErrors, escalated, bundle };
  };

  const patcherNode = async (state: PipelineState): Promise<Partial<PipelineState>> => {
    const cfg = getAgentConfig('patcher', overrides, state.model);
    const attemptNum = state.retryCount + 1;
    const errorSummary = state.buildErrors.join('\n');

    let logs = recordEvent(
      state,
      makeEvent(
        'patcher',
        'running',
        `Attempt ${attemptNum}/3: Diagnosing error and synthesizing minimal diff...`
      )
    );

    const srcOnlyBlocks = state.files
      .filter(
        (f) => f.path.startsWith('src/') && f.language !== 'binary' && !f.content.startsWith('data:')
      )
      .map((f) => `<<<FILE: ${f.path}>>>\n${f.content}\n<<<END>>>`)
      .join('\n\n');

    try {
      let nextFiles = state.files;
      let changedPaths: string[] = [];
      let patchResult: PatchResult | undefined;

      try {
        const patchOut = await generateStructuredJson({
          onUsage,
          model: cfg.model,
          systemInstruction: cfg.systemPrompt,
          temperature: cfg.temperature,
          maxTokens: 24000,
          signal,
          autoFallback: cfg.autoFallback,
          autoFallbacks,
          onAutoFallback: reportAutoFallback('patcher', (event) => {
            logs = [...logs, event];
          }),
          zodSchema: PatchOutputSchema,
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              rootCause: { type: Type.STRING },
              patches: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    path: { type: Type.STRING },
                    search: { type: Type.STRING },
                    replace: { type: Type.STRING },
                    explanation: { type: Type.STRING },
                  },
                  required: ['path', 'search', 'replace', 'explanation'],
                },
              },
            },
            required: ['summary', 'rootCause', 'patches'],
          },
          prompt: `Fix the following build/runtime error(s) in the project files under src/.
ERROR / STACK TRACE:
${errorSummary.slice(-6000)}

CURRENT PROJECT FILES:
${srcOnlyBlocks}

Return minimal, exact search/replace patches where "search" matches an exact substring in the target file under src/ and "replace" fixes the bug cleanly. If an import is unresolved, change it to an existing module or provide the missing file in updatedFiles. The host ships only these UI modules: ${Object.keys(SHADCN_FILES).join(', ')}.`,
        });

        const applied = applyPatchesToFiles(state.files, patchOut);
        if (applied.changedPaths.length > 0) {
          nextFiles = applied.nextFiles;
          changedPaths = applied.changedPaths;
          patchResult = {
            summary: patchOut.summary,
            rootCause: patchOut.rootCause,
            patches: patchOut.patches,
            updatedFiles: nextFiles,
          };
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        // Fall through to full-file <<<FILE: ...>>> patcher mode
      }

      if (changedPaths.length === 0) {
        const allowedList = ['react', 'react-dom', ...Object.keys(ALLOWED_DEPS)].join(', ');
        const rawPatched = await generateText({
          onUsage,
          model: cfg.model,
          systemInstruction: `You fix runtime and build errors in a React + Vite + Tailwind project.
You get the error log and the current files. Find the root cause and output ONLY the files that must change, COMPLETE (not diffs), in this exact format:
<<<FILE: src/App.tsx>>>
...full file contents...
<<<END>>>
Rules: minimal changes, keep behaviour, only edit files under src/, do not add packages other than: ${allowedList}. No explanations.`,
          temperature: cfg.temperature,
          maxTokens: 24000,
          signal,
          autoFallback: cfg.autoFallback,
          autoFallbacks,
          onAutoFallback: reportAutoFallback('patcher', (event) => {
            logs = [...logs, event];
          }),
          prompt: `ERROR LOG:\n${errorSummary.slice(-6000)}\n\nCURRENT FILES:\n${srcOnlyBlocks}`,
        });

        const parsedPatched = parseFiles(rawPatched);
        const fileMap = new Map<string, ProjectFile>(state.files.map((f) => [f.path, { ...f }]));
        for (const [filePath, content] of Object.entries(parsedPatched)) {
          fileMap.set(filePath, {
            path: filePath,
            language: inferLanguage(filePath),
            content,
          });
          changedPaths.push(filePath);
        }
        nextFiles = Array.from(fileMap.values());
        patchResult = {
          summary: `Replaced ${changedPaths.join(', ')}`,
          rootCause: errorSummary.split('\n')[0] || 'Build/runtime error',
          patches: changedPaths.map((p) => ({
            path: p,
            search: '',
            replace: '',
            explanation: `Updated ${p} to resolve build/runtime error`,
          })),
          updatedFiles: nextFiles,
        };
      }

      if (changedPaths.length === 0 || !patchResult) {
        throw new Error('Patcher returned no valid file changes');
      }

      const doneEv = makeEvent(
        'patcher',
        'done',
        `Applied patch (${patchResult.summary}): ${patchResult.rootCause}`,
        changedPaths
      );
      emit(doneEv);
      logs = [...logs, doneEv];

      return {
        files: nextFiles,
        logs,
        retryCount: attemptNum,
        lastPatchResult: patchResult,
      };
    } catch (err) {
      if (signal?.aborted) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      const errEv = makeEvent('patcher', 'error', `Patcher attempt ${attemptNum} failed: ${msg}`);
      emit(errEv);
      return {
        logs: [...logs, errEv],
        retryCount: attemptNum,
        escalated: attemptNum >= 3,
      };
    }
  };

  return {
    plannerNode,
    designerNode,
    architectNode,
    coderNode,
    validateBuildNode,
    patcherNode,
  };
}

/**
 * Executes the full 5-agent LangGraph.js pipeline (Planner -> Visual Designer -> Architect -> Coder -> Build Validation / Patcher retry loop).
 */
export async function runGenerationPipeline(params: {
  projectId?: string;
  qualityMode?: GenerationMode;
  costConsent?: boolean;
  prompt: string;
  stack: string[];
  model?: string;
  attachments?: AttachmentPayload[];
  projectAssets?: ProjectFile[];
  agentOverrides?: Record<string, { systemPrompt?: string; model?: string; temperature?: number }>;
  signal?: AbortSignal;
  onEvent: EventEmitterFn;
}): Promise<ProjectState> {
  const projectId = params.projectId || `proj-${crypto.randomUUID().slice(0, 8)}`;
  const model = params.model?.trim() || AUTO_MODEL_ID;
  const started = Date.now();
  const mode = params.qualityMode ?? 'professional';
  const { usage, onUsage } = trackUsage();
  const logs: AgentEvent[] = [];
  const failed = new Set<string>();
  const emit = (event: AgentEvent) => {
    logs.push(event);
    params.onEvent(event);
  };
  const labels: Record<GenerationStage, string> = {
    planner: 'Product Planner', designer: 'Design Director', architect: 'Software Architect',
    components: 'Component Specialist', backend: 'Backend Engineer', coder: 'Frontend Engineer',
    validator: 'Build Validator', patcher: 'Automated Repair', 'functional-qa': 'Functional QA',
    'visual-qa': 'Visual QA', optimization: 'Final Optimization',
  };
  const storedAgents = studioStore.listAgents();
  const runStage = async <T>(stage: GenerationStage, task: () => Promise<T>): Promise<T> => {
    params.signal?.throwIfAborted();
    const stageStarted = Date.now();
    const base = storedAgents.find((agent) => agent.id === stage);
    const envVariable = base ? AGENT_MODEL_ENV[base.id] : undefined;
    const preferred = envVariable
      ? getEnvironmentValue(`${envVariable}_2`) ?? getEnvironmentValue(envVariable) ??
        (base && base.model !== getDefaultModelForAgent(base.id) ? base.model : undefined)
      : undefined;
    emit(makeEvent(stage, 'running', `${labels[stage]} started`));
    try {
      const result = await routingStage.run({
        mode, stage, failed, preferred,
        costConsent: params.costConsent,
        report: (details) => emit({ ...makeEvent(stage, details.status, details.message), ...details }),
      }, task);
      emit({ ...makeEvent(stage, 'done', `${labels[stage]} finished`), durationMs: Date.now() - stageStarted });
      return result;
    } catch (error) {
      emit({ ...makeEvent(stage, 'error', error instanceof Error ? error.message : String(error)),
        durationMs: Date.now() - stageStarted });
      throw error;
    }
  };
  const registry = loadComponentRegistry();
  const nodes = createGraphNodes(emit, params.agentOverrides, params.signal, undefined, onUsage, registry);
  const wrap = (stage: GenerationStage, node: (state: PipelineState) => Promise<Partial<PipelineState>>) =>
    (state: PipelineState) => runStage(stage, () => node(state));

  const newAgentOptions = {
    model: model === AUTO_MODEL_ID ? undefined : model,
    autoFallback: model === AUTO_MODEL_ID,
    signal: params.signal, onUsage,
  };
  const graph = new StateGraph(PipelineAnnotation)
    .addNode('planner', wrap('planner', nodes.plannerNode))
    .addNode('designer', wrap('designer', nodes.designerNode))
    .addNode('architect', wrap('architect', nodes.architectNode))
    .addNode('components', wrap('components', async (state) => ({
      componentPlan: await generateStructuredJson({
        ...newAgentOptions, zodSchema: componentPlanSchema(registry), maxTokens: 1800,
        systemInstruction: 'Select a small complementary set of components that serve this application. Choose charts only for meaningful quantitative data. Use emphasis and motion sparingly. Return JSON with selected IDs and rationale.',
        prompt: `BRIEF ${JSON.stringify(state.prd)}
DESIGN ${JSON.stringify(state.designSystem)}
ARCHITECTURE ${JSON.stringify(state.architecture)}
REGISTRY ${JSON.stringify(Object.fromEntries(Object.entries(registry).map(([id, entry]) => [id, { library: entry.library, use: entry.use }])))}`,
      }),
    })))
    .addNode('engineerBackend', wrap('backend', async (state) => ({
      backend: await generateStructuredJson({
        ...newAgentOptions, zodSchema: BackendPlanSchema, maxTokens: 4000,
        systemInstruction: 'Design the server-side data contract for the product. The host implements persistent REST CRUD, request validation, and response errors. Declare required fields and realistic seed records. Reserve id for the host, use only string, number, or boolean fields, and do not claim integrations or authentication. Return JSON.',
        prompt: `BRIEF ${JSON.stringify(state.prd)}
ARCHITECTURE ${JSON.stringify(state.architecture)}
JSON SCHEMA ${JSON.stringify(z.toJSONSchema(BackendPlanSchema))}`,
      }),
    })))
    .addNode('coder', wrap('coder', nodes.coderNode))
    .addNode('validateBuild', wrap('validator', nodes.validateBuildNode))
    .addNode('patcher', wrap('patcher', nodes.patcherNode))
    .addNode('reviewQuality', async (state) => {
      if (!state.bundle?.ok) return {};
      const reviewed = await reviewProject({
        files: state.files, bundle: state.bundle, mode, prd: state.prd, design: state.designSystem,
        runStage, signal: params.signal, onUsage,
        reportProgress: (message) => emit(makeEvent('optimization', 'running', message)),
      });
      return runStage('optimization', async () => {
        const bundle = { jsBytes: Buffer.byteLength(reviewed.bundle.js ?? ''),
          cssBytes: Buffer.byteLength(reviewed.bundle.css ?? '') };
        const skipped = reviewed.checks.some((check) => check.status === 'skipped');
        const failedCheck = reviewed.checks.some((check) => check.status === 'failed');
        const verdict = failedCheck ? 'failed' : skipped || (mode !== 'fast' && reviewed.visual.status !== 'passed')
          ? 'needs-review' : 'passed';
        emit(makeEvent('optimization', 'done', `Optimized bundle: ${bundle.jsBytes.toLocaleString()} JS bytes, ${bundle.cssBytes.toLocaleString()} CSS bytes`));
        return {
          files: reviewed.files,
          quality: {
            mode, durationMs: Date.now() - started, build: 'passed' as const,
            checks: reviewed.checks, visual: reviewed.visual, verdict,
            bundle, selectedComponents: state.componentPlan?.selected,
            fingerprint: projectFingerprint(reviewed.files),
          } satisfies QualityReport,
        };
      });
    })
    .addEdge(START, 'planner')
    .addEdge('planner', 'designer')
    .addEdge('designer', 'architect')
    .addEdge('architect', 'components')
    .addConditionalEdges('components', (state) => state.architecture?.backendRequired ? 'engineerBackend' : 'coder')
    .addEdge('engineerBackend', 'coder')
    .addEdge('coder', 'validateBuild')
    .addConditionalEdges('validateBuild', (state) => {
      if (state.buildErrors.length === 0) return 'reviewQuality';
      if (state.escalated) return END;
      if (state.retryCount < (mode === 'fast' ? 1 : 3)) return 'patcher';
      return END;
    })
    .addEdge('patcher', 'validateBuild')
    .addEdge('reviewQuality', END)
    .compile();

  const finalState = await graph.invoke({
    projectId,
    mode,
    prompt: params.prompt,
    stack: params.stack,
    model,
    attachments: params.attachments,
    projectAssets: params.projectAssets,
    prd: undefined,
    designSystem: undefined,
    architecture: undefined,
    files: [],
    logs: [],
    buildErrors: [],
    retryCount: 0,
    escalated: false,
    lastPatchResult: undefined,
  }, { recursionLimit: 32, signal: params.signal });

  const escalated = finalState.buildErrors.length > 0;
  if (escalated) {
    emit(makeEvent('patcher', 'error', `Build remains broken: ${finalState.buildErrors[0]}`));
  }
  const quality: QualityReport = finalState.quality ?? {
    mode, durationMs: Date.now() - started, build: 'failed', checks: [],
    visual: { status: 'skipped', threshold: 0, attempts: 0 },
    verdict: 'failed', selectedComponents: finalState.componentPlan?.selected,
    fingerprint: projectFingerprint(finalState.files),
  };

  const now = new Date().toISOString();
  const project: ProjectState = {
    id: projectId,
    name: finalState.prd?.appName || 'Generated Application',
    description: finalState.prd?.tagline || params.prompt.slice(0, 140),
    prompt: params.prompt,
    stack: params.stack,
    model,
    status: quality.verdict === 'passed' ? 'Live' : escalated ? 'Error' : 'Ready',
    quality,
    createdAt: now,
    updatedAt: now,
    prd: finalState.prd,
    designSystem: finalState.designSystem,
    architecture: finalState.architecture && {
      ...finalState.architecture,
      fileTree: finalState.files.map((file) => file.path),
      dependencies: JSON.parse(finalState.files.find((file) => file.path === 'package.json')?.content ?? '{}').dependencies ?? {},
    },
    files: finalState.files,
    logs,
    versions: [
      {
        id: `ver-${crypto.randomUUID().slice(0, 8)}`,
        label: 'v1 · Initial Generation',
        authorAgent: 'coder',
        timestamp: now,
        filesCount: finalState.files.length,
        files: finalState.files.map((f) => ({ ...f })),
      },
    ],
    usage,
    retryCount: finalState.retryCount,
    escalated,
  };

  if (params.signal?.aborted) throw params.signal.reason;
  if (studioStore.getProject(project.id)) throw new Error('A project already uses this ID');
  return studioStore.upsertProject(project);
}

function maintenanceStage<T>(
  stage: GenerationStage,
  mode: GenerationMode,
  failed: Set<string>,
  costConsent: boolean | undefined,
  emit: EventEmitterFn,
  run: () => Promise<T>
) {
  return routingStage.run({
    stage, mode, failed,
    costConsent,
    report: (details) => emit({ ...makeEvent(stage, details.status, details.message), ...details }),
  }, run);
}

/**
 * Handles natural-language refinement requests on an existing project using Planner + Coder + Build validation.
 */
export async function runRefinementPipeline(params: {
  projectId: string;
  qualityMode?: GenerationMode;
  costConsent?: boolean;
  refinementPrompt: string;
  model?: string;
  currentFiles: ProjectFile[];
  prd?: PrdArtifact;
  attachments?: AttachmentPayload[];
  signal?: AbortSignal;
  onEvent: EventEmitterFn;
}): Promise<{ files: ProjectFile[]; prd?: PrdArtifact; logs: AgentEvent[]; escalated: boolean; usage: TokenUsage }> {
  const model = params.model?.trim() || AUTO_MODEL_ID;
  const autoFallbacks = new Map<string, string>();
  const failed = new Set<string>();
  const mode = params.qualityMode ?? 'fast';
  const { usage, onUsage } = trackUsage();
  const plannerCfg = getAgentConfig('planner', undefined, model);
  const logs: AgentEvent[] = [];

  const emit = (ev: AgentEvent) => {
    logs.push(ev);
    params.onEvent(ev);
  };

  emit(makeEvent('planner', 'running', `Refining requirements: "${params.refinementPrompt}"`));

  const updatedPrd = await maintenanceStage('planner', mode, failed, params.costConsent, emit, () => generateStructuredJson({
    onUsage,
    model: plannerCfg.model,
    systemInstruction: `${plannerCfg.systemPrompt}\n${CONCISE_PRD_RULE}`,
    attachments: params.attachments,
    temperature: plannerCfg.temperature,
    maxTokens: mode === 'premium' ? 4_096 : 2_048,
    signal: params.signal,
    autoFallback: plannerCfg.autoFallback,
    autoFallbacks,
    onAutoFallback: (timedOutModel, fallbackModel) => {
      emit(
        makeEvent(
          'planner',
          'running',
          `Timed out using ${timedOutModel}; retrying with ${fallbackModel}.`
        )
      );
    },
    zodSchema: PrdArtifactSchema,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        appName: { type: Type.STRING },
        tagline: { type: Type.STRING },
        summary: { type: Type.STRING },
        features: { type: Type.ARRAY, items: { type: Type.STRING } },
        userFlows: { type: Type.ARRAY, items: { type: Type.STRING } },
        constraints: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['appName', 'tagline', 'summary', 'features', 'userFlows', 'constraints'],
    },
    prompt: `Existing PRD:\n${JSON.stringify(params.prd ?? {}, null, 2)}\n\n<user_idea>\n${params.refinementPrompt}\n</user_idea>\nUpdate the PRD cleanly.`,
  }));

  emit(makeEvent('planner', 'done', `Updated PRD for "${updatedPrd.appName}".`));
  emit(makeEvent('coder', 'running', `Applying requested changes across project modules...`));

  const coderCfg = getAgentConfig('coder', undefined, model);
  const refineSystem = `${coderCfg.systemPrompt}

Output ONLY the files under src/ that need to change (do NOT output src/main.tsx or src/index.css) in this exact format:
<<<FILE: src/App.tsx>>>
...full updated file contents...
<<<END>>>
No markdown fences, no prose outside file blocks.
${PREVIEW_STATE_RULE}`;

  const srcFilesText = params.currentFiles
    .filter(
      (f) => f.path.startsWith('src/') && f.language !== 'binary' && !f.content.startsWith('data:')
    )
    .map((f) => `<<<FILE: ${f.path}>>>\n${f.content}\n<<<END>>>`)
    .join('\n\n');

  const rawRefined = await maintenanceStage('coder', mode, failed, params.costConsent, emit, () => generateText({
    onUsage,
    model: coderCfg.model,
    systemInstruction: refineSystem,
    attachments: params.attachments,
    temperature: coderCfg.temperature,
    maxTokens: 24000,
    signal: params.signal,
    autoFallback: coderCfg.autoFallback,
    autoFallbacks,
    onAutoFallback: (timedOutModel, fallbackModel) => {
      emit(
        makeEvent(
          'coder',
          'running',
          `Timed out using ${timedOutModel}; retrying with ${fallbackModel}.`
        )
      );
    },
    prompt: `Apply this refinement request to the existing application files.
<user_idea>
${params.refinementPrompt}
</user_idea>
Updated PRD: ${JSON.stringify(updatedPrd, null, 2)}

Existing files:
${srcFilesText}

Keep imports restricted to react, react-dom, lucide-react, clsx, tailwind-merge, zustand.`,
  }));

  const parsedChanges = parseFiles(rawRefined);
  let nextFiles: ProjectFile[];
  let changedPaths: string[];

  if (Object.keys(parsedChanges).length > 0) {
    const fileMap = new Map<string, ProjectFile>(params.currentFiles.map((f) => [f.path, { ...f }]));
    changedPaths = [];
    for (const [filePath, content] of Object.entries(parsedChanges)) {
      fileMap.set(filePath, {
        path: filePath,
        language: inferLanguage(filePath),
        content,
      });
      changedPaths.push(filePath);
    }
    nextFiles = Array.from(fileMap.values());
  } else {
    const codeOut = await maintenanceStage('coder', mode, failed, params.costConsent, emit, () => generateStructuredJson({
      onUsage,
      model: coderCfg.model,
      systemInstruction: coderCfg.systemPrompt,
      attachments: params.attachments,
      temperature: coderCfg.temperature,
      maxTokens: 24000,
      signal: params.signal,
      autoFallback: coderCfg.autoFallback,
      autoFallbacks,
      onAutoFallback: (timedOutModel, fallbackModel) => {
        emit(
          makeEvent(
            'coder',
            'running',
            `Timed out using ${timedOutModel}; retrying with ${fallbackModel}.`
          )
        );
      },
      zodSchema: GeneratedFilesOutputSchema,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          files: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                path: { type: Type.STRING },
                language: { type: Type.STRING },
                content: { type: Type.STRING },
              },
              required: ['path', 'language', 'content'],
            },
          },
        },
        required: ['files'],
      },
      prompt: `Apply this refinement request to the existing application files.\n<user_idea>\n${params.refinementPrompt}\n</user_idea>\nUpdated PRD: ${JSON.stringify(updatedPrd, null, 2)}\n\nExisting files:\n${srcFilesText}`,
    }));

    const fileMap = new Map<string, ProjectFile>(params.currentFiles.map((f) => [f.path, { ...f }]));
    changedPaths = [];
    for (const f of codeOut.files) {
      const clean = f.path.trim().replace(/^\.?\//, '');
      if (isSafePath(clean)) {
        fileMap.set(clean, { ...f, path: clean });
        changedPaths.push(clean);
      }
    }
    nextFiles = Array.from(fileMap.values());
  }

  emit(makeEvent('coder', 'done', `Updated ${changedPaths.length} files.`, changedPaths));

  // Verify bundle and auto-heal via Patcher if needed
  const bundle = await bundleProjectFiles(nextFiles);
  if (bundle.ok) {
    return { files: nextFiles, prd: updatedPrd, logs, escalated: false, usage };
  }

  const patchOutcome = await runPatcherPipeline({
    projectId: params.projectId,
    qualityMode: mode,
    errorMessage: (bundle.errors ?? []).map((e) => `${e.file}:${e.line} - ${e.text}`).join('\n'),
    files: nextFiles,
    retryCount: 0,
    model,
    autoFallbacks,
    onUsage,
    signal: params.signal,
    onEvent: emit,
  });

  return {
    files: patchOutcome.updatedFiles,
    prd: updatedPrd,
    logs,
    escalated: patchOutcome.escalated,
    usage,
  };
}

/**
 * Closed-loop LangGraph.js Patcher pipeline: receives error + stack trace + files,
 * generates minimal patch, validates build, and retries up to 3 times before escalating.
 */
export async function runPatcherPipeline(params: {
  projectId: string;
  qualityMode?: GenerationMode;
  costConsent?: boolean;
  errorMessage: string;
  stackTrace?: string;
  files: ProjectFile[];
  retryCount?: number;
  model?: string;
  autoFallbacks?: Map<string, string>;
  onUsage?: ReturnType<typeof trackUsage>['onUsage'];
  signal?: AbortSignal;
  onEvent: EventEmitterFn;
}): Promise<PatchResult & { retryCount: number; escalated: boolean; logs: AgentEvent[]; usage: TokenUsage }> {
  const model = params.model?.trim() || AUTO_MODEL_ID;
  const tracker = trackUsage();
  const restored = restoreMissingSelect(params.files);
  if (
    restored.changedPaths.length > 0 &&
    /Could not resolve ["'][^"']*\/ui\/select(?:\.jsx)?["']/.test(params.errorMessage) &&
    (await bundleProjectFiles(restored.files)).ok
  ) {
    const event = makeEvent('patcher', 'done', 'Restored Select and verified the build.', restored.changedPaths);
    params.onEvent(event);
    return {
      summary: 'Restored the bundled Select component',
      rootCause: 'Missing Select module',
      patches: [],
      updatedFiles: restored.files,
      retryCount: params.retryCount ?? 0,
      escalated: false,
      logs: [event],
      usage: tracker.usage,
    };
  }
  const nodes = createGraphNodes(
    params.onEvent,
    undefined,
    params.signal,
    params.autoFallbacks,
    (reported) => {
      tracker.onUsage(reported);
      params.onUsage?.(reported);
    }
  );

  const failed = new Set<string>();
  const patchGraph = new StateGraph(PipelineAnnotation)
    .addNode('patcher', (state) => maintenanceStage(
      'patcher', params.qualityMode ?? 'fast', failed, params.costConsent, params.onEvent, () => nodes.patcherNode(state)
    ))
    .addNode('validateBuild', nodes.validateBuildNode)
    .addEdge(START, 'patcher')
    .addEdge('patcher', 'validateBuild')
    .addConditionalEdges('validateBuild', (state) => {
      if (state.buildErrors.length === 0) return END;
      if (state.escalated) return END;
      if (state.retryCount < 3) return 'patcher';
      return END;
    })
    .compile();

  const initialError = params.stackTrace
    ? `${params.errorMessage}\n\nStack Trace:\n${params.stackTrace}`
    : params.errorMessage;

  const finalState = await patchGraph.invoke({
    projectId: params.projectId,
    prompt: '',
    stack: ['React', 'Tailwind'],
    model,
    prd: undefined,
    designSystem: undefined,
    architecture: undefined,
    files: restored.files,
    logs: [],
    buildErrors: [initialError],
    retryCount: params.retryCount ?? 0,
    escalated: false,
    lastPatchResult: undefined,
  });

  const escalated =
    finalState.buildErrors.length > 0 && (finalState.escalated || finalState.retryCount >= 3);
  if (escalated) {
    const reason =
      finalState.retryCount >= 3
        ? `Max Patcher retries (3/3) reached. Escalating remaining error to user: ${finalState.buildErrors[0]}`
        : `Patcher made no progress. Escalating remaining error to user: ${finalState.buildErrors[0]}`;
    const escEv = makeEvent('patcher', 'error', reason);
    params.onEvent(escEv);
    finalState.logs.push(escEv);
  }

  return {
    summary: finalState.lastPatchResult?.summary ?? 'Patch applied',
    rootCause: finalState.lastPatchResult?.rootCause ?? params.errorMessage,
    patches: finalState.lastPatchResult?.patches ?? [],
    updatedFiles: finalState.files,
    retryCount: finalState.retryCount,
    escalated,
    logs: finalState.logs,
    usage: tracker.usage,
  };
}
