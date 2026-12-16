import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  CacheItem,
  CacheProvider,
  generateServiceProviderMetadata,
  Profile,
  SAML,
  ValidateInResponseTo,
} from '@node-saml/node-saml';
import * as crypto from 'crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
  BLOCKED_PUBLIC_SSO_DOMAINS,
  OrganizationSsoConfigView,
  SsoDiscoverResponse,
  SsoProtocolType,
  UpsertOrganizationSsoDto,
} from '@repo/types';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService, GoogleOAuthError } from '../auth.service';
import {
  assertSafeExternalUrl,
  decryptSsoSecret,
  encryptSsoSecret,
  generatePkcePair,
  normalizeAndValidateX509Pem,
} from './sso-crypto.util';

interface OidcDiscoveryDoc {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
}

@Injectable()
export class EnterpriseSsoService {
  private readonly logger = new Logger(EnterpriseSsoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly eventEmitter: EventEmitter2,
    private readonly authService: AuthService,
  ) {}

  private isProdEnv(): boolean {
    return (
      this.config.get<string>('NODE_ENV') === 'production' ||
      process.env.NODE_ENV === 'production'
    );
  }

  getSpEndpoints(organizationId: string) {
    const base = this.authService.resolveSsoCallbackBaseUrl();
    return {
      oidcRedirectUri: `${base}/api/v1/auth/sso/oidc/callback`,
      samlAcsUrl: `${base}/api/v1/auth/sso/saml/acs`,
      samlEntityId: `${base}/api/v1/auth/sso/saml/metadata/${organizationId}`,
      samlMetadataUrl: `${base}/api/v1/auth/sso/saml/metadata/${organizationId}`,
    };
  }

  // ─── Postgres-backed CacheProvider for @node-saml replay & InResponseTo ────

  private buildSamlCacheProvider(): CacheProvider {
    const hashKey = (kind: string, key: string) =>
      crypto.createHash('sha256').update(`${kind}:${key}`).digest('hex');

    return {
      saveAsync: async (
        key: string,
        value: string,
      ): Promise<CacheItem | null> => {
        const now = Date.now();
        const expiresAt = new Date(now + 10 * 60 * 1000);
        const tokenHash = hashKey('SAML_REQ', key);
        await this.prisma.ssoFlowChallenge.upsert({
          where: { tokenHash },
          update: {
            payload: { value, createdAt: now },
            expiresAt,
            consumedAt: null,
          },
          create: {
            kind: 'SAML_REQ',
            tokenHash,
            payload: { value, createdAt: now },
            expiresAt,
          },
        });
        return { value, createdAt: now };
      },
      getAsync: async (key: string): Promise<string | null> => {
        const row = await this.prisma.ssoFlowChallenge.findUnique({
          where: { tokenHash: hashKey('SAML_REQ', key) },
        });
        if (!row || row.consumedAt || row.expiresAt <= new Date()) {
          return null;
        }
        return (row.payload as { value?: string })?.value ?? null;
      },
      removeAsync: async (key: string | null): Promise<string | null> => {
        if (!key) return null;
        const tokenHash = hashKey('SAML_REQ', key);
        const row = await this.prisma.ssoFlowChallenge.findUnique({
          where: { tokenHash },
        });
        if (!row) return null;
        await this.prisma.ssoFlowChallenge
          .delete({ where: { id: row.id } })
          .catch(() => undefined);
        return (row.payload as { value?: string })?.value ?? null;
      },
      consumeAsync: async (key: string): Promise<string | null> => {
        const now = new Date();
        const tokenHash = hashKey('SAML_REQ', key);
        const row = await this.prisma.ssoFlowChallenge.findUnique({
          where: { tokenHash },
        });
        if (!row || row.consumedAt || row.expiresAt <= now) {
          return null;
        }
        const updated = await this.prisma.ssoFlowChallenge.updateMany({
          where: { id: row.id, consumedAt: null },
          data: { consumedAt: now },
        });
        if (updated.count !== 1) return null;
        return (row.payload as { value?: string })?.value ?? null;
      },
      saveIfAbsentAsync: async (
        key: string,
        value: string,
        expiresAtMs: number,
      ): Promise<boolean> => {
        const tokenHash = hashKey('SAML_ASSERTION', key);
        const expiresAt = new Date(
          expiresAtMs && Number.isFinite(expiresAtMs)
            ? expiresAtMs
            : Date.now() + 15 * 60 * 1000,
        );
        try {
          await this.prisma.ssoFlowChallenge.create({
            data: {
              kind: 'SAML_ASSERTION',
              tokenHash,
              payload: { value },
              expiresAt,
            },
          });
          return true;
        } catch (err: any) {
          if (err?.code === 'P2002') {
            return false;
          }
          throw err;
        }
      },
    };
  }

