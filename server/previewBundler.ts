import * as esbuild from 'esbuild';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { compile as compileTailwind } from 'tailwindcss';
import type { BundleResponse, ProjectFile } from '../shared/types.js';
import { ALLOWED_DEPS } from './agents/template.js';

const require = createRequire(import.meta.url);
const workspaceRoot = process.cwd();
const nodeModulesDir = path.join(workspaceRoot, 'node_modules');
const allowedRoots = ['react', 'react-dom', ...Object.keys(ALLOWED_DEPS)];
const VIRTUAL_SOURCE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.css', '.json'];
const RELATIVE_IMPORT_PATTERN =
  /(\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)["'])(\.{1,2}\/[^"']+)(["'])/g;

function normalizeProjectPath(p: string): string {
  const clean = p.replace(/\\/g, '/').replace(/^\.\//, '');
  return clean.startsWith('/') ? clean.slice(1) : clean;
}

function resolveVirtualImport(
  importerPath: string,
  importPath: string,
  fileMap: Map<string, ProjectFile>
): string | null {
  if (!importPath.startsWith('.')) return null;

  const baseDir = path.posix.dirname(normalizeProjectPath(importerPath));
  const joined = path.posix.normalize(path.posix.join(baseDir, importPath));
  const candidates = [
    joined,
    `${joined}.tsx`,
    `${joined}.ts`,
    `${joined}.jsx`,
    `${joined}.js`,
    `${joined}.css`,
    `${joined}.json`,
    `${joined}/index.tsx`,
    `${joined}/index.ts`,
    `${joined}/index.jsx`,
    `${joined}/index.js`,
    `${joined}/index.json`,
  ];

  for (const candidate of candidates) {
    if (fileMap.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

function getVirtualModuleName(filePath: string): string | null {
  const extension = path.posix.extname(filePath).toLowerCase();
  if (!VIRTUAL_SOURCE_EXTENSIONS.includes(extension)) return null;
  const withoutExtension = filePath.slice(0, -extension.length);
  const basename = path.posix.basename(withoutExtension);
  return basename === 'index' ? path.posix.basename(path.posix.dirname(withoutExtension)) : basename;
}

function findUniqueVirtualImport(
  importerPath: string,
  importPath: string,
  fileMap: Map<string, ProjectFile>
): string | null {
  const requestedBasename = path.posix.basename(importPath);
  const requestedExtension = path.posix.extname(requestedBasename).toLowerCase();
  if (requestedExtension && !VIRTUAL_SOURCE_EXTENSIONS.includes(requestedExtension)) return null;
  const requestedName =
    requestedBasename === 'index' || /^index\.(tsx?|jsx?|css|json)$/.test(requestedBasename)
      ? path.posix.basename(path.posix.dirname(importPath))
      : requestedExtension
        ? requestedBasename.slice(0, -requestedExtension.length)
        : requestedBasename;
  if (!requestedName) return null;
  const candidates = Array.from(fileMap.keys()).filter(
    (filePath) => getVirtualModuleName(filePath) === requestedName
  );
  if (candidates.length !== 1) return null;

  const targetPath = candidates[0];
  const targetExtension = path.posix.extname(targetPath);
  const targetBase = targetPath.slice(0, -targetExtension.length);
  const importHasExtension = Boolean(path.posix.extname(importPath));
  const targetIsIndex = path.posix.basename(targetBase) === 'index';
  const importTarget = importHasExtension
    ? targetPath
    : targetIsIndex
      ? path.posix.dirname(targetBase)
      : targetBase;
  const relativePath = path.posix.relative(path.posix.dirname(importerPath), importTarget);
  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
}

export function repairRelativeImports(files: ProjectFile[]): {
  files: ProjectFile[];
  repairedCount: number;
  changedPaths: string[];
} {
  const fileMap = new Map(files.map((file) => [normalizeProjectPath(file.path), file] as const));
  const changedPaths = new Set<string>();
  let repairedCount = 0;

  const repairedFiles = files.map((file) => {
    if (!/\.(tsx?|jsx?)$/.test(file.path)) return file;
    const importerPath = normalizeProjectPath(file.path);
    const content = file.content.replace(
      RELATIVE_IMPORT_PATTERN,
      (match, prefix: string, importPath: string, quote: string) => {
        if (resolveVirtualImport(importerPath, importPath, fileMap)) return match;
        const repairedPath = findUniqueVirtualImport(importerPath, importPath, fileMap);
        if (!repairedPath) return match;
        repairedCount += 1;
        changedPaths.add(file.path);
        return `${prefix}${repairedPath}${quote}`;
      }
    );
    return content === file.content ? file : { ...file, content };
  });

  return { files: repairedFiles, repairedCount, changedPaths: Array.from(changedPaths) };
}

function findEntryFile(fileMap: Map<string, ProjectFile>): string | null {
  const preferred = ['src/main.tsx', 'src/index.tsx', 'src/App.tsx', 'src/main.jsx', 'src/App.jsx'];
  for (const candidate of preferred) {
    if (fileMap.has(candidate)) return candidate;
  }
  for (const key of fileMap.keys()) {
    if (key.endsWith('.tsx') || key.endsWith('.jsx')) return key;
  }
  return null;
}

function extractCandidateClasses(files: ProjectFile[]): string[] {
  const classSet = new Set<string>();
  const tokenRegex = /[A-Za-z0-9_:/.\-[\]%#!]+/g;

  for (const file of files) {
    if (file.path.endsWith('.css') || file.language === 'binary' || file.content.startsWith('data:')) {
      continue;
    }
    const matches = file.content.match(tokenRegex);
    if (!matches) continue;
    for (const token of matches) {
      if (token.length >= 2 && token.length <= 80) {
        classSet.add(token);
      }
    }
  }
  return Array.from(classSet);
}

/**
 * Compiles generated project files in-memory via esbuild + Tailwind CSS v4.
 * Provides instant, COEP-safe self-hosted bundles for the sandboxed preview iframe
 * and surfaces exact TypeScript/JSX compilation errors to the Patcher agent.
 */
export async function bundleProjectFiles(
  files: ProjectFile[],
  options: { production?: boolean; strict?: boolean } = {}
): Promise<BundleResponse> {
  const fileMap = new Map<string, ProjectFile>();
  for (const file of files) {
    fileMap.set(normalizeProjectPath(file.path), file);
  }

  let declared = new Set<string>();
  if (options.strict) {
    try {
      const manifest = JSON.parse(fileMap.get('package.json')?.content ?? '');
      declared = new Set(Object.keys(manifest.dependencies ?? {}));
    } catch {
      return { ok: false, errors: [{ file: 'package.json', line: 1, column: 1, text: 'Invalid application manifest' }] };
    }
  }

  const entryFile = findEntryFile(fileMap);
  if (!entryFile) {
    return {
      ok: false,
      errors: [
        {
          file: 'src/App.tsx',
          line: 1,
          column: 1,
          text: 'Missing React entry point (src/main.tsx or src/App.tsx).',
        },
      ],
    };
  }

  const hasAppFile = fileMap.has('src/App.tsx') || fileMap.has('src/App.jsx');
  const bootstrapEntry =
    entryFile === 'src/App.tsx' || entryFile === 'src/App.jsx' || !hasAppFile
      ? `
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './${entryFile}';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(React.createElement(App));
}
`
      : fileMap.get(entryFile)!.content;

  const virtualPlugin: esbuild.Plugin = {
    name: 'agentic-virtual-fs',
    setup(build) {
      build.onResolve({ filter: /^virtual:entry$/ }, () => ({
        path: 'virtual:entry',
        namespace: 'virtual-entry',
      }));

      build.onLoad({ filter: /^virtual:entry$/, namespace: 'virtual-entry' }, () => ({
        contents: bootstrapEntry,
        loader: 'tsx',
        resolveDir: workspaceRoot,
      }));

      build.onResolve({ filter: /.*/ }, (args) => {
        // Ignore CSS imports in JS bundle; CSS is compiled separately via Tailwind v4
        if (args.path.endsWith('.css')) {
          return { path: args.path, namespace: 'virtual-css' };
        }

        // Virtual relative imports inside generated project
        if (args.namespace === 'virtual-file' || args.namespace === 'virtual-entry') {
          const importer =
            args.namespace === 'virtual-entry' ? entryFile : args.importer;
          const resolvedVirtual = resolveVirtualImport(importer, args.path, fileMap);
          if (resolvedVirtual) {
            return { path: resolvedVirtual, namespace: 'virtual-file' };
          }
          if (args.path.startsWith('@/')) {
            const aliasPath = args.path.slice(2);
            const resolvedAlias = resolveVirtualImport('src/main.tsx', `./${aliasPath}`, fileMap);
            if (resolvedAlias) {
              return { path: resolvedAlias, namespace: 'virtual-file' };
            }
          }
          if (
            (args.path.startsWith('.') || args.path.startsWith('@/')) &&
            /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|eot|wasm|mp3|wav|mp4|pdf)$/i.test(args.path)
          ) {
            return { path: args.path, namespace: 'virtual-binary-stub' };
          }
        }

        // Virtual sources can only resolve files in this project and supported runtime packages.
        if (args.namespace === 'virtual-file' || args.namespace === 'virtual-entry') {
          const barePkg = args.path;
          const root = allowedRoots.find((name) => barePkg === name || barePkg.startsWith(name + '/'));
          if (!root) return { errors: [{ text: `Could not resolve "${barePkg}"` }] };
          if (options.strict && !declared.has(root)) {
            return { errors: [{ text: `Declare "${root}" in package.json dependencies.` }] };
          }
          try {
            return { path: require.resolve(barePkg, { paths: [nodeModulesDir] }) };
          } catch {
            return { errors: [{ text: `Could not resolve "${barePkg}"` }] };
          }
        }

        return null;
      });

      build.onLoad({ filter: /.*/, namespace: 'virtual-css' }, () => ({
        contents: '',
        loader: 'js',
      }));

      build.onLoad({ filter: /.*/, namespace: 'virtual-binary-stub' }, () => ({
        contents: 'export default "";',
        loader: 'js',
      }));

      build.onLoad({ filter: /.*/, namespace: 'virtual-file' }, (args) => {
        const file = fileMap.get(args.path);
        if (!file) {
          return {
            errors: [{ text: `Virtual file not found: ${args.path}` }],
          };
        }
        const ext = path.posix.extname(args.path).toLowerCase();
        if (file.language === 'binary' || file.content.startsWith('data:')) {
          return {
            contents: `export default ${JSON.stringify(file.content)};`,
            loader: 'js',
            resolveDir: workspaceRoot,
          };
        }
        const loader: esbuild.Loader =
          ext === '.ts'
            ? 'ts'
            : ext === '.jsx'
              ? 'jsx'
              : ext === '.js'
                ? 'js'
                : ext === '.json'
                  ? 'json'
                  : 'tsx';
        return {
          contents: file.content,
          loader,
          resolveDir: workspaceRoot,
        };
      });
    },
  };

  try {
    const result = await esbuild.build({
      entryPoints: ['virtual:entry'],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: ['es2020'],
      jsx: 'automatic',
      sourcemap: false,
      minify: options.production ?? false,
      plugins: [virtualPlugin],
      define: {
        'process.env.NODE_ENV': options.production ? '"production"' : '"development"',
      },
    });

    const js = result.outputFiles[0]?.text ?? '';

    // Compile Tailwind CSS for all utility classes and @apply rules detected in generated files
    const userCssFiles = files
      .filter((f) => f.path.endsWith('.css'))
      .map((f) =>
        f.content
          .replace(/@import\s+["']tailwindcss["'];?/g, '')
          .replace(/@tailwind\s+(base|components|utilities);?/g, '')
      )
      .join('\n');

    let compiledTailwind = '';
    try {
      const tailwindIndexPath = require.resolve('tailwindcss/index.css');
      const tailwindIndexCss = fs.readFileSync(tailwindIndexPath, 'utf8');
      const shadcnThemeBridge = `@theme inline {
  --color-border: hsl(var(--border));
  --color-input: hsl(var(--input));
  --color-ring: hsl(var(--ring));
  --color-background: hsl(var(--background));
  --color-foreground: hsl(var(--foreground));
  --color-primary: hsl(var(--primary));
  --color-primary-foreground: hsl(var(--primary-foreground));
  --color-secondary: hsl(var(--secondary));
  --color-secondary-foreground: hsl(var(--secondary-foreground));
  --color-destructive: hsl(var(--destructive));
  --color-destructive-foreground: hsl(var(--destructive-foreground));
  --color-muted: hsl(var(--muted));
  --color-muted-foreground: hsl(var(--muted-foreground));
  --color-accent: hsl(var(--accent));
  --color-accent-foreground: hsl(var(--accent-foreground));
  --color-card: hsl(var(--card));
  --color-card-foreground: hsl(var(--card-foreground));
}`;
      const compiler = await compileTailwind(
        `@import "tailwindcss";\n${shadcnThemeBridge}\n${userCssFiles}`,
        {
        loadStylesheet: async (id: string, base: string) => {
          if (id === 'tailwindcss') {
            return { path: id, base, content: tailwindIndexCss };
          }
          throw new Error(`Unsupported stylesheet import: ${id}`);
        },
      });
      const candidates = extractCandidateClasses(files);
      compiledTailwind = compiler.build(candidates);
    } catch (err) {
      return {
        ok: false,
        errors: [
          {
            file: 'src/index.css',
            line: 1,
            column: 1,
            text: `Tailwind CSS compilation failed: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      };
    }

    return {
      ok: true,
      js,
      css: compiledTailwind,
    };
  } catch (err) {
    const buildErr = err as esbuild.BuildFailure;
    if (Array.isArray(buildErr?.errors) && buildErr.errors.length > 0) {
      return {
        ok: false,
        errors: buildErr.errors.map((e) => ({
          file: e.location?.file || 'src/App.tsx',
          line: e.location?.line || 1,
          column: e.location?.column || 1,
          text: e.text,
        })),
      };
    }
    return {
      ok: false,
      errors: [
        {
          file: 'src/App.tsx',
          line: 1,
          column: 1,
          text: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }
}
