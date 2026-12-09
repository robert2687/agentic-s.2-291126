import { isGenerationAsset } from './projectAssets.js';
import { GenerationModeSchema, GenerationStageSchema, QualityReportSchema, VisualDirectionSchema } from './quality.js';
import { z } from 'zod';

export const AgentIdSchema = z.enum(['planner', 'designer', 'architect', 'coder', 'patcher']);

export const AgentStatusSchema = z.enum(['idle', 'running', 'done', 'error']);

export const AgentEventSchema = z.object({
  id: z.string(),
  agent: GenerationStageSchema,
  status: AgentStatusSchema,
  message: z.string(),
  timestamp: z.string(),
  filesChanged: z.array(z.string()),
  model: z.string().optional(),
  provider: z.string().optional(),
  durationMs: z.number().nonnegative().optional(),
  attempt: z.number().int().positive().optional(),
});

export const ProjectFileSchema = z.object({
  path: z.string().min(1),
  content: z.string(),
  language: z.string().min(1),
});

export const PrdArtifactSchema = z.object({
  appName: z.string().min(1),
  tagline: z.string().min(1),
  summary: z.string().min(1),
  features: z.array(z.string()).min(1),
  userFlows: z.array(z.string()).min(1),
  constraints: z.array(z.string()).min(1),
});

export type PrdArtifact = z.infer<typeof PrdArtifactSchema>;

const cleanText = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined;

/** Accepts a string array or a single string; drops empty items; undefined if nothing usable. */
const cleanList = (v: unknown): string[] | undefined => {
  if (typeof v === 'string') return cleanText(v) ? [v.trim()] : undefined;
  if (!Array.isArray(v)) return undefined;
  const items = v
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((s) => s.trim());
  return items.length > 0 ? items : undefined;
};

/**
 * Repairs PRD fields that some structured-output models omit. Every field required by
 * PrdArtifactSchema is covered, so strict validation afterwards should pass.
 */
export function repairPrd(raw: unknown): { value: unknown; repairs: string[] } {
  const repairs: string[] = [];
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  // Records the field name whenever the fallback is used
  const pick = <T>(key: string, value: T | undefined, fallback: T): T => {
    if (value === undefined) {
      repairs.push(key);
      return fallback;
    }
    return value;
  };

  const summary = pick('summary', cleanText(src.summary), 'Application generated from user requirements.');

  return {
    value: {
      ...src,
      appName: pick('appName', cleanText(src.appName), 'Generated Application'),
      tagline: pick('tagline', cleanText(src.tagline), 'AI-generated application'),
      summary,
      features: pick('features', cleanList(src.features), [summary]),
      userFlows: pick('userFlows', cleanList(src.userFlows), [
        'User opens application',
        'User completes primary workflow',
        'System stores and presents results',
      ]),
      constraints: pick('constraints', cleanList(src.constraints), [
        'Runs fully in the browser',
        'Dark theme with accessible contrast',
        'Responsive layout',
      ]),
    },
    repairs,
  };
}

export const DesignSystemArtifactSchema = z.object({
  direction: VisualDirectionSchema.optional(),
  palette: z.object({
    background: z.string(),
    surface: z.string(),
    primary: z.string(),
    accent: z.string(),
    text: z.string(),
  }),
  typography: z.object({
    displayFont: z.string(),
    bodyFont: z.string(),
    monoFont: z.string(),
  }),
  spacingScale: z.string(),
  components: z.array(z.string()).min(1),
});

export type DesignSystemArtifact = z.infer<typeof DesignSystemArtifactSchema>;

/**
 * Neutral light defaults used to auto-repair structured responses (e.g. from NVIDIA NIM models)
 * that omit design tokens even when a responseSchema is provided.
 *
 * Strict Zod validation is preserved: these defaults are injected *before* validation, so the
 * validated object always conforms to DesignSystemArtifactSchema.
 */
export const DEFAULT_TYPOGRAPHY: DesignSystemArtifact['typography'] = {
  displayFont: 'Inter',
  bodyFont: 'Inter',
  monoFont: 'JetBrains Mono',
};

export const DEFAULT_SPACING_SCALE = '4px base grid, 16px card padding, 24px section rhythm';

export const DEFAULT_PALETTE: DesignSystemArtifact['palette'] = {
  background: '#f8fafc',
  surface: '#ffffff',
  primary: '#2563eb',
  accent: '#0f766e',
  text: '#0f172a',
};

export const DEFAULT_COMPONENTS: DesignSystemArtifact['components'] = [
  'Button',
  'Card',
  'Input',
  'Textarea',
  'Badge',
  'Label',
];

/**
 * Repairs a partially-complete design-system object by injecting defaults for any missing or
 * invalid fields. Never throws; always returns a fully-populated DesignSystemArtifact.
 *
 * Return shape matches the `repair` hook contract in server/gemini.ts: `{ value, repairs }`.
 */
