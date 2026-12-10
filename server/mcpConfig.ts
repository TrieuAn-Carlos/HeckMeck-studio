import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const AUTHORIZED_MCP_EMAIL = 'trieuan0505@gmail.com';
export const WORKSPACE_ID = 'heckmeck-main';

export interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  oAuthClientId?: string;
}

let cachedFbConfig: FirebaseAppletConfig | null = null;

export function getFirebaseAppletConfig(): FirebaseAppletConfig {
  if (cachedFbConfig) return cachedFbConfig;
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(cfgPath, 'utf8');
  cachedFbConfig = JSON.parse(raw) as FirebaseAppletConfig;
  return cachedFbConfig;
}

let ephemeralFallbackKey: Buffer | null = null;

export function hasPersistentMasterKey(): boolean {
  const val = process.env.MCP_MASTER_KEY?.trim() || '';
  return val.length >= 16;
}

/**
 * Derives a 32-byte AES-256 / HMAC master key from process.env.MCP_MASTER_KEY.
 * Never hardcodes secrets. If unset in local dev, derives an ephemeral per-process
 * random key and surfaces persistentKeyConfigured=false in the owner console.
 */
export function getMasterKey(): Buffer {
  const configured = process.env.MCP_MASTER_KEY?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(`heckmeck-mcp-v1:${configured}`).digest();
  }
  if (!ephemeralFallbackKey) {
    ephemeralFallbackKey = crypto.randomBytes(32);
  }
  return ephemeralFallbackKey;
}

export function getSigningSecret(): Uint8Array {
  return new Uint8Array(
    crypto.createHmac('sha256', getMasterKey()).update('jwt-signing-key-v1').digest()
  );
}

/**
 * AES-256-GCM authenticated encryption for delegating owner credentials cleanly
 * without writing private keys to disk.
 */
export function encryptEnvelope(plaintext: string): string {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptEnvelope(token: string): string | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', getMasterKey(), iv);
    decipher.setAuthTag(tag);
    const out = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return out.toString('utf8');
  } catch {
    return null;
  }
}

/**
 * Canonical deterministic JSON serialization + SHA-256 hash so proposal approvals
 * are cryptographically bound to the exact reviewed operations and revisions.
 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`)
    .join(',')}}`;
}

export function computeChangesetHash(payload: unknown): string {
  return crypto.createHash('sha256').update(canonicalStringify(payload)).digest('hex');
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function makeServerId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
}

export function resolvePublicOrigin(req: {
  protocol?: string;
  get?: (header: string) => string | undefined;
}): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  const xfProto = req.get?.('x-forwarded-proto')?.split(',')[0]?.trim();
  const xfHost = req.get?.('x-forwarded-host')?.split(',')[0]?.trim();
  const host = xfHost || req.get?.('host') || 'localhost:3000';
  const proto = xfProto || req.protocol || (host.includes('localhost') ? 'http' : 'https');
  return `${proto}://${host}`.replace(/\/+$/, '');
}

/**
 * Sliding-window per-key rate limiter to protect Firebase free-tier read/write quota.
 */
export class SlidingWindowRateLimiter {
  private buckets = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const prev = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (prev.length >= this.maxRequests) {
      const oldest = prev[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.buckets.set(key, prev);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    prev.push(now);
    this.buckets.set(key, prev);
    if (this.buckets.size > 500) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.every((ts) => ts <= cutoff)) this.buckets.delete(k);
      }
    }
    return { allowed: true, remaining: this.maxRequests - prev.length, retryAfterSec: 0 };
  }
}
