import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  ApprovalType,
  Permission,
  SessionPermission,
  SessionScope,
} from '@repo/types';
import { z } from 'zod';
export interface McpServerInstance {
  registerTool: (
    name: string,
    config: {
      title?: string;
      description?: string;
      inputSchema?: Record<string, unknown> | z.ZodTypeAny;
    },
    cb: (args: Record<string, unknown>) => Promise<unknown>,
  ) => void;
  connect: (transport: unknown) => Promise<void>;
  close: () => Promise<void>;
}

// Lazy-typed CJS import avoids TS5.9 ExpandRecursively hang on sdk 1.32 zod/v4 .d.ts
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js') as {
  McpServer: new (
    info: { name: string; version: string },
    options?: { capabilities?: Record<string, unknown>; instructions?: string },
  ) => McpServerInstance;
};
import { PrismaService } from '../prisma/prisma.service';
import { AuthorizationService } from '../authorization/authorization.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { SessionsService } from '../sessions/sessions.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { ApprovalPolicyService } from '../approvals/approval-policy.service';
import { EntitlementService } from '../billing/subscription/entitlement.service';
import { WITHUS_VAULT_PLATFORMS } from '../billing/subscription/platform-catalog';
import type { McpAuthContext } from './mcp-oauth.service';

const InviteMemberArgsSchema = z.object({
  email: z.string().email('Provide a valid teammate email address'),
});

const GrantAccessArgsSchema = z.object({
  grantee: z
    .string()
    .min(1)
    .optional()
    .describe('Teammate full name or email (e.g. "Rahul" or "rahul@acme.com")'),
  granteeEmail: z
    .string()
    .email()
    .optional()
    .describe('Exact teammate email if known'),
  vault: z
    .string()
    .min(1)
    .optional()
    .describe('Vault name or platform keyword (e.g. "GST portal", "Razorpay")'),
  vaultId: z.string().uuid().optional().describe('Exact vault UUID if known'),
  platform: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Platform identifier such as GITHUB, VERCEL, GODADDY, GST, MCA, UDYAM, INCOMETAX, RAZORPAY, STRIPE, SHOPIFY, LINKEDIN, GMAIL',
    ),
  durationHours: z
    .number()
    .min(0.1)
    .max(720)
    .optional()
    .describe('Duration in hours (defaults to 2 hours)'),
  durationMinutes: z
    .number()
    .int()
    .min(5)
    .max(43200)
    .optional()
    .describe('Duration in minutes (overrides durationHours if supplied)'),
  permission: z
    .enum(['EXTENSION', 'REVEAL'])
    .optional()
    .default('EXTENSION')
    .describe(
      'EXTENSION keeps passwords hidden via browser extension autofill (recommended default). REVEAL allows portal password reveal.',
    ),
  reason: z.string().max(400).optional(),
});

const RevokeAccessArgsSchema = z.object({
  sessionId: z
    .string()
    .uuid()
    .optional()
    .describe('Exact delegated session ID to revoke'),
  grantee: z
    .string()
    .min(1)
    .optional()
    .describe('Teammate name or email whose access should be revoked'),
  granteeEmail: z.string().email().optional(),
  platform: z
    .string()
    .min(1)
    .optional()
    .describe('Optional platform filter (e.g. GITHUB, GST, RAZORPAY)'),
  vault: z.string().min(1).optional().describe('Optional vault name filter'),
  revokeAllMatching: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Set true only after confirming when multiple active sessions match.',
    ),
  reason: z.string().max(400).optional(),
});

const ViewPermissionsArgsSchema = z.object({
  platform: z
    .string()
    .min(1)
    .optional()
    .describe('Filter by platform (e.g. RAZORPAY, GST, GITHUB)'),
  vault: z.string().min(1).optional().describe('Filter by vault name'),
  member: z
    .string()
    .min(1)
    .optional()
    .describe('Filter by teammate name or email'),
  includePendingApprovals: z.boolean().optional().default(true),
  includeVaults: z.boolean().optional().default(true),
});