  private buildSamlClient(ssoConfig: {
    organizationId: string;
    samlEntryPoint: string | null;
    samlIssuer: string | null;
    samlCertificatePem: string | null;
  }): SAML {
    const sp = this.getSpEndpoints(ssoConfig.organizationId);
    if (
      !ssoConfig.samlEntryPoint ||
      !ssoConfig.samlIssuer ||
      !ssoConfig.samlCertificatePem
    ) {
      throw new GoogleOAuthError('sso_not_configured');
    }
    return new SAML({
      callbackUrl: sp.samlAcsUrl,
      entryPoint: ssoConfig.samlEntryPoint,
      issuer: sp.samlEntityId,
      idpIssuer: ssoConfig.samlIssuer,
      audience: sp.samlEntityId,
      idpCert: ssoConfig.samlCertificatePem,
      wantAssertionsSigned: true,
      wantAuthnResponseSigned: false,
      validateInResponseTo: ValidateInResponseTo.always,
      requestIdExpirationPeriodMs: 10 * 60 * 1000,
      rejectReplayedAssertions: true,
      cacheProvider: this.buildSamlCacheProvider(),
      identifierFormat:
        'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
    });
  }

  // ─── Organization Admin Configuration CRUD ─────────────────────────────────

  async getOrganizationSsoConfig(
    organizationId: string,
  ): Promise<OrganizationSsoConfigView> {
    const spInfo = this.getSpEndpoints(organizationId);
    const existing = await this.prisma.organizationSsoConfig.findUnique({
      where: { organizationId },
    });
    if (!existing) {
      return {
        configured: false,
        organizationId,
        enabled: false,
        protocol: 'OIDC',
        domain: '',
        displayName: 'Company SSO',
        oidcIssuerUrl: null,
        oidcClientId: null,
        hasOidcClientSecret: false,
        samlEntryPoint: null,
        samlIssuer: null,
        samlCertificatePem: null,
        samlCertValidTo: null,
        jitAutoProvision: true,
        spInfo,
        updatedAt: null,
      };
    }

    let samlCertValidTo: string | null = null;
    if (existing.samlCertificatePem) {
      try {
        samlCertValidTo = new crypto.X509Certificate(
          existing.samlCertificatePem,
        ).validTo;
        samlCertValidTo = new Date(samlCertValidTo).toISOString();
      } catch {
        samlCertValidTo = null;
      }
    }

    return {
      configured: true,
      organizationId: existing.organizationId,
      enabled: existing.enabled,
      protocol: existing.protocol as SsoProtocolType,
      domain: existing.domain,
      displayName: existing.displayName,
      oidcIssuerUrl: existing.oidcIssuerUrl,
      oidcClientId: existing.oidcClientId,
      hasOidcClientSecret: Boolean(existing.oidcClientSecretEncrypted),
      samlEntryPoint: existing.samlEntryPoint,
      samlIssuer: existing.samlIssuer,
      samlCertificatePem: existing.samlCertificatePem,
      samlCertValidTo,
      jitAutoProvision: existing.jitAutoProvision,
      spInfo,
      updatedAt: existing.updatedAt.toISOString(),
    };
  }

