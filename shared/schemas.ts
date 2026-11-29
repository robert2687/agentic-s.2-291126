import { z } from 'zod';

export const AgentIdSchema = z.enum(['planner', 'designer', 'architect', 'coder', 'patcher']);

export const AgentStatusSchema = z.enum(['idle', 'running', 'done', 'error']);

export const AgentEventSchema = z.object({
  id: z.string(),
  agent: AgentIdSchema,
  status: AgentStatusSchema,
  message: z.string(),
  timestamp: z.string(),
  filesChanged: z.array(z.string()),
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

export const DesignSystemArtifactSchema = z.object({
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

export const ArchitectureArtifactSchema = z.object({
  fileTree: z.array(z.string()).min(1),
  dependencies: z.record(z.string(), z.string()),
  dataModels: z.array(
    z.object({
      name: z.string(),
      fields: z.array(z.string()),
    })
  ),
  interfaces: z.array(z.string()),
});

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

export const GenerateRequestSchema = z.object({
  projectId: z.string().optional(),
  prompt: z.string().min(4, 'Prompt must be at least 4 characters').max(8000),
  stack: z.array(z.string()).min(1).max(10),
  model: z.string().min(1).max(120).optional(),
  attachments: AttachmentsListSchema.optional(),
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
  refinementPrompt: z.string().min(2).max(4000),
  model: z.string().min(1).max(120).optional(),
  currentFiles: z.array(ProjectFileSchema),
  prd: PrdArtifactSchema.optional(),
  attachments: AttachmentsListSchema.optional(),
});

export const PatchRequestSchema = z.object({
  projectId: z.string().min(1),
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
  estimatedCostUsd: z.number().min(0),
});

export const ProjectUpsertSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(160),
  description: z.string().max(1000),
  prompt: z.string().max(8000),
  stack: z.array(z.string()),
  model: z.string().min(1),
  status: z.enum(['Ready', 'Building', 'Live', 'Error']),
  createdAt: z.string(),
  updatedAt: z.string(),
  prd: PrdArtifactSchema.optional(),
  designSystem: DesignSystemArtifactSchema.optional(),
  architecture: ArchitectureArtifactSchema.optional(),
  files: z.array(ProjectFileSchema),
  logs: z.array(AgentEventSchema),
  versions: z.array(ProjectVersionSchema).optional(),
  usage: TokenUsageSchema.optional(),
  retryCount: z.number().int().min(0),
  escalated: z.boolean().optional(),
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