function normalizePlatformHint(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/\bPORTAL\b|\bACCOUNT\b|\bDASHBOARD\b/g, '')
    .replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return undefined;
  const aliases: Record<string, string> = {
    ITR: 'INCOMETAX',
    EFILING: 'INCOMETAX',
    INCOMETAXPORTAL: 'INCOMETAX',
    GOOGLEMAIL: 'GMAIL',
  };
  if (aliases[cleaned]) return aliases[cleaned];
  const matched = WITHUS_VAULT_PLATFORMS.find(
    (p) => p === cleaned || cleaned.includes(p),
  );
  return matched ?? cleaned;
}

@Injectable()
export class McpToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorizationService: AuthorizationService,
    private readonly organizationsService: OrganizationsService,
    private readonly sessionsService: SessionsService,
    private readonly approvalsService: ApprovalsService,
    private readonly approvalPolicyService: ApprovalPolicyService,
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly entitlementService?: EntitlementService,
  ) {}

  private auditContext(
    context: McpAuthContext,
    extra?: Record<string, unknown>,
  ) {
    return {
      via: 'mcp',
      clientId: context.clientId,
      clientName: context.clientName,
      actorEmail: context.userEmail,
      actorRole: context.role,
      ...extra,
    };
  }

  private assertMcpScope(context: McpAuthContext, requiredScope: string): void {
    const scopes = context.scopes ?? [];
    if (scopes.includes('mcp:tools') || scopes.includes(requiredScope)) {
      return;
    }
    throw new ForbiddenException(
      `OAuth token does not include the required "${requiredScope}" scope.`,
    );
  }

  private parseToolArgs<T>(
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    rawArgs: unknown,
  ): T {
    try {
      return schema.parse(rawArgs ?? {});
    } catch (err) {
      if (err instanceof z.ZodError) {
        const message =
          err.issues.map((issue) => issue.message).join('; ') ||
          'Invalid MCP tool arguments';
        throw new BadRequestException(message);
      }
      throw err;
    }
  }

  private async resolveTargetMember(
    organizationId: string,
    query?: string,
    exactEmail?: string,
  ) {
    const members = await this.prisma.organizationMember.findMany({
      where: { organizationId, removedAt: null },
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
      },
      orderBy: { joinedAt: 'asc' },
    });

    const active = members.filter(
      (m) => m.user && m.user.isActive && !m.user.deletedAt,
    );

    if (exactEmail) {
      const targetEmail = exactEmail.trim().toLowerCase();
      const matched = active.find(
        (m) => m.user.email.toLowerCase() === targetEmail,
      );
      if (!matched) {
        return {
          status: 'NOT_FOUND' as const,
          candidates: active.map((m) => ({
            userId: m.userId,
            fullName: m.user.fullName,
            email: m.user.email,
            role: m.role,
          })),
        };
      }
      return { status: 'FOUND' as const, member: matched };
    }

    const q = (query ?? '').trim().toLowerCase();
    if (!q) {
      return {
        status: 'AMBIGUOUS' as const,
        candidates: active.map((m) => ({
          userId: m.userId,
          fullName: m.user.fullName,
          email: m.user.email,
          role: m.role,
        })),
      };
    }

    const exactMatches = active.filter(
      (m) =>
        m.user.email.toLowerCase() === q || m.user.fullName.toLowerCase() === q,
    );
    if (exactMatches.length === 1) {
      return { status: 'FOUND' as const, member: exactMatches[0]! };
    }

    const partialMatches = active.filter(
      (m) =>
        m.user.fullName.toLowerCase().includes(q) ||
        m.user.email.toLowerCase().includes(q),
    );
    if (partialMatches.length === 1) {
      return { status: 'FOUND' as const, member: partialMatches[0]! };
    }
    if (partialMatches.length === 0) {
      return {
        status: 'NOT_FOUND' as const,
        candidates: active.map((m) => ({
          userId: m.userId,
          fullName: m.user.fullName,
          email: m.user.email,
          role: m.role,
        })),
      };
    }

    return {
      status: 'AMBIGUOUS' as const,
      candidates: partialMatches.map((m) => ({
        userId: m.userId,
        fullName: m.user.fullName,
        email: m.user.email,
        role: m.role,
      })),
    };
  }

  private async resolveTargetVault(
    organizationId: string,
    opts: { vaultId?: string; vaultQuery?: string; platform?: string },
  ) {
    const vaults = await this.prisma.vault.findMany({
      where: { organizationId, deletedAt: null },
      select: {
        id: true,
        name: true,
        description: true,
        platformId: true,
        createdBy: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (opts.vaultId) {
      const exact = vaults.find((v) => v.id === opts.vaultId);
      if (!exact) {
        return { status: 'NOT_FOUND' as const, candidates: vaults };
      }
      return { status: 'FOUND' as const, vault: exact };
    }

    const normalizedPlatform = normalizePlatformHint(
      opts.platform || opts.vaultQuery,
    );
    const q = (opts.vaultQuery ?? '').trim().toLowerCase();
    const cleanedQuery = q
      .replace(/\b(our|clients?|portal|account|dashboard|the|to|for)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (opts.platform && !opts.vaultQuery) {
      const byPlatform = vaults.filter(
        (v) =>
          v.platformId?.toUpperCase() === normalizedPlatform ||
          v.name.toLowerCase().includes(opts.platform!.trim().toLowerCase()),
      );
      if (byPlatform.length === 1) {
        return { status: 'FOUND' as const, vault: byPlatform[0]! };
      }
      if (byPlatform.length > 1) {
        return { status: 'AMBIGUOUS' as const, candidates: byPlatform };
      }
      return { status: 'NOT_FOUND' as const, candidates: vaults };
    }

    if (q) {
      const exactName = vaults.filter((v) => v.name.toLowerCase() === q);
      if (exactName.length === 1) {
        return { status: 'FOUND' as const, vault: exactName[0]! };
      }
    }

    const matched = vaults.filter((v) => {
      const nameLower = v.name.toLowerCase();
      const descLower = (v.description ?? '').toLowerCase();
      const platUpper = (v.platformId ?? '').toUpperCase();
      return (
        (q && (nameLower.includes(q) || descLower.includes(q))) ||
        (cleanedQuery &&
          (nameLower.includes(cleanedQuery) ||
            descLower.includes(cleanedQuery))) ||
        (normalizedPlatform && platUpper === normalizedPlatform)
      );
    });

    if (matched.length === 1) {
      return { status: 'FOUND' as const, vault: matched[0]! };
    }
    if (matched.length > 1) {
      return { status: 'AMBIGUOUS' as const, candidates: matched };
    }

    return { status: 'NOT_FOUND' as const, candidates: vaults };
  }

  /**
   * 1. Invite Member
   */
  async inviteMember(
    context: McpAuthContext,
    rawArgs: z.input<typeof InviteMemberArgsSchema>,
  ) {
    this.assertMcpScope(context, 'member:invite');
    const args = this.parseToolArgs(InviteMemberArgsSchema, rawArgs);
    await this.authorizationService.checkPermissions(
      { userId: context.userId, organizationId: context.organizationId },
      [Permission.MEMBER_INVITE],
    );

    const email = args.email.trim().toLowerCase();
    const existingMember = await this.prisma.organizationMember.findFirst({
      where: {
        organizationId: context.organizationId,
        removedAt: null,
        user: { email, deletedAt: null },
      },
      include: { user: { select: { email: true, fullName: true } } },
    });
    if (existingMember) {
      throw new ConflictException(
        `${email} is already an active member (${existingMember.role}) of ${context.organizationName}.`,
      );
    }

    await this.organizationsService.invite(
      context.userId,
      context.organizationId,
      email,
    );

    this.eventEmitter.emit('audit.log', {
      organizationId: context.organizationId,
      actorId: context.userId,
      action: 'mcp.member.invited',
      resourceType: 'ORGANIZATION_INVITATION',
      metadata: this.auditContext(context, { invitedEmail: email }),
    });

    // Security: NEVER return raw invitation token to the AI model or logs.
    return {
      status: 'INVITED',
      email,
      organization: context.organizationName,
      expiresInDays: 3,
      message: `Invitation email queued for ${email} in ${context.organizationName} (valid for 3 days).`,
    };
  }

  /**
   * 2. Grant Access (Active Session or Pending Approval per ApprovalPolicyService)
   */
  async grantAccess(
    context: McpAuthContext,
    rawArgs: z.input<typeof GrantAccessArgsSchema>,
  ) {
    this.assertMcpScope(context, 'session:grant');
    const args = this.parseToolArgs(GrantAccessArgsSchema, rawArgs);
    await this.authorizationService.checkPermissions(
      { userId: context.userId, organizationId: context.organizationId },
      [Permission.SESSION_START],
    );

    const memberRes = await this.resolveTargetMember(
      context.organizationId,
      args.grantee,
      args.granteeEmail,
    );
    if (memberRes.status === 'NOT_FOUND') {
      return {
        status: 'NEEDS_CLARIFICATION',
        reason: 'MEMBER_NOT_FOUND',
        message: `No active workspace member matched "${args.granteeEmail || args.grantee || ''}".`,
        availableMembers: memberRes.candidates.slice(0, 15).map((m) => ({
          name: m.fullName,
          email: m.email,
          role: m.role,
        })),
      };
    }
    if (memberRes.status === 'AMBIGUOUS') {
      return {
        status: 'NEEDS_CLARIFICATION',
        reason: 'MULTIPLE_MEMBERS_MATCHED',
        message:
          'Multiple workspace members matched. Ask the user to confirm the exact teammate email.',
        candidates: memberRes.candidates.map((m) => ({
          name: m.fullName,
          email: m.email,
          role: m.role,
        })),
      };
    }

    const vaultRes = await this.resolveTargetVault(context.organizationId, {
      vaultId: args.vaultId,
      vaultQuery: args.vault,
      platform: args.platform,
    });
    if (vaultRes.status === 'NOT_FOUND') {
      return {
        status: 'NEEDS_CLARIFICATION',
        reason: 'VAULT_NOT_FOUND',
        message: `No workspace vault matched "${args.vault || args.platform || args.vaultId || ''}".`,
        availableVaults: vaultRes.candidates.slice(0, 15).map((v) => ({
          id: v.id,
          name: v.name,
          platform: v.platformId,
        })),
      };
    }
    if (vaultRes.status === 'AMBIGUOUS') {
      return {
        status: 'NEEDS_CLARIFICATION',
        reason: 'MULTIPLE_VAULTS_MATCHED',
        message:
          'Multiple vaults matched. Ask the user which specific vault to grant access to.',
        candidates: vaultRes.candidates.map((v) => ({
          id: v.id,
          name: v.name,
          platform: v.platformId,
        })),
      };
    }

    const targetMember = memberRes.member;
    const targetVault = vaultRes.vault;

    // Preserve Secret/Vault entitlement boundaries before creating session OR approval request
    if (this.entitlementService) {
      await this.entitlementService.assertNotOverUserLimit(
        context.organizationId,
      );
      await this.entitlementService.assertVaultPlatformAllowed(
        context.organizationId,
        targetVault.platformId ?? null,
      );
    }

    const minutes =
      args.durationMinutes ?? Math.round((args.durationHours ?? 2) * 60);
    const clampedMinutes = Math.min(Math.max(minutes, 5), 43200);
    const expiresAt = new Date(Date.now() + clampedMinutes * 60 * 1000);
    const permission =
      args.permission === 'REVEAL'
        ? SessionPermission.REVEAL
        : SessionPermission.EXTENSION;

    const dto = {
      granteeId: targetMember.userId,
      scope: SessionScope.VAULT,
      resourceId: targetVault.id,
      permission,
      expiresAt,
      justification:
        args.reason?.trim() ||
        `Granted via ${context.clientName} MCP by ${context.userEmail}`,
    };

    const requiresApproval = await this.approvalPolicyService.requiresApproval(
      context.organizationId,
      context.userId,
      ApprovalType.DELEGATED_SESSION,
      dto,
    );

    if (requiresApproval) {
      const request = await this.approvalsService.createApprovalRequest(
        context.organizationId,
        context.userId,
        ApprovalType.DELEGATED_SESSION,
        dto,
      );

      this.eventEmitter.emit('audit.log', {
        organizationId: context.organizationId,
        actorId: context.userId,
        action: 'mcp.session.granted',
        resourceType: 'APPROVAL_REQUEST',
        resourceId: request.id,
        metadata: this.auditContext(context, {
          status: 'PENDING_APPROVAL',
          granteeEmail: targetMember.user.email,
          vaultId: targetVault.id,
          vaultName: targetVault.name,
          platform: targetVault.platformId,
          durationMinutes: clampedMinutes,
          permission,
        }),
      });

      return {
        status: 'PENDING_APPROVAL',
        approvalId: request.id,
        grantee: {
          name: targetMember.user.fullName,
          email: targetMember.user.email,
        },
        vault: {
          id: targetVault.id,
          name: targetVault.name,
          platform: targetVault.platformId,
        },
        permission,
        durationMinutes: clampedMinutes,
        message: `Access request submitted for approval by the vault owner or workspace admin before ${targetMember.user.fullName || targetMember.user.email} can use ${targetVault.name}.`,
      };
    }

    const session = await this.sessionsService.createSession(
      context.organizationId,
      context.userId,
      dto as any,
    );

    this.eventEmitter.emit('audit.log', {
      organizationId: context.organizationId,
      actorId: context.userId,
      action: 'mcp.session.granted',
      resourceType: 'DELEGATED_SESSION',
      resourceId: session.id,
      metadata: this.auditContext(context, {
        status: session.status,
        granteeEmail: targetMember.user.email,
        vaultId: targetVault.id,
        vaultName: targetVault.name,
        platform: targetVault.platformId,
        durationMinutes: clampedMinutes,
        permission,
      }),
    });

    return {
      status: session.status,
      sessionId: session.id,
      grantee: {
        name: targetMember.user.fullName,
        email: targetMember.user.email,
      },
      vault: {
        id: targetVault.id,
        name: targetVault.name,
        platform: targetVault.platformId,
      },
      permission: session.permission,
      expiresAt: session.expiresAt.toISOString(),
      message: `Granted ${targetMember.user.fullName || targetMember.user.email} ${session.permission === 'EXTENSION' ? 'passwordless extension' : 'reveal'} access to ${targetVault.name} until ${session.expiresAt.toISOString()}.`,
    };
  }

  /**
   * 3. Revoke Access
   */
  async revokeAccess(
    context: McpAuthContext,
    rawArgs: z.input<typeof RevokeAccessArgsSchema>,
  ) {
    this.assertMcpScope(context, 'session:revoke');
    const args = this.parseToolArgs(RevokeAccessArgsSchema, rawArgs);
    await this.authorizationService.checkPermissions(
      { userId: context.userId, organizationId: context.organizationId },
      [Permission.ORGANIZATION_READ],
    );

    const normPlatform = normalizePlatformHint(args.platform);
    const granteeFilter = (args.granteeEmail || args.grantee || '')
      .trim()
      .toLowerCase();
    const vaultFilter = (args.vault || '').trim().toLowerCase();
    if (!args.sessionId && !granteeFilter && !normPlatform && !vaultFilter) {
      throw new BadRequestException(
        'Provide sessionId, grantee, granteeEmail, platform, or vault to identify which access session to revoke.',
      );
    }

    const isAdminOrOwner = context.role === 'OWNER' || context.role === 'ADMIN';
    const now = new Date();

    const activeSessions = await this.prisma.delegatedSession.findMany({
      where: {
        organizationId: context.organizationId,
        status: { in: ['ACTIVE', 'PENDING_GRANT'] },
        expiresAt: { gt: now },
        ...(isAdminOrOwner ? {} : { grantorId: context.userId }),
        ...(args.sessionId ? { id: args.sessionId } : {}),
      },
      include: {
        grantee: { select: { id: true, email: true, fullName: true } },
        grantor: { select: { id: true, email: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const enriched =
      await this.sessionsService.enrichSessionsWithResourceNames(
        activeSessions,
      );

    if (args.sessionId && enriched.length === 0) {
      throw new NotFoundException(
        'No active delegated session found matching that sessionId (or you do not have permission to revoke it).',
      );
    }

    const matching = enriched.filter((s) => {
      if (args.sessionId) return s.id === args.sessionId;
      if (granteeFilter) {
        const gName = (s.grantee?.fullName ?? '').toLowerCase();
        const gEmail = (s.grantee?.email ?? '').toLowerCase();
        if (!gName.includes(granteeFilter) && !gEmail.includes(granteeFilter)) {
          return false;
        }
      }
      if (normPlatform) {
        const plat = (
          s.platformId ||
          s.integrationProvider ||
          ''
        ).toUpperCase();
        if (plat !== normPlatform) return false;
      }
      if (vaultFilter) {
        const resName = (s.resourceName ?? '').toLowerCase();
        if (!resName.includes(vaultFilter)) return false;
      }
      return true;
    });

    if (matching.length === 0) {
      return {
        status: 'NO_ACTIVE_SESSIONS',
        revokedCount: 0,
        message:
          'No active matching delegated sessions were found to revoke for your role.',
      };
    }

    if (matching.length > 1 && !args.sessionId && !args.revokeAllMatching) {
      return {
        status: 'NEEDS_CONFIRMATION',
        reason: 'MULTIPLE_ACTIVE_SESSIONS',
        message: `Found ${matching.length} active matching sessions. Ask the user which session to revoke, or re-run with revokeAllMatching=true to revoke all ${matching.length}.`,
        matchingSessions: matching.map((s) => ({
          sessionId: s.id,
          granteeName: s.grantee?.fullName ?? '',
          granteeEmail: s.grantee?.email ?? '',
          resourceName: s.resourceName,
          platform: s.platformId || s.integrationProvider,
          expiresAt: s.expiresAt,
        })),
      };
    }

    const revoked: Array<{
      sessionId: string;
      status: string;
      granteeEmail: string;
      resourceName: string | null;
      platform: string | null;
    }> = [];

    for (const session of matching) {
      const result = await this.sessionsService.revokeSession(
        context.organizationId,
        session.id,
        context.userId,
      );
      this.eventEmitter.emit('audit.log', {
        organizationId: context.organizationId,
        actorId: context.userId,
        action: 'mcp.session.revoked',
        resourceType: 'DELEGATED_SESSION',
        resourceId: session.id,
        metadata: this.auditContext(context, {
          granteeEmail: session.grantee?.email,
          resourceName: session.resourceName,
          platform: session.platformId || session.integrationProvider,
          revokeStatus: result.status,
          ...(args.reason ? { reason: args.reason } : {}),
        }),
      });
      revoked.push({
        sessionId: session.id,
        status: result.status,
        granteeEmail: session.grantee?.email ?? '',
        resourceName: session.resourceName ?? null,
        platform: session.platformId || session.integrationProvider || null,
      });
    }

    return {
      status: 'REVOKED',
      revokedCount: revoked.length,
      revokedSessions: revoked,
      message:
        revoked.length === 1
          ? `Revoked ${revoked[0]!.granteeEmail}'s access to ${revoked[0]!.resourceName || revoked[0]!.platform || 'session'}.`
          : `Revoked ${revoked.length} active sessions.`,
    };
  }

  /**
   * 4. View Permissions (Metadata Only — ZERO secrets or decrypted payloads)
   */
  async viewPermissions(
    context: McpAuthContext,
    rawArgs: z.input<typeof ViewPermissionsArgsSchema>,
  ) {
    this.assertMcpScope(context, 'permissions:read');
    const args = this.parseToolArgs(ViewPermissionsArgsSchema, rawArgs);
    await this.authorizationService.checkPermissions(
      { userId: context.userId, organizationId: context.organizationId },
      [Permission.ORGANIZATION_READ],
    );

    const isAdminOrOwner = context.role === 'OWNER' || context.role === 'ADMIN';
    const now = new Date();
    const normPlatform = normalizePlatformHint(args.platform);
    const vaultFilter = (args.vault || '').trim().toLowerCase();
    const memberFilter = (args.member || '').trim().toLowerCase();

    const activeSessionsRaw = await this.prisma.delegatedSession.findMany({
      where: {
        organizationId: context.organizationId,
        status: { in: ['ACTIVE', 'PENDING_GRANT'] },
        expiresAt: { gt: now },
        // Members can only view permissions they granted or received — never workspace-wide logs
        ...(isAdminOrOwner
          ? {}
          : {
              OR: [
                { granteeId: context.userId },
                { grantorId: context.userId },
              ],
            }),
      },
      include: {
        grantee: { select: { id: true, email: true, fullName: true } },
        grantor: { select: { id: true, email: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    const enrichedSessions =
      await this.sessionsService.enrichSessionsWithResourceNames(
        activeSessionsRaw,
      );

    const filteredSessions = enrichedSessions.filter((s) => {
      if (normPlatform) {
        const plat = (
          s.platformId ||
          s.integrationProvider ||
          ''
        ).toUpperCase();
        if (plat !== normPlatform) return false;
      }
      if (vaultFilter) {
        if (!(s.resourceName ?? '').toLowerCase().includes(vaultFilter)) {
          return false;
        }
      }
      if (memberFilter) {
        const matchGrantee =
          (s.grantee?.fullName ?? '').toLowerCase().includes(memberFilter) ||
          (s.grantee?.email ?? '').toLowerCase().includes(memberFilter);
        const matchGrantor =
          (s.grantor?.fullName ?? '').toLowerCase().includes(memberFilter) ||
          (s.grantor?.email ?? '').toLowerCase().includes(memberFilter);
        if (!matchGrantee && !matchGrantor) return false;
      }
      return true;
    });

    let pendingApprovals: Array<Record<string, unknown>> = [];
    if (args.includePendingApprovals !== false) {
      const pendingRaw = await this.approvalsService.getPendingApprovals(
        context.organizationId,
        context.userId,
      );
      pendingApprovals = (pendingRaw || [])
        .filter((req) => {
          if (
            normPlatform &&
            (req.platformId ?? '').toUpperCase() !== normPlatform
          ) {
            return false;
          }
          if (
            vaultFilter &&
            !(req.resourceName ?? '').toLowerCase().includes(vaultFilter)
          ) {
            return false;
          }
          if (memberFilter) {
            const reqName = (req.requester?.fullName ?? '').toLowerCase();
            const reqEmail = (req.requester?.email ?? '').toLowerCase();
            if (
              !reqName.includes(memberFilter) &&
              !reqEmail.includes(memberFilter)
            ) {
              return false;
            }
          }
          return true;
        })
        .slice(0, 25)
        .map((req) => ({
          approvalId: req.id,
          type: req.type,
          status: req.status,
          requesterName: req.requester?.fullName ?? '',
          requesterEmail: req.requester?.email ?? '',
          vaultOrResource: req.resourceName ?? null,
          platform: req.platformId ?? null,
          createdAt: req.createdAt,
        }));
    }

    let vaultsSummary: Array<Record<string, unknown>> = [];
    if (args.includeVaults !== false) {
      const vaults = await this.prisma.vault.findMany({
        where: { organizationId: context.organizationId, deletedAt: null },
        select: {
          id: true,
          name: true,
          description: true,
          platformId: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      vaultsSummary = vaults
        .filter((v) => {
          if (
            normPlatform &&
            (v.platformId ?? '').toUpperCase() !== normPlatform
          ) {
            return false;
          }
          if (vaultFilter && !v.name.toLowerCase().includes(vaultFilter)) {
            return false;
          }
          return true;
        })
        .map((v) => ({
          vaultId: v.id,
          name: v.name,
          platform: v.platformId,
          description: v.description,
        }));
    }

    this.eventEmitter.emit('audit.log', {
      organizationId: context.organizationId,
      actorId: context.userId,
      action: 'mcp.permissions.viewed',
      resourceType: 'ORGANIZATION',
      resourceId: context.organizationId,
      metadata: this.auditContext(context, {
        platform: normPlatform ?? null,
        sessionCount: filteredSessions.length,
      }),
    });

    return {
      organization: context.organizationName,
      viewerRole: context.role,
      scopeNote: isAdminOrOwner
        ? 'Showing organization-wide active delegated sessions and pending requests (metadata only; no passwords or secrets exposed).'
        : 'Showing your own granted/received sessions and requests (metadata only).',
      activeSessions: filteredSessions.map((s) => ({
        sessionId: s.id,
        status: s.status,
        permission: s.permission,
        resourceName: s.resourceName ?? null,
        platform: s.platformId || s.integrationProvider || null,
        granteeName: s.grantee?.fullName ?? '',
        granteeEmail: s.grantee?.email ?? '',
        grantorName: s.grantor?.fullName ?? '',
        grantorEmail: s.grantor?.email ?? '',
        expiresAt: s.expiresAt,
      })),
      pendingApprovals,
      vaults: vaultsSummary,
    };
  }

  /**
   * Direct invocation helper used by both MCP tools and the authenticated Web
   * Sandbox Tester using the exact same service layer & RBAC rules.
   */
  async invokeTool(
    context: McpAuthContext,
    tool:
      'invite_member' | 'grant_access' | 'revoke_access' | 'view_permissions',
    args: Record<string, unknown>,
  ) {
    switch (tool) {
      case 'invite_member':
        return this.inviteMember(
          context,
          args as z.infer<typeof InviteMemberArgsSchema>,
        );
      case 'grant_access':
        return this.grantAccess(
          context,
          args as z.infer<typeof GrantAccessArgsSchema>,
        );
      case 'revoke_access':
        return this.revokeAccess(
          context,
          args as z.infer<typeof RevokeAccessArgsSchema>,
        );
      case 'view_permissions':
        return this.viewPermissions(
          context,
          args as z.infer<typeof ViewPermissionsArgsSchema>,
        );
      default:
        throw new BadRequestException(`Unknown MCP tool: ${String(tool)}`);
    }
  }

  /**
   * Builds a per-request stateless MCP Server bound to the authenticated user & org.
   */
  createMcpServer(context: McpAuthContext): McpServerInstance {
    const server = new McpServer(
      {
        name: 'withus-workspace-mcp',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
        instructions:
          'WITHUS Secure Delegated Access MCP. All actions execute under the connected user RBAC permissions and workspace policies. Never fabricate credentials or bypass approvals.',
      },
    );

    const wrap =
      (fn: (args: Record<string, unknown>) => Promise<unknown>) =>
      async (args: Record<string, unknown>) => {
        try {
          const result = await fn(args);
          return {
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify(result, null, 2),
              },
            ],
          };
        } catch (err: unknown) {
          const message =
            err instanceof ForbiddenException ||
            err instanceof BadRequestException ||
            err instanceof ConflictException ||
            err instanceof NotFoundException
              ? err.message
              : err instanceof Error
                ? err.message
                : 'Action failed';
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify({ error: message }, null, 2),
              },
            ],
          };
        }
      };

    server.registerTool(
      'invite_member',
      {
        title: 'Invite Workspace Member',
        description:
          'Invite a teammate by email into your connected WITHUS workspace (requires Owner/Admin permission and available plan seats).',
        inputSchema: InviteMemberArgsSchema,
      },
      wrap((args) =>
        this.inviteMember(
          context,
          args as z.input<typeof InviteMemberArgsSchema>,
        ),
      ),
    );

    server.registerTool(
      'grant_access',
      {
        title: 'Grant Delegated Access',
        description:
          'Grant a teammate time-bounded delegated access to a WITHUS vault or platform (defaults to passwordless Extension access for 2 hours, respecting approval policies).',
        inputSchema: GrantAccessArgsSchema,
      },
      wrap((args) =>
        this.grantAccess(
          context,
          args as z.input<typeof GrantAccessArgsSchema>,
        ),
      ),
    );

    server.registerTool(
      'revoke_access',
      {
        title: 'Revoke Delegated Access',
        description:
          'Immediately revoke a teammate’s active delegated session (by teammate name/email, platform, or sessionId).',
        inputSchema: RevokeAccessArgsSchema,
      },
      wrap((args) =>
        this.revokeAccess(
          context,
          args as z.input<typeof RevokeAccessArgsSchema>,
        ),
      ),
    );

    server.registerTool(
      'view_permissions',
      {
        title: 'View Current Permissions & Active Sessions',
        description:
          'Inspect who currently has active delegated access, pending access approvals, and reachable vaults in your WITHUS workspace (no passwords or secrets returned).',
        inputSchema: ViewPermissionsArgsSchema,
      },
      wrap((args) =>
        this.viewPermissions(
          context,
          args as z.input<typeof ViewPermissionsArgsSchema>,
        ),
      ),
    );

    return server;
  }
}
