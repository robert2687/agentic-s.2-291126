import { z } from 'zod';
import type { ProjectFile } from '../../shared/types.js';

const safeKey = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/)
  .refine((value) => !['constructor', 'prototype', 'id'].includes(value));
const FieldSchema = z.object({ name: safeKey, kind: z.enum(['string', 'number', 'boolean']), required: z.boolean() });
const RecordSchema = z.record(safeKey, z.union([z.string().max(800), z.number().finite(), z.boolean()]));

export const BackendPlanSchema = z.object({
  collections: z.array(z.object({
    name: z.string().regex(/^[a-z][a-z0-9-]{0,34}$/).refine((name) => !['constructor', 'prototype'].includes(name)),
    fields: z.array(FieldSchema).min(1).max(12),
    seed: z.array(RecordSchema).max(20),
  })).min(1).max(6),
}).superRefine(({ collections }, ctx) => {
  const names = new Set<string>();
  for (const [index, collection] of collections.entries()) {
    if (names.has(collection.name)) ctx.addIssue({ code: 'custom', path: ['collections', index], message: 'Duplicate collection' });
    names.add(collection.name);
    const fields = new Map(collection.fields.map((field) => [field.name, field]));
    if (fields.size !== collection.fields.length) ctx.addIssue({ code: 'custom', path: ['collections', index, 'fields'], message: 'Duplicate field' });
    for (const [row, record] of collection.seed.entries()) {
      if (Object.entries(record).some(([key, value]) => fields.get(key)?.kind !== typeof value) ||
          collection.fields.some((field) => field.required && !Object.hasOwn(record, field.name))) {
        ctx.addIssue({ code: 'custom', path: ['collections', index, 'seed', row], message: 'Seed data does not match declared fields' });
      }
    }
  }
});
export type BackendPlan = z.infer<typeof BackendPlanSchema>;

const service = `import contract from './api-contract.json' with { type: 'json' };

export const createData = () => Object.fromEntries(contract.collections.map(({ name, seed }) =>
  [name, seed.map((record, index) => ({ ...record, id: 'seed-' + (index + 1) }))]));

export function transact(data, method, pathname, payload) {
  const match = /^\\/api\\/([a-z][a-z0-9-]*)(?:\\/([a-zA-Z0-9-]+))?$/.exec(pathname);
  const collection = match && contract.collections.find(({ name }) => name === match[1]);
  const result = (status, body, changed = false) => ({ status, body, changed });
  if (!collection) return result(404, { error: 'Collection not found' });
  const entries = data[collection.name] ?? (data[collection.name] = []);
  const id = match[2];
  const index = id ? entries.findIndex((entry) => entry.id === id) : -1;
  if (method === 'GET') return !id ? result(200, entries) : index >= 0
    ? result(200, entries[index]) : result(404, { error: 'Record not found' });
  if (id && index < 0) return result(404, { error: 'Record not found' });
  if (method === 'DELETE' && id) {
    entries.splice(index, 1);
    return result(200, { deleted: true }, true);
  }
  if ((method !== 'POST' || id) && (method !== 'PATCH' || !id)) {
    return result(405, { error: 'Method not allowed' });
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return result(400, { error: 'Expected a JSON record' });
  }
  const record = index >= 0 ? { ...entries[index] } : { id: globalThis.crypto.randomUUID() };
  for (const [key, value] of Object.entries(payload)) {
    const field = collection.fields.find((item) => item.name === key);
    if (!field || typeof value !== field.kind || (typeof value === 'string' && value.length > 800)) {
      return result(400, { error: 'Invalid field: ' + key });
    }
    record[key] = value;
  }
  for (const field of collection.fields) {
    if (field.required && (record[field.name] === undefined || record[field.name] === '')) {
      return result(400, { error: 'Required field: ' + field.name });
    }
  }
  if (index >= 0) entries[index] = record;
  else entries.push(record);
  return result(index >= 0 ? 200 : 201, record, true);
}
`;

const middleware = `import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createData, transact } from '../src/lib/api-service.js';

const folder = new URL('../.app-data/', import.meta.url);
const file = new URL('records.json', folder);
const temp = new URL('records.json.tmp', folder);
let data;
function load() {
  if (data) return data;
  try { data = JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; data = createData(); }
  return data;
}

export async function apiMiddleware(req, res, next) {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (!pathname.startsWith('/api/')) return next();
  const reply = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  let payload;
  if (req.method === 'POST' || req.method === 'PATCH') {
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (Buffer.byteLength(raw) > 32_000) { reply(413, { error: 'Request is too large' }); return; }
      }
      payload = JSON.parse(raw);
    } catch { reply(400, { error: 'Invalid JSON' }); return; }
  }
  try {
    const draft = structuredClone(load());
    const result = transact(draft, req.method, pathname, payload);
    if (result.changed) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(temp, JSON.stringify(draft));
      renameSync(temp, file);
      data = draft;
    }
    reply(result.status, result.body);
  } catch {
    reply(500, { error: 'Could not access application data' });
  }
}

export function projectApi() {
  return {
    name: 'project-api',
    configureServer(server) { server.middlewares.use(apiMiddleware); },
    configurePreviewServer(server) { server.middlewares.use(apiMiddleware); },
  };
}
`;

const client = `import { createData, transact } from './api-service.js';

let previewData;
export async function apiRequest(path, { method = 'GET', body } = {}) {
  if (globalThis.__STUDIO_PREVIEW__) {
    previewData ??= createData();
    const result = transact(previewData, method, new URL(path, 'https://studio-preview.invalid').pathname, body);
    if (result.status >= 400) throw new Error(result.body.error);
    return structuredClone(result.body);
  }
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed');
  return result;
}
`;

const entry = `import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiMiddleware } from './api.mjs';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' };
http.createServer((req, res) => {
  void apiMiddleware(req, res, () => {
    let candidate;
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      candidate = path.resolve(root, '.' + pathname);
    } catch { res.writeHead(400).end(); return; }
    if (candidate !== root.slice(0, -1) && !candidate.startsWith(root)) {
      res.writeHead(403).end(); return;
    }
    if (!fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) candidate = path.join(root, 'index.html');
    if (!fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) { res.writeHead(404).end(); return; }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', types[path.extname(candidate)] ?? 'application/octet-stream');
    fs.createReadStream(candidate).pipe(res);
  });
}).listen(Number(process.env.PORT ?? 4173), process.env.HOST ?? '127.0.0.1');
`;

export function materializeBackend(plan: BackendPlan): ProjectFile[] {
  return [
    { path: 'src/lib/api-contract.json', content: JSON.stringify(plan, null, 2), language: 'json' },
    { path: 'src/lib/api-service.js', content: service, language: 'javascript' },
    { path: 'src/lib/api.js', content: client, language: 'javascript' },
    { path: 'server/api.mjs', content: middleware, language: 'javascript' },
    { path: 'server/index.mjs', content: entry, language: 'javascript' },
    { path: '.gitignore', content: 'node_modules/\ndist/\n.app-data/\n', language: 'plaintext' },
  ];
}