export function repairDesignSystem(raw: unknown): { value: DesignSystemArtifact; repairs: string[] } {
  const repairs: string[] = [];
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  // Palette: use a neutral light fallback when the designer omits or corrupts a token.
  const srcPalette =
    src.palette && typeof src.palette === 'object' && !Array.isArray(src.palette)
      ? (src.palette as Record<string, unknown>)
      : {};
  const palette = { ...DEFAULT_PALETTE };
  for (const key of ['background', 'surface', 'primary', 'accent', 'text'] as const) {
    const value = srcPalette[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      palette[key] = value; // preserve the model's value
    } else {
      palette[key] = DEFAULT_PALETTE[key];
      repairs.push(`palette.${key}`);
    }
  }

  // Typography: inject the full default object when the whole object is missing; otherwise
  // fill any missing individual fields.
  const srcTypography =
    src.typography && typeof src.typography === 'object' && !Array.isArray(src.typography)
      ? (src.typography as Record<string, unknown>)
      : {};
  const typographyMissing =
    !src.typography || typeof src.typography !== 'object' || Array.isArray(src.typography);
  const typography = { ...DEFAULT_TYPOGRAPHY };
  if (typographyMissing) {
    repairs.push('typography');
  } else {
    for (const key of ['displayFont', 'bodyFont', 'monoFont'] as const) {
      const value = srcTypography[key];
      if (typeof value === 'string' && value.trim().length > 0) {
        typography[key] = value; // preserve the model's value
      } else {
        typography[key] = DEFAULT_TYPOGRAPHY[key];
        repairs.push(`typography.${key}`);
      }
    }
  }

  // Spacing scale.
  let spacingScale = DEFAULT_SPACING_SCALE;
  if (typeof src.spacingScale === 'string' && src.spacingScale.trim().length > 0) {
    spacingScale = src.spacingScale;
  } else {
    repairs.push('spacingScale');
  }

  // Components (schema requires at least one item).
  let components = DEFAULT_COMPONENTS;
  if (
    Array.isArray(src.components) &&
    src.components.length > 0 &&
    src.components.every((c) => typeof c === 'string' && c.trim().length > 0)
  ) {
    components = src.components.filter((c): c is string => typeof c === 'string');
  } else {
    repairs.push('components');
  }

  return {
    value: { direction: VisualDirectionSchema.safeParse(src.direction).data, palette, typography, spacingScale, components },
    repairs,
  };
}

export const ArchitectureArtifactSchema = z.object({
  backendRequired: z.boolean().optional(),
  fileTree: z.array(z.string()),
  dependencies: z.record(z.string(), z.string()),
  dataModels: z.array(
    z.object({
      name: z.string(),
      fields: z.array(z.string()),
    })
  ),
  interfaces: z.array(z.string()),
});

