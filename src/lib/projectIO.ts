import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { ProjectFile } from '../../shared/types';
import type { ProjectFiles } from '../services/webcontainer';

const TEXT_EXT = /\.(jsx?|tsx?|mjs|cjs|css|json|html|md|svg|txt)$/i;
const SKIP = /(^|\/)(node_modules|\.git|dist|\.DS_Store)(\/|$)/;
const MAX_FILES = 400;
const MAX_FILE_BYTES = 2 * 1024 * 1024; // per file
const MAX_TOTAL_BYTES = 15 * 1024 * 1024; // whole project

/** Extra files so the exported ZIP is a ready-to-run project. */
function withExportExtras(files: ProjectFiles, name: string): ProjectFiles {
  return {
    '.gitignore': 'node_modules\ndist\n.env\n.DS_Store\n',
    'README.md': `# ${name}\n\nGenerated with Agentic Studio.\n\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n`,
    ...files, // project files win over the extras
  };
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function slugifyProjectName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'agentic-project';
}

/** Export the whole project as a ZIP and trigger a browser download. */
export function exportZip(files: ProjectFiles, projectName = 'agentic-project'): void {
  const data: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(withExportExtras(files, projectName))) {
    data[path] = typeof content === 'string' ? strToU8(content) : content;
  }
  const zip = zipSync(data, { level: 6 });
  download(
    new Blob([zip as unknown as BlobPart], { type: 'application/zip' }),
    `${slugifyProjectName(projectName)}.zip`
  );
}

/** Normalise paths, remove a single shared top-level folder and block traversal. */
function normalise(raw: Record<string, Uint8Array>): ProjectFiles {
  const paths = Object.keys(raw).filter((p) => !p.endsWith('/'));
  const roots = new Set(paths.map((p) => p.split('/')[0]));
  const stripRoot = roots.size === 1 && paths.every((p) => p.includes('/'));

  const out: ProjectFiles = {};
  let total = 0;
  for (const p of paths) {
    const path = (stripRoot ? p.split('/').slice(1).join('/') : p).replace(/\\/g, '/');
    if (!path || path.startsWith('/') || path.split('/').includes('..') || SKIP.test(path)) continue;
    const bytes = raw[p];
    if (bytes.byteLength > MAX_FILE_BYTES) continue;
    total += bytes.byteLength;
    if (total > MAX_TOTAL_BYTES) throw new Error('Project is larger than 15 MB.');
    if (Object.keys(out).length >= MAX_FILES) throw new Error(`More than ${MAX_FILES} files.`);
    out[path] = TEXT_EXT.test(path) ? strFromU8(bytes) : bytes; // text -> string, rest stays binary
  }
  if (!out['package.json']) {
    throw new Error('No package.json found. Is this a Vite/React project?');
  }
  return out;
}

/** Import a .zip file chosen by the user. */
export async function importZip(file: File): Promise<ProjectFiles> {
  if (file.size > MAX_TOTAL_BYTES) throw new Error('ZIP is larger than 15 MB.');
  const buffer = new Uint8Array(await file.arrayBuffer());
  const raw = unzipSync(buffer, {
    filter: (f) => !SKIP.test(f.name) && f.originalSize <= MAX_FILE_BYTES,
  });
  return normalise(raw);
}

/** Import a whole folder (<input type="file" webkitdirectory>). */
export async function importFolder(list: FileList): Promise<ProjectFiles> {
  const raw: Record<string, Uint8Array> = {};
  for (const f of Array.from(list)) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    if (SKIP.test(rel) || f.size > MAX_FILE_BYTES) continue;
    raw[rel] = new Uint8Array(await f.arrayBuffer());
  }
  return normalise(raw);
}

function detectFileLanguage(path: string): string {
  if (path.endsWith('.tsx') || path.endsWith('.ts')) return 'typescript';
  if (path.endsWith('.jsx') || path.endsWith('.js') || path.endsWith('.mjs') || path.endsWith('.cjs')) {
    return 'javascript';
  }
  if (path.endsWith('.css')) return 'css';
  if (path.endsWith('.json')) return 'json';
  if (path.endsWith('.html')) return 'html';
  if (path.endsWith('.md')) return 'markdown';
  if (path.endsWith('.svg')) return 'xml';
  if (path.endsWith('.txt')) return 'plaintext';
  return 'binary';
}

function guessMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  if (lower.endsWith('.wasm')) return 'application/wasm';
  return 'application/octet-stream';
}

function bytesToBase64DataUri(path: string, bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${guessMimeType(path)};base64,${btoa(binary)}`;
}

/** Convert a ProjectFiles map (strings + Uint8Array binary assets) into storable ProjectFile[]. */
export function toProjectFileArray(files: ProjectFiles): ProjectFile[] {
  return Object.entries(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, content]) => ({
      path,
      content: typeof content === 'string' ? content : bytesToBase64DataUri(path, content),
      language: detectFileLanguage(path),
    }));
}

export function sanitizeAssetFileName(name: string): string {
  const clean = name
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/^-+/, '');
  return clean || 'asset.png';
}

/** Read user image/static files as real project assets under public/assets/ (Uint8Array for binary). */
export async function filesFromAssetUploads(
  list: FileList | File[],
  targetDir = 'public/assets'
): Promise<ProjectFiles> {
  const out: ProjectFiles = {};
  const cleanDir = targetDir.replace(/^\/+|\/+$/g, '');
  for (const file of Array.from(list)) {
    if (file.size > MAX_FILE_BYTES) {
      throw new Error(`${file.name}: asset is larger than 2 MB.`);
    }
    const safeName = sanitizeAssetFileName(file.name);
    const assetPath = cleanDir ? `${cleanDir}/${safeName}` : safeName;
    if (TEXT_EXT.test(safeName)) {
      out[assetPath] = await file.text();
    } else {
      out[assetPath] = new Uint8Array(await file.arrayBuffer());
    }
  }
  return out;
}
