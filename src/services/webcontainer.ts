import { WebContainer, type FileSystemTree, type WebContainerProcess } from '@webcontainer/api';
import type { ProjectFile } from '../../shared/types';

/** Flat file map the Coder agent produces: { "src/App.tsx": "..." } */
export type ProjectFiles = Record<string, string>;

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

/** Convert ProjectFile[] array into flat ProjectFiles map. */
export function toProjectFiles(files: ProjectFile[]): ProjectFiles {
  const map: ProjectFiles = {};
  for (const file of files) {
    const clean = file.path.replace(/^\/+/, '');
    if (clean) map[clean] = file.content;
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
