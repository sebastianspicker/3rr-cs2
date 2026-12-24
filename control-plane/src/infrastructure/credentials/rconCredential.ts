/** Encrypts stored RCON passwords and fails closed when key material is invalid. */
import crypto from 'node:crypto';

const ENC_PREFIX = 'enc:v1:';
const KEY_BYTES = 32;
const IV_HEX_CHARS = 24;
const TAG_HEX_CHARS = 32;
const HEX_RE = /^[0-9a-fA-F]+$/;

type RconSecretDecryptErrorKind =
  'missing_key' | 'invalid_key' | 'invalid_format' | 'decrypt_failed';

class RconSecretDecryptError extends Error {
  readonly kind: RconSecretDecryptErrorKind;

  constructor(kind: RconSecretDecryptErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RconSecretDecryptError';
    this.kind = kind;
  }
}

/** Node's base64 decoder skips other characters, so any long phrase would pass as a key. */
const STRICT_BASE64_KEY = /^[A-Za-z0-9+/_-]{43}=?$/;

const parseKey = (name: string, strict: boolean): Buffer | null => {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  const key = Buffer.from(raw, 'base64');
  if (key.length === KEY_BYTES && (!strict || STRICT_BASE64_KEY.test(raw))) return key;
  throw new RconSecretDecryptError(
    'invalid_key',
    `${name} must be 32 bytes (hex-64 or base64-encoded)`
  );
};

let cachedKey: Buffer | null | undefined;

const getRconSecretKey = (): Buffer | null => {
  if (cachedKey === undefined) {
    cachedKey = parseKey('RCON_SECRET_KEY', true);
  }
  return cachedKey;
};

/** Key to rotate away from. Earlier versions accepted loose base64, so this one still may be. */
const getPreviousRconSecretKey = (): Buffer | null => parseKey('RCON_SECRET_KEY_PREVIOUS', false);

const hasRconSecretKey = (): boolean => {
  return getRconSecretKey() !== null;
};

const isEncryptedRconSecret = (value: string): boolean => {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
};

const encryptRconSecret = (plaintext: string | null | undefined): string => {
  const text = String(plaintext ?? '');
  const key = getRconSecretKey();
  if (!key) return text;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('hex')}`;
};

const throwInvalidHexSegment = (name: string): never => {
  throw new RconSecretDecryptError(
    'invalid_format',
    `Invalid encrypted RCON password format: ${name} is not valid hex`
  );
};

const parseHexSegment = (
  name: string,
  value: string | undefined,
  expectedChars?: number
): Buffer => {
  if (!value) return throwInvalidHexSegment(name);
  if (expectedChars !== undefined && value.length !== expectedChars)
    return throwInvalidHexSegment(name);
  if (value.length % 2 !== 0) return throwInvalidHexSegment(name);
  if (!HEX_RE.test(value)) return throwInvalidHexSegment(name);
  return Buffer.from(value, 'hex');
};

const decryptRconSecret = (
  storedValue: string | null | undefined,
  key: Buffer | null = getRconSecretKey()
): string => {
  if (typeof storedValue !== 'string') return '';
  if (!isEncryptedRconSecret(storedValue)) return storedValue;

  if (!key) {
    throw new RconSecretDecryptError(
      'missing_key',
      'RCON_SECRET_KEY is required to decrypt stored RCON passwords'
    );
  }

  const payload = storedValue.slice(ENC_PREFIX.length);
  const [ivHex, tagHex, dataHex] = payload.split(':');
  if (payload.split(':').length !== 3) {
    throw new RconSecretDecryptError(
      'invalid_format',
      'Invalid encrypted RCON password format: expected iv:tag:ciphertext'
    );
  }

  const iv = parseHexSegment('iv', ivHex, IV_HEX_CHARS);
  const tag = parseHexSegment('tag', tagHex, TAG_HEX_CHARS);
  const ciphertext = parseHexSegment('ciphertext', dataHex);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
      authTagLength: TAG_HEX_CHARS / 2,
    });
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plaintext.toString('utf8');
  } catch (err) {
    throw new RconSecretDecryptError(
      'decrypt_failed',
      'Encrypted RCON password could not be decrypted; check RCON_SECRET_KEY or stored credential',
      { cause: err }
    );
  }
};

export const RCON_CREDENTIAL_STORAGE_ERROR =
  'Stored RCON credential could not be decrypted; check RCON_SECRET_KEY or saved credential';

export {
  decryptRconSecret,
  encryptRconSecret,
  getPreviousRconSecretKey,
  hasRconSecretKey,
  isEncryptedRconSecret,
  RconSecretDecryptError,
};
