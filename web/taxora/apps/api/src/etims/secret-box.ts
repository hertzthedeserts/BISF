import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

// AES-256-GCM for secrets we must store and later use, such as the OSCU
// communication key (cmcKey). The key comes from ETIMS_ENCRYPTION_KEY
// (32 random bytes, base64) — generate one with:
//   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
// In production this belongs in a secrets manager (see docs/SECURITY.md).

const VERSION = 'v1';

function key(): Buffer {
  const raw = process.env.ETIMS_ENCRYPTION_KEY;
  if (!raw) throw new Error('ETIMS_ENCRYPTION_KEY is not set; it is required to store eTIMS device keys');
  const buf = Buffer.from(raw, 'base64');
  if (buf.length !== 32) throw new Error('ETIMS_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  return buf;
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join(':');
}

export function decryptSecret(sealed: string): string {
  const [version, iv, tag, ct] = sealed.split(':');
  if (version !== VERSION || !iv || !tag || !ct) throw new Error('Unrecognised encrypted secret format');
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64')), decipher.final()]).toString('utf8');
}
