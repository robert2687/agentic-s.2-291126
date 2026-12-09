import { z } from 'zod';

export const GenerationModeSchema = z.enum(['fast', 'professional', 'premium']);
export type GenerationMode = z.infer<typeof GenerationModeSchema>;

export const GenerationStageSchema = z.enum([
  'planner', 'designer', 'architect', 'components', 'backend', 'coder',
  'validator', 'patcher', 'functional-qa', 'visual-qa', 'optimization',
]);
export type GenerationStage = z.infer<typeof GenerationStageSchema>;

export const viewportNames = ['desktop', 'tablet', 'mobile'] as const;

const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
export const DesignPaletteSchema = z.object({
  background: hex, surface: hex, primary: hex, accent: hex, text: hex,
});

export const VisualDirectionSchema = z.object({
  concept: z.string().min(12).max(400),
  layout: z.string().min(10).max(500),
  typographyScale: z.array(z.string().min(1).max(120)).min(3).max(8),
  breakpoints: z.array(z.string().min(1).max(120)).min(3).max(6),
  interaction: z.array(z.string().min(1).max(200)).min(2).max(12),
  iconography: z.string().min(5).max(300),
  motion: z.string().min(5).max(300),
  themes: z.array(z.string().min(1).max(200)).min(1).max(2),
  themePalettes: z.array(z.object({
    scheme: z.enum(['light', 'dark']), palette: DesignPaletteSchema,
  })).max(2).optional(),
  accessibility: z.array(z.string().min(1).max(200)).min(2).max(12),
});

export const FunctionalStepSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('click'), role: z.enum(['button', 'link', 'tab', 'checkbox', 'radio', 'menuitem', 'switch']), name: z.string().min(1).max(100) }),
  z.object({ action: z.literal('fill'), label: z.string().min(1).max(100), value: z.string().max(200) }),
  z.object({ action: z.literal('select'), label: z.string().min(1).max(100), value: z.string().max(100) }),
  z.object({ action: z.literal('see'), text: z.string().min(1).max(180) }),
  z.object({ action: z.literal('absent'), text: z.string().min(1).max(180) }),
  z.object({ action: z.literal('url'), path: z.string().startsWith('/').max(180) }),
]);
export type FunctionalStep = z.infer<typeof FunctionalStepSchema>;

export const ScenarioSchema = z.object({
  name: z.string().min(3).max(120),
  viewport: z.enum(viewportNames),
  steps: z.array(FunctionalStepSchema).min(2).max(10).refine(
    (steps) => steps.some((step) => ['click', 'fill', 'select'].includes(step.action)) &&
      ['see', 'absent', 'url'].includes(steps.at(-1)?.action ?? ''),
    'A scenario must exercise a control and finish with an observable assertion'
  ),
});
export type Scenario = z.infer<typeof ScenarioSchema>;

export const VisualEvaluationSchema = z.object({
  scores: z.object({
    hierarchy: z.number().min(0).max(100),
    typography: z.number().min(0).max(100),
    spacing: z.number().min(0).max(100),
    alignment: z.number().min(0).max(100),
    responsiveness: z.number().min(0).max(100),
    accessibility: z.number().min(0).max(100),
    originality: z.number().min(0).max(100),
    polish: z.number().min(0).max(100),
  }),
  defects: z.array(z.object({
    viewport: z.enum(viewportNames),
    issue: z.string().min(5).max(240),
    remedy: z.string().min(5).max(240),
  })).max(12),
});

const CheckResultSchema = z.object({
  name: z.string(),
  status: z.enum(['passed', 'failed', 'skipped']),
  detail: z.string().optional(),
  durationMs: z.number().nonnegative(),
});
export type CheckResult = z.infer<typeof CheckResultSchema>;

export const QualityReportSchema = z.object({
  mode: GenerationModeSchema,
  fingerprint: z.string().optional(),
  durationMs: z.number().nonnegative(),
  build: z.enum(['passed', 'failed']),
  checks: z.array(CheckResultSchema).max(60),
  visual: z.object({
    status: z.enum(['passed', 'below-threshold', 'unavailable', 'skipped']),
    score: z.number().min(0).max(100).optional(),
    threshold: z.number().min(0).max(100),
    attempts: z.number().int().nonnegative(),
    evaluation: VisualEvaluationSchema.optional(),
    detail: z.string().optional(),
  }),
  bundle: z.object({ jsBytes: z.number().nonnegative(), cssBytes: z.number().nonnegative() }).optional(),
  selectedComponents: z.array(z.string()).optional(),
  verdict: z.enum(['passed', 'needs-review', 'failed']),
});
export type QualityReport = z.infer<typeof QualityReportSchema>;

export function projectFingerprint(files: ReadonlyArray<{ path: string; content: string }>) {
  let hash = 2166136261;
  for (const file of [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    const block = `${file.path.length}:${file.path}${file.content.length}:${file.content}`;
    for (let index = 0; index < block.length; index++) hash = Math.imul(hash ^ block.charCodeAt(index), 16777619);
  }
  return (hash >>> 0).toString(36);
}
