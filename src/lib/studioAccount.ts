const account = typeof document === 'undefined' ? '' : document.documentElement.dataset.studioAccount ?? '';

export function studioStorageKey(key: string) {
  return account ? `${key}:account:${account}` : key;
}

export function studioFetch(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  headers.set('X-Studio-Account', account);
  return fetch(path, { ...init, headers });
}
