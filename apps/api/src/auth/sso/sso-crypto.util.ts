import * as crypto from 'crypto';
import * as net from 'net';

const ALGO = 'aes-256-gcm';
const HKDF_INFO = Buffer.from('withus:sso:oidc-secret:v1', 'utf8');

function deriveSsoKey(): Buffer {
  const mekBase64 = process.env.VAULT_ENCRYPTION_KEY;
  if (!mekBase64) {
    throw new Error('VAULT_ENCRYPTION_KEY environment variable is missing.');
  }
  const mek = Buffer.from(mekBase64, 'base64');
  if (mek.length !== 32) {
    throw new Error(
      'VAULT_ENCRYPTION_KEY must be a valid 256-bit (32 byte) key encoded in Base64.',
    );
  }
  return Buffer.from(
    crypto.hkdfSync('sha256', mek, Buffer.alloc(32), HKDF_INFO, 32),
  );
}

/**
 * Encrypts an organization's OIDC client secret using an HKDF-derived 256-bit key
 * and organizationId-bound AAD so secrets cannot be swapped across tenants.
 */
export function encryptSsoSecret(
  plaintext: string,
  organizationId: string,
): string {
  const key = deriveSsoKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  cipher.setAAD(Buffer.from(`${organizationId}:SSO_OIDC_SECRET`, 'utf8'));
  const ct = Buffer.concat([
    cipher.update(Buffer.from(plaintext, 'utf8')),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${ct.toString('hex')}`;
}

export function decryptSsoSecret(
  stored: string,
  organizationId: string,
): string {
  const parts = stored.split(':');
  const [version, ivHex, tagHex, ctHex] = parts;
  if (parts.length !== 4 || version !== 'v1' || !ivHex || !tagHex || !ctHex) {
    throw new Error('Invalid encrypted SSO secret format');
  }
  const key = deriveSsoKey();
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const ct = Buffer.from(ctHex, 'hex');
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAAD(Buffer.from(`${organizationId}:SSO_OIDC_SECRET`, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString(
    'utf8',
  );
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const [a = 0, b = 0] = ip.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd')
    ) {
      return true;
    }
    const v4Mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Mapped?.[1]) return isPrivateOrLoopbackIp(v4Mapped[1]);
  }
  return false;
}

/**
 * Validates external OIDC/SAML endpoint URLs against SSRF vectors.
 * Enforces HTTPS in production and always rejects link-local/private IP literals.
 */
export function assertSafeExternalUrl(
  rawUrl: string,
  allowHttpLocalhost: boolean,
  fieldLabel: string,
): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`${fieldLabel} must be a valid URL.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${fieldLabel} must not contain embedded credentials.`);
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLocalHost =
    host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (parsed.protocol !== 'https:') {
    if (!(allowHttpLocalhost && parsed.protocol === 'http:' && isLocalHost)) {
      throw new Error(`${fieldLabel} must use https://.`);
    }
  }
  if (
    !allowHttpLocalhost &&
    (isLocalHost ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal')
  ) {
    throw new Error(`${fieldLabel} must point to a public external host.`);
  }
  if (net.isIP(host) && isPrivateOrLoopbackIp(host)) {
    if (!(allowHttpLocalhost && isLocalHost)) {
      throw new Error(`${fieldLabel} cannot target a private or loopback IP.`);
    }
  }
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Normalizes and validates an IdP X.509 PEM certificate via Node crypto.
 * Rejects malformed or expired certificates.
 */
export function normalizeAndValidateX509Pem(rawCert: string): {
  pem: string;
  validTo: string;
  subject: string;
} {
  const cleaned = rawCert.trim().replace(/\r\n/g, '\n');
  let pem = cleaned;
  if (!cleaned.includes('-----BEGIN CERTIFICATE-----')) {
    const body = cleaned.replace(/[^A-Za-z0-9+/=]/g, '');
    if (!body) {
      throw new Error('SAML X.509 certificate PEM is empty or invalid.');
    }
    const lines = body.match(/.{1,64}/g)?.join('\n') ?? body;
    pem = `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----`;
  }

  let cert: crypto.X509Certificate;
  try {
    cert = new crypto.X509Certificate(pem);
  } catch {
    throw new Error(
      'Invalid SAML X.509 certificate. Paste a valid Base64/PEM certificate from your IdP.',
    );
  }

  const validToMs = Date.parse(cert.validTo);
  if (Number.isFinite(validToMs) && validToMs <= Date.now()) {
    throw new Error(
      `The provided SAML X.509 certificate expired on ${cert.validTo}.`,
    );
  }

  return {
    pem,
    validTo: new Date(validToMs).toISOString(),
    subject: cert.subject,
  };
}

export function generatePkcePair(): {
  codeVerifier: string;
  codeChallenge: string;
} {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}
