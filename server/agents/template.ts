import type { ProjectFile } from '../../shared/types.js';

/** Packages the Planner/Architect may request. Anything else is dropped for safe bundling. */
export const ALLOWED_DEPS: Record<string, string> = {
  'lucide-react': '^0.546.0',
  clsx: '^2.1.1',
  'tailwind-merge': '^3.7.1',
  zustand: '^5.1.0',
};

/** Files the model must never overwrite so generated projects stay bootable. */
export const PROTECTED = new Set([
  'package.json',
  'vite.config.ts',
  'vite.config.js',
  'index.html',
  'src/main.tsx',
  'src/main.jsx',
  'src/index.css',
]);

export function inferLanguage(filePath: string): string {
  if (filePath.endsWith('.css')) return 'css';
  if (filePath.endsWith('.html')) return 'html';
  if (filePath.endsWith('.json')) return 'json';
  if (filePath.endsWith('.md')) return 'markdown';
  if (filePath.endsWith('.svg')) return 'xml';
  if (filePath.endsWith('.js') || filePath.endsWith('.jsx')) return 'javascript';
  return 'typescript';
}

function escapeHtmlTitle(title: string): string {
  return title.replace(/[<>&"']/g, (ch) => {
    switch (ch) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

/**
 * Fixed, known-good Vite + React + Tailwind v4 template.
 * Works seamlessly in both the server esbuild preview bundler and WebContainers.
 */
export function baseTemplate(options?: {
  title?: string;
  extraDeps?: Record<string, string>;
}): ProjectFile[] {
  const safeTitle = escapeHtmlTitle(options?.title?.trim() || 'Generated App');
  const slug =
    (options?.title || 'generated-app')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'generated-app';

  const deps: Record<string, string> = {
    react: '^19.0.1',
    'react-dom': '^19.0.1',
    'lucide-react': ALLOWED_DEPS['lucide-react'],
    ...options?.extraDeps,
  };

  return [
    {
      path: 'package.json',
      language: 'json',
      content: JSON.stringify(
        {
          name: slug,
          private: true,
          version: '1.0.0',
          type: 'module',
          scripts: {
            dev: 'vite --host --port 5173',
            build: 'vite build',
          },
          dependencies: deps,
          devDependencies: {
            vite: '^6.2.0',
            '@vitejs/plugin-react': '^4.3.4',
            tailwindcss: '^4.0.0',
            '@tailwindcss/vite': '^4.0.0',
          },
        },
        null,
        2
      ),
    },
    {
      path: 'vite.config.ts',
      language: 'typescript',
      content: `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
});
`,
    },
    {
      path: 'index.html',
      language: 'html',
      content: `<!doctype html>
<html lang="en" class="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>
  </head>
  <body class="bg-slate-950 text-slate-100 antialiased">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,
    },
    {
      path: 'src/index.css',
      language: 'css',
      content: `@import "tailwindcss";\n\nbody {\n  font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;\n}\n`,
    },
    {
      path: 'src/main.tsx',
      language: 'typescript',
      content: `import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`,
    },
  ];
}
