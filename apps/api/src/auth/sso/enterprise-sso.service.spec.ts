import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  INestApplication,
  UnauthorizedException,
} from '@nestjs/common';
import request from 'supertest';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as crypto from 'crypto';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import * as jose from 'jose';
import { SignedXml } from 'xml-crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { MailerService } from '../../notifications/mailer.service';
import { UsersService } from '../../users/users.service';
import { AuthService } from '../auth.service';
import { TokenService } from '../token.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../authorization/guards/permissions.guard';
import { EnterpriseSsoService } from './enterprise-sso.service';
import { SsoController } from './sso.controller';
import {
  assertSafeExternalUrl,
  decryptSsoSecret,
  encryptSsoSecret,
  normalizeAndValidateX509Pem,
} from './sso-crypto.util';

function generateSelfSignedTestCert(days = 365): {
  privateKeyPem: string;
  certPem: string;
} {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'withus-sso-test-'));
  const gitOpenSsl = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
  const opensslBin = fs.existsSync(gitOpenSsl) ? gitOpenSsl : 'openssl';
  const keyPath = path.join(tmpDir, 'idp.key');
  const certPath = path.join(tmpDir, 'idp.crt');
  try {
    execFileSync(
      opensslBin,
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        String(days),
        '-nodes',
        '-subj',
        '/CN=idp.acme.test/O=AcmeCorp',
      ],
      { stdio: 'pipe' },
    );
    return {
      privateKeyPem: fs.readFileSync(keyPath, 'utf8'),
      certPem: fs.readFileSync(certPath, 'utf8'),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

describe('Enterprise SSO & External OAuth (Batch 1)', () => {
  const originalMek = process.env.VAULT_ENCRYPTION_KEY;
  const originalAppUrl = process.env.APP_URL;
  const testMek = crypto.randomBytes(32).toString('base64');
  let idpCert: { privateKeyPem: string; certPem: string };

  beforeAll(() => {
    process.env.VAULT_ENCRYPTION_KEY = testMek;
    delete process.env.APP_URL;
    idpCert = generateSelfSignedTestCert(365);
  });

  afterAll(() => {
    if (originalMek === undefined) delete process.env.VAULT_ENCRYPTION_KEY;
    else process.env.VAULT_ENCRYPTION_KEY = originalMek;
    if (originalAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = originalAppUrl;
  });

  describe('sso-crypto.util', () => {
    it('encrypts/decrypts OIDC secrets with per-org AAD isolation', () => {
      const cipher = encryptSsoSecret('super-secret-oidc-value', 'org-1');
      expect(cipher).toMatch(/^v1:/);
      expect(cipher).not.toContain('super-secret-oidc-value');
      expect(decryptSsoSecret(cipher, 'org-1')).toBe('super-secret-oidc-value');
      // Swapping ciphertext to another organization must fail GCM auth tag check
      expect(() => decryptSsoSecret(cipher, 'org-2')).toThrow();
    });

    it('blocks SSRF / non-HTTPS / private IP URLs while allowing HTTPS IdPs', () => {
      expect(
        assertSafeExternalUrl(
          'https://acme.okta.com/oauth2/default/',
          false,
          'Issuer',
        ),
      ).toBe('https://acme.okta.com/oauth2/default');

      expect(() =>
        assertSafeExternalUrl('http://acme.okta.com', false, 'Issuer'),
      ).toThrow();
      expect(() =>
        assertSafeExternalUrl(
          'https://169.254.169.254/latest',
          false,
          'Issuer',
        ),
      ).toThrow();
      expect(() =>
        assertSafeExternalUrl('https://10.0.0.5/idp', false, 'Issuer'),
      ).toThrow();
      expect(() =>
        assertSafeExternalUrl('https://127.0.0.1/idp', false, 'Issuer'),
      ).toThrow();
      expect(() =>
        assertSafeExternalUrl('https://[::1]/idp', false, 'Issuer'),
      ).toThrow();
      expect(() =>
        assertSafeExternalUrl(
          'https://metadata.google.internal',
          false,
          'Issuer',
        ),
      ).toThrow();
      expect(() =>
        assertSafeExternalUrl('https://user:pass@okta.com', false, 'Issuer'),
      ).toThrow();
    });

    it('validates X.509 certificates and rejects garbage PEMs', () => {
      const bareBody = idpCert.certPem
        .replace(/-----BEGIN CERTIFICATE-----/g, '')
        .replace(/-----END CERTIFICATE-----/g, '')
        .replace(/\s+/g, '');
      const normalized = normalizeAndValidateX509Pem(bareBody);
      expect(normalized.pem).toContain('-----BEGIN CERTIFICATE-----');
      expect(Date.parse(normalized.validTo)).toBeGreaterThan(Date.now());

      expect(() => normalizeAndValidateX509Pem('not-a-cert')).toThrow();
    });
  });

  describe('AuthService OAuth + Enterprise SSO rules', () => {
    let authService: AuthService;
    let ssoService: EnterpriseSsoService;

    let challenges = new Map<string, any>();
    let orgSsoConfigs = new Map<string, any>();
    let usersByEmail = new Map<string, any>();
    let members: any[] = [];
    let activeMemberCount = 1;
    let orgPlan = 'PRO';
    let invFindFirstResult: any = null;
    const emittedEvents: any[] = [];

    const configValues: Record<string, string> = {
      GITHUB_OAUTH_CLIENT_ID: 'gh-client-1',
      GITHUB_OAUTH_CLIENT_SECRET: 'gh-secret-1',
      MICROSOFT_CLIENT_ID: 'ms-client-1',
      MICROSOFT_CLIENT_SECRET: 'ms-secret-1',
      MICROSOFT_TENANT_ID: 'common',
      GOOGLE_CLIENT_ID: 'g-client-1',
      GOOGLE_CLIENT_SECRET: 'g-secret-1',
    };

    const mockPrisma: any = {
      user: {
        findFirst: jest.fn(async ({ where }: any) => {
          const email = where?.email?.equals?.toLowerCase?.();
          return (email && usersByEmail.get(email)) || null;
        }),
        create: jest.fn(async ({ data }: any) => {
          const user = {
            id: `user-${usersByEmail.size + 1}`,
            isActive: true,
            deletedAt: null,
            ...data,
          };
          usersByEmail.set(data.email.toLowerCase(), user);
          return user;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = Array.from(usersByEmail.values()).find(
            (u) => u.id === where.id,
          );
          if (!existing) return { id: where.id, ...data };
          const updated = { ...existing, ...data };
          usersByEmail.set(updated.email.toLowerCase(), updated);
          return updated;
        }),
      },
      organization: {
        findUnique: jest.fn(async () => null),
        create: jest.fn(async ({ data }: any) => ({
          id: 'org-default',
          ...data,
        })),
      },
      organizationMember: {
        findUnique: jest.fn(async ({ where }: any) => {
          const key = where?.organizationId_userId;
          if (!key) return null;
          return (
            members.find(
              (m) =>
                m.organizationId === key.organizationId &&
                m.userId === key.userId,
            ) ?? null
          );
        }),
        findFirst: jest.fn(async () => members[0] ?? null),
        findMany: jest.fn(async ({ where }: any) =>
          members.filter(
            (m) => m.userId === where.userId && m.removedAt === null,
          ),
        ),
        count: jest.fn(async () => activeMemberCount),
        create: jest.fn(async ({ data }: any) => {
          const row = {
            id: `mem-${members.length + 1}`,
            removedAt: null,
            organization: { id: data.organizationId, name: 'Acme Corp' },
            ...data,
          };
          members.push(row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const idx = members.findIndex((m) => m.id === where.id);
          if (idx >= 0) members[idx] = { ...members[idx], ...data };
          return members[idx];
        }),
      },
      organizationInvitation: {
        findFirst: jest.fn(async () => invFindFirstResult),
        update: jest.fn(async () => ({})),
      },
      subscription: {
        findUnique: jest.fn(async () => ({
          plan: orgPlan,
          status: 'ACTIVE',
          currentPeriodEnd: null,
        })),
      },
      refreshToken: {
        updateMany: jest.fn(async () => ({ count: 0 })),
        create: jest.fn(async () => ({})),
      },
      organizationSsoConfig: {
        findUnique: jest.fn(async ({ where }: any) => {
          for (const cfg of orgSsoConfigs.values()) {
            if (where.id && cfg.id === where.id) return cfg;
            if (
              where.organizationId &&
              cfg.organizationId === where.organizationId
            ) {
              return cfg;
            }
            if (where.domain && cfg.domain === where.domain) return cfg;
          }
          return null;
        }),
        upsert: jest.fn(async ({ where, create, update }: any) => {
          const existing = orgSsoConfigs.get(where.organizationId);
          const next = existing
            ? { ...existing, ...update, updatedAt: new Date() }
            : {
                id: `sso-${orgSsoConfigs.size + 1}`,
                createdAt: new Date(),
                updatedAt: new Date(),
                ...create,
              };
          orgSsoConfigs.set(where.organizationId, next);
          return next;
        }),
        delete: jest.fn(async ({ where }: any) => {
          orgSsoConfigs.delete(where.organizationId);
          return {};
        }),
      },
      ssoFlowChallenge: {
        create: jest.fn(async ({ data }: any) => {
          if (challenges.has(data.tokenHash)) {
            const dup = new Error('Unique constraint failed') as any;
            dup.code = 'P2002';
            throw dup;
          }
          const row = {
            id: `chl-${challenges.size + 1}`,
            consumedAt: null,
            ...data,
          };
          challenges.set(data.tokenHash, row);
          return row;
        }),
        upsert: jest.fn(async ({ where, create, update }: any) => {
          const existing = challenges.get(where.tokenHash);
          const row = existing
            ? { ...existing, ...update }
            : { id: `chl-${challenges.size + 1}`, consumedAt: null, ...create };
          challenges.set(where.tokenHash, row);
          return row;
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          return challenges.get(where.tokenHash) ?? null;
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          let count = 0;
          for (const [k, row] of challenges.entries()) {
            const matchId = !where.id || row.id === where.id;
            const matchHash =
              !where.tokenHash || row.tokenHash === where.tokenHash;
            const matchConsumed =
              where.consumedAt === undefined ||
              row.consumedAt === where.consumedAt;
            if (matchId && matchHash && matchConsumed) {
              challenges.set(k, { ...row, ...data });
              count += 1;
            }
          }
          return { count };
        }),
        delete: jest.fn(async ({ where }: any) => {
          const existing = challenges.get(where.tokenHash);
          challenges.delete(where.tokenHash);
          return existing ?? null;
        }),
      },
      $transaction: jest.fn(async (cb: any) => cb(mockPrisma)),
    };

    const mockUsersService = {
      findByEmail: jest.fn(
        async (email: string) => usersByEmail.get(email.toLowerCase()) ?? null,
      ),
      findById: jest.fn(
        async (id: string) =>
          Array.from(usersByEmail.values()).find((u) => u.id === id) ?? null,
      ),
    };

    beforeEach(async () => {
      challenges = new Map();
      orgSsoConfigs = new Map();
      usersByEmail = new Map();
      members = [];
      activeMemberCount = 1;
      orgPlan = 'PRO';
      invFindFirstResult = null;
      emittedEvents.length = 0;
      jest.clearAllMocks();
      delete process.env.APP_URL;

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          AuthService,
          EnterpriseSsoService,
          { provide: UsersService, useValue: mockUsersService },
          {
            provide: TokenService,
            useValue: {
              generateAccessToken: jest.fn().mockReturnValue('mock-jwt-access'),
            },
          },
          { provide: PrismaService, useValue: mockPrisma },
          { provide: MailerService, useValue: { send: jest.fn() } },
          {
            provide: EventEmitter2,
            useValue: {
              emit: jest.fn((event: string, payload: any) => {
                emittedEvents.push({ event, payload });
              }),
            },
          },
          {
            provide: ConfigService,
            useValue: {
              get: jest.fn((k: string) => configValues[k]),
            },
          },
        ],
      }).compile();

      authService = module.get(AuthService);
      ssoService = module.get(EnterpriseSsoService);
    });

    it('GitHub OAuth requires a verified email and rejects unverified emails', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch');

      fetchSpy
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ access_token: 'gh-tok' }),
        } as any)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: 42, login: 'octocat', name: 'Octo Cat' }),
        } as any)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => [
            { email: 'unverified@example.com', primary: true, verified: false },
          ],
        } as any);

      await expect(
        authService.handleGithubAuth('code-1', '/dashboard'),
      ).rejects.toMatchObject({ code: 'github_email_unverified' });

      fetchSpy
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ access_token: 'gh-tok-2' }),
        } as any)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: 42, login: 'octocat', name: 'Octo Cat' }),
        } as any)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => [
            { email: 'alt@example.com', primary: false, verified: true },
            { email: 'primary@example.com', primary: true, verified: true },
          ],
        } as any);

      const session = await authService.handleGithubAuth('code-2', '/vaults');
      expect(session.isNewUser).toBe(true);
      expect(session.redirect).toBe('/vaults');
      expect(
        usersByEmail.get('primary@example.com')?.providerProfiles
          ?.githubUsername,
      ).toBe('octocat');
      fetchSpy.mockRestore();
    });

    it('Microsoft OAuth validates JWKS/tid/nonce, skips #EXT# UPN via Graph /me, and rejects unverified emails', async () => {
      const { publicKey, privateKey } = await generateKeyPair('RS256');
      const publicJwk = await exportJWK(publicKey);
      publicJwk.kid = 'ms-kid-1';
      publicJwk.alg = 'RS256';
      publicJwk.use = 'sig';

      const jwksSpy = jest
        .spyOn(jose, 'createRemoteJWKSet')
        .mockReturnValue(createLocalJWKSet({ keys: [publicJwk] }) as any);

      const { url, csrf } = authService.buildMicrosoftAuthUrl('/vaults');
      expect(url).toContain(
        'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      );

      const tid = 'tenant-guid-123';
      const unverifiedToken = await new SignJWT({
        sub: 'ms-sub-1',
        tid,
        nonce: csrf,
        email: 'unverified@corp.com',
        xms_edov: false,
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'ms-kid-1' })
        .setIssuer(`https://login.microsoftonline.com/${tid}/v2.0`)
        .setAudience('ms-client-1')
        .setExpirationTime('5m')
        .sign(privateKey);

      const fetchSpy = jest.spyOn(global, 'fetch');
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id_token: unverifiedToken,
          access_token: 'ms-at',
        }),
      } as any);

      await expect(
        authService.handleMicrosoftAuth('ms-code-1', '/vaults', csrf),
      ).rejects.toMatchObject({ code: 'microsoft_email_unverified' });

      // #EXT# external guest UPN falls back to Microsoft Graph /me mail
      const extToken = await new SignJWT({
        sub: 'ms-sub-2',
        tid,
        nonce: csrf,
        preferred_username: 'guest_acme.com#EXT#@contoso.onmicrosoft.com',
        name: 'Guest User',
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'ms-kid-1' })
        .setIssuer(`https://login.microsoftonline.com/${tid}/v2.0`)
        .setAudience('ms-client-1')
        .setExpirationTime('5m')
        .sign(privateKey);

      fetchSpy
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id_token: extToken, access_token: 'ms-at-2' }),
        } as any)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            mail: 'real.guest@acme.com',
            userPrincipalName: 'guest_acme.com#EXT#@contoso.onmicrosoft.com',
            displayName: 'Real Guest',
          }),
        } as any);

      const res = await authService.handleMicrosoftAuth(
        'ms-code-2',
        '/vaults',
        csrf,
      );
      expect(res.isNewUser).toBe(true);
      expect(usersByEmail.get('real.guest@acme.com')).toBeDefined();

      fetchSpy.mockRestore();
      jwksSpy.mockRestore();
    });

    it('enforces domain matching, invite-only mode, seat limits, and single-use mobile exchange', async () => {
      // Domain mismatch (compromised IdP claiming evil.com under acme.com config)
      await expect(
        authService.completeExternalAuth(
          {
            provider: 'oidc',
            providerUserId: 'sub-1',
            email: 'attacker@evil.com',
            emailVerified: true,
            fullName: 'Attacker',
          },
          {
            redirect: '/dashboard',
            enterpriseOrg: {
              organizationId: 'org-acme',
              domain: 'acme.com',
              jitAutoProvision: true,
              ssoConfigId: 'sso-1',
            },
          },
        ),
      ).rejects.toMatchObject({ code: 'sso_domain_mismatch' });

      // JIT disabled + no invite -> sso_user_not_invited
      await expect(
        authService.completeExternalAuth(
          {
            provider: 'oidc',
            providerUserId: 'sub-2',
            email: 'newbie@acme.com',
            emailVerified: true,
          },
          {
            redirect: '/dashboard',
            enterpriseOrg: {
              organizationId: 'org-acme',
              domain: 'acme.com',
              jitAutoProvision: false,
              ssoConfigId: 'sso-1',
            },
          },
        ),
      ).rejects.toMatchObject({ code: 'sso_user_not_invited' });

      // Seat capacity exceeded (FREE tier limit = 2)
      orgPlan = 'FREE';
      activeMemberCount = 2;
      await expect(
        authService.completeExternalAuth(
          {
            provider: 'oidc',
            providerUserId: 'sub-3',
            email: 'bob@acme.com',
            emailVerified: true,
          },
          {
            redirect: '/dashboard',
            enterpriseOrg: {
              organizationId: 'org-acme',
              domain: 'acme.com',
              jitAutoProvision: true,
              ssoConfigId: 'sso-1',
            },
          },
        ),
      ).rejects.toMatchObject({ code: 'sso_seat_limit_reached' });

      // Valid JIT auto-provision + single-use mobile exchange
      activeMemberCount = 1;
      const res = await authService.completeExternalAuth(
        {
          provider: 'oidc',
          providerUserId: 'sub-4',
          email: 'alice@acme.com',
          emailVerified: true,
          fullName: 'Alice Acme',
        },
        {
          redirect: '/vaults',
          enterpriseOrg: {
            organizationId: 'org-acme',
            domain: 'acme.com',
            jitAutoProvision: true,
            ssoConfigId: 'sso-1',
          },
        },
      );
      expect(res.preferredOrganizationId).toBe('org-acme');
      expect(
        emittedEvents.some((e) => e.payload?.action === 'user.login.oidc'),
      ).toBe(true);

      const code = await authService.issueMobileExchangeCode({
        userId: res.userId,
        redirect: '/dashboard',
        isNewUser: true,
        preferredOrganizationId: 'org-acme',
        provider: 'oidc',
      });
      const redeemed = await authService.redeemMobileExchangeCode(code);
      expect(redeemed.accessToken).toBe('mock-jwt-access');
      expect(redeemed.organization?.id).toBe('org-acme');

      // Replay must be rejected
      await expect(authService.redeemMobileExchangeCode(code)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('blocks public email domains and cross-org domain hijacking on admin SSO save', async () => {
      await expect(
        ssoService.upsertOrganizationSsoConfig('org-1', 'owner-1', {
          enabled: true,
          protocol: 'OIDC',
          domain: 'gmail.com',
          displayName: 'Gmail',
          oidcIssuerUrl: 'https://accounts.google.com',
          oidcClientId: 'cid',
          oidcClientSecret: 'csec',
          jitAutoProvision: true,
        }),
      ).rejects.toThrow(BadRequestException);

      await ssoService.upsertOrganizationSsoConfig('org-1', 'owner-1', {
        enabled: true,
        protocol: 'OIDC',
        domain: 'acme.com',
        displayName: 'Okta Acme',
        oidcIssuerUrl: 'https://acme.okta.com/oauth2/default',
        oidcClientId: 'cid-1',
        oidcClientSecret: 'secret-1',
        jitAutoProvision: true,
      });

      const stored = orgSsoConfigs.get('org-1');
      expect(stored.oidcClientSecretEncrypted).toMatch(/^v1:/);
      expect(stored.oidcClientSecretEncrypted).not.toContain('secret-1');

      await expect(
        ssoService.upsertOrganizationSsoConfig('org-2', 'owner-2', {
          enabled: true,
          protocol: 'OIDC',
          domain: 'acme.com',
          displayName: 'Hijack Acme',
          oidcIssuerUrl: 'https://evil.okta.com/oauth2/default',
          oidcClientId: 'cid-2',
          oidcClientSecret: 'secret-2',
          jitAutoProvision: true,
        }),
      ).rejects.toThrow(ConflictException);

      const discoveredPublic =
        await ssoService.discoverByEmail('bob@gmail.com');
      expect(discoveredPublic).toEqual({ enabled: false });

      const discoveredAcme = await ssoService.discoverByEmail('alice@acme.com');
      expect(discoveredAcme).toEqual({
        enabled: true,
        protocol: 'OIDC',
        displayName: 'Okta Acme',
        loginUrl: '/api/v1/auth/sso/oidc/login?domain=acme.com',
      });
    });

    it('executes full OIDC discovery, PKCE, JWKS ID token verification & nonce protection', async () => {
      const { publicKey, privateKey } = await generateKeyPair('RS256');
      const publicJwk = await exportJWK(publicKey);
      publicJwk.kid = 'test-key-1';
      publicJwk.alg = 'RS256';
      publicJwk.use = 'sig';

      let capturedNonce = '';
      let issuerUrl = '';

      const server = http.createServer(async (req, res) => {
        if (req.url === '/.well-known/openid-configuration') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              issuer: issuerUrl,
              authorization_endpoint: `${issuerUrl}/authorize`,
              token_endpoint: `${issuerUrl}/token`,
              jwks_uri: `${issuerUrl}/jwks.json`,
            }),
          );
          return;
        }
        if (req.url === '/jwks.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ keys: [publicJwk] }));
          return;
        }
        if (req.url === '/token' && req.method === 'POST') {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const body = new URLSearchParams(Buffer.concat(chunks).toString());
          expect(body.get('client_secret')).toBe('my-oidc-secret');
          expect(body.get('code_verifier')).toBeTruthy();

          const idToken = await new SignJWT({
            sub: 'okta-user-99',
            email: 'alice@acme.com',
            email_verified: true,
            name: 'Alice Okta',
            nonce: capturedNonce,
          })
            .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
            .setIssuer(issuerUrl)
            .setAudience('okta-client-99')
            .setExpirationTime('5m')
            .sign(privateKey);

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id_token: idToken, access_token: 'tok' }));
          return;
        }
        res.writeHead(404);
        res.end();
      });

      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
      const addr = server.address() as any;
      issuerUrl = `http://localhost:${addr.port}`;

      try {
        await ssoService.upsertOrganizationSsoConfig('org-oidc', 'owner-1', {
          enabled: true,
          protocol: 'OIDC',
          domain: 'acme.com',
          displayName: 'Okta',
          oidcIssuerUrl: issuerUrl,
          oidcClientId: 'okta-client-99',
          oidcClientSecret: 'my-oidc-secret',
          jitAutoProvision: true,
        });

        const init = await ssoService.initiateOidcLogin('acme.com', '/vaults');
        const authUrl = new URL(init.url);
        const stateParam = authUrl.searchParams.get('state')!;
        capturedNonce = authUrl.searchParams.get('nonce')!;
        expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');

        // Mismatched CSRF cookie rejected before consuming or trusting callback
        await expect(
          ssoService.handleOidcCallback('code-x', stateParam, 'wrong-csrf'),
        ).rejects.toMatchObject({ code: 'sso_state_mismatch' });

        // Valid callback succeeds and creates JIT user + org membership
        const session = await ssoService.handleOidcCallback(
          'code-x',
          stateParam,
          init.csrf,
        );
        expect(session.accessToken).toBe('mock-jwt-access');
        expect(session.preferredOrganizationId).toBe('org-oidc');
        expect(usersByEmail.get('alice@acme.com')).toBeDefined();

        // Reusing the consumed state fails
        await expect(
          ssoService.handleOidcCallback('code-x', stateParam, init.csrf),
        ).rejects.toMatchObject({ code: 'sso_state_mismatch' });
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('generates SP Metadata XML, validates RSA-signed SAML Assertion + InResponseTo, and blocks forged/replayed responses', async () => {
      const orgId = '11111111-1111-1111-1111-111111111111';
      await ssoService.upsertOrganizationSsoConfig(orgId, 'owner-1', {
        enabled: true,
        protocol: 'SAML',
        domain: 'acme.com',
        displayName: 'Microsoft Entra SAML',
        samlEntryPoint: 'https://login.microsoftonline.com/tenant-1/saml2',
        samlIssuer: 'https://sts.windows.net/tenant-1/',
        samlCertificatePem: idpCert.certPem,
        jitAutoProvision: true,
      });

      const metadataXml = ssoService.getSamlMetadataXml(orgId);
      expect(metadataXml).toContain('EntityDescriptor');
      expect(metadataXml).toContain(
        `http://localhost:3000/api/v1/auth/sso/saml/metadata/${orgId}`,
      );
      expect(metadataXml).toContain(
        'http://localhost:3000/api/v1/auth/sso/saml/acs',
      );

      const { url } = await ssoService.initiateSamlLogin(
        'acme.com',
        '/sessions',
      );
      const parsedInit = new URL(url);
      const relayState = parsedInit.searchParams.get('RelayState')!;
      expect(relayState).toBeTruthy();

      // Retrieve the AuthnRequest ID stored by CacheProvider.saveAsync
      const reqEntry = Array.from(challenges.values()).find(
        (c) => c.kind === 'SAML_REQ',
      );
      expect(reqEntry).toBeDefined();
      const samlReqMatch = Array.from(challenges.entries()).find(
        ([, v]) => v.kind === 'SAML_REQ',
      );
      expect(samlReqMatch).toBeDefined();

      // Decode the deflated SAMLRequest to grab the exact AuthnRequest ID
      const zlib = require('zlib');
      const rawXmlReq = zlib
        .inflateRawSync(
          Buffer.from(parsedInit.searchParams.get('SAMLRequest')!, 'base64'),
        )
        .toString('utf8');
      const requestId = /ID="([^"]+)"/.exec(rawXmlReq)![1];

      const spEntityId = `http://localhost:3000/api/v1/auth/sso/saml/metadata/${orgId}`;
      const acsUrl = 'http://localhost:3000/api/v1/auth/sso/saml/acs';
      const nowIso = new Date().toISOString();
      const notOnOrAfter = new Date(Date.now() + 5 * 60 * 1000).toISOString();

      const buildSignedResponse = (assertionId: string, sign: boolean) => {
        const unsignedAssertion = `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${assertionId}" IssueInstant="${nowIso}" Version="2.0"><saml:Issuer>https://sts.windows.net/tenant-1/</saml:Issuer><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">bob@acme.com</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData InResponseTo="${requestId}" NotOnOrAfter="${notOnOrAfter}" Recipient="${acsUrl}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${nowIso}" NotOnOrAfter="${notOnOrAfter}"><saml:AudienceRestriction><saml:Audience>${spEntityId}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${nowIso}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement><saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>bob@acme.com</saml:AttributeValue></saml:Attribute><saml:Attribute Name="displayName"><saml:AttributeValue>Bob SAML</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion>`;

        let finalAssertion = unsignedAssertion;
        if (sign) {
          const sig = new SignedXml({
            privateKey: idpCert.privateKeyPem,
            signatureAlgorithm:
              'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
            canonicalizationAlgorithm:
              'http://www.w3.org/2001/10/xml-exc-c14n#',
          });
          sig.addReference({
            xpath: "//*[local-name(.)='Assertion']",
            digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
            transforms: [
              'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
              'http://www.w3.org/2001/10/xml-exc-c14n#',
            ],
          });
          sig.computeSignature(unsignedAssertion, {
            location: {
              reference: "//*[local-name(.)='Issuer']",
              action: 'after',
            },
          });
          finalAssertion = sig.getSignedXml();
        }

        const respXml = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_resp_${assertionId}" InResponseTo="${requestId}" Version="2.0" IssueInstant="${nowIso}" Destination="${acsUrl}"><saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">https://sts.windows.net/tenant-1/</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>${finalAssertion}</samlp:Response>`;
        return Buffer.from(respXml, 'utf8').toString('base64');
      };

      // Unsigned SAML assertion must be rejected!
      const forgedInit = await ssoService.initiateSamlLogin('acme.com');
      const forgedRelay = new URL(forgedInit.url).searchParams.get(
        'RelayState',
      )!;
      await expect(
        ssoService.handleSamlAcs({
          SAMLResponse: buildSignedResponse('_assert_unsigned', false),
          RelayState: forgedRelay,
        }),
      ).rejects.toMatchObject({ code: 'sso_failed' });

      // Signed assertion passes full @node-saml XML-DSig + InResponseTo + Audience validation
      const session = await ssoService.handleSamlAcs({
        SAMLResponse: buildSignedResponse('_assert_valid_1', true),
        RelayState: relayState,
      });
      expect(session.accessToken).toBe('mock-jwt-access');
      expect(session.redirect).toBe('/sessions');
      expect(session.preferredOrganizationId).toBe(orgId);
      expect(usersByEmail.get('bob@acme.com')?.fullName).toBe('Bob SAML');

      // Replaying the same RelayState must fail
      await expect(
        ssoService.handleSamlAcs({
          SAMLResponse: buildSignedResponse('_assert_valid_1', true),
          RelayState: relayState,
        }),
      ).rejects.toMatchObject({ code: 'sso_state_mismatch' });
    });
  });

  describe('SsoController HTTP validation', () => {
    let app: INestApplication;
    const mockSsoService = {
      discoverByEmail: jest.fn().mockResolvedValue({
        enabled: true,
        protocol: 'OIDC',
        loginUrl: 'http://localhost:4000/api/v1/auth/sso/oidc/acme.com',
      }),
      upsertOrganizationSsoConfig: jest.fn().mockResolvedValue({
        id: 'cfg-1',
        protocol: 'OIDC',
      }),
    };
    const mockAuthService = {
      setRefreshCookie: jest.fn(),
    };

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [SsoController],
        providers: [
          { provide: EnterpriseSsoService, useValue: mockSsoService },
          { provide: AuthService, useValue: mockAuthService },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({
          canActivate: (ctx: {
            switchToHttp: () => {
              getRequest: () => { user?: { userId: string } };
            };
          }) => {
            ctx.switchToHttp().getRequest().user = { userId: 'owner-1' };
            return true;
          },
        })
        .overrideGuard(PermissionsGuard)
        .useValue({ canActivate: () => true })
        .compile();

      app = moduleRef.createNestApplication();
      await app.init();
    });

    afterAll(async () => {
      await app.close();
    });

    it('accepts POST /auth/sso/discover with optional query params omitted or present', async () => {
      await request(app.getHttpServer())
        .post('/auth/sso/discover')
        .send({ email: 'alice@acme.com' })
        .expect(200);

      expect(mockSsoService.discoverByEmail).toHaveBeenCalledWith(
        'alice@acme.com',
        undefined,
        undefined,
      );

      await request(app.getHttpServer())
        .post('/auth/sso/discover?redirect=/vaults&client=web')
        .send({ email: 'alice@acme.com' })
        .expect(200);

      expect(mockSsoService.discoverByEmail).toHaveBeenCalledWith(
        'alice@acme.com',
        '/vaults',
        'web',
      );
    });

    it('rejects invalid discover body and validates PUT /organizations/:orgId/sso body only', async () => {
      await request(app.getHttpServer())
        .post('/auth/sso/discover?redirect=/vaults')
        .send({ email: 'not-an-email' })
        .expect(400);

      await request(app.getHttpServer())
        .put('/organizations/org-1/sso')
        .send({
          protocol: 'OIDC',
          domain: 'acme.com',
          enabled: true,
          autoProvision: true,
          enforceSso: false,
          oidcIssuerUrl: 'https://login.microsoftonline.com/tenant-1/v2.0',
          oidcClientId: 'client-123',
        })
        .expect(200);

      expect(mockSsoService.upsertOrganizationSsoConfig).toHaveBeenCalled();
    });
  });
});
