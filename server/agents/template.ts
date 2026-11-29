import type { ProjectFile } from '../../shared/types.js';

/** Packages the Planner/Architect may request. Anything else is dropped for safe bundling. */
export const ALLOWED_DEPS: Record<string, string> = {
  'lucide-react': '^0.460.0',
  zustand: '^5.0.0',
  clsx: '^2.1.1',
  'tailwind-merge': '^3.7.1',
};

/** Files the model must never overwrite so generated projects stay bootable. */
export const PROTECTED = new Set([
  'package.json',
  'vite.config.js',
  'vite.config.ts',
  'postcss.config.js',
  'tailwind.config.js',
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
 * Fixed, known-good Vite 5 + React 18 + Tailwind v3 (pure JS) template.
 * Runs reliably in WebContainer (without native Oxide binaries) and in the instant esbuild bundler.
 */
export function baseTemplate(options?: {
  title?: string;
  extraDeps?: Record<string, string>;
  entryExt?: 'tsx' | 'jsx';
}): ProjectFile[] {
  const safeTitle = escapeHtmlTitle(options?.title?.trim() || 'Generated App');
  const slug =
    (options?.title || 'generated-app')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'generated-app';

  const ext = options?.entryExt ?? 'tsx';
  const deps: Record<string, string> = {
    react: '^18.3.1',
    'react-dom': '^18.3.1',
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
            dev: 'vite --host',
            build: 'vite build',
          },
          dependencies: deps,
          devDependencies: {
            vite: '^5.4.0',
            '@vitejs/plugin-react': '^4.3.0',
            tailwindcss: '^3.4.0',
            postcss: '^8.4.0',
            autoprefixer: '^10.4.0',
          },
        },
        null,
        2
      ),
    },
    {
      path: 'vite.config.js',
      language: 'javascript',
      content: `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
});
`,
    },
    {
      path: 'postcss.config.js',
      language: 'javascript',
      content: `export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
`,
    },
    {
      path: 'tailwind.config.js',
      language: 'javascript',
      content: `export default {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: { extend: {} },
  plugins: [],
};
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
    <script type="module" src="/src/main.${ext}"></script>
  </body>
</html>
`,
    },
    {
      path: 'src/index.css',
      language: 'css',
      content: `@tailwind base;\n@tailwind components;\n@tailwind utilities;\nbody { @apply bg-slate-950 text-slate-100; }\n`,
    },
    {
      path: `src/main.${ext}`,
      language: ext === 'jsx' ? 'javascript' : 'typescript',
      content:
        ext === 'jsx'
          ? `import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./index.css";

createRoot(document.getElementById("root")).render(<App />);
`
          : `import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`,
    },
  ];
}
