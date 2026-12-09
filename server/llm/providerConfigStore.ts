import fs from 'node:fs';
import path from 'node:path';
import { studioAccount } from '../access.js';
import type { AIProviderPreferences, EncryptedProviderCredential } from './catalog.js';

interface ProviderConfigDiskState {
  providers?: Record<string, EncryptedProviderCredential>;
  preferences?: AIProviderPreferences;
}

function filename() {
  const account = studioAccount.getStore();
  return path.join(
    path.resolve(process.env.STUDIO_DATA_DIR ?? '.data'),
    account ? `provider-settings-${account}.json` : 'provider-settings.json'
  );
}

function readState(): ProviderConfigDiskState {
  const file = filename();
  try {
    if (!fs.existsSync(file)) return {};
    const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid provider settings file');
    return raw as ProviderConfigDiskState;
  } catch (error) {
    throw new Error('Could not read provider settings', { cause: error });
  }
}

function writeState(state: ProviderConfigDiskState) {
  const file = filename();
  const directory = path.dirname(file);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporary, file);
}

export function listProviderCredentialIds(): string[] {
  return Object.keys(readState().providers ?? {});
}

export function getProviderCredential(id: string): EncryptedProviderCredential | undefined {
  return readState().providers?.[id];
}

export function getAllProviderCredentials(): Record<string, EncryptedProviderCredential> {
  return readState().providers ?? {};
}

export function saveProviderCredential(id: string, value: EncryptedProviderCredential): void {
  const state = readState();
  state.providers = { ...state.providers, [id]: value };
  writeState(state);
}

export function removeProviderCredential(id: string): boolean {
  const state = readState();
  if (!state.providers?.[id]) return false;
  const providers = { ...state.providers };
  delete providers[id];
  state.providers = providers;
  writeState(state);
  return true;
}

export function getAIProviderPreferences(): AIProviderPreferences {
  const stored = readState().preferences;
  return {
    freeOnly: stored?.freeOnly ?? true,
    agentModels: stored?.agentModels ?? {},
  };
}

export function saveAIProviderPreferences(
  preferences: AIProviderPreferences
): AIProviderPreferences {
  const state = readState();
  state.preferences = preferences;
  writeState(state);
  return preferences;
}