export function repairArchitecture(raw: unknown): { value: unknown; repairs: string[] } {
  const repairs: string[] = [];
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const asRecord = (value: unknown): Record<string, unknown> | undefined =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  const toStringList = (value: unknown): string[] => {
    if (typeof value === 'string' && value.trim()) return [value.trim()];
    if (Array.isArray(value)) {
      return value.flatMap((item) => {
        if (typeof item === 'string' && item.trim()) return [item.trim()];
        const field = asRecord(item);
        const name = field?.name ?? field?.field ?? field?.key ?? field?.property ?? field?.column;
        if (typeof name !== 'string' || !name.trim()) return [];
        const type = field?.type;
        return [typeof type === 'string' && type.trim() ? `${name.trim()}: ${type.trim()}` : name.trim()];
      });
    }
    const record = asRecord(value);
    if (record) {
      return Object.entries(record).map(([name, type]) =>
        typeof type === 'string' && type.trim() ? `${name}: ${type.trim()}` : name
      );
    }
    return [];
  };

  const fileTree: string[] = [];
  if (Array.isArray(src.fileTree)) {
    for (const entry of src.fileTree) {
      if (typeof entry === 'string' && entry.trim()) {
        fileTree.push(entry.trim());
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const path = (entry as Record<string, unknown>).path;
        if (typeof path === 'string' && path.trim()) fileTree.push(path.trim());
      }
    }
    if (fileTree.length !== src.fileTree.length) repairs.push('fileTree');
  } else if (src.fileTree && typeof src.fileTree === 'object') {
    const collectPaths = (value: unknown, prefix = ''): void => {
      if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === 'string' && item.trim()) {
            fileTree.push(prefix ? `${prefix}/${item.trim()}` : item.trim());
          } else if (item && typeof item === 'object') {
            collectPaths(item, prefix);
          }
        }
        return;
      }
      if (!value || typeof value !== 'object') return;
      for (const [key, child] of Object.entries(value)) {
        const path = prefix ? `${prefix}/${key}` : key;
        if (child && typeof child === 'object') {
          if (!Array.isArray(child) && Object.keys(child).length === 0) {
            fileTree.push(path);
          } else {
            collectPaths(child, path);
          }
        } else {
          fileTree.push(path);
        }
      }
    };
    collectPaths(src.fileTree);
    repairs.push('fileTree');
  } else {
    fileTree.push('package.json', 'index.html', 'src/main.tsx', 'src/index.css', 'src/App.tsx');
    repairs.push('fileTree');
  }

  const dependencies: Record<string, string> = {};
  if (Array.isArray(src.dependencies)) {
    for (const entry of src.dependencies) {
      if (typeof entry === 'string' && entry.trim()) {
        dependencies[entry.trim()] = '*';
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const dependency = entry as Record<string, unknown>;
        const name = dependency.name ?? dependency.package ?? dependency.packageName;
        const version = dependency.version ?? dependency.spec ?? '*';
        if (typeof name === 'string' && name.trim()) {
          dependencies[name.trim()] = typeof version === 'string' ? version : '*';
        } else {
          for (const [key, value] of Object.entries(dependency)) {
            if (typeof value === 'string') dependencies[key] = value;
          }
        }
      }
    }
    repairs.push('dependencies');
  } else if (src.dependencies && typeof src.dependencies === 'object') {
    for (const [name, version] of Object.entries(src.dependencies)) {
      if (typeof version === 'string') dependencies[name] = version;
      else repairs.push('dependencies');
    }
  } else {
    repairs.push('dependencies');
  }

  const dataModels: Array<{ name: string; fields: string[] }> = [];
  const rawModels = Array.isArray(src.dataModels)
    ? src.dataModels
    : asRecord(src.dataModels)
      ? Object.entries(asRecord(src.dataModels)!).map(([name, fields]) => ({ name, fields }))
      : [];
  for (const [index, rawModel] of rawModels.entries()) {
    const model = asRecord(rawModel);
    if (!model) {
      repairs.push('dataModels');
      continue;
    }
    const aliases = ['name', 'modelName', 'entity', 'entityName', 'model', 'type', 'table'];
    let nameValue = aliases.map((key) => model[key]).find((value) => typeof value === 'string');
    let fieldsValue =
      model.fields ?? model.properties ?? model.attributes ?? model.columns ?? model.schema;
    if (fieldsValue === undefined) {
      const entries = Object.entries(model).filter(([key]) => !aliases.includes(key));
      if (entries.length === 1) {
        nameValue ??= entries[0][0];
        fieldsValue = entries[0][1];
      } else if (entries.length > 0) {
        fieldsValue = Object.fromEntries(entries);
      }
    }
    const fields = toStringList(fieldsValue);
    dataModels.push({
      name:
        typeof nameValue === 'string' && nameValue.trim()
          ? nameValue.trim()
          : `Model ${index + 1}`,
      fields,
    });
    if (
      typeof model.name !== 'string' ||
      !Array.isArray(model.fields) ||
      model.fields.some((field) => typeof field !== 'string')
    ) {
      repairs.push('dataModels');
    }
  }
  if (!Array.isArray(src.dataModels)) repairs.push('dataModels');

  const rawInterfaces = src.interfaces;
  const interfaces = toStringList(rawInterfaces);
  let interfacesNeedRepair = !Array.isArray(rawInterfaces);
  if (Array.isArray(rawInterfaces)) {
    interfacesNeedRepair =
      interfaces.length !== rawInterfaces.length ||
      interfaces.some((item, index) => item !== rawInterfaces[index]);
  }
  if (interfacesNeedRepair) {
    repairs.push('interfaces');
  }

  return {
    value: { ...src, fileTree, dependencies, dataModels, interfaces },
    repairs: [...new Set(repairs)],
  };
}

export const GeneratedFilesOutputSchema = z.object({
  files: z.array(ProjectFileSchema).min(1),
});

export const PatchItemSchema = z.object({
  path: z.string().min(1),
  search: z.string(),
  replace: z.string(),
  explanation: z.string(),
});

export const PatchOutputSchema = z.object({
  summary: z.string().min(1),
  rootCause: z.string().min(1),
  patches: z.array(PatchItemSchema).min(1),
  updatedFiles: z.array(ProjectFileSchema).optional(),
});

export const AttachmentSchema = z.object({
  id: z.string().min(1).max(120).optional(),
  name: z.string().min(1).max(200),
  kind: z.enum(['image', 'text']),
  mimeType: z.string().min(1).max(100),
  data: z.string().max(3_000_000), // ~2 MB of base64 per image
});

const AttachmentsListSchema = z
  .array(AttachmentSchema)
  .max(8)
  .default([])
  .refine((a) => a.filter((x) => x.kind === 'image').length <= 4, 'Max 4 images')
  .refine((a) => a.filter((x) => x.kind === 'text').length <= 4, 'Max 4 text files');

