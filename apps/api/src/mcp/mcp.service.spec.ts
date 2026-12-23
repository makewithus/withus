import {
  BadRequestException,
  ForbiddenException,
  INestApplication,
  RequestMethod,
  UnauthorizedException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as express from 'express';
import request from 'supertest';
import { AuthorizationService } from '../authorization/authorization.service';
import { PermissionEvaluator } from '../authorization/evaluators/permission.evaluator';
import { OrganizationsService } from '../organizations/organizations.service';
import { SessionsService } from '../sessions/sessions.service';
import { SessionValidationService } from '../sessions/session-validation.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { ApprovalPolicyService } from '../approvals/approval-policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../authorization/guards/permissions.guard';
import { McpOAuthService } from './mcp-oauth.service';
import { McpToolsService } from './mcp-tools.service';
import { McpAuthGuard } from './mcp-auth.guard';
import { McpController } from './mcp.controller';
import { McpWellKnownController } from './mcp-wellknown.controller';

function sha256Hex(v: string): string {
  return crypto.createHash('sha256').update(v, 'utf8').digest('hex');
}

describe('WITHUS Remote MCP Integration (OAuth 2.1 + RBAC + Tools)', () => {
  const orgId = '11111111-1111-4111-8111-111111111111';
  const ownerId = '22222222-2222-4222-8222-222222222222';
  const memberId = '33333333-3333-4333-8333-333333333333';
  const rahulId = '44444444-4444-4444-8444-444444444444';
  const sudarshanId = '55555555-5555-4555-8555-555555555555';
  const gstVaultId = '66666666-6666-4666-8666-666666666666';
  const razorpayVaultId = '77777777-7777-4777-8777-777777777777';
  const rzpSessionId = '88888888-8888-4888-8888-888888888888';

  const clients = new Map<string, any>();
  const codes = new Map<string, any>();
  const tokens = new Map<string, any>();

  const users: Record<string, any> = {
    [ownerId]: {
      id: ownerId,
      email: 'owner@acme.com',
      fullName: 'Aarav Owner',
      isActive: true,
      deletedAt: null,
    },
    [memberId]: {
      id: memberId,
      email: 'member@acme.com',
      fullName: 'Maya Member',
      isActive: true,
      deletedAt: null,
    },
    [rahulId]: {
      id: rahulId,
      email: 'rahul@acme.com',
      fullName: 'Rahul Verma',
      isActive: true,
      deletedAt: null,
    },
    [sudarshanId]: {
      id: sudarshanId,
      email: 'sudarshan@acme.com',
      fullName: 'Sudarshan Nair',
      isActive: true,
      deletedAt: null,
    },
  };

  const memberships: Record<string, { role: string; removedAt: Date | null }> =
    {
      [ownerId]: { role: 'OWNER', removedAt: null },
      [memberId]: { role: 'MEMBER', removedAt: null },
      [rahulId]: { role: 'MEMBER', removedAt: null },
      [sudarshanId]: { role: 'MEMBER', removedAt: null },
    };

  let activeSessionsStore: any[] = [];
  let approvalRequestsStore: any[] = [];
  const emittedEvents: Array<{ name: string; payload: any }> = [];

  const mockPrisma: any = {
    organization: {
      findUnique: jest.fn(async ({ where }: any) =>
        where.id === orgId
          ? { id: orgId, name: 'Acme Corp', isActive: true, deletedAt: null }
          : null,
      ),
    },
    user: {
      findUnique: jest.fn(async ({ where }: any) => users[where.id] ?? null),
    },
    organizationMember: {
      findUnique: jest.fn(async ({ where }: any) => {
        const uid = where.organizationId_userId?.userId;
        const oid = where.organizationId_userId?.organizationId;
        if (oid !== orgId || !memberships[uid]) return null;
        return {
          id: `mem-${uid}`,
          organizationId: orgId,
          userId: uid,
          ...memberships[uid],
          user: users[uid],
          organization: {
            id: orgId,
            name: 'Acme Corp',
            slug: 'acme-corp',
            isActive: true,
            deletedAt: null,
          },
        };
      }),
      findMany: jest.fn(async ({ where }: any) => {
        if (where.organizationId && where.organizationId !== orgId) return [];
        if (where.userId) {
          const m = memberships[where.userId];
          if (!m || m.removedAt) return [];
          return [
            {
              userId: where.userId,
              organizationId: orgId,
              role: m.role,
              removedAt: m.removedAt,
              organization: { id: orgId, name: 'Acme Corp', slug: 'acme-corp' },
            },
          ];
        }
        return Object.entries(memberships)
          .filter(([, m]) => !m.removedAt)
          .map(([uid, m]) => ({
            userId: uid,
            organizationId: orgId,
            role: m.role,
            removedAt: null,
            user: users[uid],
          }));
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        const targetEmail = where?.user?.email;
        const found = Object.values(users).find((u) => u.email === targetEmail);
        if (!found) return null;
        const m = memberships[found.id];
        if (!m || m.removedAt) return null;
        return { ...m, userId: found.id, user: found };
      }),
    },
    vault: {
      findMany: jest.fn(async () => [
        {
          id: gstVaultId,
          name: 'Client GST Filing Portal',
          description: 'Monthly GST compliance access',
          platformId: 'GST',
          createdBy: ownerId,
        },
        {
          id: razorpayVaultId,
          name: 'Razorpay Production Payments',
          description: 'Settlements and checkout operations',
          platformId: 'RAZORPAY',
          createdBy: ownerId,
        },
      ]),
    },
    delegatedSession: {
      findMany: jest.fn(async ({ where }: any) =>
        activeSessionsStore.filter((s) => {
          if (where.grantorId && s.grantorId !== where.grantorId) return false;
          if (where.OR) {
            const matchOr = where.OR.some(
              (cond: any) =>
                (cond.granteeId && s.granteeId === cond.granteeId) ||
                (cond.grantorId && s.grantorId === cond.grantorId),
            );
            if (!matchOr) return false;
          }
          if (where.id && s.id !== where.id) return false;
          return true;
        }),
      ),
    },
    mcpOAuthClient: {
      create: jest.fn(async ({ data }: any) => {
        clients.set(data.clientId, { ...data, createdAt: new Date() });
        return data;
      }),
      findUnique: jest.fn(
        async ({ where }: any) => clients.get(where.clientId) ?? null,
      ),
    },
    mcpAuthorizationCode: {
      create: jest.fn(async ({ data }: any) => {
        const rec = {
          ...data,
          id: `code-id-${codes.size + 1}`,
          consumedAt: null,
        };
        codes.set(data.codeHash, rec);
        return rec;
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        const rec = codes.get(where.codeHash);
        if (!rec) return null;
        return { ...rec, client: clients.get(rec.clientId) };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        for (const rec of codes.values()) {
          if (rec.id === where.id && rec.consumedAt === null) {
            rec.consumedAt = data.consumedAt;
            return { count: 1 };
          }
        }
        return { count: 0 };
      }),
    },
    mcpAccessToken: {
      create: jest.fn(async ({ data }: any) => {
        const rec = {
          ...data,
          id: `tok-${tokens.size + 1}`,
          revokedAt: null,
          lastUsedAt: null,
          createdAt: new Date(),
        };
        tokens.set(rec.id, rec);
        return rec;
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        for (const rec of tokens.values()) {
          if (
            (where.tokenHash && rec.tokenHash === where.tokenHash) ||
            (where.refreshTokenHash &&
              rec.refreshTokenHash === where.refreshTokenHash) ||
            (where.id && rec.id === where.id)
          ) {
            return {
              ...rec,
              client: clients.get(rec.clientId),
              user: users[rec.userId],
              organization: {
                id: orgId,
                name: 'Acme Corp',
                isActive: true,
                deletedAt: null,
              },
            };
          }
        }
        return null;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        [...tokens.values()]
          .filter(
            (t) =>
              t.organizationId === where.organizationId &&
              t.revokedAt === null &&
              (!where.userId || t.userId === where.userId),
          )
          .map((t) => ({
            ...t,
            user: users[t.userId],
            organization: { name: 'Acme Corp' },
          })),
      ),
      update: jest.fn(async ({ where, data }: any) => {
        const rec = tokens.get(where.id);
        if (rec) Object.assign(rec, data);
        return rec;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const rec = tokens.get(where.id);
        if (rec && rec.revokedAt === null) {
          Object.assign(rec, data);
          return { count: 1 };
        }
        return { count: 0 };
      }),
    },
  };
  mockPrisma.$transaction = jest.fn(async (cb: any) => cb(mockPrisma));

  const evaluator = new PermissionEvaluator();
  const mockAuthz = {
    checkPermissions: jest.fn(async (ctx: any, perms: any[]) => {
      const m = memberships[ctx.userId];
      if (!m || m.removedAt || ctx.organizationId !== orgId) {
        throw new ForbiddenException('Not a member');
      }
      if (!evaluator.evaluate(m.role, perms)) {
        throw new ForbiddenException(
          'You do not have the required permissions to perform this action',
        );
      }
      return true;
    }),
  } as unknown as AuthorizationService;

  const mockOrgsService = {
    invite: jest.fn(async () => ({
      rawToken: 'SECRET_INVITE_TOKEN_NEVER_LEAK_TO_AI',
    })),
  } as unknown as OrganizationsService;

  const mockSessionsService = {
    createSession: jest.fn(async (_o: string, grantorId: string, dto: any) => ({
      id: '99999999-9999-4999-8999-999999999999',
      organizationId: orgId,
      grantorId,
      granteeId: dto.granteeId,
      scope: dto.scope,
      resourceId: dto.resourceId,
      permission: dto.permission,
      status: 'ACTIVE',
      expiresAt: dto.expiresAt,
    })),
    enrichSessionsWithResourceNames: jest.fn(
      async (sessions: any[]) => sessions,
    ),
    revokeSession: jest.fn(async (_o: string, sessionId: string) => ({
      id: sessionId,
      status: 'REVOKED',
    })),
  } as unknown as SessionsService;

  const mockApprovalsService = {
    createApprovalRequest: jest.fn(
      async (_o: string, requesterId: string, type: any, payload: any) => {
        const req = {
          id: `apr-${approvalRequestsStore.length + 1}`,
          organizationId: orgId,
          requesterId,
          type,
          requestPayload: payload,
          status: 'PENDING',
          createdAt: new Date(),
        };
        approvalRequestsStore.push(req);
        return req;
      },
    ),
    getPendingApprovals: jest.fn(async () => approvalRequestsStore),
  } as unknown as ApprovalsService;

  const mockApprovalPolicy = {
    requiresApproval: jest.fn(async (_o: string, requesterId: string) => {
      return memberships[requesterId]?.role === 'MEMBER';
    }),
  } as unknown as ApprovalPolicyService;

  const mockEvents = {
    emit: jest.fn((name: string, payload: any) => {
      emittedEvents.push({ name, payload });
    }),
  } as unknown as EventEmitter2;

  const mockConfig = {
    get: jest.fn((key: string) => {
      if (key === 'APP_URL') return 'https://withus.makewithus.in';
      if (key === 'NODE_ENV') return 'production';
      return undefined;
    }),
  } as unknown as ConfigService;

  let oauthService: McpOAuthService;
  let toolsService: McpToolsService;
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [McpWellKnownController, McpController],
      providers: [
        McpOAuthService,
        McpToolsService,
        McpAuthGuard,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: AuthorizationService, useValue: mockAuthz },
        { provide: OrganizationsService, useValue: mockOrgsService },
        { provide: SessionsService, useValue: mockSessionsService },
        { provide: ApprovalsService, useValue: mockApprovalsService },
        { provide: ApprovalPolicyService, useValue: mockApprovalPolicy },
        { provide: EventEmitter2, useValue: mockEvents },
        { provide: ConfigService, useValue: mockConfig },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .compile();

    oauthService = moduleRef.get(McpOAuthService);
    toolsService = moduleRef.get(McpToolsService);

    app = moduleRef.createNestApplication();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.setGlobalPrefix('api/v1', {
      exclude: [
        {
          path: '.well-known/oauth-protected-resource',
          method: RequestMethod.GET,
        },
        {
          path: '.well-known/oauth-protected-resource/api/v1/mcp',
          method: RequestMethod.GET,
        },
        {
          path: '.well-known/oauth-authorization-server',
          method: RequestMethod.GET,
        },
        {
          path: '.well-known/oauth-authorization-server/api/v1',
          method: RequestMethod.GET,
        },
      ],
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    clients.clear();
    codes.clear();
    tokens.clear();
    emittedEvents.length = 0;
    memberships[memberId] = { role: 'MEMBER', removedAt: null };
    activeSessionsStore = [
      {
        id: rzpSessionId,
        organizationId: orgId,
        grantorId: ownerId,
        granteeId: sudarshanId,
        scope: 'VAULT',
        resourceId: razorpayVaultId,
        resourceName: 'Razorpay Production Payments',
        platformId: 'RAZORPAY',
        permission: 'EXTENSION',
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 2 * 3600 * 1000),
        grantor: { email: 'owner@acme.com', fullName: 'Aarav Owner' },
        grantee: { email: 'sudarshan@acme.com', fullName: 'Sudarshan Nair' },
      },
      {
        id: '99999999-aaaa-4999-8999-999999999991',
        organizationId: orgId,
        grantorId: ownerId,
        granteeId: rahulId,
        scope: 'VAULT',
        resourceId: gstVaultId,
        resourceName: 'Client GST Filing Portal',
        platformId: 'GST',
        permission: 'EXTENSION',
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 3600 * 1000),
        grantor: { email: 'owner@acme.com', fullName: 'Aarav Owner' },
        grantee: { email: 'rahul@acme.com', fullName: 'Rahul Verma' },
      },
    ];
    approvalRequestsStore = [];
    jest.clearAllMocks();
  });

  it('rejects insecure DCR redirect_uris and completes full OAuth 2.1 PKCE + Refresh rotation', async () => {
    await expect(
      oauthService.registerClient({
        client_name: 'Bad Client',
        redirect_uris: ['http://evil.example.com/callback'],
      }),
    ).rejects.toThrow(BadRequestException);

    const registered = await oauthService.registerClient({
      client_name: 'Claude Desktop',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    });
    expect(registered.client_id).toMatch(/^wmcp_client_/);

    const verifier = 'withus-pkce-verifier-minimum-length-43-characters-ok';
    const challenge = crypto
      .createHash('sha256')
      .update(verifier, 'utf8')
      .digest('base64url');

    const { redirectUrl } = await oauthService.approveAuthorization(ownerId, {
      clientId: registered.client_id,
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      organizationId: orgId,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      state: 'xyz-state',
      scope: 'mcp:tools',
    });

    const parsed = new URL(redirectUrl);
    const code = parsed.searchParams.get('code')!;
    expect(parsed.searchParams.get('state')).toBe('xyz-state');

    // Wrong PKCE verifier fails
    await expect(
      oauthService.exchangeToken({
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_verifier:
          'wrong-verifier-that-is-also-at-least-43-characters-long',
      }),
    ).rejects.toThrow(UnauthorizedException);

    // Valid exchange succeeds and marks code consumed
    const tok = await oauthService.exchangeToken({
      grant_type: 'authorization_code',
      code,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_verifier: verifier,
    });
    expect(tok.access_token).toMatch(/^wmcp_at_/);
    expect(tok.refresh_token).toMatch(/^wmcp_rt_/);

    // Replay of single-use code is rejected
    await expect(
      oauthService.exchangeToken({
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_verifier: verifier,
      }),
    ).rejects.toThrow(UnauthorizedException);

    // Token validates cleanly -> then rotates -> old refresh token cannot be replayed
    const authCtx = await oauthService.validateAccessToken(tok.access_token);
    expect(authCtx.role).toBe('OWNER');

    const rotated = await oauthService.exchangeToken({
      grant_type: 'refresh_token',
      refresh_token: tok.refresh_token,
    });
    expect(rotated.access_token).not.toBe(tok.access_token);

    await expect(
      oauthService.exchangeToken({
        grant_type: 'refresh_token',
        refresh_token: tok.refresh_token,
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('revokes MCP token access immediately if a workspace member is offboarded', async () => {
    const registered = await oauthService.registerClient({
      client_name: 'ChatGPT',
      redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
    });
    const verifier = 'withus-pkce-verifier-for-offboard-check-0123456789';
    const challenge = crypto
      .createHash('sha256')
      .update(verifier)
      .digest('base64url');
    const { redirectUrl } = await oauthService.approveAuthorization(memberId, {
      clientId: registered.client_id,
      redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      organizationId: orgId,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
    });
    const code = new URL(redirectUrl).searchParams.get('code')!;
    const tok = await oauthService.exchangeToken({
      grant_type: 'authorization_code',
      code,
      redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      code_verifier: verifier,
    });

    memberships[memberId] = { role: 'MEMBER', removedAt: new Date() };
    await expect(
      oauthService.validateAccessToken(tok.access_token),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('enforces RBAC, zero secret exposure, and approval policies across all 4 MVP tools', async () => {
    const ownerCtx = {
      tokenId: 't1',
      userId: ownerId,
      userEmail: 'owner@acme.com',
      userFullName: 'Aarav Owner',
      organizationId: orgId,
      organizationName: 'Acme Corp',
      role: 'OWNER',
      clientId: 'c1',
      clientName: 'Claude',
      scopes: ['mcp:tools'],
    };
    const memberCtx = {
      ...ownerCtx,
      userId: memberId,
      userEmail: 'member@acme.com',
      userFullName: 'Maya Member',
      role: 'MEMBER',
    };

    // 1. Invite member: OWNER succeeds (without exposing invite rawToken); MEMBER blocked
    const inviteRes = await toolsService.inviteMember(ownerCtx, {
      email: 'newcomer@acme.com',
    });
    expect(inviteRes.status).toBe('INVITED');
    expect(JSON.stringify(inviteRes)).not.toContain('SECRET_INVITE_TOKEN');
    await expect(
      toolsService.inviteMember(memberCtx, { email: 'newcomer2@acme.com' }),
    ).rejects.toThrow(ForbiddenException);

    // 2. Grant access: OWNER resolves "Rahul" + "GST portal" -> creates active EXTENSION session
    const ownerGrant = await toolsService.grantAccess(ownerCtx, {
      grantee: 'Rahul',
      vault: 'GST portal',
      durationHours: 2,
    });
    expect(ownerGrant.status).toBe('ACTIVE');
    expect((ownerGrant as any).permission).toBe('EXTENSION');

    // Member granting access enters PENDING_APPROVAL rather than bypassing Owner review
    const memberGrant = await toolsService.grantAccess(memberCtx, {
      grantee: 'Rahul',
      platform: 'RAZORPAY',
      durationHours: 2,
    });
    expect(memberGrant.status).toBe('PENDING_APPROVAL');

    // 3. View permissions: OWNER sees all active sessions (metadata only); MEMBER sees zero other users' sessions
    const ownerView = await toolsService.viewPermissions(ownerCtx, {
      platform: 'RAZORPAY',
    });
    expect(ownerView.activeSessions).toHaveLength(1);
    expect(
      JSON.stringify({
        activeSessions: ownerView.activeSessions,
        pendingApprovals: ownerView.pendingApprovals,
        vaults: ownerView.vaults,
      }),
    ).not.toMatch(/password|ciphertext|encryptedDek/i);

    const memberView = await toolsService.viewPermissions(memberCtx, {
      platform: 'RAZORPAY',
    });
    expect(memberView.activeSessions).toHaveLength(0);

    // 4. Revoke access: OWNER revokes Sudarshan immediately; MEMBER cannot revoke Sudarshan's session
    const memberRevoke = await toolsService.revokeAccess(memberCtx, {
      grantee: 'Sudarshan',
    });
    expect(memberRevoke.revokedCount).toBe(0);

    const ownerRevoke = await toolsService.revokeAccess(ownerCtx, {
      grantee: 'Sudarshan',
    });
    expect(ownerRevoke.status).toBe('REVOKED');
    expect(ownerRevoke.revokedCount).toBe(1);
    expect(mockSessionsService.revokeSession).toHaveBeenCalledWith(
      orgId,
      rzpSessionId,
      ownerId,
    );
  });

  it('serves OAuth discovery well-known JSON and executes real MCP Streamable HTTP JSON-RPC round-trip', async () => {
    // Discovery metadata
    const prmRes = await request(app.getHttpServer())
      .get('/.well-known/oauth-protected-resource')
      .expect(200);
    expect(prmRes.body.resource).toBe(
      'https://withus.makewithus.in/api/v1/mcp',
    );
    expect(prmRes.body.authorization_servers).toEqual([
      'https://withus.makewithus.in',
    ]);

    const asRes = await request(app.getHttpServer())
      .get('/.well-known/oauth-authorization-server')
      .expect(200);
    expect(asRes.body.code_challenge_methods_supported).toContain('S256');
    expect(asRes.body.registration_endpoint).toBe(
      'https://withus.makewithus.in/api/v1/mcp/oauth/register',
    );

    // Unauthenticated POST /mcp returns 401 + RFC 9728 WWW-Authenticate header
    const unauth = await request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'initialize' })
      .expect(401);
    expect(unauth.headers['www-authenticate']).toContain('resource_metadata=');

    // Full HTTP OAuth DCR + Authorize + PKCE Token Exchange + tools/list + tools/call
    const dcr = await request(app.getHttpServer())
      .post('/api/v1/mcp/oauth/register')
      .send({
        client_name: 'ChatGPT Integration Test',
        redirect_uris: [
          'https://chatgpt.com/connector_platform_oauth_redirect',
        ],
      })
      .expect(201);

    const verifier = 'super-secure-pkce-verifier-value-at-least-43-chars';
    const challenge = crypto
      .createHash('sha256')
      .update(verifier)
      .digest('base64url');

    const { redirectUrl } = await oauthService.approveAuthorization(ownerId, {
      clientId: dcr.body.client_id,
      redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      organizationId: orgId,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'mcp:tools',
    });
    const code = new URL(redirectUrl).searchParams.get('code')!;

    const tokenRes = await request(app.getHttpServer())
      .post('/api/v1/mcp/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: dcr.body.client_id,
        code,
        redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
        code_verifier: verifier,
      })
      .expect(200);

    const accessToken = tokenRes.body.access_token;
    expect(accessToken).toMatch(/^wmcp_at_/);

    // 1. tools/list over Streamable HTTP
    const listRes = await request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .send({ jsonrpc: '2.0', id: 10, method: 'tools/list', params: {} })
      .expect(200);

    const toolNames = (listRes.body.result?.tools ?? []).map(
      (t: any) => t.name,
    );
    expect(toolNames).toEqual(
      expect.arrayContaining([
        'invite_member',
        'grant_access',
        'revoke_access',
        'view_permissions',
      ]),
    );
    expect(toolNames).toHaveLength(4);

    // 2. tools/call view_permissions over Streamable HTTP
    const callRes = await request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .send({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'view_permissions',
          arguments: { platform: 'RAZORPAY' },
        },
      })
      .expect(200);

    const parsedText = JSON.parse(callRes.body.result.content[0].text);
    expect(parsedText.activeSessions).toHaveLength(1);
    expect(parsedText.activeSessions[0].granteeEmail).toBe(
      'sudarshan@acme.com',
    );
  });

  it('enforces OAuth scope narrowing and converts Zod validation failures into 400 BadRequest', async () => {
    const readOnlyCtx = {
      tokenId: 't-ro',
      userId: ownerId,
      userEmail: 'owner@acme.com',
      userFullName: 'Aarav Owner',
      organizationId: orgId,
      organizationName: 'Acme Corp',
      role: 'OWNER',
      clientId: 'c-ro',
      clientName: 'Read Only Assistant',
      scopes: ['permissions:read'],
    };

    const viewOk = await toolsService.viewPermissions(readOnlyCtx, {});
    expect(viewOk.vaults).toHaveLength(2);

    await expect(
      toolsService.grantAccess(readOnlyCtx, {
        grantee: 'Rahul',
        vault: 'GST portal',
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      toolsService.revokeAccess(readOnlyCtx, { grantee: 'Sudarshan' }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      toolsService.inviteMember(readOnlyCtx, { email: 'x@acme.com' }),
    ).rejects.toThrow(ForbiddenException);

    const fullCtx = { ...readOnlyCtx, scopes: ['mcp:tools'] };
    await expect(
      toolsService.inviteMember(fullCtx, { email: 'not-an-email' }),
    ).rejects.toThrow(BadRequestException);

    await expect(toolsService.revokeAccess(fullCtx, {})).rejects.toThrow(
      BadRequestException,
    );
  });

  it('supports secret selection, maxReveals limits, REVEAL permission, and restricted module capabilities', async () => {
    const ownerCtx = {
      tokenId: 't-cap',
      userId: ownerId,
      userEmail: 'owner@acme.com',
      userFullName: 'Aarav Owner',
      organizationId: orgId,
      organizationName: 'Acme Corp',
      role: 'OWNER',
      clientId: 'c1',
      clientName: 'ChatGPT',
      scopes: ['mcp:tools'],
    };

    const gstPrimarySecretId = 'aaaa1111-1111-4111-8111-111111111111';
    const gstSecondarySecretId = 'aaaa2222-2222-4222-8222-222222222222';
    mockPrisma.secret = {
      findMany: jest.fn(async ({ where }: any) => {
        const ids: string[] = where?.vaultId?.in ?? [];
        const rows = [
          {
            id: gstPrimarySecretId,
            vaultId: gstVaultId,
            name: 'GST Portal Login',
            description: 'Main GSTIN credential',
            type: 'PASSWORD',
          },
          {
            id: gstSecondarySecretId,
            vaultId: gstVaultId,
            name: 'GST Return Filing OTP Key',
            description: 'EVC key',
            type: 'API_KEY',
          },
        ];
        return rows.filter((r) => ids.includes(r.vaultId));
      }),
    };

    try {
      // 1. view_permissions exposes vault secret metadata & availableModules (zero passwords/crypto fields)
      const view = await toolsService.viewPermissions(ownerCtx, {
        platform: 'GST',
      });
      expect(view.vaults).toHaveLength(1);
      expect((view.vaults[0] as any).secrets).toHaveLength(2);
      expect((view.vaults[0] as any).availableModules.length).toBeGreaterThan(
        0,
      );
      expect((view as any).members.length).toBeGreaterThanOrEqual(3);

      // 2. Ambiguous multi-secret vault asks for secret clarification
      const clarifySecret = await toolsService.grantAccess(ownerCtx, {
        grantee: 'Rahul',
        vault: 'GST',
      });
      expect(clarifySecret.status).toBe('NEEDS_CLARIFICATION');
      expect((clarifySecret as any).reason).toBe('MULTIPLE_SECRETS_IN_VAULT');
      expect((clarifySecret as any).availableSecrets).toHaveLength(2);

      // 3. RESTRICTED without modules asks to pick valid platform modules
      const clarifyCaps = await toolsService.grantAccess(ownerCtx, {
        grantee: 'Rahul',
        vault: 'GST',
        secret: 'GST Portal Login',
        accessMode: 'RESTRICTED',
      });
      expect(clarifyCaps.status).toBe('NEEDS_CLARIFICATION');
      expect((clarifyCaps as any).reason).toBe(
        'CAPABILITIES_REQUIRED_FOR_RESTRICTED_MODE',
      );

      // 4. Full option grant: specific secret + maxReveals + REVEAL + restricted module labels/keys
      const granted = await toolsService.grantAccess(ownerCtx, {
        grantee: 'Rahul',
        vault: 'GST',
        secret: 'GST Portal Login',
        durationHours: 4,
        maxReveals: 5,
        permission: 'REVEAL',
        accessMode: 'RESTRICTED',
        capabilities: ['Returns', 'gst.ledgers'],
        reason: 'Monthly GSTR-3B filing',
      });
      expect(granted.status).toBe('ACTIVE');
      expect((granted as any).scope).toBe('SECRET');
      expect((granted as any).secret.id).toBe(gstPrimarySecretId);
      expect((granted as any).maxReveals).toBe(5);
      expect((granted as any).accessMode).toBe('RESTRICTED');
      expect((granted as any).capabilities).toEqual([
        'gst.returns',
        'gst.ledgers',
      ]);
      expect(mockSessionsService.createSession).toHaveBeenLastCalledWith(
        orgId,
        ownerId,
        expect.objectContaining({
          scope: 'SECRET',
          resourceId: gstPrimarySecretId,
          permission: 'REVEAL',
          maxReveals: 5,
          capabilities: ['gst.returns', 'gst.ledgers'],
          integrationProvider: 'GST',
          justification: 'Monthly GSTR-3B filing',
        }),
      );
    } finally {
      delete mockPrisma.secret;
    }
  });

  it('creates real ACTIVE & approval-resolved SECRET sessions via real SessionsService & enforces EXTENSION/maxReveals limits', async () => {
    const emptyVaultId = '88888888-8888-4888-8888-888888888888';
    const vercelVaultId = '99999999-9999-4999-8999-999999999999';
    const vercelSecretId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    const storeVaults = [
      {
        id: emptyVaultId,
        organizationId: orgId,
        name: 'Empty Vault',
        description: null,
        platformId: 'STRIPE',
        createdBy: ownerId,
        deletedAt: null,
      },
      {
        id: vercelVaultId,
        organizationId: orgId,
        name: 'Vercel',
        description: 'Production Vercel team',
        platformId: 'VERCEL',
        createdBy: ownerId,
        deletedAt: null,
      },
    ];
    const storeSecrets = [
      {
        id: vercelSecretId,
        vaultId: vercelVaultId,
        name: 'Vercel',
        description: 'Main Vercel account',
        type: 'PASSWORD',
        status: 'ACTIVE',
        deletedAt: null,
        vault: storeVaults[1],
      },
    ];
    const storeSessions: any[] = [];
    const storeApprovals: any[] = [];

    const realPrisma: any = {
      organizationMember: {
        findMany: jest.fn(async ({ where }: any) =>
          mockPrisma.organizationMember.findMany({ where }),
        ),
        findUnique: jest.fn(async ({ where }: any) => {
          const uid = where?.organizationId_userId?.userId;
          const m = (
            await mockPrisma.organizationMember.findMany({
              where: { organizationId: orgId },
            })
          ).find((row: any) => row.userId === uid);
          return m ? { ...m, removedAt: null } : null;
        }),
      },
      vault: {
        findMany: jest.fn(async ({ where }: any) => {
          const ids: string[] | undefined = where?.id?.in;
          return ids
            ? storeVaults.filter((v) => ids.includes(v.id))
            : storeVaults;
        }),
        findUnique: jest.fn(
          async ({ where }: any) =>
            storeVaults.find((v) => v.id === where.id) ?? null,
        ),
      },
      secret: {
        findMany: jest.fn(async ({ where }: any) => {
          const ids: string[] | undefined = where?.vaultId?.in;
          return ids
            ? storeSecrets.filter((s) => ids.includes(s.vaultId))
            : storeSecrets;
        }),
        findUnique: jest.fn(
          async ({ where }: any) =>
            storeSecrets.find((s) => s.id === where.id) ?? null,
        ),
      },
      delegatedSession: {
        create: jest.fn(async ({ data }: any) => {
          const created = {
            id: `11111111-1111-4111-8111-00000000000${storeSessions.length + 1}`,
            revealCount: 0,
            createdAt: new Date(),
            ...data,
          };
          storeSessions.push(created);
          return created;
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          const found = storeSessions.find((s) => s.id === where.id);
          return found ? { ...found } : null;
        }),
        findUniqueOrThrow: jest.fn(async ({ where }: any) => {
          const found = storeSessions.find((s) => s.id === where.id);
          if (!found) throw new Error('Session not found');
          return { ...found };
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const found = storeSessions.find(
            (s) =>
              s.id === where.id &&
              (where.revealCount === undefined ||
                s.revealCount === where.revealCount),
          );
          if (!found) return { count: 0 };
          if (data?.revealCount?.increment) {
            found.revealCount += data.revealCount.increment;
          }
          return { count: 1 };
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const found = storeSessions.find((s) => s.id === where.id);
          if (found) Object.assign(found, data);
          return found;
        }),
      },
      approvalRequest: {
        create: jest.fn(async ({ data }: any) => {
          const created = {
            id: `22222222-2222-4222-8222-00000000000${storeApprovals.length + 1}`,
            // Simulate Postgres JSON round-trip (expiresAt becomes an ISO string)
            requestPayload: JSON.parse(JSON.stringify(data.requestPayload)),
            organizationId: data.organizationId,
            requesterId: data.requesterId,
            type: data.type,
            status: data.status,
            createdAt: new Date(),
          };
          storeApprovals.push(created);
          return created;
        }),
        findUnique: jest.fn(
          async ({ where }: any) =>
            storeApprovals.find((a) => a.id === where.id) ?? null,
        ),
        update: jest.fn(async ({ where, data }: any) => {
          const found = storeApprovals.find((a) => a.id === where.id);
          if (found) Object.assign(found, data);
          return found;
        }),
      },
    };
    realPrisma.$transaction = jest.fn((fn: any) => fn(realPrisma));

    const eventEmitter = { emit: jest.fn() } as any;
    const mockSecretsLifecycle = {
      revealSecret: jest.fn().mockResolvedValue('vercel-user\nvercel-pass'),
    } as any;
    const realSessions = new SessionsService(
      realPrisma,
      eventEmitter,
      new SessionValidationService(),
      mockSecretsLifecycle,
      undefined,
      undefined as any,
    );
    const realApprovals = new ApprovalsService(
      realPrisma,
      eventEmitter,
      realSessions,
    );
    const realPolicy = new ApprovalPolicyService(realPrisma);
    const realAuth = {
      checkPermissions: jest.fn().mockResolvedValue(undefined),
    } as any;
    const realOrgs = {} as any;
    const realMcpTools = new McpToolsService(
      realPrisma,
      realAuth,
      realOrgs,
      realSessions,
      realApprovals,
      realPolicy,
      eventEmitter,
    );

    const ownerCtx = {
      tokenId: 'tok-real-owner',
      userId: ownerId,
      userEmail: 'owner@acme.com',
      userFullName: 'Owen Owner',
      organizationId: orgId,
      organizationName: 'Acme Corp',
      role: 'OWNER',
      clientId: 'cli-real',
      clientName: 'Claude',
      scopes: ['mcp:tools'],
    };
    const memberCtx = {
      ...ownerCtx,
      userId: memberId,
      userEmail: 'member@acme.com',
      userFullName: 'Maya Member',
      role: 'MEMBER',
    };

    // 1. Empty vault cannot create an unusable VAULT-scoped session
    const emptyRes = await realMcpTools.grantAccess(ownerCtx, {
      grantee: 'Rahul',
      vault: 'Empty Vault',
    });
    expect(emptyRes.status).toBe('NEEDS_CLARIFICATION');
    expect((emptyRes as any).reason).toBe('NO_SECRETS_IN_VAULT');
    expect(storeSessions).toHaveLength(0);

    // 2. Owner grant creates real SECRET session & honors EXTENSION / maxReveals=2 / capabilities
    const ownerGrant = await realMcpTools.grantAccess(ownerCtx, {
      grantee: 'Rahul',
      platform: 'VERCEL',
      permission: 'EXTENSION',
      maxReveals: 2,
      accessMode: 'RESTRICTED',
      capabilities: ['Storage', 'Domains'],
      durationHours: 2,
      reason: 'Deploy release',
    });
    expect(ownerGrant.status).toBe('ACTIVE');
    expect((ownerGrant as any).scope).toBe('SECRET');
    expect(storeSessions).toHaveLength(1);
    const liveSession = storeSessions[0];
    expect(liveSession.scope).toBe('SECRET');
    expect(liveSession.resourceId).toBe(vercelSecretId);
    expect(liveSession.permission).toBe('EXTENSION');
    expect(liveSession.maxReveals).toBe(2);
    expect(liveSession.capabilities).toEqual([
      'vercel.storage',
      'vercel.domains',
    ]);

    // Portal reveal is blocked on EXTENSION session; extension /launch works up to maxReveals=2
    await expect(
      realSessions.revealSecretViaSession(
        orgId,
        liveSession.id,
        rahulId,
        'Portal attempt',
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      realSessions.launchSessionForExtension(
        orgId,
        liveSession.id,
        rahulId,
        'Autofill #1',
      ),
    ).resolves.toBe('vercel-user\nvercel-pass');
    await expect(
      realSessions.launchSessionForExtension(
        orgId,
        liveSession.id,
        rahulId,
        'Autofill #2',
      ),
    ).resolves.toBe('vercel-user\nvercel-pass');
    expect(liveSession.status).toBe('EXPIRED');

    await expect(
      realSessions.launchSessionForExtension(
        orgId,
        liveSession.id,
        rahulId,
        'Autofill #3',
      ),
    ).rejects.toThrow(UnauthorizedException);

    // 3. Member grant -> JSON-serialized ApprovalRequest -> Owner approve -> real SECRET session created
    const memberGrant = await realMcpTools.grantAccess(memberCtx, {
      grantee: 'Rahul',
      platform: 'VERCEL',
      permission: 'REVEAL',
      maxReveals: 3,
      durationHours: 2,
    });
    expect(memberGrant.status).toBe('PENDING_APPROVAL');
    const approvalId = (memberGrant as any).approvalId;
    expect(typeof storeApprovals[0].requestPayload.expiresAt).toBe('string');

    await realApprovals.resolveApprovalRequest(
      orgId,
      approvalId,
      ownerId,
      'APPROVED',
      'Approved in test',
    );
    expect(storeSessions).toHaveLength(2);
    expect(storeSessions[1].scope).toBe('SECRET');
    expect(storeSessions[1].resourceId).toBe(vercelSecretId);
    expect(storeSessions[1].permission).toBe('REVEAL');
    expect(storeSessions[1].maxReveals).toBe(3);

    // 4. Stale approval whose ISO expiresAt already elapsed is rejected rather than bypassing <= check
    storeApprovals.push({
      id: '33333333-3333-4333-8333-000000000001',
      organizationId: orgId,
      requesterId: memberId,
      type: 'DELEGATED_SESSION',
      status: 'PENDING',
      requestPayload: {
        granteeId: rahulId,
        scope: 'SECRET',
        resourceId: vercelSecretId,
        permission: 'EXTENSION',
        expiresAt: '2020-01-01T00:00:00.000Z',
        maxReveals: 5,
      },
    });
    await expect(
      realApprovals.resolveApprovalRequest(
        orgId,
        '33333333-3333-4333-8333-000000000001',
        ownerId,
        'APPROVED',
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
