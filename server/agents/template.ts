import type { ProjectFile } from '../../shared/types.js';

export type Files = Record<string, string>;

/** Packages the Planner/Architect may request. Anything else is dropped for safe bundling. */
export const ALLOWED_DEPS: Record<string, string> = {
  'lucide-react': '^0.460.0',
  motion: '^12.23.24',
  recharts: '^3.11.3',
  'react-is': '^18.3.1',
  zustand: '^5.0.0',
  clsx: '^2.1.1',
  'tailwind-merge': '^3.7.1',
  'class-variance-authority': '^0.7.1',
  '@radix-ui/react-slot': '^1.1.0',
  '@radix-ui/react-select': '2.4.2',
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
 * Fixed, known-good Vite 5 + React 18 + Tailwind v3 (pure JS) template with a neutral light base.
 * Runs reliably in WebContainer (without native Oxide binaries) and in the instant esbuild bundler.
 */
export function baseTemplate(options?: {
  title?: string;
  extraDeps?: Record<string, string>;
  entryExt?: 'tsx' | 'jsx';
  backend?: boolean;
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
    zustand: ALLOWED_DEPS.zustand,
    clsx: ALLOWED_DEPS.clsx,
    'tailwind-merge': ALLOWED_DEPS['tailwind-merge'],
    'class-variance-authority': ALLOWED_DEPS['class-variance-authority'],
    '@radix-ui/react-slot': ALLOWED_DEPS['@radix-ui/react-slot'],
    '@radix-ui/react-select': ALLOWED_DEPS['@radix-ui/react-select'],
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
            ...(options?.backend ? { start: 'node server/index.mjs' } : {}),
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
import { fileURLToPath, URL } from "node:url";
${options?.backend ? 'import { projectApi } from "./server/api.mjs";\n' : ''}
export default defineConfig({
  plugins: [react()${options?.backend ? ', projectApi()' : ''}],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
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
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [],
};
`,
    },
    {
      path: 'index.html',
      language: 'html',
      content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>
  </head>
  <body class="bg-slate-50 text-slate-900 antialiased">
    <div id="root"></div>
    <script type="module" src="/src/main.${ext}"></script>
  </body>
</html>
`,
    },
    {
      path: 'src/index.css',
      language: 'css',
      content: `@tailwind base;
@tailwind components;
@tailwind utilities;

:root {
  --background: 0 0% 100%;
  --foreground: 222.2 47.4% 11.2%;
  --card: 0 0% 100%;
  --card-foreground: 222.2 47.4% 11.2%;
  --primary: 221.2 83.2% 53.3%;
  --primary-foreground: 210 40% 98%;
  --secondary: 210 40% 96.1%;
  --secondary-foreground: 222.2 47.4% 11.2%;
  --muted: 210 40% 96.1%;
  --muted-foreground: 215.4 16.3% 46.9%;
  --accent: 210 40% 96.1%;
  --accent-foreground: 222.2 47.4% 11.2%;
  --destructive: 0 84.2% 60.2%;
  --destructive-foreground: 210 40% 98%;
  --border: 214.3 31.8% 91.4%;
  --input: 214.3 31.8% 91.4%;
  --ring: 221.2 83.2% 53.3%;
  --radius: 0.5rem;
}

.dark {
  --background: 222.2 84% 4.9%;
  --foreground: 210 40% 98%;
  --card: 222.2 84% 6.5%;
  --card-foreground: 210 40% 98%;
  --primary: 217.2 91.2% 59.8%;
  --primary-foreground: 222.2 47.4% 11.2%;
  --secondary: 217.2 32.6% 17.5%;
  --secondary-foreground: 210 40% 98%;
  --muted: 217.2 32.6% 17.5%;
  --muted-foreground: 215 20.2% 65.1%;
  --accent: 217.2 32.6% 17.5%;
  --accent-foreground: 210 40% 98%;
  --destructive: 0 62.8% 50.6%;
  --destructive-foreground: 210 40% 98%;
  --border: 217.2 32.6% 17.5%;
  --input: 217.2 32.6% 17.5%;
  --ring: 224.3 76.3% 48%;
  --radius: 0.5rem;
}

body {
  @apply bg-slate-50 text-slate-900;
}
`,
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