const ProjectIdSchema = z.string().min(1).refine(
  (id) => !id.startsWith('studio-account:'),
  'Reserved project ID'
);

export const GenerateRequestSchema = z.object({
  projectId: ProjectIdSchema.optional(),
  qualityMode: GenerationModeSchema.optional(),
  costConsent: z.boolean().default(false),
  prompt: z.string().min(4, 'Prompt must be at least 4 characters').max(8000),
  stack: z.array(z.string()).min(1).max(10),
  model: z.string().min(1).max(120).optional(),
  attachments: AttachmentsListSchema.optional(),
  projectAssets: z.array(ProjectFileSchema.refine(isGenerationAsset)).max(4).optional(),
  agentOverrides: z
    .record(
      z.string(),
      z.object({
        systemPrompt: z.string().optional(),
        model: z.string().optional(),
        temperature: z.number().min(0).max(2).optional(),
      })
    )
    .optional(),
});

export const RefineRequestSchema = z.object({
  projectId: z.string().min(1),
  qualityMode: GenerationModeSchema.optional(),
  costConsent: z.boolean().default(false),
  refinementPrompt: z.string().min(2).max(4000),
  model: z.string().min(1).max(120).optional(),
  currentFiles: z.array(ProjectFileSchema),
  prd: PrdArtifactSchema.optional(),
  attachments: AttachmentsListSchema.optional(),
});

export const PatchRequestSchema = z.object({
  projectId: z.string().min(1),
  qualityMode: GenerationModeSchema.optional(),
  costConsent: z.boolean().default(false),
  errorMessage: z.string().min(1).max(10000),
  stackTrace: z.string().max(15000).optional(),
  files: z.array(ProjectFileSchema).min(1),
  retryCount: z.number().int().min(0).max(5).default(0),
  model: z.string().min(1).max(120).optional(),
});

export const BundleRequestSchema = z.object({
  files: z.array(ProjectFileSchema).min(1),
});

export const AgentConfigUpdateSchema = z.object({
  systemPrompt: z.string().min(10).max(8000),
  model: z.string().min(1).max(120),
  temperature: z.number().min(0).max(2),
});

export const AIProviderUpsertSchema = z.object({
  providerType: z.string().min(1).max(80),
  apiKey: z.string().max(4096).optional(),
  baseUrl: z.string().url().max(2048).optional(),
  manualModels: z.array(z.string().trim().min(1).max(200)).max(100).default([]),
  allowProjectData: z.boolean().default(false),
});

export const AIProviderPreferencesSchema = z.object({
  freeOnly: z.boolean(),
  confirmPaidAccess: z.boolean().optional(),
  agentModels: z.record(z.string().min(1).max(80), z.string().min(1).max(240)).default({}),
});

export const ProjectVersionSchema = z.object({
  id: z.string(),
  label: z.string(),
  authorAgent: z.union([AgentIdSchema, z.literal('user')]),
  timestamp: z.string(),
  filesCount: z.number().int().min(0),
  files: z.array(ProjectFileSchema),
});

export const TokenUsageSchema = z.object({
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  estimatedCostUsd: z.number().min(0).optional(),
  source: z.literal('provider').optional(),
  partial: z.boolean().optional(),
});

export const ProjectUpsertSchema = z.object({
  id: ProjectIdSchema,
  name: z.string().min(1).max(160),
  description: z.string().max(1000),
  prompt: z.string().max(8000),
  stack: z.array(z.string()),
  model: z.string().min(1),
  status: z.enum(['Ready', 'Building', 'Live', 'Error']),
  createdAt: z.string(),
  updatedAt: z.string(),
  revision: z.string().uuid().optional(),
  prd: PrdArtifactSchema.optional(),
  designSystem: DesignSystemArtifactSchema.optional(),
  architecture: ArchitectureArtifactSchema.optional(),
  files: z.array(ProjectFileSchema),
  logs: z.array(AgentEventSchema),
  versions: z.array(ProjectVersionSchema).optional(),
  usage: TokenUsageSchema.optional(),
  retryCount: z.number().int().min(0),
  escalated: z.boolean().optional(),
  quality: QualityReportSchema.optional(),
});

/**
 * Validated schema for postMessage events sent from the sandboxed preview iframe.
 */
export const PreviewMessageSchema = z.object({
  source: z.literal('agentic-preview'),
  sessionToken: z.string().min(1),
  type: z.enum(['ready', 'console', 'runtime-error']),
  payload: z.object({
    level: z.enum(['info', 'warn', 'error']).optional(),
    message: z.string(),
    stack: z.string().optional(),
    file: z.string().optional(),
  }),
});

export type PreviewMessage = z.infer<typeof PreviewMessageSchema>;
