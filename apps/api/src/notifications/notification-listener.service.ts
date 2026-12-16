import { Injectable, Logger, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import { MemberInvitedEvent } from '../organizations/organizations.events';
import { ApprovalRequestedEvent } from '../approvals/events/approval-requested.event';
import { resolveTargetVaultOwner } from '../approvals/approval-policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { MailerService } from './mailer.service';

/**
 * NotificationListenerService
 *
 * Listens to domain events and delivers email notifications.
 * Uses the same @OnEvent pattern as AuditListenerService — extend
 * this class for any new notification type; never scatter email
 * logic across other services.
 *
 * Architectural contract: This service is the ONLY place that sends
 * outbound email. All other services emit events; this service handles
 * delivery. This separation ensures email failures never break the
 * originating business transaction.
 */
@Injectable()
export class NotificationListenerService {
  private readonly logger = new Logger(NotificationListenerService.name);
  private readonly appUrl: string;

  constructor(
    private readonly mailer: MailerService,
    private readonly config: ConfigService,
    @Optional() private readonly prisma?: PrismaService,
  ) {
    this.appUrl = (
      this.config.get<string>('APP_URL') ?? 'http://localhost:3000'
    ).replace(/\/+$/, '');
  }

  @OnEvent('member.invited', { async: true })
  async handleMemberInvited(event: MemberInvitedEvent) {
    const inviteUrl = `${this.appUrl}/invite/${event.rawToken}`;
    const guidePageUrl = `${this.appUrl}/guide?role=collaborator`;
    const guidePdfUrl = `${this.appUrl}/downloads/WITHUS-User-Guide.pdf`;

    let orgName: string | undefined;
    let inviterLabel: string | undefined;

    if (
      this.prisma &&
      typeof this.prisma.organization?.findUnique === 'function' &&
      typeof this.prisma.user?.findUnique === 'function'
    ) {
      try {
        const [org, inviter] = await Promise.all([
          this.prisma.organization.findUnique({
            where: { id: event.organizationId },
            select: { name: true },
          }),
          event.inviterId
            ? this.prisma.user.findUnique({
                where: { id: event.inviterId },
                select: { fullName: true, email: true },
              })
            : Promise.resolve(null),
        ]);
        orgName = org?.name ?? undefined;
        inviterLabel = inviter?.fullName || inviter?.email || undefined;
      } catch {
        // Non-fatal: still deliver invite email even if optional context fails
      }
    }

    this.logger.log(
      `Sending invite email to ${event.email} for org ${event.organizationId}`,
    );

    await this.mailer.send({
      to: event.email,
      subject: orgName
        ? `You have been invited to join ${orgName} on WITHUS`
        : 'You have been invited to join WITHUS',
      html: this.buildInviteEmailHtml({
        inviteUrl,
        guidePageUrl,
        guidePdfUrl,
        rawToken: event.rawToken,
        orgName,
        inviterLabel,
      }),
      text: [
        orgName && inviterLabel
          ? `${inviterLabel} invited you to join ${orgName} on WITHUS.`
          : orgName
            ? `You have been invited to join ${orgName} on WITHUS.`
            : 'You have been invited to join a WITHUS organization.',
        '',
        `Accept your invitation: ${inviteUrl}`,
        '(This invitation link expires in 3 days.)',
        '',
        'New to WITHUS? Get started in 4 steps:',
        '1. Click Accept Invitation above to create your WITHUS profile (or sign in).',
        '2. Install the WithUs Vault Chrome extension: https://chromewebstore.google.com/detail/withus-vault/ecelghkaoeljmiljchcefnhchbcfmoge',
        '3. Sign in to the extension with the same WITHUS credentials.',
        '4. Open your assigned platform — WITHUS enters the login and email codes automatically.',
        '',
        `Interactive User Guide: ${guidePageUrl}`,
        `Download PDF Guide: ${guidePdfUrl}`,
      ].join('\n'),
    });
  }

  @OnEvent('approval.requested', { async: true })
  async handleApprovalRequested(event: ApprovalRequestedEvent) {
    if (!this.prisma) return;

    try {
      const isOtpApproval = event.type === 'OTP_EXTRACTION';
      const targetVault = !isOtpApproval
        ? await resolveTargetVaultOwner(
            this.prisma,
            event.organizationId,
            event.requestPayload as any,
          )
        : null;

      let recipientEmails: string[] = [];
      if (isOtpApproval) {
        const owners = await this.prisma.organizationMember.findMany({
          where: {
            organizationId: event.organizationId,
            removedAt: null,
            role: 'OWNER',
            userId: { not: event.requesterId },
          },
          select: { user: { select: { email: true } } },
        });
        recipientEmails = [
          ...new Set(
            owners
              .map((m) => m.user?.email)
              .filter((e): e is string => Boolean(e)),
          ),
        ];
      } else if (
        targetVault?.isMemberOwned &&
        targetVault.createdBy &&
        targetVault.createdBy !== event.requesterId
      ) {
        const ownerMember = await this.prisma.organizationMember.findUnique({
          where: {
            organizationId_userId: {
              organizationId: event.organizationId,
              userId: targetVault.createdBy,
            },
          },
          select: { removedAt: true, user: { select: { email: true } } },
        });
        if (
          ownerMember &&
          ownerMember.removedAt === null &&
          ownerMember.user?.email
        ) {
          recipientEmails = [ownerMember.user.email];
        }
      } else {
        const reviewers = await this.prisma.organizationMember.findMany({
          where: {
            organizationId: event.organizationId,
            removedAt: null,
            role: { in: ['OWNER', 'ADMIN'] },
            userId: { not: event.requesterId },
          },
          select: { user: { select: { email: true } } },
        });
        recipientEmails = [
          ...new Set(
            reviewers
              .map((m) => m.user?.email)
              .filter((e): e is string => Boolean(e)),
          ),
        ];
      }

      if (recipientEmails.length === 0) return;

      const [org, requester, resourceLabel] = await Promise.all([
        this.prisma.organization.findUnique({
          where: { id: event.organizationId },
          select: { name: true },
        }),
        this.prisma.user.findUnique({
          where: { id: event.requesterId },
          select: { fullName: true, email: true },
        }),
        this.resolveResourceLabel(event.requestPayload as any),
      ]);

      const requesterLabel =
        requester?.fullName || requester?.email || 'A team member';
      const orgName = org?.name || 'your WITHUS workspace';
      const approvalsUrl = `${this.appUrl}/approvals`;
      const subject = isOtpApproval
        ? `OTP approval needed for ${requesterLabel} (${orgName})`
        : `Access request from ${requesterLabel} (${orgName})`;
      const text = isOtpApproval
        ? `${requesterLabel} is waiting on your approval to extract a login OTP for ${resourceLabel} in ${orgName}.\n\nApprove or decline now: ${approvalsUrl}`
        : `${requesterLabel} requested delegated access to ${resourceLabel} in ${orgName}.\n\nReview pending requests: ${approvalsUrl}`;

      await Promise.all(
        recipientEmails.map((to) =>
          this.mailer.send({
            to,
            subject,
            html: this.buildApprovalRequestEmailHtml(
              requesterLabel,
              orgName,
              resourceLabel,
              approvalsUrl,
              event.approvalId,
              isOtpApproval,
            ),
            text,
          }),
        ),
      );
    } catch (err) {
      this.logger.error(
        `Failed to process approval.requested notification for ${event.approvalId}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  private async resolveResourceLabel(payload?: {
    scope?: string;
    resourceId?: string;
    integrationProvider?: string;
  }): Promise<string> {
    if (!this.prisma || !payload) return 'a protected resource';
    if (payload.scope === 'INTEGRATION') {
      return payload.integrationProvider
        ? `${payload.integrationProvider} integration`
        : 'an integration';
    }
    if (payload.scope === 'VAULT' && payload.resourceId) {
      const vault = await this.prisma.vault.findUnique({
        where: { id: payload.resourceId },
        select: { name: true },
      });
      return vault?.name ? `vault "${vault.name}"` : 'a vault';
    }
    if (payload.resourceId) {
      const secret = await this.prisma.secret.findUnique({
        where: { id: payload.resourceId },
        select: { name: true, vault: { select: { name: true } } },
      });
      if (secret?.vault?.name) {
        return `${secret.name} (in vault "${secret.vault.name}")`;
      }
      if (secret?.name) return secret.name;
    }
    return 'a vault secret';
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private buildApprovalRequestEmailHtml(
    requester: string,
    orgName: string,
    resourceLabel: string,
    approvalsUrl: string,
    approvalId: string,
    isOtpApproval = false,
  ): string {
    const safeRequester = this.escapeHtml(requester);
    const safeOrg = this.escapeHtml(orgName);
    const safeResource = this.escapeHtml(resourceLabel);
    const heading = isOtpApproval
      ? 'OTP Extraction Approval Needed'
      : 'New Delegated Access Request';
    const messageHtml = isOtpApproval
      ? `<strong>${safeRequester}</strong> is trying to sign in and needs your approval to read the one-time verification code for <strong>${safeResource}</strong> in <strong>${safeOrg}</strong>.`
      : `<strong>${safeRequester}</strong> requested temporary access to <strong>${safeResource}</strong> in <strong>${safeOrg}</strong>.`;
    return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #f8fafc; margin: 0; padding: 40px 16px;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 480px; margin: 0 auto;">
    <tr>
      <td style="background-color: #ffffff; padding: 36px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="font-size: 18px; font-weight: 700; color: #09090b; margin: 0 0 12px 0;">${heading}</h2>
        <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 20px 0;">
          ${messageHtml}
        </p>
        <div style="text-align: center; margin-bottom: 24px;">
          <a href="${approvalsUrl}" target="_blank" style="display: inline-block; background-color: #09090b; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 11px 24px; border-radius: 6px;">
            Review Request &rarr;
          </a>
        </div>
        <p style="font-size: 11px; color: #94a3b8; margin: 0;">Ref: ${this.escapeHtml(approvalId.slice(0, 8))}</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  private buildInviteEmailHtml(params: {
    inviteUrl: string;
    guidePageUrl: string;
    guidePdfUrl: string;
    rawToken?: string;
    orgName?: string;
    inviterLabel?: string;
  }): string {
    const {
      inviteUrl,
      guidePageUrl,
      guidePdfUrl,
      rawToken,
      orgName,
      inviterLabel,
    } = params;
    const uniqueRef = rawToken
      ? rawToken.slice(-8)
      : Math.random().toString(36).slice(-6);
    const safeOrgName = orgName ? this.escapeHtml(orgName) : null;
    const safeInviter = inviterLabel ? this.escapeHtml(inviterLabel) : null;
    const introHtml =
      safeInviter && safeOrgName
        ? `<strong style="color: #09090b;">${safeInviter}</strong> invited you to collaborate in <strong style="color: #09090b;">${safeOrgName}</strong> on WITHUS. Sign in to shared tools securely with zero raw password exposure.`
        : safeOrgName
          ? `You have been invited to collaborate in <strong style="color: #09090b;">${safeOrgName}</strong> on WITHUS. Sign in to shared tools securely with zero raw password exposure.`
          : `You have been invited to collaborate on <strong style="color: #09090b;">WITHUS</strong>. Manage delegated credentials securely with zero raw password exposure.`;

    return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>You've been invited to WITHUS</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 48px 16px; -webkit-font-smoothing: antialiased;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 520px; margin: 0 auto;">
    <tr>
      <td style="background-color: #ffffff; padding: 40px 36px; border: 1px solid #e2e8f0; border-radius: 12px; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.03);">

        <!-- Header Brand Logo -->
        <div style="text-align: center; margin-bottom: 28px;">
          <div style="display: inline-block; background-color: #09090b; color: #ffffff; padding: 8px 18px; border-radius: 6px; font-size: 15px; font-weight: 800; letter-spacing: 0.04em;">
            WITHUS &nbsp;<span style="color: #ffffff !important; font-style: normal; display: inline-block;">✴&#xFE0E;</span>
          </div>
        </div>

        <!-- Heading -->
        <h1 style="font-size: 20px; font-weight: 700; color: #09090b; margin: 0 0 10px 0; text-align: center; letter-spacing: -0.02em;">
          ${safeOrgName ? `Join ${safeOrgName} on WITHUS` : "You've been invited to join the team"}
        </h1>

        <!-- Subheading -->
        <p style="font-size: 14px; color: #64748b; margin: 0 0 28px 0; text-align: center; line-height: 1.55; font-weight: 400;">
          ${introHtml}
        </p>

        <!-- CTA Button -->
        <div style="text-align: center; margin-bottom: 24px;">
          <a href="${inviteUrl}" target="_blank" style="display: inline-block; background-color: #09090b; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 12px 28px; border-radius: 6px; border: 1px solid #09090b;">
            Accept Invitation &rarr;
          </a>
        </div>

        <!-- Expiry Notice -->
        <div style="background-color: #f8fafc; padding: 10px 14px; margin-bottom: 24px; text-align: center; border: 1px solid #e2e8f0; border-radius: 6px;">
          <p style="font-size: 12px; color: #64748b; margin: 0; line-height: 1.5; font-weight: 500;">
            ⏳ This link expires in <strong>3 days</strong>.
          </p>
        </div>

        <!-- Onboarding User Guide & Quick Start -->
        <div style="background-color: #f8fafc; padding: 18px 20px; margin-bottom: 24px; border: 1px solid #e2e8f0; border-radius: 10px;">
          <p style="font-size: 12px; font-weight: 700; color: #09090b; margin: 0 0 8px 0; text-transform: uppercase; letter-spacing: 0.04em;">
            How to Get Started (User Guide)
          </p>
          <p style="font-size: 12px; color: #475569; margin: 0 0 12px 0; line-height: 1.55;">
            1. Click <strong>Accept Invitation</strong> to create your WITHUS profile (or sign in).<br />
            2. Install the <a href="https://chromewebstore.google.com/detail/withus-vault/ecelghkaoeljmiljchcefnhchbcfmoge" target="_blank" style="color: #0071e3; text-decoration: underline;">WithUs Vault Chrome extension</a>.<br />
            3. Sign in to the extension with the same WITHUS credentials.<br />
            4. Open your assigned platform — WITHUS handles logins and email codes automatically.
          </p>
          <div style="text-align: center; padding-top: 4px;">
            <a href="${guidePageUrl}" target="_blank" style="display: inline-block; background-color: #0071e3; color: #ffffff; font-size: 12px; font-weight: 600; text-decoration: none; padding: 9px 16px; border-radius: 6px; margin: 4px 4px;">
              Open User Guide &rarr;
            </a>
            <a href="${guidePdfUrl}" target="_blank" style="display: inline-block; background-color: #ffffff; color: #09090b; font-size: 12px; font-weight: 600; text-decoration: none; padding: 9px 16px; border-radius: 6px; border: 1px solid #cbd5e1; margin: 4px 4px;">
              Download PDF Guide
            </a>
          </div>
        </div>

        <!-- Link Fallback -->
        <p style="font-size: 11px; color: #94a3b8; text-align: center; margin: 0 0 24px 0; word-break: break-all; line-height: 1.5;">
          If the button doesn't work, copy and paste this URL into your browser:<br />
          <a href="${inviteUrl}" style="color: #2563eb; text-decoration: underline;">${inviteUrl}</a>
        </p>

        <hr style="border: none; border-top: 1px solid #f1f5f9; margin: 24px 0 20px 0;" />

        <!-- Footer -->
        <p style="font-size: 11px; color: #94a3b8; text-align: center; margin: 0; font-weight: 400;">
          © WITHUS &mdash; Enterprise Delegated Access Platform
        </p>
        
        <!-- Unique Ref to prevent Gmail thread content trimming (...) -->
        <div style="display: none !important; font-size: 1px; color: #ffffff; line-height: 1px; max-height: 0px; max-width: 0px; opacity: 0; overflow: hidden; mso-hide: all;">
          [ref:${uniqueRef}]
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }
}
