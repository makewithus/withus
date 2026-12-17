import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as crypto from 'crypto';
import {
  MCP_SCOPES,
  type McpAuthorizeApproveDto,
  type McpConnectionDto,
  type McpSetupInfoDto,
} from '@repo/types';
import { PrismaService } from '../prisma/prisma.service';
import { AuthorizationService } from '../authorization/authorization.service';
import { Permission } from '@repo/types';

export interface McpAuthContext {
  tokenId: string;
  userId: string;
  userEmail: string;
  userFullName: string;
  organizationId: string;
  organizationName: string;
  role: string;
  clientId: string;
  clientName: string;
  scopes: string[];
}

const ACCESS_TOKEN_PREFIX = 'wmcp_at_';
const REFRESH_TOKEN_PREFIX = 'wmcp_rt_';
const AUTH_CODE_PREFIX = 'wmcp_code_';
const CLIENT_ID_PREFIX = 'wmcp_client_';
const CLIENT_SECRET_PREFIX = 'wmcp_sec_';

const ACCESS_TOKEN_TTL_SECONDS = 3600; // 1 hour
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 3600; // 30 days
const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeClientName(raw: unknown): string {
  if (typeof raw !== 'string') return 'AI Assistant';
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return cleaned ? cleaned.slice(0, 80) : 'AI Assistant';
}

function isPermittedRedirectUri(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 512) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password || parsed.hash) return false;
  const proto = parsed.protocol.toLowerCase();
  const host = parsed.hostname.toLowerCase();
  if (proto === 'https:') return Boolean(host);
  if (proto === 'http:') {
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  }
  return false;
}