  async upsertOrganizationSsoConfig(
    organizationId: string,
    actorUserId: string,
    dto: UpsertOrganizationSsoDto,
  ): Promise<OrganizationSsoConfigView> {
    const normalizedDomain = dto.domain.toLowerCase().trim().replace(/^@+/, '');
    if (BLOCKED_PUBLIC_SSO_DOMAINS.has(normalizedDomain)) {
      throw new BadRequestException(
        'Personal/public email domains cannot be registered for Enterprise SSO.',
      );
    }

    const domainOwner = await this.prisma.organizationSsoConfig.findUnique({
      where: { domain: normalizedDomain },
      select: { organizationId: true },
    });
    if (domainOwner && domainOwner.organizationId !== organizationId) {
      throw new ConflictException(
        `Domain "${normalizedDomain}" is already claimed by another organization.`,
      );
    }

    const existing = await this.prisma.organizationSsoConfig.findUnique({
      where: { organizationId },
    });
    const allowHttpLocalhost = !this.isProdEnv();

    let oidcIssuerUrl: string | null = existing?.oidcIssuerUrl ?? null;
    let oidcClientId: string | null = existing?.oidcClientId ?? null;
    let oidcClientSecretEncrypted: string | null =
      existing?.oidcClientSecretEncrypted ?? null;
    let samlEntryPoint: string | null = existing?.samlEntryPoint ?? null;
    let samlIssuer: string | null = existing?.samlIssuer ?? null;
    let samlCertificatePem: string | null =
      existing?.samlCertificatePem ?? null;

    if (dto.protocol === 'OIDC') {
      if (dto.oidcIssuerUrl) {
        try {
          oidcIssuerUrl = assertSafeExternalUrl(
            dto.oidcIssuerUrl,
            allowHttpLocalhost,
            'OIDC Issuer URL',
          );
        } catch (err: unknown) {
          throw new BadRequestException((err as Error).message);
        }
      } else if (!dto.enabled) {
        oidcIssuerUrl = null;
      }

      oidcClientId = dto.oidcClientId?.trim() || null;

      if (dto.oidcClientSecret?.trim()) {
        oidcClientSecretEncrypted = encryptSsoSecret(
          dto.oidcClientSecret.trim(),
          organizationId,
        );
      }

      if (dto.enabled && (!oidcIssuerUrl || !oidcClientId)) {
        throw new BadRequestException(
          'OIDC Issuer URL and Client ID are required when OIDC SSO is enabled.',
        );
      }
      if (dto.enabled && !oidcClientSecretEncrypted) {
        throw new BadRequestException(
          'OIDC Client Secret is required when enabling OIDC SSO.',
        );
      }
    } else {
      if (dto.samlEntryPoint) {
        try {
          samlEntryPoint = assertSafeExternalUrl(
            dto.samlEntryPoint,
            allowHttpLocalhost,
            'SAML Single Sign-On URL',
          );
        } catch (err: unknown) {
          throw new BadRequestException((err as Error).message);
        }
      } else if (!dto.enabled) {
        samlEntryPoint = null;
      }

      samlIssuer = dto.samlIssuer?.trim() || null;

      if (dto.samlCertificatePem?.trim()) {
        try {
          samlCertificatePem = normalizeAndValidateX509Pem(
            dto.samlCertificatePem,
          ).pem;
        } catch (err: unknown) {
          throw new BadRequestException((err as Error).message);
        }
      } else if (!dto.enabled) {
        samlCertificatePem = null;
      }

      if (
        dto.enabled &&
        (!samlEntryPoint || !samlIssuer || !samlCertificatePem)
      ) {
        throw new BadRequestException(
          'SAML SSO URL, IdP Issuer, and X.509 Certificate PEM are required when SAML SSO is enabled.',
        );
      }
    }

    await this.prisma.organizationSsoConfig.upsert({
      where: { organizationId },
      update: {
        enabled: dto.enabled,
        protocol: dto.protocol,
        domain: normalizedDomain,
        displayName: dto.displayName.trim(),
        oidcIssuerUrl,
        oidcClientId,
        oidcClientSecretEncrypted,
        samlEntryPoint,
        samlIssuer,
        samlCertificatePem,
        jitAutoProvision: dto.jitAutoProvision,
        updatedBy: actorUserId,
      },
      create: {
        organizationId,
        enabled: dto.enabled,
        protocol: dto.protocol,
        domain: normalizedDomain,
        displayName: dto.displayName.trim(),
        oidcIssuerUrl,
        oidcClientId,
        oidcClientSecretEncrypted,
        samlEntryPoint,
        samlIssuer,
        samlCertificatePem,
        jitAutoProvision: dto.jitAutoProvision,
        createdBy: actorUserId,
        updatedBy: actorUserId,
      },
    });

    this.eventEmitter.emit('audit.log', {
      organizationId,
      actorId: actorUserId,
      action: 'organization.sso_updated',
      resourceType: 'ORGANIZATION',
      resourceId: organizationId,
      metadata: {
        enabled: dto.enabled,
        protocol: dto.protocol,
        domain: normalizedDomain,
        jitAutoProvision: dto.jitAutoProvision,
      },
    });

    return this.getOrganizationSsoConfig(organizationId);
  }

