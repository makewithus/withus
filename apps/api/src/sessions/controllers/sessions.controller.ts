import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  UseGuards,
  Request,
  ServiceUnavailableException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { SessionsService } from '../sessions.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../authorization/guards/permissions.guard';
import { RequirePermissions } from '../../authorization/decorators/require-permissions.decorator';
import { Permission, CreateSessionSchema, ApprovalType } from '@repo/types';
import { CreateSessionDto, RevealSessionDto } from '../dto/sessions.dto';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { RequestWithUser } from '../../common/interfaces/request-with-user.interface';
import { z } from 'zod';
import { ApprovalPolicyService } from '../../approvals/approval-policy.service';
import { ApprovalsService } from '../../approvals/approvals.service';
import { Throttle } from '@nestjs/throttler';
import { OrganizationContext } from '../../authorization/decorators/organization-context.decorator';
import { GmailAdapter } from '../../integrations/gmail/gmail.adapter';
import { GmailOtpService } from '../../integrations/gmail/gmail-otp.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../../prisma/prisma.service';
import { EntitlementService } from '../../billing/subscription/entitlement.service';

const RevealSessionSchema = z.object({
  reason: z.string().min(1, 'Reason is required for auditing purposes'),
});

@ApiTags('Sessions')
@ApiBearerAuth()
@Controller('organizations/:orgId/sessions')
@OrganizationContext('orgId')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SessionsController {
  constructor(
    private readonly sessionsService: SessionsService,
    private readonly approvalPolicyService: ApprovalPolicyService,
    private readonly approvalsService: ApprovalsService,
    private readonly gmailAdapter: GmailAdapter,
    private readonly gmailOtpService: GmailOtpService,
    private readonly eventEmitter: EventEmitter2,
    private readonly prisma: PrismaService,
    @Optional() private readonly entitlementService: EntitlementService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a delegated session' })
  @RequirePermissions(Permission.SESSION_START)
  async createSession(
    @Param('orgId') orgId: string,
    @Request() req: RequestWithUser,
    @Body(new ZodValidationPipe(CreateSessionSchema)) dto: CreateSessionDto,
  ) {
    const requiresApproval = await this.approvalPolicyService.requiresApproval(
      orgId,
      req.user.id,
      ApprovalType.DELEGATED_SESSION,
      dto,
    );

    if (requiresApproval) {
      const request = await this.approvalsService.createApprovalRequest(
        orgId,
        req.user.id,
        ApprovalType.DELEGATED_SESSION,
        dto,
      );
      return {
        status: 'PENDING_APPROVAL',
        approvalRequest: request,
      };
    }

    const session = await this.sessionsService.createSession(
      orgId,
      req.user.id,
      dto,
    );
    return {
      status: 'ACTIVE',
      session,
    };
  }

  @Get('incoming')
  @ApiOperation({ summary: 'Get sessions granted to me' })
  @RequirePermissions(Permission.SECRET_READ)
  async getIncomingSessions(
    @Param('orgId') orgId: string,
    @Request() req: RequestWithUser,
  ) {
    return this.sessionsService.getIncomingSessions(orgId, req.user.id);
  }

  @Get('outgoing')
  @ApiOperation({ summary: 'Get sessions I have granted to others' })
  @RequirePermissions(Permission.SECRET_READ)
  async getOutgoingSessions(
    @Param('orgId') orgId: string,
    @Request() req: RequestWithUser,
  ) {
    return this.sessionsService.getOutgoingSessions(orgId, req.user.id);
  }

  @Post(':sessionId/revoke')
  @ApiOperation({ summary: 'Revoke a delegated session' })
  @RequirePermissions(Permission.SECRET_READ)
  async revokeSession(
    @Param('orgId') orgId: string,
    @Param('sessionId') sessionId: string,
    @Request() req: RequestWithUser,
  ) {
    return this.sessionsService.revokeSession(orgId, sessionId, req.user.id);
  }

  @Post(':sessionId/reveal')
  @ApiOperation({
    summary: 'Reveal a secret using a delegated session (web portal only)',
  })
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async revealSession(
    @Param('orgId') orgId: string,
    @Param('sessionId') sessionId: string,
    @Request() req: RequestWithUser,
    @Body(new ZodValidationPipe(RevealSessionSchema)) dto: RevealSessionDto,
  ) {
    const plaintext = await this.sessionsService.revealSecretViaSession(
      orgId,
      sessionId,
      req.user.id,
      dto.reason,
    );
    return { plaintext };
  }

  /**
   * POST /organizations/:orgId/sessions/:sessionId/launch
   *
   * Browser Extension autofill endpoint.
   * Retrieves plaintext credentials for the WITHUS browser extension Secure Fill flow.
   *
   * Access model:
   *   - EXTENSION sessions → ✅ allowed (autofill only, password never shown in web portal)
   *   - REVEAL sessions    → ✅ allowed (can also autofill)
   *   - Does NOT check permission === REVEAL — that check is for /reveal only.
   *   - Still enforces: granteeId, status=ACTIVE, expiry, maxReveals.
   *
   * Security: only the grantee can call this. JWT-guarded.
   * Audit: emits "Browser Extension Autofill" reason for distinct audit trail.
   */
  @Post(':sessionId/launch')
  @ApiOperation({
    summary: 'Launch browser extension autofill for a delegated session',
  })
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async launchSession(
    @Param('orgId') orgId: string,
    @Param('sessionId') sessionId: string,
    @Request() req: RequestWithUser,
    @Body(new ZodValidationPipe(RevealSessionSchema)) dto: RevealSessionDto,
  ) {
    const plaintext = await this.sessionsService.launchSessionForExtension(
      orgId,
      sessionId,
      req.user.id,
      dto.reason,
    );
    return { plaintext };
  }

  private async validateOtpSessionContext(
    orgId: string,
    sessionId: string,
    userId: string,
  ): Promise<
    | { error: string }
    | {
        session: {
          id: string;
          organizationId: string;
          granteeId: string;
          grantorId: string;
          status: string;
          expiresAt: Date | string;
          scope: string;
          resourceId: string;
          integrationProvider: string | null;
        };
        memberRole?: string;
      }
  > {
    const session = await this.prisma.delegatedSession.findUnique({
      where: { id: sessionId },
      include: { grantor: { select: { id: true } } },
    });

    if (!session || session.organizationId !== orgId) {
      return { error: 'Session not found.' };
    }
    if (session.granteeId !== userId) {
      return { error: 'You are not the grantee of this session.' };
    }
    if (session.status !== 'ACTIVE') {
      return { error: `Session is ${session.status.toLowerCase()}.` };
    }
    if (new Date(session.expiresAt) < new Date()) {
      return { error: 'Session has expired.' };
    }
    // Security (F-003): a removed member must not keep using an old delegated session.
    const membership = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId: orgId, userId },
      },
      select: { role: true, removedAt: true },
    });
    if (!membership || membership.removedAt !== null) {
      return { error: 'You are no longer a member of this organization.' };
    }

    return { session, memberRole: membership.role };
  }

  /**
   * POST /organizations/:orgId/sessions/:sessionId/otp
   *
   * Fetches the latest OTP from the grantor's Gmail inbox.
   * When the organization's Owner has enabled `otpApprovalRequired`, non-owner
   * teammates wait for explicit Owner approval before Gmail OTP extraction runs.
   *
   * Security model:
   *  - Session must be ACTIVE and not expired.
   *  - Requesting user must be the designated grantee.
   *  - OTP is extracted on the backend — extension never receives email body.
   *  - Audit event is emitted on every successful OTP fetch.
   *
   * OTP Boundary Rule:
   *  - Returns only { otp: string } (or pending/rejected approval status when gated).
   *  - Never returns email body, subject, sender, or Gmail metadata.
   */
  @Post(':sessionId/otp')
  @ApiOperation({
    summary: 'Fetch OTP from grantor Gmail for an active delegated session',
  })
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async fetchOtp(
    @Param('orgId') orgId: string,
    @Param('sessionId') sessionId: string,
    @Request() req: RequestWithUser,
    @Body()
    body: { platform?: string; loginStartTime?: number; approvalId?: string },
  ) {
    // ── OTP Plan Gate ──
    // FREE plans cannot use OTP. PRO and BUSINESS can.
    // This check runs BEFORE session validation, Gmail access, or any OTP extraction.
    // GmailOtpService and GmailAdapter are NOT modified.
    if (this.entitlementService) {
      await this.entitlementService.assertCanUseOtp(orgId);
    }

    // ── Validate session & membership ───────────────────────────────────────
    const ctx = await this.validateOtpSessionContext(
      orgId,
      sessionId,
      req.user.id,
    );
    if ('error' in ctx) {
      return { error: ctx.error };
    }
    const { session, memberRole } = ctx;

    // ── Resolve platform from trusted session data — the request body cannot override it ──
    // Plain vault sessions have no integrationProvider; their platform is the vault's platformId.
    // body.platform (sent by the extension from the current URL) is only used for legacy
    // generic vaults with no stored platform; GmailOtpService rejects unknown platforms.
    let trustedPlatform: string | null = session.integrationProvider ?? null;
    if (!trustedPlatform && session.scope === 'SECRET') {
      const secret = await this.prisma.secret.findUnique({
        where: { id: session.resourceId },
        select: { vault: { select: { platformId: true } } },
      });
      trustedPlatform = secret?.vault?.platformId ?? null;
    } else if (!trustedPlatform && session.scope === 'VAULT') {
      const vault = await this.prisma.vault.findUnique({
        where: { id: session.resourceId },
        select: { platformId: true },
      });
      trustedPlatform = vault?.platformId ?? null;
    }
    if (
      trustedPlatform &&
      body?.platform &&
      body.platform !== trustedPlatform
    ) {
      throw new ForbiddenException(
        'OTP request does not match the platform of this session.',
      );
    }
    const platform = trustedPlatform ?? body?.platform ?? null;
    let effectiveLoginStartTime = body?.loginStartTime ?? Date.now() - 30_000;

    // ── Get a valid access token for the GRANTOR's Gmail ──────────────────
    let accessToken: string;
    try {
      accessToken = await this.gmailAdapter.getValidAccessToken(
        session.organizationId,
      );
    } catch (err: any) {
      // Convert known Gmail errors (missing/expired token, decryption failure) into
      // a clean 503 so the extension shows a helpful message instead of a generic 500.
      throw new ServiceUnavailableException(
        err?.message ??
          'Gmail connection unavailable. Please reconnect Gmail in the dashboard.',
      );
    }

    // ── Optional Owner Approval Gate (when organization toggle is enabled) ───
    const orgSetting =
      typeof this.prisma.organization?.findUnique === 'function'
        ? await this.prisma.organization.findUnique({
            where: { id: orgId },
            select: { otpApprovalRequired: true },
          })
        : null;
    const requiresOwnerApproval =
      Boolean(orgSetting?.otpApprovalRequired) &&
      session.grantorId !== req.user.id &&
      memberRole !== 'OWNER' &&
      typeof this.approvalsService?.findOrCreateOtpApproval === 'function' &&
      typeof this.approvalsService?.checkOtpApprovalStatus === 'function';

    let consumedApprovalId: string | undefined;
    if (requiresOwnerApproval) {
      if (body?.approvalId) {
        const approvalStatus =
          await this.approvalsService.checkOtpApprovalStatus(
            orgId,
            sessionId,
            req.user.id,
            body.approvalId,
          );
        if (approvalStatus.status !== 'APPROVED') {
          return {
            otp: null,
            status: approvalStatus.status,
            approvalId: approvalStatus.approvalId,
            ...(approvalStatus.reason !== undefined
              ? { reason: approvalStatus.reason }
              : {}),
          };
        }
        consumedApprovalId = approvalStatus.approvalId;
        if (typeof approvalStatus.loginStartTime === 'number') {
          effectiveLoginStartTime = approvalStatus.loginStartTime;
        }
      } else {
        const approval = await this.approvalsService.findOrCreateOtpApproval({
          organizationId: orgId,
          requesterId: req.user.id,
          sessionId,
          scope: session.scope,
          resourceId: session.resourceId,
          integrationProvider: session.integrationProvider,
          platform: platform ?? 'UNKNOWN',
          loginStartTime: effectiveLoginStartTime,
        });
        if (approval.state !== 'APPROVED') {
          return {
            otp: null,
            status: 'PENDING_APPROVAL' as const,
            approvalId: approval.approvalId,
          };
        }
        consumedApprovalId = approval.approvalId;
        if (typeof approval.loginStartTime === 'number') {
          effectiveLoginStartTime = approval.loginStartTime;
        }
      }
    }

    // ── Extract OTP — extension never sees email content ──────────────────
    let otp: string | null;
    try {
      otp = await this.gmailOtpService.fetchLatestOtp(
        accessToken,
        platform,
        effectiveLoginStartTime,
      );
    } catch (err: any) {
      throw new ServiceUnavailableException(
        err?.message ?? 'Failed to extract OTP from Gmail.',
      );
    }

    if (consumedApprovalId && otp) {
      await this.approvalsService.consumeOtpApproval(consumedApprovalId);
    }

    // ── Audit log ────────────────────────────────────────────────────────────
    this.eventEmitter.emit('audit.log', {
      organizationId: orgId,
      actorId: req.user.id,
      action: 'otp.fetched',
      resourceType: 'SESSION',
      resourceId: sessionId,
      metadata: {
        platform: platform ?? 'UNKNOWN',
        grantorId: session.grantorId,
        ...(consumedApprovalId ? { approvalId: consumedApprovalId } : {}),
      },
    });

    // OTP Boundary Rule: return only the code string (plus status if gated), nothing else.
    return consumedApprovalId
      ? { otp, status: 'APPROVED' as const, approvalId: consumedApprovalId }
      : { otp };
  }

  /**
   * GET /organizations/:orgId/sessions/:sessionId/otp-approval/:approvalId
   *
   * Lightweight status poll used by the extension while waiting for Owner OTP approval.
   */
  @Get(':sessionId/otp-approval/:approvalId')
  @ApiOperation({
    summary: 'Check status of a pending OTP extraction approval',
  })
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getOtpApprovalStatus(
    @Param('orgId') orgId: string,
    @Param('sessionId') sessionId: string,
    @Param('approvalId') approvalId: string,
    @Request() req: RequestWithUser,
  ) {
    if (this.entitlementService) {
      await this.entitlementService.assertCanUseOtp(orgId);
    }

    const ctx = await this.validateOtpSessionContext(
      orgId,
      sessionId,
      req.user.id,
    );
    if ('error' in ctx) {
      return { status: 'SESSION_INVALID', error: ctx.error };
    }

    return this.approvalsService.checkOtpApprovalStatus(
      orgId,
      sessionId,
      req.user.id,
      approvalId,
    );
  }

  /**
   * GET /organizations/:orgId/members/:memberId/sessions
   *
   * Admin-only: Returns all sessions where the specified member is the grantee.
   * Used to power the "Granted Access" panel on the Team Members page.
   */
  @Get('/members/:memberId/sessions')
  @ApiOperation({
    summary: 'Get all sessions granted to a specific member (admin)',
  })
  @RequirePermissions(Permission.SECRET_READ)
  async getGranteeSessions(
    @Param('orgId') orgId: string,
    @Param('memberId') memberId: string,
    @Request() req: RequestWithUser,
  ) {
    // Only admins/owners may inspect another member's sessions
    const membership = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId: orgId, userId: req.user.id },
      },
    });
    if (
      !membership ||
      (membership.role !== 'ADMIN' && membership.role !== 'OWNER')
    ) {
      return [];
    }
    return this.sessionsService.getSessionsByGrantee(orgId, memberId);
  }

  /**
   * POST /organizations/:orgId/members/:memberId/revoke-all
   *
   * Admin-only: Revokes all active sessions for the specified member.
   * Individual sessions may still be revoked with the existing /:sessionId/revoke endpoint.
   */
  @Post('/members/:memberId/revoke-all')
  @ApiOperation({
    summary: 'Revoke all active sessions for a specific member (admin)',
  })
  @RequirePermissions(Permission.SECRET_READ)
  async revokeAllGranteeSessions(
    @Param('orgId') orgId: string,
    @Param('memberId') memberId: string,
    @Request() req: RequestWithUser,
  ) {
    // Only admins/owners may bulk-revoke
    const membership = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId: orgId, userId: req.user.id },
      },
    });
    if (
      !membership ||
      (membership.role !== 'ADMIN' && membership.role !== 'OWNER')
    ) {
      throw new Error(
        'Only admins and owners can revoke all sessions for a member.',
      );
    }
    return this.sessionsService.revokeAllForGrantee(
      orgId,
      memberId,
      req.user.id,
    );
  }
}