@Injectable()
export class McpOAuthService {
  private readonly logger = new Logger(McpOAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    private readonly authorizationService: AuthorizationService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  private readConfig(key: string): string | undefined {
    try {
      return this.config && typeof this.config.get === 'function'
        ? this.config.get<string>(key)
        : process.env[key];
    } catch {
      return process.env[key];
    }
  }

  resolvePublicWebOrigin(originHint?: string): string {
    const isProd =
      (this.readConfig('NODE_ENV') ?? process.env.NODE_ENV) === 'production';
    const configured =
      this.readConfig('MCP_ISSUER_URL') ||
      this.readConfig('APP_URL') ||
      originHint ||
      (isProd ? 'https://withus.makewithus.in' : 'http://localhost:3000');
    return configured.trim().replace(/\/+$/, '');
  }

  resolveMcpResourceUrl(originHint?: string): string {
    const explicit = this.readConfig('MCP_PUBLIC_URL');
    if (explicit?.trim()) {
      return explicit.trim().replace(/\/+$/, '');
    }
    return `${this.resolvePublicWebOrigin(originHint)}/api/v1/mcp`;
  }

  resolveProtectedResourceMetadataUrl(originHint?: string): string {
    return `${this.resolvePublicWebOrigin(originHint)}/.well-known/oauth-protected-resource`;
  }

  resolveAuthorizationServerMetadataUrl(originHint?: string): string {
    return `${this.resolvePublicWebOrigin(originHint)}/.well-known/oauth-authorization-server`;
  }

  getProtectedResourceMetadata(originHint?: string) {
    const issuer = this.resolvePublicWebOrigin(originHint);
    return {
      resource: this.resolveMcpResourceUrl(originHint),
      authorization_servers: [issuer],
      bearer_methods_supported: ['header'],
      scopes_supported: [...MCP_SCOPES],
      resource_name: 'WITHUS Remote MCP Server',
      resource_documentation: `${issuer}/guide`,
    };
  }

  getAuthorizationServerMetadata(originHint?: string) {
    const issuer = this.resolvePublicWebOrigin(originHint);
    return {
      issuer,
      authorization_endpoint: `${issuer}/mcp/authorize`,
      token_endpoint: `${issuer}/api/v1/mcp/oauth/token`,
      registration_endpoint: `${issuer}/api/v1/mcp/oauth/register`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: [
        'none',
        'client_secret_post',
        'client_secret_basic',
      ],
      scopes_supported: [...MCP_SCOPES],
      service_documentation: `${issuer}/guide`,
    };
  }

  getSetupInfo(originHint?: string): McpSetupInfoDto {
    return {
      mcpEndpointUrl: this.resolveMcpResourceUrl(originHint),
      authorizationEndpoint: `${this.resolvePublicWebOrigin(originHint)}/mcp/authorize`,
      tokenEndpoint: `${this.resolvePublicWebOrigin(originHint)}/api/v1/mcp/oauth/token`,
      registrationEndpoint: `${this.resolvePublicWebOrigin(originHint)}/api/v1/mcp/oauth/register`,
      protectedResourceMetadataUrl:
        this.resolveProtectedResourceMetadataUrl(originHint),
      authorizationServerMetadataUrl:
        this.resolveAuthorizationServerMetadataUrl(originHint),
      scopesSupported: [...MCP_SCOPES],
      mvpCapabilities: [
        {
          name: 'Member invitations',
          tool: 'invite_member',
          description:
            'Invite teammates into the active workspace using your email permission & seat limits.',
          examplePrompt: 'Invite rahul@company.com to our WithUs workspace.',
        },
        {
          name: 'Access granting',
          tool: 'grant_access',
          description:
            'Grant time-bounded delegated access (with approval policy & extension-only default).',
          examplePrompt: 'Grant Rahul access to our GST portal for two hours.',
        },
        {
          name: 'Access revocation',
          tool: 'revoke_access',
          description:
            'Immediately shut down a teammate’s active delegated session.',
          examplePrompt: "Revoke Sudarshan's access immediately.",
        },
        {
          name: 'Viewing permissions',
          tool: 'view_permissions',
          description:
            'Inspect active sessions, pending approvals, and vaults with zero password exposure.',
          examplePrompt:
            'Show me who currently has access to our Razorpay account.',
        },
      ],
    };
  }

  private normalizeScopes(rawScope?: string): string[] {
    const requested = (rawScope ?? 'mcp:tools')
      .split(/\s+/)
      .map((s) => s.trim())
      .filter((s) => (MCP_SCOPES as readonly string[]).includes(s));
    return requested.length > 0 ? [...new Set(requested)] : ['mcp:tools'];
  }

  /**
   * RFC 7591 OAuth 2.0 Dynamic Client Registration.
   * Allows ChatGPT, Claude, and MCP Inspector to register cleanly on connect.
   */
  async registerClient(body: Record<string, unknown>) {
    const rawUris = body?.redirect_uris;
    if (
      !Array.isArray(rawUris) ||
      rawUris.length === 0 ||
      rawUris.length > 10
    ) {
      throw new BadRequestException(
        'redirect_uris must be a non-empty array of valid callback URLs',
      );
    }

    const redirectUris: string[] = [];
    for (const uri of rawUris) {
      if (!isPermittedRedirectUri(uri)) {
        throw new BadRequestException(
          'All redirect_uris must use https:// (or http://localhost for local tools)',
        );
      }
      redirectUris.push(uri);
    }

    const clientName = sanitizeClientName(body?.client_name);
    const requestedAuthMethod =
      typeof body?.token_endpoint_auth_method === 'string'
        ? body.token_endpoint_auth_method.trim()
        : 'none';
    const tokenEndpointAuthMethod = [
      'none',
      'client_secret_post',
      'client_secret_basic',
    ].includes(requestedAuthMethod)
      ? requestedAuthMethod
      : 'none';

    const scope = this.normalizeScopes(
      typeof body?.scope === 'string' ? body.scope : undefined,
    ).join(' ');

    const clientId = `${CLIENT_ID_PREFIX}${crypto.randomBytes(16).toString('hex')}`;
    const rawSecret =
      tokenEndpointAuthMethod === 'none'
        ? null
        : `${CLIENT_SECRET_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;

    await this.prisma.mcpOAuthClient.create({
      data: {
        clientId,
        clientSecretHash: rawSecret ? sha256Hex(rawSecret) : null,
        clientName,
        redirectUris,
        grantTypes: ['authorization_code', 'refresh_token'],
        tokenEndpointAuthMethod,
        scope,
      },
    });

    this.logger.log(
      `[MCP DCR] Registered OAuth client "${clientName}" (${clientId})`,
    );

    return {
      client_id: clientId,
      ...(rawSecret
        ? { client_secret: rawSecret, client_secret_expires_at: 0 }
        : {}),
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: tokenEndpointAuthMethod,
      scope,
    };
  }

  /**
   * Resolves & validates client metadata plus the signed-in user's organizations
   * so /mcp/authorize can render an accurate consent screen.
   */
  async getAuthorizeContext(
    userId: string,
    clientId: string,
    redirectUri: string,
    requestedScope?: string,
  ) {
    if (!clientId || !redirectUri) {
      throw new BadRequestException('client_id and redirect_uri are required');
    }

    const client = await this.prisma.mcpOAuthClient.findUnique({
      where: { clientId },
    });
    if (!client) {
      throw new BadRequestException('Unknown MCP client_id');
    }

    if (!client.redirectUris.includes(redirectUri)) {
      throw new BadRequestException(
        'redirect_uri is not registered for this MCP client',
      );
    }

    const memberships = await this.prisma.organizationMember.findMany({
      where: {
        userId,
        removedAt: null,
        organization: { isActive: true, deletedAt: null },
      },
      include: {
        organization: { select: { id: true, name: true, slug: true } },
      },
      orderBy: { joinedAt: 'asc' },
    });

    return {
      client: {
        clientId: client.clientId,
        clientName: client.clientName,
        redirectUri,
      },
      scopes: this.normalizeScopes(requestedScope || client.scope),
      organizations: memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        role: m.role,
      })),
    };
  }

  /**
   * Approves OAuth 2.1 consent for a specific user + organization and returns a
   * single-use PKCE authorization code attached to the verified redirect_uri.
   */
  async approveAuthorization(userId: string, dto: McpAuthorizeApproveDto) {
    const client = await this.prisma.mcpOAuthClient.findUnique({
      where: { clientId: dto.clientId },
    });
    if (!client) {
      throw new BadRequestException('Unknown MCP client_id');
    }
    if (!client.redirectUris.includes(dto.redirectUri)) {
      throw new BadRequestException(
        'redirect_uri does not match registered client callback',
      );
    }

    await this.authorizationService.checkPermissions(
      { userId, organizationId: dto.organizationId },
      [Permission.ORGANIZATION_READ],
    );

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isActive: true, deletedAt: true },
    });
    if (!user || !user.isActive || user.deletedAt) {
      throw new UnauthorizedException('User account is inactive');
    }

    const scopes = this.normalizeScopes(dto.scope || client.scope);
    const rawCode = `${AUTH_CODE_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;

    await this.prisma.mcpAuthorizationCode.create({
      data: {
        codeHash: sha256Hex(rawCode),
        clientId: client.clientId,
        userId,
        organizationId: dto.organizationId,
        redirectUri: dto.redirectUri,
        codeChallenge: dto.codeChallenge,
        codeChallengeMethod: dto.codeChallengeMethod || 'S256',
        scope: scopes.join(' '),
        resource: dto.resource || null,
        expiresAt: new Date(Date.now() + AUTH_CODE_TTL_MS),
      },
    });

    this.eventEmitter.emit('audit.log', {
      organizationId: dto.organizationId,
      actorId: userId,
      action: 'mcp.connected',
      resourceType: 'MCP_CONNECTION',
      metadata: {
        via: 'mcp',
        clientId: client.clientId,
        clientName: client.clientName,
        scopes,
      },
    });

    const redirect = new URL(dto.redirectUri);
    redirect.searchParams.set('code', rawCode);
    if (dto.state) {
      redirect.searchParams.set('state', dto.state);
    }

    return {
      redirectUrl: redirect.toString(),
      clientName: client.clientName,
    };
  }

  private extractClientCredentials(
    body: Record<string, unknown>,
    authorizationHeader?: string,
  ): { clientId?: string; clientSecret?: string } {
    if (authorizationHeader?.startsWith('Basic ')) {
      try {
        const decoded = Buffer.from(
          authorizationHeader.slice(6).trim(),
          'base64',
        ).toString('utf8');
        const idx = decoded.indexOf(':');
        if (idx > 0) {
          return {
            clientId: decodeURIComponent(decoded.slice(0, idx)),
            clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
          };
        }
      } catch {
        return {};
      }
    }
    return {
      clientId:
        typeof body?.client_id === 'string' ? body.client_id : undefined,
      clientSecret:
        typeof body?.client_secret === 'string'
          ? body.client_secret
          : undefined,
    };
  }

  private async verifyConfidentialClientIfRequired(
    client: {
      clientId: string;
      clientSecretHash: string | null;
      tokenEndpointAuthMethod: string;
    },
    suppliedSecret?: string,
  ) {
    if (
      client.tokenEndpointAuthMethod !== 'none' ||
      client.clientSecretHash !== null
    ) {
      if (
        !suppliedSecret ||
        !client.clientSecretHash ||
        !safeEqualString(sha256Hex(suppliedSecret), client.clientSecretHash)
      ) {
        throw new UnauthorizedException('Invalid MCP client credentials');
      }
    }
  }

  /**
   * OAuth 2.1 Token Endpoint: supports authorization_code (PKCE S256) and
   * refresh_token rotation.
   */
  async exchangeToken(
    body: Record<string, unknown>,
    authorizationHeader?: string,
  ) {
    const grantType =
      typeof body?.grant_type === 'string' ? body.grant_type.trim() : '';
    const { clientId: headerOrBodyClientId, clientSecret } =
      this.extractClientCredentials(body, authorizationHeader);

    if (grantType === 'authorization_code') {
      const rawCode = typeof body?.code === 'string' ? body.code : '';
      const redirectUri =
        typeof body?.redirect_uri === 'string' ? body.redirect_uri : '';
      const codeVerifier =
        typeof body?.code_verifier === 'string' ? body.code_verifier : '';
      const requestedResource =
        typeof body?.resource === 'string' ? body.resource.trim() : undefined;

      if (!rawCode || !redirectUri || !codeVerifier) {
        throw new BadRequestException(
          'code, redirect_uri, and code_verifier are required',
        );
      }

      const codeHash = sha256Hex(rawCode);
      const record = await this.prisma.mcpAuthorizationCode.findUnique({
        where: { codeHash },
        include: { client: true },
      });

      if (
        !record ||
        record.consumedAt !== null ||
        record.expiresAt <= new Date()
      ) {
        throw new UnauthorizedException(
          'Authorization code is invalid or expired',
        );
      }

      if (headerOrBodyClientId && headerOrBodyClientId !== record.clientId) {
        throw new UnauthorizedException('client_id mismatch');
      }
      await this.verifyConfidentialClientIfRequired(
        record.client,
        clientSecret,
      );

      if (record.redirectUri !== redirectUri) {
        throw new UnauthorizedException('redirect_uri mismatch');
      }

      if (
        record.resource &&
        requestedResource &&
        record.resource.replace(/\/+$/, '') !==
          requestedResource.replace(/\/+$/, '')
      ) {
        throw new UnauthorizedException('resource audience mismatch');
      }

      // RFC 7636 PKCE S256 check
      const expectedChallenge = crypto
        .createHash('sha256')
        .update(codeVerifier, 'utf8')
        .digest('base64url');
      if (!safeEqualString(expectedChallenge, record.codeChallenge)) {
        throw new UnauthorizedException('Invalid PKCE code_verifier');
      }

      // Verify user + org membership are still active before issuing tokens
      const membership = await this.prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId: record.organizationId,
            userId: record.userId,
          },
        },
        include: { user: { select: { isActive: true, deletedAt: true } } },
      });
      if (
        !membership ||
        membership.removedAt !== null ||
        !membership.user?.isActive ||
        membership.user?.deletedAt
      ) {
        throw new UnauthorizedException(
          'Workspace membership is no longer active',
        );
      }

