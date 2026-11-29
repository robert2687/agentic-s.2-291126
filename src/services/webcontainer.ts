import { WebContainer, type FileSystemTree, type WebContainerProcess } from '@webcontainer/api';
import type { ProjectFile } from '../../shared/types';

/** Text files are strings, binary files (images) are Uint8Array. Both are accepted by mount()/writeFile(). */
export type ProjectFiles = Record<string, string | Uint8Array>;

export function areFileContentsEqual(
  a: string | Uint8Array | undefined,
  b: string | Uint8Array | undefined
): boolean {
  if (a === b) return true;
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }
  return false;
}

export interface RuntimeCallbacks {
  onOutput: (chunk: string) => void;                   // pipe to xterm / Agent Stream
  onServerReady: (port: number, url: string) => void;  // set the preview iframe src
  onError: (message: string) => void;                  // feed the Patcher agent
}

let instance: WebContainer | null = null;
let bootPromise: Promise<WebContainer> | null = null;
let devProcess: WebContainerProcess | null = null;
let activeCallbacks: RuntimeCallbacks | null = null;

/** Only one WebContainer can exist per page, so boot lazily and share the promise. */
export function bootWebContainer(): Promise<WebContainer> {
  if (instance) return Promise.resolve(instance);
  if (!bootPromise) {
    bootPromise = WebContainer.boot().then((wc) => {
      instance = wc;
      wc.on('server-ready', (port, url) => activeCallbacks?.onServerReady(port, url));
      wc.on('error', (err) => activeCallbacks?.onError(err.message));
      return wc;
    });
  }
  return bootPromise;
}

/** Compatibility guard: call before booting, show the "Browser Compatibility Issue" panel if false. */
export function isRuntimeSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof SharedArrayBuffer !== 'undefined' &&
    window.crossOriginIsolated === true
  );
}

const BINARY_ASSET_EXT_RE = /\.(png|jpe?g|gif|webp|ico|bmp|avif|woff2?|ttf|otf|wasm)$/i;

function decodeDataUriIfBinary(path: string, content: string): string | Uint8Array {
  if (!BINARY_ASSET_EXT_RE.test(path)) return content;
  const match = /^data:[^;]+;base64,([A-Za-z0-9+/=]+)$/.exec(content.trim());
  if (!match) return content;
  try {
    const binary = atob(match[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return content;
  }
}

/** Convert ProjectFile[] array into flat ProjectFiles map. */
export function toProjectFiles(files: ProjectFile[]): ProjectFiles {
  const map: ProjectFiles = {};
  for (const file of files) {
    const clean = file.path.replace(/^\/+/, '');
    if (clean) map[clean] = decodeDataUriIfBinary(clean, file.content);
  }
  return map;
}

/** Convert flat paths into the nested FileSystemTree that mount() expects. */
export function toFileSystemTree(files: ProjectFiles): FileSystemTree {
  const root: FileSystemTree = {};
  for (const [path, contents] of Object.entries(files)) {
    const parts = path.split('/').filter(Boolean);
    if (parts.some((p) => p === '..')) throw new Error(`Invalid path: ${path}`); // block traversal
    let node = root;
    parts.forEach((part, i) => {
      if (i === parts.length - 1) {
        node[part] = { file: { contents } };
      } else {
        const existing = node[part];
        if (!existing || !('directory' in existing)) node[part] = { directory: {} };
        node = (node[part] as { directory: FileSystemTree }).directory;
      }
    });
  }
  return root;
}

/** Run a command, stream its output, and resolve with the exit code. */
async function run(
  wc: WebContainer,
  cmd: string,
  args: string[],
  cb: RuntimeCallbacks
): Promise<number> {
  const proc = await wc.spawn(cmd, args);
  const chunks: string[] = [];
  proc.output.pipeTo(
    new WritableStream({
      write(data) {
        chunks.push(data);
        cb.onOutput(data);
      },
    })
  );
  const code = await proc.exit;
  if (code !== 0) cb.onError(chunks.join('')); // hand the full log to the Patcher
  return code;
}

/** Mount files, install dependencies and start the dev server. */
export async function startProject(files: ProjectFiles, cb: RuntimeCallbacks): Promise<void> {
  if (!isRuntimeSupported()) throw new Error('Cross-origin isolation is not enabled.');
  activeCallbacks = cb;
  const wc = await bootWebContainer();

  await stopDevServer();
  await wc.mount(toFileSystemTree(files));

  cb.onOutput('\r\n\x1b[36m[webcontainer]\x1b[0m Filesystem mounted. Running npm install...\r\n');
  const installCode = await run(wc, 'npm', ['install'], cb);
  if (installCode !== 0) return; // Patcher handles the failure

  cb.onOutput('\r\n\x1b[32m[webcontainer]\x1b[0m Dependencies installed. Starting dev server...\r\n');
  devProcess = await wc.spawn('npm', ['run', 'dev']);
  devProcess.output.pipeTo(
    new WritableStream({
      write(data) {
        cb.onOutput(data);
        // Vite prints build errors to stdout. Forward them to the Patcher.
        if (/error|failed to resolve|SyntaxError/i.test(data)) cb.onError(data);
      },
    })
  );
}

/** Apply a Patcher fix: write changed files; Vite hot-reloads on its own. */
export async function applyPatch(changed: ProjectFiles): Promise<void> {
  const wc = await bootWebContainer();
  for (const [path, contents] of Object.entries(changed)) {
    const clean = path.replace(/^\/+/, '');
    const parts = clean.split('/').filter(Boolean);
    if (parts.some((p) => p === '..')) throw new Error(`Invalid path: ${path}`);
    const dir = parts.slice(0, -1).join('/');
    if (dir) await wc.fs.mkdir(dir, { recursive: true });
    await wc.fs.writeFile(clean, contents);
  }
}

export async function stopDevServer(): Promise<void> {
  devProcess?.kill();
  devProcess = null;
}
