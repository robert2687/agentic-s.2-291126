import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const VERSION = 'v1';
const KEY_BYTES = 32;

function encryptionKey(): Buffer {
  const secret = process.env.STUDIO_PROVIDER_ENCRYPTION_KEY?.trim();
  if (!secret || secret.length < 32) {
    throw new Error('STUDIO_PROVIDER_ENCRYPTION_KEY must be configured with at least 32 characters before saving provider credentials.');
  }
  return scryptSync(secret, 'agentik-provider-credentials-v1', KEY_BYTES);
}

export function encryptProviderKey(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.');
}

export function decryptProviderKey(value: string): string {
  const [version, ivText, tagText, ciphertextText, extra] = value.split('.');
  if (version !== VERSION || !ivText || !tagText || !ciphertextText || extra !== undefined) {
    throw new Error('Stored provider credential has an unsupported format.');
  }
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextText, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