      const rawAccessToken = `${ACCESS_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
      const rawRefreshToken = `${REFRESH_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
      const now = new Date();
      const scopes = this.normalizeScopes(record.scope);

      await this.prisma.$transaction(async (tx) => {
        const consumed = await tx.mcpAuthorizationCode.updateMany({
          where: { id: record.id, consumedAt: null },
          data: { consumedAt: now },
        });
        if (consumed.count !== 1) {
          throw new UnauthorizedException('Authorization code already used');
        }

        await tx.mcpAccessToken.create({
          data: {
            tokenHash: sha256Hex(rawAccessToken),
            refreshTokenHash: sha256Hex(rawRefreshToken),
            clientId: record.clientId,
            clientName: record.client.clientName,
            userId: record.userId,
            organizationId: record.organizationId,
            scopes,
            resource: record.resource,
            expiresAt: new Date(
              now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000,
            ),
            refreshExpiresAt: new Date(
              now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000,
            ),
          },
        });
      });

      return {
        access_token: rawAccessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        refresh_token: rawRefreshToken,
        scope: scopes.join(' '),
      };
    }

    if (grantType === 'refresh_token') {
      const rawRefresh =
        typeof body?.refresh_token === 'string' ? body.refresh_token : '';
      if (!rawRefresh) {
        throw new BadRequestException('refresh_token is required');
      }

      const existing = await this.prisma.mcpAccessToken.findUnique({
        where: { refreshTokenHash: sha256Hex(rawRefresh) },
        include: { client: true },
      });

      const now = new Date();
      if (
        !existing ||
        existing.revokedAt !== null ||
        !existing.refreshExpiresAt ||
        existing.refreshExpiresAt <= now
      ) {
        throw new UnauthorizedException('Refresh token is invalid or expired');
      }

      if (headerOrBodyClientId && headerOrBodyClientId !== existing.clientId) {
        throw new UnauthorizedException('client_id mismatch');
      }
      await this.verifyConfidentialClientIfRequired(
        existing.client,
        clientSecret,
      );

      const membership = await this.prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId: existing.organizationId,
            userId: existing.userId,
          },
        },
        include: {
          user: { select: { isActive: true, deletedAt: true } },
          organization: { select: { isActive: true, deletedAt: true } },
        },
      });
      if (
        !membership ||
        membership.removedAt !== null ||
        !membership.user?.isActive ||
        membership.user?.deletedAt ||
        !membership.organization?.isActive ||
        membership.organization?.deletedAt
      ) {
        throw new UnauthorizedException('Workspace access is no longer active');
      }

      const rawAccessToken = `${ACCESS_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
      const rawRefreshToken = `${REFRESH_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;

      await this.prisma.$transaction(async (tx) => {
        const revoked = await tx.mcpAccessToken.updateMany({
          where: { id: existing.id, revokedAt: null },
          data: { revokedAt: now },
        });
        if (revoked.count !== 1) {
          throw new UnauthorizedException('Refresh token already rotated');
        }

        await tx.mcpAccessToken.create({
          data: {
            tokenHash: sha256Hex(rawAccessToken),
            refreshTokenHash: sha256Hex(rawRefreshToken),
            clientId: existing.clientId,
            clientName: existing.clientName,
            userId: existing.userId,
            organizationId: existing.organizationId,
            scopes: existing.scopes,
            resource: existing.resource,
            expiresAt: new Date(
              now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000,
            ),
            refreshExpiresAt: new Date(
              now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000,
            ),
          },
        });
      });

      return {
        access_token: rawAccessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        refresh_token: rawRefreshToken,
        scope: existing.scopes.join(' '),
      };
    }

    throw new BadRequestException(
      'Unsupported grant_type (expected authorization_code or refresh_token)',
    );
  }

  /**
   * Validates an incoming MCP Bearer access token and loads the user's live
   * workspace role from OrganizationMember. Offboarded/deactivated users fail immediately.
   */
  async validateAccessToken(rawToken: string): Promise<McpAuthContext> {
    if (!rawToken || !rawToken.startsWith(ACCESS_TOKEN_PREFIX)) {
      throw new UnauthorizedException('Invalid MCP Bearer token');
    }

    const tokenRecord = await this.prisma.mcpAccessToken.findUnique({
      where: { tokenHash: sha256Hex(rawToken) },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            isActive: true,
            deletedAt: true,
          },
        },
        organization: {
          select: {
            id: true,
            name: true,
            isActive: true,
            deletedAt: true,
          },
        },
      },
    });

    const now = new Date();
    if (
      !tokenRecord ||
      tokenRecord.revokedAt !== null ||
      tokenRecord.expiresAt <= now
    ) {
      throw new UnauthorizedException('MCP access token is expired or revoked');
    }

    if (
      !tokenRecord.user?.isActive ||
      tokenRecord.user?.deletedAt ||
      !tokenRecord.organization?.isActive ||
      tokenRecord.organization?.deletedAt
    ) {
      throw new UnauthorizedException('User or organization is inactive');
    }

    const membership = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: tokenRecord.organizationId,
          userId: tokenRecord.userId,
        },
      },
      select: { role: true, removedAt: true },
    });
    if (!membership || membership.removedAt !== null) {
      throw new UnauthorizedException('User is no longer a workspace member');
    }

    // Non-blocking lastUsedAt heartbeat
    void this.prisma.mcpAccessToken
      .update({
        where: { id: tokenRecord.id },
        data: { lastUsedAt: now },
      })
      .catch(() => undefined);

    return {
      tokenId: tokenRecord.id,
      userId: tokenRecord.user.id,
      userEmail: tokenRecord.user.email,
      userFullName: tokenRecord.user.fullName,
      organizationId: tokenRecord.organization.id,
      organizationName: tokenRecord.organization.name,
      role: membership.role,
      clientId: tokenRecord.clientId,
      clientName: tokenRecord.clientName,
      scopes: tokenRecord.scopes,
    };
  }

  /**
   * Lists active MCP connections for the organization (OWNER/ADMIN see all org
   * connections; MEMBER sees only their own active connections).
   */
  async listConnections(
    organizationId: string,
    viewerUserId: string,
  ): Promise<McpConnectionDto[]> {
    const viewer = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId, userId: viewerUserId },
      },
      select: { role: true, removedAt: true },
    });
    if (!viewer || viewer.removedAt !== null) {
      throw new ForbiddenException('Not a member of this organization');
    }

    const isAdminOrOwner = viewer.role === 'OWNER' || viewer.role === 'ADMIN';
    const rows = await this.prisma.mcpAccessToken.findMany({
      where: {
        organizationId,
        revokedAt: null,
        OR: [
          { expiresAt: { gt: new Date() } },
          { refreshExpiresAt: { gt: new Date() } },
        ],
        ...(isAdminOrOwner ? {} : { userId: viewerUserId }),
      },
      include: {
        user: { select: { email: true, fullName: true } },
        organization: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => ({
      id: row.id,
      clientId: row.clientId,
      clientName: row.clientName,
      organizationId: row.organizationId,
      organizationName: row.organization.name,
      userId: row.userId,
      userEmail: row.user.email,
      userFullName: row.user.fullName,
      scopes: row.scopes,
      lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      isMine: row.userId === viewerUserId,
    }));
  }

  async revokeConnection(
    organizationId: string,
    connectionId: string,
    actorUserId: string,
  ): Promise<{ revoked: true; id: string }> {
    const actor = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId, userId: actorUserId },
      },
      select: { role: true, removedAt: true },
    });
    if (!actor || actor.removedAt !== null) {
      throw new ForbiddenException('Not a member of this organization');
    }

    const token = await this.prisma.mcpAccessToken.findUnique({
      where: { id: connectionId },
    });
    if (!token || token.organizationId !== organizationId) {
      throw new BadRequestException('MCP connection not found');
    }

    const isAdminOrOwner = actor.role === 'OWNER' || actor.role === 'ADMIN';
    if (!isAdminOrOwner && token.userId !== actorUserId) {
      throw new ForbiddenException(
        'Only workspace owners/admins or the connection owner can revoke this AI client',
      );
    }

    await this.prisma.mcpAccessToken.update({
      where: { id: connectionId },
      data: { revokedAt: new Date() },
    });

    this.eventEmitter.emit('audit.log', {
      organizationId,
      actorId: actorUserId,
      action: 'mcp.disconnected',
      resourceType: 'MCP_CONNECTION',
      resourceId: connectionId,
      metadata: {
        via: 'mcp',
        clientName: token.clientName,
        targetUserId: token.userId,
      },
    });

    return { revoked: true, id: connectionId };
  }
}
