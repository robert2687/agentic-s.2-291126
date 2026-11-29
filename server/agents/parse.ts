import { PROTECTED } from './template.js';

/**
 * Only src/** is writable by generated/patched output;
 * blocks path traversal, backslashes, absolute paths, and protected bootstrap files.
 */
export function isSafePath(filePath: string): boolean {
  const clean = filePath.trim().replace(/^\.?\//, '');
  return (
    clean.startsWith('src/') &&
    !clean.includes('..') &&
    !clean.includes('\\') &&
    !clean.startsWith('/') &&
    !PROTECTED.has(clean) &&
    /\.(jsx?|tsx?|css|json|svg|md)$/.test(clean)
  );
}

/**
 * Parses blocks like:
 * <<<FILE: src/App.tsx>>>
 * ...code...
 * <<<END>>>
 */
export function parseFiles(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /<<<FILE:\s*([^\n>]+?)\s*>>>\r?\n([\s\S]*?)\r?\n?<<<END>>>/g;
  for (const m of text.matchAll(re)) {
    const filePath = m[1].trim().replace(/^\.?\//, '');
    let code = m[2];
    // Models sometimes wrap code in markdown fences even when instructed not to.
    code = code.replace(/^```[\w-]*\r?\n/, '').replace(/\r?\n```\s*$/, '');
    if (isSafePath(filePath)) {
      out[filePath] = code;
    }
  }
  return out;
}

/** Extracts the first JSON object from text (handles stray prose or markdown fences). */
export function extractJson<T>(text: string): T {
  const trimmed = text.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('Model did not return JSON');
  }
  return JSON.parse(trimmed.slice(start, end + 1)) as T;
}
