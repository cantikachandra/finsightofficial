import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const SCRYPT_PREFIX = 'scrypt$';
const SCRYPT_KEY_LEN = 64;
const TOKEN_VERSION = 'v1';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface SessionClaims {
  sub: string;
  email: string;
  role: 'owner' | 'staff' | 'admin';
  iat: number;
  exp: number;
}

const globalForSecret = globalThis as unknown as {
  __finsightEphemeralSessionSecret?: string;
};

function getSessionSigningKey(): Buffer {
  const explicit = process.env.AUTH_SESSION_SECRET?.trim();
  if (explicit && explicit.length >= 16) {
    return crypto.createHash('sha256').update(explicit).digest();
  }

  // Derive consistently across serverless invocations when deployment env secrets are configured
  const deploymentSeed =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.SMTP_PASS?.trim();

  if (deploymentSeed) {
    return crypto
      .createHmac('sha256', deploymentSeed)
      .update('finsight-session-signing-key-v1')
      .digest();
  }

  // Ephemeral CSPRNG secret for local/in-memory development without env vars
  if (!globalForSecret.__finsightEphemeralSessionSecret) {
    globalForSecret.__finsightEphemeralSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return crypto
    .createHash('sha256')
    .update(globalForSecret.__finsightEphemeralSessionSecret)
    .digest();
}

export function isPasswordHashed(stored: string): boolean {
  return typeof stored === 'string' && stored.startsWith(SCRYPT_PREFIX);
}

export function hashPassword(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, SCRYPT_KEY_LEN).toString('hex');
  return `${SCRYPT_PREFIX}${salt}$${derived}`;
}

function timingSafeTextEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB) && a.length === b.length;
}

export function verifyPassword(
  plainPassword: string,
  storedPasswordHash: string
): { valid: boolean; needsRehash: boolean } {
  if (!plainPassword || !storedPasswordHash) {
    return { valid: false, needsRehash: false };
  }

  if (isPasswordHashed(storedPasswordHash)) {
    const parts = storedPasswordHash.split('$');
    if (parts.length !== 3) {
      return { valid: false, needsRehash: false };
    }
    const [, salt, expectedHex] = parts;
    if (!salt || !expectedHex) {
      return { valid: false, needsRehash: false };
    }
    try {
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      const derivedBuf = crypto.scryptSync(plainPassword, salt, expectedBuf.length);
      if (derivedBuf.length !== expectedBuf.length) {
        return { valid: false, needsRehash: false };
      }
      return {
        valid: crypto.timingSafeEqual(derivedBuf, expectedBuf),
        needsRehash: false,
      };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  // Backward-compatible verification for pre-existing legacy rows in Supabase; triggers automatic scrypt upgrade
  const isLegacyMatch = timingSafeTextEqual(plainPassword, storedPasswordHash);
  return {
    valid: isLegacyMatch,
    needsRehash: isLegacyMatch,
  };
}

export function createSessionToken(user: {
  id: string;
  email: string;
  role: 'owner' | 'staff' | 'admin';
}): string {
  const now = Date.now();
  const claims: SessionClaims = {
    sub: user.id,
    email: user.email,
    role: user.role,
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const data = `${TOKEN_VERSION}.${payloadB64}`;
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionClaims | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const [version, payloadB64, sigB64] = parts;
  if (version !== TOKEN_VERSION || !payloadB64 || !sigB64) return null;

  const data = `${version}.${payloadB64}`;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(data)
    .digest();

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }

  if (providedSig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(providedSig, expectedSig)) return null;

  try {
    const claims = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as SessionClaims;
    if (!claims?.sub || !claims?.role || typeof claims?.exp !== 'number') {
      return null;
    }
    if (Date.now() > claims.exp) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    return token || null;
  }
  return null;
}

export type AuthenticatedRequest = Request & {
  authUser?: SessionClaims;
};

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const claims = verifySessionToken(token);
  if (!claims) {
    return res.status(401).json({
      error: 'Sesi login tidak valid atau telah berakhir. Silakan masuk kembali.',
    });
  }
  (req as AuthenticatedRequest).authUser = claims;
  return next();
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const claims = verifySessionToken(token);
  if (!claims) {
    return res.status(401).json({
      error: 'Sesi login admin tidak valid atau telah berakhir. Silakan masuk kembali.',
    });
  }
  if (claims.role !== 'admin') {
    return res.status(403).json({
      error: 'Akses ditolak. Khusus akun Admin FinSight.',
    });
  }
  (req as AuthenticatedRequest).authUser = claims;
  return next();
}