  async deleteOrganizationSsoConfig(
    organizationId: string,
    actorUserId: string,
  ): Promise<{ success: true }> {
    const existing = await this.prisma.organizationSsoConfig.findUnique({
      where: { organizationId },
      select: { id: true, domain: true, protocol: true },
    });
    if (existing) {
      await this.prisma.organizationSsoConfig.delete({
        where: { organizationId },
      });
      this.eventEmitter.emit('audit.log', {
        organizationId,
        actorId: actorUserId,
        action: 'organization.sso_deleted',
        resourceType: 'ORGANIZATION',
        resourceId: organizationId,
        metadata: { domain: existing.domain, protocol: existing.protocol },
      });
    }
    return { success: true };
  }

  getSamlMetadataXml(organizationId: string): string {
    const sp = this.getSpEndpoints(organizationId);
    return generateServiceProviderMetadata({
      issuer: sp.samlEntityId,
      callbackUrl: sp.samlAcsUrl,
      wantAssertionsSigned: true,
      identifierFormat:
        'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
    });
  }

  // ─── Discovery & Runtime OIDC / SAML 2.0 ───────────────────────────────────

  async discoverByEmail(
    email: string,
    redirect?: string,
    client?: string,
  ): Promise<SsoDiscoverResponse> {
    const parts = email.toLowerCase().trim().split('@');
    const domain = parts[1];
    if (!domain || BLOCKED_PUBLIC_SSO_DOMAINS.has(domain)) {
      return { enabled: false };
    }

    const cfg = await this.prisma.organizationSsoConfig.findUnique({
      where: { domain },
    });
    if (!cfg || !cfg.enabled) {
      return { enabled: false };
    }

    const route = cfg.protocol === 'SAML' ? 'saml/login' : 'oidc/login';
    const params = new URLSearchParams({ domain });
    const safeRedirect = AuthService.sanitizeRedirect(redirect);
    if (safeRedirect !== '/dashboard') params.set('redirect', safeRedirect);
    if (client === 'mobile') params.set('client', 'mobile');

    return {
      enabled: true,
      protocol: cfg.protocol as SsoProtocolType,
      displayName: cfg.displayName,
      loginUrl: `/api/v1/auth/sso/${route}?${params.toString()}`,
    };
  }

  private async fetchOidcDiscovery(
    issuerUrl: string,
  ): Promise<OidcDiscoveryDoc> {
    const allowHttpLocalhost = !this.isProdEnv();
    const cleanIssuer = assertSafeExternalUrl(
      issuerUrl,
      allowHttpLocalhost,
      'OIDC Issuer URL',
    );
    const discoveryUrl = `${cleanIssuer}/.well-known/openid-configuration`;

    const res = await fetch(discoveryUrl, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      this.logger.warn(
        `[OIDC] Discovery failed at ${discoveryUrl}: HTTP ${res.status}`,
      );
      throw new GoogleOAuthError('sso_discovery_failed');
    }

    const doc = (await res.json()) as Partial<OidcDiscoveryDoc>;
    if (
      !doc.issuer ||
      !doc.authorization_endpoint ||
      !doc.token_endpoint ||
      !doc.jwks_uri
    ) {
      throw new GoogleOAuthError('sso_discovery_failed');
    }

    // Validate all endpoints returned by discovery against SSRF
    assertSafeExternalUrl(
      doc.authorization_endpoint,
      allowHttpLocalhost,
      'OIDC authorization_endpoint',
    );
    assertSafeExternalUrl(
      doc.token_endpoint,
      allowHttpLocalhost,
      'OIDC token_endpoint',
    );
    assertSafeExternalUrl(doc.jwks_uri, allowHttpLocalhost, 'OIDC jwks_uri');

    return doc as OidcDiscoveryDoc;
  }

