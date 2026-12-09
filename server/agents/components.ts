import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { ALLOWED_DEPS } from './template.js';
import type { ProjectFile } from '../../shared/types.js';

export const components = {
  primitives: { library: 'shadcn/ui + Radix UI', use: 'Form controls, status labels and interactive primitives already in src/components/ui' },
  layout: { library: 'Tailwind CSS', use: 'Responsive layouts, semantic design tokens and focus styles' },
  icons: { library: 'Lucide React', use: 'Consistent outline icons with accessible control labels' },
  motion: { library: 'Motion', use: 'Purposeful interaction feedback and reduced-motion behavior', path: 'src/components/studio/reveal.jsx', deps: ['motion'],
    content: `import { motion, useReducedMotion } from 'motion/react';
export function Reveal({ children, className }) {
  const reduce = useReducedMotion();
  return <motion.div className={className} initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: reduce ? 0 : 0.24 }}>{children}</motion.div>;
}`,
  },
  chart: { library: 'Recharts', use: 'Accessible time series. Use only if the product has meaningful quantitative data.', path: 'src/components/studio/trend-chart.jsx', deps: ['recharts'],
    content: `import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
export function TrendChart({ data, label, valueName = 'Value' }) {
  return <figure aria-label={label} className="min-w-0">
    <figcaption className="font-medium">{label}</figcaption>
    <div className="h-52"><ResponsiveContainer width="100%" height="100%"><LineChart data={data} accessibilityLayer>
      <CartesianGrid stroke="hsl(var(--border))" vertical={false} /><XAxis dataKey="label" /><YAxis /><Tooltip />
      <Line dataKey="value" name={valueName} stroke="hsl(var(--primary))" strokeWidth={2} dot={false} />
    </LineChart></ResponsiveContainer></div>
    <details className="mt-2 text-sm"><summary>View data</summary><table><thead><tr><th>Label</th><th>{valueName}</th></tr></thead>
      <tbody>{data.map(({ label, value }, index) => <tr key={index}><td>{label}</td><td>{value}</td></tr>)}</tbody></table></details>
  </figure>;
}`,
  },
  spotlight: { library: 'Aceternity UI pattern (Studio implementation)', use: 'A subtle hover accent for a single featured surface. Avoid repeated grids.', path: 'src/components/studio/spotlight.jsx', deps: [],
    content: `export function Spotlight({ children, className = '' }) {
  return <section className={'relative overflow-hidden rounded-xl border bg-card ' + className}>
    <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/70 to-transparent" />
    {children}
  </section>;
}`,
  },
  textReveal: { library: 'React Bits pattern (Studio implementation)', use: 'A short reveal for a primary headline with reduced-motion support.', path: 'src/components/studio/text-reveal.jsx', deps: ['motion'],
    content: `import { motion, useReducedMotion } from 'motion/react';
export function TextReveal({ children, className }) {
  const reduce = useReducedMotion();
  return <motion.span className={className} initial={reduce ? false : { opacity: 0 }}
    animate={{ opacity: 1 }} transition={{ duration: reduce ? 0 : 0.3 }}>{children}</motion.span>;
}`,
  },
  numberTicker: { library: 'Magic UI number-ticker pattern (Studio implementation)', use: 'Animate a meaningful changing metric while exposing its final value to assistive technology.', path: 'src/components/studio/number-ticker.jsx', deps: ['motion'],
    content: `import { useEffect, useState } from 'react';
import { animate, useReducedMotion } from 'motion/react';
export function NumberTicker({ value, format = (number) => Math.round(number).toLocaleString() }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (reduce) { setShown(value); return; }
    const animation = animate(shown, value, { duration: 0.4, onUpdate: setShown });
    return () => animation.stop();
  }, [value, reduce]);
  return <span><span className="sr-only">{format(value)}</span><span aria-hidden="true">{format(shown)}</span></span>;
}`,
  },
} satisfies Record<string, { library: string; use: string; path?: string; deps?: string[]; content?: string }>;

type RegistryEntry = { library: string; use: string; path?: string; deps?: string[]; content?: string };
export type ComponentRegistry = Readonly<Record<string, RegistryEntry>>;

const localRegistrySchema = z.record(
  z.string().regex(/^[a-z][a-zA-Z0-9-]{0,40}$/),
  z.object({
    library: z.string().min(1).max(100),
    use: z.string().min(4).max(300),
    path: z.string().regex(/^src\/components\/studio\/[a-z][a-z0-9-]{0,60}\.[jt]sx$/),
    deps: z.array(z.string().refine((name) => Object.hasOwn(ALLOWED_DEPS, name))).max(12),
    content: z.string().min(20).max(80_000),
  }),
).refine((entries) => Object.keys(entries).length <= 30, 'At most 30 local components');

export function loadComponentRegistry(): ComponentRegistry {
  const localPath = process.env.STUDIO_COMPONENT_REGISTRY;
  if (!localPath) return components;
  const local = localRegistrySchema.parse(JSON.parse(readFileSync(localPath, 'utf8')));
  const entries = { ...components, ...local };
  const paths = Object.values(entries).flatMap((entry) => 'path' in entry ? [entry.path] : []);
  if (new Set(paths).size !== paths.length) throw new Error('Component registry contains duplicate paths');
  return entries;
}

export function componentPlanSchema(registry: ComponentRegistry) {
  return z.object({
    selected: z.array(z.string().refine((id) => Object.hasOwn(registry, id), 'Unknown component ID')).max(8)
      .transform((ids) => [...new Set(ids)]),
    rationale: z.string().min(5).max(500),
  });
}
export type ComponentPlan = z.infer<ReturnType<typeof componentPlanSchema>>;

export function materializeComponents(plan?: ComponentPlan, registry: ComponentRegistry = components) {
  const files: ProjectFile[] = [];
  const dependencies = new Set<string>();
  for (const id of plan?.selected ?? []) {
    const component = registry[id];
    if (component?.path && component.content) {
      files.push({ path: component.path, language: component.path.endsWith('.tsx') ? 'typescript' : 'javascript', content: component.content });
      component.deps?.forEach((name) => dependencies.add(name));
    }
  }
  return { files, dependencies };
}
