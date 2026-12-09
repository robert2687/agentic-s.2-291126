import { expect, test } from 'bun:test';
import { STARTER_TEMPLATES } from '../src/data/templates';

test('a template edit survives a disconnect, reconnect, conflict, and offline deletion', async () => {
  const originals = { fetch: globalThis.fetch, localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage') };
  const storage = new Map();
  let blockStorage = false;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key) ?? null,
      removeItem: (key) => storage.delete(key),
      setItem: (key, value) => {
        if (blockStorage) throw new DOMException('Full', 'QuotaExceededError');
        storage.set(key, value);
      },
    },
  });
  const remote = new Map();
  let offline = false;
  const response = (data, status = 200) => Response.json(data, { status });
  globalThis.fetch = async (path, init) => {
    if (offline) throw new Error('Offline');
    if (path === '/api/health') return response({ providers: [] });
    if (path === '/api/agents') return response({ agents: [] });
    if (path === '/api/models') return response({});
    if (path === '/api/projects') return response({ projects: [...remote.values()] });

    const id = decodeURIComponent(path.slice('/api/projects/'.length));
    const current = remote.get(id);
    const expected = new Headers(init.headers).get('X-Studio-Base-Revision');
    if (expected !== (current?.revision ?? '')) {
      return response({ project: current ?? null }, 409);
    }
    if (init.method === 'DELETE') {
      remote.delete(id);
      return response({ deleted: true });
    }
    const project = JSON.parse(init.body);
    remote.set(id, project);
    return response({ project });
  };

  try {
    let { useStudioStore } = await import('../src/store/useStudioStore');
    const studio = () => useStudioStore.getState();
    await studio().hydrate();
    await studio().createProjectFromTemplate(STARTER_TEMPLATES[0]);
    const id = studio().activeProjectId;
    const path = studio().projects[0].files[0].path;

    offline = true;
    studio().updateActiveFile(path, 'offline edit');
    await studio().saveActiveProject();
    expect(studio().pendingProjectChanges).toBe(1);
    expect([...storage.values()].some((value) => value.includes('offline edit'))).toBe(true);

    ({ useStudioStore } = await import('../src/store/useStudioStore.ts?reload'));
    expect(studio().pendingProjectChanges).toBe(1);
    expect(studio().projects[0].files.find((file) => file.path === path).content).toBe('offline edit');

    offline = false;
    await studio().hydrate();
    await studio().syncProjects();
    expect(remote.get(id).files.find((file) => file.path === path).content).toBe('offline edit');
    expect(studio().pendingProjectChanges).toBe(0);

    offline = true;
    blockStorage = true;
    studio().updateActiveFile(path, 'another offline edit');
    expect(studio().projectCacheFailed).toBe(true);
    blockStorage = false;
    await studio().saveActiveProject();

    const external = { ...remote.get(id), name: 'Updated elsewhere', revision: crypto.randomUUID() };
    remote.set(id, external);
    offline = false;
    await studio().syncProjects();
    expect(remote.get(id)).toEqual(external);
    const copy = studio().projects.find((project) => project.id !== id);
    expect(copy.name).toEndWith('(recovered)');
    expect(remote.get(copy.id).files.find((file) => file.path === path).content).toBe('another offline edit');
    expect(studio().projectCacheFailed).toBe(false);

    offline = true;
    await studio().deleteProject(copy.id);
    expect(remote.has(copy.id)).toBe(true);
    offline = false;
    await studio().hydrate();
    await studio().syncProjects();
    expect(remote.has(copy.id)).toBe(false);
    expect(studio().projects.some((project) => project.id === copy.id)).toBe(false);
  } finally {
    globalThis.fetch = originals.fetch;
    if (originals.localStorage) Object.defineProperty(globalThis, 'localStorage', originals.localStorage);
    else delete globalThis.localStorage;
  }
});
