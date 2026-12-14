import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';

let cachedSessionSecret: Buffer | null = null;
let cachedVaultKey: Buffer | null = null;

function getSessionSecret(): Buffer {
  if (cachedSessionSecret) return cachedSessionSecret;
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    cachedSessionSecret = crypto.createHash('sha256').update(envSecret).digest();
    return cachedSessionSecret;
  }
  cachedSessionSecret = crypto.randomBytes(32);
  return cachedSessionSecret;
}

function getVaultKey(): Buffer {
  if (cachedVaultKey) return cachedVaultKey;
  const envKey = process.env.CREDENTIALS_ENCRYPTION_KEY?.trim();
  if (envKey && envKey.length >= 16) {
    cachedVaultKey = crypto.createHash('sha256').update(envKey).digest();
    return cachedVaultKey;
  }
  const dataDir = path.resolve(process.cwd(), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const keyFile = path.join(dataDir, '.vault.key');
  if (fs.existsSync(keyFile)) {
    const hex = fs.readFileSync(keyFile, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) {
      cachedVaultKey = Buffer.from(hex, 'hex');
      return cachedVaultKey;
    }
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, generated.toString('hex'), { mode: 0o600 });
  cachedVaultKey = generated;
  return cachedVaultKey;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  const key = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string): string {
  if (!payload) return '';
  if (!payload.startsWith('enc:v1:')) return '';
  const parts = payload.split(':');
  if (parts.length !== 5) return '';
  const [, , ivHex, tagHex, dataHex] = parts;
  const key = getVaultKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export interface SessionPayload {
  tokenType?: 'admin';
  userId: number;
  username: string;
  roles: string[];
  permissions: string[];
  exp: number;
}

export interface CustomerPortalPayload {
  tokenType: 'customer_portal';
  customerId: number;
  customerCode: string;
  phoneNormalized: string;
  exp: number;
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp' | 'tokenType'>, ttlSeconds = 86400): string {
  const fullPayload: SessionPayload = {
    ...payload,
    tokenType: 'admin',
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Omit<
      SessionPayload,
      'tokenType'
    > & {
      tokenType?: string;
    };
    if (parsed.tokenType && parsed.tokenType !== 'admin') return null;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return { ...parsed, tokenType: 'admin' };
  } catch {
    return null;
  }
}

export function signCustomerPortalToken(
  payload: Omit<CustomerPortalPayload, 'exp' | 'tokenType'>,
  ttlSeconds = 86400
): string {
  const fullPayload: CustomerPortalPayload = {
    ...payload,
    tokenType: 'customer_portal',
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyCustomerPortalToken(token: string): CustomerPortalPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as CustomerPortalPayload;
    if (parsed.tokenType !== 'customer_portal') return null;
    if (!parsed.customerId || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface BranchPortalPayload {
  tokenType: 'branch';
  branchId: number;
  branchCode: string;
  username: string;
  branchName: string;
  exp: number;
}

export function signBranchToken(
  payload: Omit<BranchPortalPayload, 'exp' | 'tokenType'>,
  ttlSeconds = 86400
): string {
  const fullPayload: BranchPortalPayload = {
    ...payload,
    tokenType: 'branch',
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyBranchToken(token: string): BranchPortalPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as BranchPortalPayload;
    if (parsed.tokenType !== 'branch') return null;
    if (!parsed.branchId || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

const HOSTNAME_REGEX = /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

export function isValidTargetHost(host: string): boolean {
  const trimmed = host.trim();
  if (!trimmed) return false;
  if (net.isIP(trimmed) !== 0) return true;
  return HOSTNAME_REGEX.test(trimmed);
}

export function validateExporterUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const hostname = parsed.hostname.toLowerCase();
    // Block cloud link-local metadata endpoints
    if (hostname === '169.254.169.254' || hostname === 'metadata.google.internal') {
      return null;
    }
    if (!isValidTargetHost(hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}