  async initiateOidcLogin(
    domain: string,
    redirect?: string,
    client?: string,
  ): Promise<{ url: string; csrf: string }> {
    const cleanDomain = (domain || '').toLowerCase().trim().replace(/^@+/, '');
    if (!cleanDomain || BLOCKED_PUBLIC_SSO_DOMAINS.has(cleanDomain)) {
      throw new GoogleOAuthError('sso_not_configured');
    }
    const cfg = await this.prisma.organizationSsoConfig.findUnique({
      where: { domain: cleanDomain },
    });
    if (
      !cfg ||
      !cfg.enabled ||
      cfg.protocol !== 'OIDC' ||
      !cfg.oidcIssuerUrl ||
      !cfg.oidcClientId ||
      !cfg.oidcClientSecretEncrypted
    ) {
      throw new GoogleOAuthError('sso_not_configured');
    }

    const discovery = await this.fetchOidcDiscovery(cfg.oidcIssuerUrl);
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const stateToken = crypto.randomBytes(32).toString('base64url');
    const csrf = crypto.randomBytes(32).toString('hex');
    const nonce = crypto.randomBytes(24).toString('base64url');
    const tokenHash = crypto
      .createHash('sha256')
      .update(stateToken)
      .digest('hex');
    const sp = this.getSpEndpoints(cfg.organizationId);

    await this.prisma.ssoFlowChallenge.create({
      data: {
        kind: 'OIDC_STATE',
        tokenHash,
        payload: {
          ssoConfigId: cfg.id,
          organizationId: cfg.organizationId,
          domain: cfg.domain,
          jitAutoProvision: cfg.jitAutoProvision,
          codeVerifier,
          nonce,
          csrf,
          redirect: AuthService.sanitizeRedirect(redirect),
          client: client === 'mobile' ? 'mobile' : 'web',
        },
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });

    const params = new URLSearchParams({
      client_id: cfg.oidcClientId,
      redirect_uri: sp.oidcRedirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: stateToken,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    return {
      url: `${discovery.authorization_endpoint}?${params.toString()}`,
      csrf,
    };
  }

  async handleOidcCallback(
    code: string,
    stateToken: string,
    expectedCsrf: string | undefined,
    ipAddress?: string,
    userAgent?: string,
  ) {
    if (!code || !stateToken) {
      throw new GoogleOAuthError('sso_state_mismatch');
    }
    const tokenHash = crypto
      .createHash('sha256')
      .update(stateToken)
      .digest('hex');
    const now = new Date();
    const challenge = await this.prisma.ssoFlowChallenge.findUnique({
      where: { tokenHash },
    });
    if (
      !challenge ||
      challenge.kind !== 'OIDC_STATE' ||
      challenge.consumedAt !== null ||
      challenge.expiresAt <= now
    ) {
      throw new GoogleOAuthError('sso_state_mismatch');
    }

    const p = challenge.payload as {
      ssoConfigId: string;
      organizationId: string;
      domain: string;
      jitAutoProvision: boolean;
      codeVerifier: string;
      nonce: string;
      csrf: string;
      redirect: string;
      client: 'web' | 'mobile';
    };

    if (
      !expectedCsrf ||
      Buffer.byteLength(expectedCsrf) !== Buffer.byteLength(p.csrf) ||
      !crypto.timingSafeEqual(Buffer.from(expectedCsrf), Buffer.from(p.csrf))
    ) {
      throw new GoogleOAuthError('sso_state_mismatch');
    }

    const consumed = await this.prisma.ssoFlowChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null },
      data: { consumedAt: now },
    });
    if (consumed.count !== 1) {
      throw new GoogleOAuthError('sso_state_mismatch');
    }

    const cfg = await this.prisma.organizationSsoConfig.findUnique({
      where: { id: p.ssoConfigId },
    });
    if (
      !cfg ||
      !cfg.enabled ||
      cfg.protocol !== 'OIDC' ||
      !cfg.oidcIssuerUrl ||
      !cfg.oidcClientId ||
      !cfg.oidcClientSecretEncrypted
    ) {
      throw new GoogleOAuthError('sso_not_configured');
    }

    const discovery = await this.fetchOidcDiscovery(cfg.oidcIssuerUrl);
    const sp = this.getSpEndpoints(cfg.organizationId);
    const clientSecret = decryptSsoSecret(
      cfg.oidcClientSecretEncrypted,
      cfg.organizationId,
    );

    const tokenRes = await fetch(discovery.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: sp.oidcRedirectUri,
        client_id: cfg.oidcClientId,
        client_secret: clientSecret,
        code_verifier: p.codeVerifier,
      }).toString(),
      signal: AbortSignal.timeout(15_000),
    });

    if (!tokenRes.ok) {
      this.logger.warn(`[OIDC] Token exchange failed: HTTP ${tokenRes.status}`);
      throw new GoogleOAuthError('sso_failed');
    }

    const tokenData = (await tokenRes.json()) as {
      id_token?: string;
      access_token?: string;
    };
    if (!tokenData.id_token) {
      throw new GoogleOAuthError('sso_failed');
    }

    const jwks = createRemoteJWKSet(new URL(discovery.jwks_uri));
    let claims: Record<string, unknown>;
    try {
      const verified = await jwtVerify(tokenData.id_token, jwks, {
        issuer: discovery.issuer,
        audience: cfg.oidcClientId,
      });
      claims = verified.payload as Record<string, unknown>;
    } catch (err: unknown) {
      this.logger.warn(
        `[OIDC] ID token verification failed: ${(err as Error).message}`,
      );
      throw new GoogleOAuthError('sso_failed');
    }

    if (claims.nonce !== p.nonce) {
      throw new GoogleOAuthError('sso_state_mismatch');
    }

    let email =
      (typeof claims.email === 'string' ? claims.email : '') ||
      (typeof claims.preferred_username === 'string' &&
      !claims.preferred_username.includes('#EXT#')
        ? claims.preferred_username
        : '');
    let name = typeof claims.name === 'string' ? claims.name : undefined;
    let emailVerified = claims.email_verified;

    if (
      (!email || !email.includes('@')) &&
      tokenData.access_token &&
      discovery.userinfo_endpoint
    ) {
      assertSafeExternalUrl(
        discovery.userinfo_endpoint,
        !this.isProdEnv(),
        'OIDC userinfo_endpoint',
      );
      const infoRes = await fetch(discovery.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (infoRes.ok) {
        const info = (await infoRes.json()) as Record<string, unknown>;
        if (typeof info.email === 'string') email = info.email;
        if (typeof info.name === 'string' && !name) name = info.name;
        if (emailVerified === undefined) emailVerified = info.email_verified;
      }
    }

    if (emailVerified === false || claims.xms_edov === false) {
      throw new GoogleOAuthError('sso_email_unverified');
    }

    const sub = typeof claims.sub === 'string' ? claims.sub : '';
    const session = await this.authService.completeExternalAuth(
      {
        provider: 'oidc',
        providerUserId: sub || email,
        email,
        // Enterprise OIDC IdPs (e.g. Entra corporate tenants) often omit `email_verified`
        // unless false is explicitly set; verified tenant domain match still enforces ownership.
        emailVerified: true,
        fullName: name,
        extraProfile: {
          issuer: discovery.issuer,
          organizationId: cfg.organizationId,
        },
      },
      {
        redirect: p.redirect,
        ipAddress,
        userAgent,
        enterpriseOrg: {
          organizationId: cfg.organizationId,
          domain: cfg.domain,
          jitAutoProvision: cfg.jitAutoProvision,
          ssoConfigId: cfg.id,
        },
      },
    );

    return { ...session, client: p.client };
  }

  async initiateSamlLogin(
    domain: string,
    redirect?: string,
    client?: string,
  ): Promise<{ url: string }> {
    const cleanDomain = (domain || '').toLowerCase().trim().replace(/^@+/, '');
    if (!cleanDomain || BLOCKED_PUBLIC_SSO_DOMAINS.has(cleanDomain)) {
      throw new GoogleOAuthError('sso_not_configured');
    }
    const cfg = await this.prisma.organizationSsoConfig.findUnique({
      where: { domain: cleanDomain },
    });
    if (!cfg || !cfg.enabled || cfg.protocol !== 'SAML') {
      throw new GoogleOAuthError('sso_not_configured');
    }

    const saml = this.buildSamlClient(cfg);
    const relayToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto
      .createHash('sha256')
      .update(relayToken)
      .digest('hex');

    await this.prisma.ssoFlowChallenge.create({
      data: {
        kind: 'SAML_RELAY',
        tokenHash,
        payload: {
          ssoConfigId: cfg.id,
          organizationId: cfg.organizationId,
          domain: cfg.domain,
          jitAutoProvision: cfg.jitAutoProvision,
          redirect: AuthService.sanitizeRedirect(redirect),
          client: client === 'mobile' ? 'mobile' : 'web',
        },
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });

    const url = await saml.getAuthorizeUrlAsync(relayToken, {});
    return { url };
  }

  async handleSamlAcs(
    body: { SAMLResponse?: string; RelayState?: string },
    ipAddress?: string,
    userAgent?: string,
  ) {
    const samlResponse = body?.SAMLResponse;
    const relayToken = body?.RelayState;
    if (!samlResponse || !relayToken) {
      throw new GoogleOAuthError('sso_state_mismatch');
    }

    const tokenHash = crypto
      .createHash('sha256')
      .update(relayToken)
      .digest('hex');
    const now = new Date();
    const relayRow = await this.prisma.ssoFlowChallenge.findUnique({
      where: { tokenHash },
    });
    if (
      !relayRow ||
      relayRow.kind !== 'SAML_RELAY' ||
      relayRow.consumedAt !== null ||
      relayRow.expiresAt <= now
    ) {
      throw new GoogleOAuthError('sso_state_mismatch');
    }

    const consumed = await this.prisma.ssoFlowChallenge.updateMany({
      where: { id: relayRow.id, consumedAt: null },
      data: { consumedAt: now },
    });
    if (consumed.count !== 1) {
      throw new GoogleOAuthError('sso_state_mismatch');
    }

    const p = relayRow.payload as {
      ssoConfigId: string;
      organizationId: string;
      domain: string;
      jitAutoProvision: boolean;
      redirect: string;
      client: 'web' | 'mobile';
    };

    const cfg = await this.prisma.organizationSsoConfig.findUnique({
      where: { id: p.ssoConfigId },
    });
    if (!cfg || !cfg.enabled || cfg.protocol !== 'SAML') {
      throw new GoogleOAuthError('sso_not_configured');
    }

    const saml = this.buildSamlClient(cfg);
    let profile: Profile | null = null;
    try {
      const validated = await saml.validatePostResponseAsync({
        SAMLResponse: samlResponse,
        RelayState: relayToken,
      });
      profile = validated.profile;
    } catch (err: unknown) {
      this.logger.warn(
        `[SAML] Response validation failed for org ${cfg.organizationId}: ${(err as Error).message}`,
      );
      throw new GoogleOAuthError('sso_failed');
    }

    if (!profile) {
      throw new GoogleOAuthError('sso_failed');
    }

    const { email, fullName } = this.extractSamlIdentity(profile);
    if (!email) {
      throw new GoogleOAuthError('sso_email_unverified');
    }

    const session = await this.authService.completeExternalAuth(
      {
        provider: 'saml',
        providerUserId: profile.nameID || email,
        email,
        emailVerified: true,
        fullName,
        extraProfile: {
          issuer: cfg.samlIssuer,
          organizationId: cfg.organizationId,
        },
      },
      {
        redirect: p.redirect,
        ipAddress,
        userAgent,
        enterpriseOrg: {
          organizationId: cfg.organizationId,
          domain: cfg.domain,
          jitAutoProvision: cfg.jitAutoProvision,
          ssoConfigId: cfg.id,
        },
      },
    );

    return { ...session, client: p.client };
  }

  private extractSamlIdentity(profile: Profile): {
    email: string;
    fullName?: string;
  } {
    const candidates = [
      profile.email,
      profile.mail,
      profile['urn:oid:0.9.2342.19200300.100.1.3'],
      profile[
        'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'
      ],
      profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn'],
      typeof profile.nameID === 'string' && profile.nameID.includes('@')
        ? profile.nameID
        : undefined,
    ];
    const rawEmail = candidates.find(
      (c): c is string => typeof c === 'string' && c.includes('@'),
    );

    const displayCandidate =
      profile.displayName ||
      profile.name ||
      profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name'];
    const firstName =
      profile.firstName ||
      profile.givenName ||
      profile['urn:oid:2.5.4.42'] ||
      profile[
        'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname'
      ];
    const lastName =
      profile.lastName ||
      profile.sn ||
      profile.surname ||
      profile['urn:oid:2.5.4.4'] ||
      profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname'];

    const fullName =
      typeof displayCandidate === 'string' && displayCandidate.trim()
        ? displayCandidate.trim()
        : [firstName, lastName]
            .filter(
              (x): x is string => typeof x === 'string' && Boolean(x.trim()),
            )
            .join(' ')
            .trim() || undefined;

    return { email: rawEmail?.trim() ?? '', fullName };
  }
}
