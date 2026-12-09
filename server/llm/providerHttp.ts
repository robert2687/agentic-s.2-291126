import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { EncryptedProviderCredential } from './catalog.js';
import { decryptProviderKey } from './credentials.js';
import { getProviderCredential as getStoredProviderCredential } from './providerConfigStore.js';

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
}

function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const octets = address.split('.').map(Number);
    const value = octets.reduce((result, octet) => (result * 256) + octet, 0);
    const reserved = [
      [0x00000000, 0x00ffffff], [0x0a000000, 0x0affffff],
      [0x64400000, 0x647fffff], [0x7f000000, 0x7fffffff],
      [0xa9fe0000, 0xa9feffff], [0xac100000, 0xac1fffff],
      [0xc0000000, 0xc00000ff], [0xc0000200, 0xc00002ff],
      [0xc0586300, 0xc05863ff], [0xc0a80000, 0xc0a8ffff],
      [0xc6120000, 0xc613ffff], [0xc6336400, 0xc63364ff],
      [0xcb007100, 0xcb0071ff], [0xe0000000, 0xffffffff],
    ];
    return !reserved.some(([start, end]) => value >= start && value <= end);
  }
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (isIP(normalized) !== 6 || !/^[23]/.test(normalized)) return false;
  return !normalized.startsWith('2001:db8:') &&
    !normalized.startsWith('2002:') &&
    !normalized.startsWith('::ffff:');
}

export async function validateProviderBaseUrl(
  value: string,
  options: { local?: boolean; trustedBuiltIn?: boolean } = {}
): Promise<string> {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Provider endpoint must be a valid absolute URL.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Provider endpoint cannot contain credentials, query parameters, or a fragment.');
  }
  const loopback = isLoopback(url.hostname);
  if (options.local) {
    if (!loopback || url.protocol !== 'http:') {
      throw new Error('Local inference endpoints must use HTTP on localhost or a loopback address.');
    }
  } else {
    if (url.protocol !== 'https:' || loopback) {
      throw new Error('Hosted provider endpoints must use HTTPS and a public host.');
    }
    if (!options.trustedBuiltIn) {
      if (isIP(url.hostname)) {
        if (!isPublicAddress(url.hostname)) throw new Error('Private or reserved provider addresses are not allowed.');
      } else {
        if (url.hostname.endsWith('.local') || url.hostname.endsWith('.localhost')) {
          throw new Error('Private network hostnames are not allowed for hosted providers.');
        }
        const addresses = await lookup(url.hostname, { all: true, verbatim: true });
        if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
          throw new Error('Provider endpoint must resolve only to public IP addresses.');
        }
      }
    }
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

export function getProviderCredential(id: string): {
  setting?: EncryptedProviderCredential;
  apiKey?: string;
} {
  const setting = getStoredProviderCredential(id);
  if (!setting) return {};
  return {
    setting,
    apiKey: setting.encryptedApiKey ? decryptProviderKey(setting.encryptedApiKey) : undefined,
  };
}

export async function providerFetch(
  url: string,
  init: RequestInit,
  options: { local?: boolean; trustedBuiltIn?: boolean } = {}
): Promise<Response> {
  await validateProviderBaseUrl(new URL(url).origin, options);
  return fetch(url, { ...init, redirect: 'error' });
}

export async function providerResponseError(response: Response, apiKey?: string): Promise<Error> {
  const retryAfter = response.headers.get('retry-after');
  const retrySeconds = retryAfter && Number.isFinite(Number(retryAfter)) ? Number(retryAfter) : undefined;
  const retryDate = retryAfter && retrySeconds === undefined ? Date.parse(retryAfter) : NaN;
  const retryAfterMs = retrySeconds !== undefined ? Math.max(0, retrySeconds * 1000) :
    Number.isFinite(retryDate) ? Math.max(0, retryDate - Date.now()) : undefined;
  const detail = (await response.text()).slice(0, 400)
    .replace(/(?:sk|nvapi)-[\w-]{12,}/g, '[redacted]')
    .replace(apiKey ? new RegExp(apiKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : /$^/, '[redacted]');
  const error = new Error(`Provider HTTP ${response.status}${detail ? `: ${detail}` : ''}`) as Error & {
    status?: number;
    retryAfterMs?: number;
  };
  error.status = response.status;
  error.retryAfterMs = retryAfterMs;
  return error;
}
