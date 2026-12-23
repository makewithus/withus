import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { UsersService } from '../users/users.service';
import { TokenService } from './token.service';
import { HashService } from '@repo/security';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto, LoginDto, AuthProvidersAvailability } from '@repo/types';
import { MailerService } from '../notifications/mailer.service';
import * as crypto from 'crypto';
import { randomUUID } from 'crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import {
  OrganizationCreatedEvent,
  InvitationAcceptedEvent,
} from '../organizations/organizations.events';

const EMAIL_OTP_TTL_MS = 10 * 60 * 1000;
const EMAIL_OTP_COOLDOWN_MS = 60 * 1000;
const EMAIL_OTP_HOUR_MS = 60 * 60 * 1000;
const EMAIL_OTP_MAX_PER_HOUR = 5;
const EMAIL_OTP_MAX_ATTEMPTS = 5;
const EMAIL_OTP_KIND = 'EMAIL_OTP';
const EMAIL_OTP_GENERIC_MSG =
  'If that email is registered, we sent a 6-digit sign-in code.';

// Prisma's insensitive `equals` compiles to ILIKE, where `_` and `%` in an email are wildcards.
const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');

const ENTERPRISE_USER_LIMITS: Record<string, number> = {
  FREE: 2,
  PRO: 5,
  BUSINESS: 15,
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly tokenService: TokenService,
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
    private readonly eventEmitter: EventEmitter2,
    private readonly config: ConfigService,
  ) {}

  async register(dto: RegisterDto, ipAddress?: string, userAgent?: string) {
    const existing = await this.usersService.findByEmail(dto.email);
    if (existing) {
      throw new BadRequestException('Email already in use');
    }

    // Determine the onboarding mode
    const isInviteFlow = !!dto.inviteToken;
    const isNewOrgFlow = !!dto.companyName;

    if (!isInviteFlow && !isNewOrgFlow) {
      throw new BadRequestException(
        'Either a company name or a valid invite token is required.',
      );
    }

    const passwordHash = await HashService.hash(dto.password);

    // --- Invite flow: validate invitation before writing anything ---
    let invitation: any = null;
    if (isInviteFlow) {
      const tokenHash = crypto
        .createHash('sha256')
        .update(dto.inviteToken!)
        .digest('hex');
      invitation = await this.prisma.organizationInvitation.findUnique({
        where: { tokenHash },
      });
      if (!invitation) {
        throw new BadRequestException('Invalid or expired invitation link.');
      }
      if (invitation.status !== 'PENDING') {
        throw new BadRequestException(
          `This invitation has already been ${invitation.status.toLowerCase()}.`,
        );
      }
      if (new Date() > invitation.expiresAt) {
        throw new BadRequestException(
          'This invitation link has expired. Please ask the admin to resend it.',
        );
      }
      // Verify the invited email matches the registering email
      if (invitation.email.toLowerCase() !== dto.email.toLowerCase()) {
        throw new BadRequestException(
          'This invitation was sent to a different email address.',
        );
      }
    }

    // --- New org flow: generate unique slug ---
    let slug: string | null = null;
    if (isNewOrgFlow) {
      const baseSlug = dto
        .companyName!.toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)+/g, '');
      slug = baseSlug;
      const existingOrg = await this.prisma.organization.findUnique({
        where: { slug },
      });
      if (existingOrg) {
        slug = `${baseSlug}-${randomUUID().substring(0, 6)}`;
      }
    }

    // --- Atomic transaction ---
    const { user, organization } = await this.prisma.$transaction(
      async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            email: dto.email,
            fullName: dto.fullName,
            passwordHash,
          },
        });

        let createdOrg: any = null;

        if (isInviteFlow && invitation) {
          // Mark invitation ACCEPTED and create member record
          await tx.organizationInvitation.update({
            where: { id: invitation.id },
            data: { status: 'ACCEPTED', updatedBy: createdUser.id },
          });
          await tx.organizationMember.create({
            data: {
              organizationId: invitation.organizationId,
              userId: createdUser.id,
              role: 'MEMBER', // Default role — admin can promote later
              invitedBy: invitation.invitedBy,
              createdBy: createdUser.id,
              updatedBy: createdUser.id,
            },
          });
          createdOrg = await tx.organization.findUnique({
            where: { id: invitation.organizationId },
          });
        } else {
          // Create a brand-new organization with OWNER role
          createdOrg = await tx.organization.create({
            data: {
              name: dto.companyName!,
              slug: slug!,
              createdBy: createdUser.id,
            },
          });
          await tx.organizationMember.create({
            data: {
              userId: createdUser.id,
              organizationId: createdOrg.id,
              role: 'OWNER',
            },
          });
        }

        return {
          user: createdUser,
          organization: createdOrg
            ? { ...createdOrg, role: isInviteFlow ? 'MEMBER' : 'OWNER' }
            : null,
        };
      },
    );

    if (isInviteFlow && invitation) {
      this.eventEmitter.emit(
        'invitation.accepted',
        new InvitationAcceptedEvent(invitation.organizationId, user.id),
      );
    } else if (organization) {
      this.eventEmitter.emit(
        'organization.created',
        new OrganizationCreatedEvent(
          organization.id,
          organization.name,
          user.id,
        ),
      );
    }

    const newFamilyId = randomUUID();
    const accessToken = this.tokenService.generateAccessToken(
      user.id,
      user.email,
      newFamilyId,
    );
    const { refreshToken, rawToken } = this.generateRefreshToken();

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refreshToken.hash,
        familyId: newFamilyId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
        ipAddress,
        userAgent,
      },
    });

    return {
      accessToken,
      refreshToken: rawToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
      },
      organization,
    };
  }

  async login(
    dto: LoginDto,
    ipAddress?: string,
    userAgent?: string,
    isExtension: boolean = false,
  ) {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user || !user.isActive || user.deletedAt) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const isMatch = await HashService.verify(user.passwordHash, dto.password);
    if (!isMatch) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const { refreshToken, rawToken } = this.generateRefreshToken();
    const newLoginFamilyId = randomUUID();

    // ── One Active Session Per User (Scoped by Client Type) ──────────────────
    // Web logins displace previous Web logins.
    // Extension logins displace previous Extension logins.
    // This allows a user to be logged into both the Web Dashboard and the
    // Browser Extension simultaneously, without kicking each other out.
    const clientFilter = isExtension
      ? { deviceInfo: { path: ['client'], equals: 'extension' } }
      : { NOT: { deviceInfo: { path: ['client'], equals: 'extension' } } };

    await this.prisma.refreshToken.updateMany({
      where: {
        userId: user.id,
        isRevoked: false,
        expiresAt: { gt: new Date() },
        ...clientFilter,
      },
      data: {
        isRevoked: true,
        revokedAt: new Date(),
        replacedByTokenId: 'SESSION_DISPLACED', // Sentinel — not a family replay
      },
    });

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refreshToken.hash,
        familyId: newLoginFamilyId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
        ipAddress,
        userAgent,
        deviceInfo: { client: isExtension ? 'extension' : 'web' },
      },
    });

    const accessToken = this.tokenService.generateAccessToken(
      user.id,
      user.email,
      newLoginFamilyId, // Embed familyId so session-status can verify this exact session
    );

    // Fetch the user's active primary organization
    const firstMembership = await this.resolveDefaultMembership(user.id);

    // ─── Login tracking (Phase 1D) ────────────────────────────────────────────
    // Write lastLoginAt — additive, fire-and-forget, non-blocking.
    // Emit user.login to AuditEvent for security audit visibility.
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    if (firstMembership?.organizationId) {
      this.eventEmitter.emit('audit.log', {
        organizationId: firstMembership.organizationId,
        action: 'user.login',
        actorId: user.id,
        resourceType: 'USER',
        resourceId: user.id,
        metadata: { ipAddress, userAgent },
      });
    }

    return {
      accessToken,
      refreshToken: rawToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        isSuperAdmin: user.isSuperAdmin ?? false, // Platform-level flag — separate from org RBAC
      },
      organization: firstMembership
        ? { ...firstMembership.organization, role: firstMembership.role }
        : null,
    };
  }

  async refresh(oldRawToken: string, ipAddress?: string, userAgent?: string) {
    const oldHash = crypto
      .createHash('sha256')
      .update(oldRawToken)
      .digest('hex');
    const oldTokenRecord = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: oldHash },
      include: { user: true },
    });

    if (!oldTokenRecord) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (oldTokenRecord.isRevoked) {
      // ── Distinguish: Login Displacement vs. Replay Attack ─────────────────
      // If replacedByTokenId === 'SESSION_DISPLACED', this token was revoked
      // because the user logged in on another device — not a security breach.
      // Show a friendly "new login detected" message instead of security alert.
      if (oldTokenRecord.replacedByTokenId === 'SESSION_DISPLACED') {
        this.logger.log(
          `Session displaced for user ${oldTokenRecord.userId} — new device login`,
        );
        throw new UnauthorizedException('SESSION_DISPLACED');
      }

      this.logger.warn(
        `Refresh token reuse detected for user ${oldTokenRecord.userId} in family ${oldTokenRecord.familyId}`,
      );
      // Replay attack! Revoke entire family
      await this.prisma.refreshToken.updateMany({
        where: { familyId: oldTokenRecord.familyId },
        data: { isRevoked: true, revokedAt: new Date() },
      });
      throw new UnauthorizedException(
        'Session compromised. Please login again.',
      );
    }

    if (
      new Date() > oldTokenRecord.expiresAt ||
      !oldTokenRecord.user.isActive
    ) {
      throw new UnauthorizedException('Session expired');
    }

    // Valid - rotate
    const { refreshToken: newRt, rawToken } = this.generateRefreshToken();

    await this.prisma.$transaction([
      this.prisma.refreshToken.update({
        where: { id: oldTokenRecord.id },
        data: {
          isRevoked: true,
          lastUsedAt: new Date(),
          replacedByTokenId: newRt.hash,
        }, // Replaced by token hash as reference for now
      }),
      this.prisma.refreshToken.create({
        data: {
          userId: oldTokenRecord.userId,
          tokenHash: newRt.hash,
          familyId: oldTokenRecord.familyId,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          ipAddress,
          userAgent,
          deviceInfo: oldTokenRecord.deviceInfo as any,
        },
      }),
    ]);

    const accessToken = this.tokenService.generateAccessToken(
      oldTokenRecord.user.id,
      oldTokenRecord.user.email,
      oldTokenRecord.familyId, // Preserve familyId across token rotation
    );
    // Fetch the user's first/default organization
    const firstMembership = await this.prisma.organizationMember.findFirst({
      where: { userId: oldTokenRecord.user.id, removedAt: null },
      include: { organization: true },
      orderBy: { joinedAt: 'asc' },
    });

    return {
      accessToken,
      refreshToken: rawToken,
      user: {
        id: oldTokenRecord.user.id,
        email: oldTokenRecord.user.email,
        fullName: oldTokenRecord.user.fullName,
        isSuperAdmin: oldTokenRecord.user.isSuperAdmin ?? false,
      },
      organization: firstMembership
        ? { ...firstMembership.organization, role: firstMembership.role }
        : null,
    };
  }

  async logout(rawToken: string) {
    const oldHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: oldHash },
      data: { isRevoked: true, revokedAt: new Date() },
    });
    return { success: true };
  }

  /**
   * Initiates a password reset by sending an email with a time-limited token.
   *
   * SECURITY: Always returns { success: true } regardless of whether the email
   * exists — prevents user enumeration attacks. The caller cannot distinguish
   * between a registered and unregistered email.
   *
   * Token expires in 15 minutes. The raw token travels only via email;
   * only the SHA-256 hash is stored in the database.
   */
  async requestPasswordReset(email: string) {
    const user = await this.usersService.findByEmail(email);

    if (user) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto
        .createHash('sha256')
        .update(rawToken)
        .digest('hex');
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

      // Upsert: one active reset token per user at a time
      await this.prisma.passwordResetToken.upsert({
        where: { tokenHash },
        create: { userId: user.id, tokenHash, expiresAt },
        update: { tokenHash, expiresAt, usedAt: null },
      });

      const appUrl = process.env.APP_URL ?? 'http://localhost:3000';
      const resetUrl = `${appUrl}/reset-password?token=${rawToken}`;

      await this.mailer.send({
        to: email,
        subject: 'Reset your WITHUS password',
        html: this.buildPasswordResetEmailHtml(resetUrl),
        text: `Reset your password here: ${resetUrl}\n\nThis link expires in 15 minutes. If you did not request a reset, ignore this email.`,
      });

      this.logger.log(`Password reset requested for user ${user.id}`);
    }

    // Always return success — prevents email enumeration
    return {
      success: true,
      message: 'If that email is registered, a reset link has been sent.',
    };
  }

  /**
   * Validates a reset token and updates the user's password.
   *
   * Security guarantees:
   *   - Token must exist, be unused, and not expired
   *   - Marks token as used atomically
   *   - Invalidates all active refresh tokens on success (forces re-login)
   */
  async resetPassword(rawToken: string, newPassword: string) {
    const tokenHash = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');

    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!record || record.usedAt || record.expiresAt < new Date()) {
      throw new BadRequestException(
        'Password reset link is invalid or has expired.',
      );
    }

    const passwordHash = await HashService.hash(newPassword);

    await this.prisma.$transaction([
      // Mark token as used
      this.prisma.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      // Update password
      this.prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash },
      }),
      // Revoke all refresh tokens — force re-login on all devices
      this.prisma.refreshToken.updateMany({
        where: { userId: record.userId, isRevoked: false },
        data: { isRevoked: true, revokedAt: new Date() },
      }),
    ]);

    this.logger.log(`Password reset completed for user ${record.userId}`);
    return { success: true };
  }

  private buildPasswordResetEmailHtml(resetUrl: string): string {
    return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><title>Reset your WITHUS password</title></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f8fafc; margin: 0; padding: 40px 0;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 480px; margin: 0 auto;">
    <tr>
      <td style="background: #ffffff; border-radius: 12px; padding: 40px; box-shadow: 0 1px 3px rgba(0,0,0,0.08);">
        <div style="text-align: center; margin-bottom: 32px;">
          <div style="display: inline-flex; background: #0f172a; color: white; padding: 8px 16px; border-radius: 8px; font-size: 14px; font-weight: 600;">🔐 WITHUS</div>
        </div>
        <h1 style="font-size: 20px; font-weight: 700; color: #0f172a; margin: 0 0 8px 0; text-align: center;">Reset your password</h1>
        <p style="font-size: 14px; color: #64748b; margin: 0 0 32px 0; text-align: center; line-height: 1.6;">
          Click the button below to set a new password. This link expires in <strong>15 minutes</strong>.
        </p>
        <div style="text-align: center; margin-bottom: 32px;">
          <a href="${resetUrl}" style="display: inline-block; background: #0f172a; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 12px 28px; border-radius: 8px;">Reset Password</a>
        </div>
        <p style="font-size: 12px; color: #94a3b8; text-align: center; margin: 0; line-height: 1.6;">
          If you didn't request a password reset, you can safely ignore this email.<br/>
          Your password will not be changed.
        </p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
        <p style="font-size: 11px; color: #cbd5e1; text-align: center; margin: 0;">WITHUS — Secure Delegated Access Platform</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  private emailOtpTokenHash(email: string): string {
    return crypto
      .createHash('sha256')
      .update(`${EMAIL_OTP_KIND}:${email}`)
      .digest('hex');
  }

  private hashEmailOtpCode(email: string, code: string): string {
    const secret =
      this.config.get<string>('EMAIL_OTP_SECRET') ||
      this.config.get<string>('VAULT_ENCRYPTION_KEY');
    if (!secret) {
      throw new Error(
        'EMAIL_OTP_SECRET or VAULT_ENCRYPTION_KEY must be configured.',
      );
    }
    return crypto
      .createHmac('sha256', secret)
      .update(`${EMAIL_OTP_KIND}:${email}:${code}`)
      .digest('hex');
  }

  private buildEmailOtpHtml(code: string): string {
    return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><title>Your WITHUS sign-in code</title></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f8fafc; margin: 0; padding: 40px 0;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 480px; margin: 0 auto;">
    <tr>
      <td style="background: #ffffff; border-radius: 12px; padding: 40px; box-shadow: 0 1px 3px rgba(0,0,0,0.08);">
        <div style="text-align: center; margin-bottom: 28px;">
          <div style="display: inline-flex; background: #0f172a; color: white; padding: 8px 16px; border-radius: 8px; font-size: 14px; font-weight: 600;">🔐 WITHUS</div>
        </div>
        <h1 style="font-size: 20px; font-weight: 700; color: #0f172a; margin: 0 0 8px 0; text-align: center;">Your sign-in code</h1>
        <p style="font-size: 14px; color: #64748b; margin: 0 0 24px 0; text-align: center; line-height: 1.6;">
          Enter this one-time code to sign in to your WITHUS account. It expires in <strong>10 minutes</strong>.
        </p>
        <div style="text-align: center; margin-bottom: 24px;">
          <div style="display: inline-block; background: #f1f5f9; border: 1px solid #e2e8f0; color: #0f172a; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 28px; font-weight: 700; letter-spacing: 8px; padding: 14px 24px; border-radius: 10px;">${code}</div>
        </div>
        <p style="font-size: 12px; color: #94a3b8; text-align: center; margin: 0; line-height: 1.6;">
          If you didn't request this code, you can safely ignore this email.<br/>
          Never share this code with anyone.
        </p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
        <p style="font-size: 11px; color: #cbd5e1; text-align: center; margin: 0;">WITHUS — Secure Delegated Access Platform</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  /**
   * Requests a passwordless 6-digit email sign-in code for an existing active user.
   * Reuses SsoFlowChallenge (no DB migration), stores only HMAC hash, enforces
   * 60s resend cooldown + 5/hour cap, and always returns a generic response.
   */
  async requestEmailOtp(rawEmail: string, ipAddress?: string) {
    const email = rawEmail.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: { email: { equals: escapeLike(email), mode: 'insensitive' } },
      orderBy: { createdAt: 'asc' },
    });

    if (user && user.isActive && !user.deletedAt) {
      const now = Date.now();
      const tokenHash = this.emailOtpTokenHash(email);
      const existing = await this.prisma.ssoFlowChallenge.findUnique({
        where: { tokenHash },
      });
      const prev = (existing?.payload as Record<string, unknown> | null) ?? {};
      const lastSentAt = Number(prev.lastSentAt ?? 0);
      const prevWindowStart = Number(prev.windowStart ?? 0);
      const prevSentCount = Number(prev.sentCountHour ?? 0);

      const inSameWindow =
        prevWindowStart > 0 && now - prevWindowStart < EMAIL_OTP_HOUR_MS;
      const underCooldown =
        lastSentAt > 0 && now - lastSentAt < EMAIL_OTP_COOLDOWN_MS;
      const overHourlyCap =
        inSameWindow && prevSentCount >= EMAIL_OTP_MAX_PER_HOUR;

      if (!underCooldown && !overHourlyCap) {
        const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
        const payload = {
          codeHash: this.hashEmailOtpCode(email, code),
          attempts: 0,
          maxAttempts: EMAIL_OTP_MAX_ATTEMPTS,
          lastSentAt: now,
          windowStart: inSameWindow ? prevWindowStart : now,
          sentCountHour: inSameWindow ? prevSentCount + 1 : 1,
          ipAddress: ipAddress ?? null,
        };

        await this.prisma.ssoFlowChallenge.upsert({
          where: { tokenHash },
          create: {
            kind: EMAIL_OTP_KIND,
            tokenHash,
            payload,
            expiresAt: new Date(now + EMAIL_OTP_TTL_MS),
            consumedAt: null,
          },
          update: {
            kind: EMAIL_OTP_KIND,
            payload,
            expiresAt: new Date(now + EMAIL_OTP_TTL_MS),
            consumedAt: null,
          },
        });

        // Not awaited: mail latency would reveal which emails are registered. send() never rejects.
        void this.mailer.send({
          to: user.email,
          subject: 'Your WITHUS sign-in code',
          html: this.buildEmailOtpHtml(code),
          text: `Your WITHUS sign-in code is: ${code}\n\nIt expires in 10 minutes. Never share this code with anyone.`,
        });

        this.logger.log(`Email OTP requested for user ${user.id}`);
      }
    }

    return {
      success: true,
      message: EMAIL_OTP_GENERIC_MSG,
      cooldownSeconds: 60,
    };
  }

  /**
   * Verifies a 6-digit email sign-in code with constant-time hash comparison,
   * 5-attempt lockout, and atomic single-use consumption, then issues the same
   * session tokens/cookies and displacement rules as password login().
   */
  async verifyEmailOtp(
    rawEmail: string,
    rawCode: string,
    ipAddress?: string,
    userAgent?: string,
    isExtension: boolean = false,
  ) {
    const email = rawEmail.trim().toLowerCase();
    const code = rawCode.trim();
    const invalidMsg =
      'Invalid or expired sign-in code. Please request a new one.';
    const now = new Date();
    const tokenHash = this.emailOtpTokenHash(email);

    const challenge = await this.prisma.ssoFlowChallenge.findUnique({
      where: { tokenHash },
    });

    if (
      !challenge ||
      challenge.kind !== EMAIL_OTP_KIND ||
      challenge.consumedAt ||
      challenge.expiresAt <= now
    ) {
      throw new UnauthorizedException(invalidMsg);
    }

    const payload = (challenge.payload as Record<string, unknown> | null) ?? {};
    const storedHash =
      typeof payload.codeHash === 'string' ? payload.codeHash : '';
    const attempts = Number(payload.attempts ?? 0);
    const maxAttempts = Number(payload.maxAttempts ?? EMAIL_OTP_MAX_ATTEMPTS);

    if (!storedHash || attempts >= maxAttempts) {
      throw new UnauthorizedException(invalidMsg);
    }

    // Claim the attempt before comparing, so parallel guesses can't share one.
    const reserved = {
      ...payload,
      attempts: attempts + 1,
    } as Prisma.InputJsonObject;
    const claimed = await this.prisma.ssoFlowChallenge.updateMany({
      where: {
        id: challenge.id,
        consumedAt: null,
        payload: { equals: challenge.payload as Prisma.InputJsonObject },
      },
      data: { payload: reserved },
    });
    if (claimed.count !== 1) {
      throw new UnauthorizedException(invalidMsg);
    }

    const candidateHash = this.hashEmailOtpCode(email, code);
    const storedBuf = Buffer.from(storedHash, 'utf8');
    const candidateBuf = Buffer.from(candidateHash, 'utf8');
    const matches =
      storedBuf.length === candidateBuf.length &&
      crypto.timingSafeEqual(storedBuf, candidateBuf);

    if (!matches) {
      if (attempts + 1 >= maxAttempts) {
        // A resend reuses this row; the payload match keeps us from consuming the new code.
        await this.prisma.ssoFlowChallenge.updateMany({
          where: {
            id: challenge.id,
            consumedAt: null,
            payload: { equals: reserved },
          },
          data: { consumedAt: now },
        });
      }
      throw new UnauthorizedException(invalidMsg);
    }

    const consumed = await this.prisma.ssoFlowChallenge.updateMany({
      where: {
        id: challenge.id,
        consumedAt: null,
        expiresAt: { gt: now },
        payload: { equals: reserved },
      },
      data: { consumedAt: now },
    });
    if (consumed.count !== 1) {
      throw new UnauthorizedException(invalidMsg);
    }

    const user = await this.prisma.user.findFirst({
      where: { email: { equals: escapeLike(email), mode: 'insensitive' } },
      orderBy: { createdAt: 'asc' },
    });
    if (!user || !user.isActive || user.deletedAt) {
      throw new UnauthorizedException(invalidMsg);
    }

    const { refreshToken, rawToken } = this.generateRefreshToken();
    const newLoginFamilyId = randomUUID();
    const clientFilter = isExtension
      ? { deviceInfo: { path: ['client'], equals: 'extension' } }
      : { NOT: { deviceInfo: { path: ['client'], equals: 'extension' } } };

    await this.prisma.refreshToken.updateMany({
      where: {
        userId: user.id,
        isRevoked: false,
        expiresAt: { gt: new Date() },
        ...clientFilter,
      },
      data: {
        isRevoked: true,
        revokedAt: new Date(),
        replacedByTokenId: 'SESSION_DISPLACED',
      },
    });

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refreshToken.hash,
        familyId: newLoginFamilyId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        ipAddress,
        userAgent,
        deviceInfo: { client: isExtension ? 'extension' : 'web' },
      },
    });

    const accessToken = this.tokenService.generateAccessToken(
      user.id,
      user.email,
      newLoginFamilyId,
    );
    const firstMembership = await this.resolveDefaultMembership(user.id);

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        lastLoginAt: new Date(),
        emailVerifiedAt: user.emailVerifiedAt || new Date(),
      },
    });

    if (firstMembership?.organizationId) {
      this.eventEmitter.emit('audit.log', {
        organizationId: firstMembership.organizationId,
        action: 'user.login',
        actorId: user.id,
        resourceType: 'USER',
        resourceId: user.id,
        metadata: { ipAddress, userAgent, method: 'email_otp' },
      });
    }

    return {
      accessToken,
      refreshToken: rawToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        isSuperAdmin: user.isSuperAdmin ?? false,
      },
      organization: firstMembership
        ? { ...firstMembership.organization, role: firstMembership.role }
        : null,
    };
  }

  /**
   * Checks if the current access token session has been displaced by a new login.
   *
   * Strategy (no new DB columns, no migration):
   *  1. Decode the access token to read userId and iat (issued-at timestamp).
   *  2. Find the newest non-revoked refresh token for that user.
   *  3. If that token was created AFTER the access token's iat → a newer login
   *     occurred after this access token was issued → this session is displaced.
   *
   * This is called by the frontend every 30s to give near-real-time displacement detection.
   */
  async checkSessionStatus(
    accessToken: string,
  ): Promise<{ displaced: boolean }> {
    try {
      // Decode without full verify — we just need the claims, not a security check here
      const payload = this.tokenService.verifyAccessToken(accessToken);
      const userId: string = payload.sub;
      const familyId: string | undefined = payload.fid;

      // Backward compat: old access tokens (before this change) don't have fid.
      // Safe default: return not displaced so existing sessions aren't disrupted.
      if (!familyId) {
        return { displaced: false };
      }

      // Check if this session's exact token family still has an active refresh token.
      // If it was displaced by a new login, the family will have been revoked.
      const activeToken = await this.prisma.refreshToken.findFirst({
        where: {
          familyId,
          isRevoked: false,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });

      // No active token for this family → this session was displaced
      return { displaced: activeToken === null };
    } catch {
      // If token is expired or invalid, return not displaced — let the normal 401 handle it
      return { displaced: false };
    }
  }

  private generateRefreshToken() {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(rawToken).digest('hex');
    return { refreshToken: { hash }, rawToken };
  }

  async getInvitationDetails(token: string) {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const invitation = await this.prisma.organizationInvitation.findUnique({
      where: { tokenHash },
      include: {
        organization: true,
      },
    });

    if (!invitation) {
      return { status: 'INVALID' };
    }

    if (invitation.status !== 'PENDING') {
      return { status: invitation.status }; // 'ACCEPTED' | 'REVOKED'
    }

    if (invitation.expiresAt < new Date()) {
      return { status: 'EXPIRED' };
    }

    const inviter = await this.prisma.user.findUnique({
      where: { id: invitation.invitedBy },
      select: { fullName: true },
    });

    return {
      status: 'PENDING',
      organizationName: invitation.organization.name,
      organizationLogo: null, // Placeholder for future feature
      inviterName: inviter?.fullName || 'Unknown User',
      invitedEmail: invitation.email,
      expiresAt: invitation.expiresAt,
    };
  }

  // ── Google OAuth 2.0 ────────────────────────────────────────────────────────
  // Additive flow. login(), register() and refresh() are intentionally untouched;
  // the session issuance below mirrors login() so both paths behave identically.

  /**
   * Only same-origin relative paths are allowed as post-login destinations.
   * Rejects absolute URLs, protocol-relative (//evil.com) and backslash tricks.
   */
  static sanitizeRedirect(redirect?: unknown): string {
    if (typeof redirect !== 'string' || redirect.length > 512) {
      return '/dashboard';
    }
    if (
      !redirect.startsWith('/') ||
      redirect.startsWith('//') ||
      /[\\\s]/.test(redirect)
    ) {
      return '/dashboard';
    }
    return redirect;
  }

  /** Decodes the OAuth `state` param. Returns null if it is malformed. */
  static parseGoogleState(
    state?: string,
  ): { redirect: string; csrf: string } | null {
    const parsed = AuthService.parseOAuthState(state);
    return parsed ? { csrf: parsed.csrf, redirect: parsed.redirect } : null;
  }

  /** Decodes OAuth `state` (also preserves optional `client` e.g. 'mobile'). */
  static parseOAuthState(
    state?: string,
  ): { redirect: string; csrf: string; client?: string } | null {
    if (!state) return null;
    try {
      const decoded = JSON.parse(
        Buffer.from(state, 'base64url').toString('utf8'),
      );
      if (typeof decoded?.csrf !== 'string' || !decoded.csrf) return null;
      return {
        csrf: decoded.csrf,
        redirect: AuthService.sanitizeRedirect(decoded.redirect),
        ...(decoded.client === 'mobile' ? { client: 'mobile' } : {}),
      };
    } catch {
      return null;
    }
  }

  resolveAppBaseUrl(): string {
    const isProd =
      this.config.get<string>('NODE_ENV') === 'production' ||
      process.env.NODE_ENV === 'production';
    const raw =
      this.config.get<string>('APP_URL') ||
      process.env.APP_URL ||
      (isProd ? 'https://withus.makewithus.in' : 'http://localhost:3000');
    return raw.replace(/\/+$/, '');
  }

  resolveSsoCallbackBaseUrl(): string {
    const override =
      this.config.get<string>('SSO_CALLBACK_BASE_URL') ||
      process.env.SSO_CALLBACK_BASE_URL;
    return (override || this.resolveAppBaseUrl()).replace(/\/+$/, '');
  }

  getAvailableProviders(): AuthProvidersAvailability {
    const { clientId: gId, clientSecret: gSec } = this.getGoogleOAuthConfig();
    const { clientId: msId, clientSecret: msSec } =
      this.getMicrosoftOAuthConfig();
    const { clientId: ghId, clientSecret: ghSec } = this.getGithubOAuthConfig();
    return {
      google: Boolean(gId && gSec),
      microsoft: Boolean(msId && msSec),
      github: Boolean(ghId && ghSec),
      enterpriseSso: true,
    };
  }

  private getGoogleOAuthConfig() {
    const defaultRedirect = `${this.resolveAppBaseUrl()}/api/v1/auth/google/callback`;

    return {
      clientId: this.config.get<string>('GOOGLE_CLIENT_ID'),
      clientSecret: this.config.get<string>('GOOGLE_CLIENT_SECRET'),
      redirectUri:
        this.config.get<string>('GOOGLE_AUTH_REDIRECT_URI') || defaultRedirect,
    };
  }

  private getMicrosoftOAuthConfig() {
    const tenantId = (
      this.config.get<string>('MICROSOFT_TENANT_ID') || 'common'
    ).trim();
    const defaultRedirect = `${this.resolveSsoCallbackBaseUrl()}/api/v1/auth/microsoft/callback`;
    return {
      clientId: this.config.get<string>('MICROSOFT_CLIENT_ID'),
      clientSecret: this.config.get<string>('MICROSOFT_CLIENT_SECRET'),
      tenantId: tenantId || 'common',
      redirectUri:
        this.config.get<string>('MICROSOFT_AUTH_REDIRECT_URI') ||
        defaultRedirect,
    };
  }

  private getGithubOAuthConfig() {
    const defaultRedirect = `${this.resolveSsoCallbackBaseUrl()}/api/v1/auth/github/callback`;
    return {
      clientId: this.config.get<string>('GITHUB_OAUTH_CLIENT_ID'),
      clientSecret: this.config.get<string>('GITHUB_OAUTH_CLIENT_SECRET'),
      redirectUri:
        this.config.get<string>('GITHUB_AUTH_REDIRECT_URI') || defaultRedirect,
    };
  }

  /**
   * Builds the Microsoft OAuth 2.0 authorization URL.
   * Uses CSRF nonce both in state cookie and OIDC ID token `nonce`.
   */
  buildMicrosoftAuthUrl(
    redirect?: string,
    client?: string,
  ): { url: string; csrf: string } {
    const { clientId, clientSecret, tenantId, redirectUri } =
      this.getMicrosoftOAuthConfig();
    if (!clientId || !clientSecret) {
      throw new GoogleOAuthError('microsoft_not_configured');
    }

    const csrf = crypto.randomBytes(32).toString('hex');
    const state = Buffer.from(
      JSON.stringify({
        redirect: AuthService.sanitizeRedirect(redirect),
        csrf,
        ...(client === 'mobile' ? { client: 'mobile' } : {}),
      }),
    ).toString('base64url');

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      response_mode: 'query',
      scope: 'openid email profile User.Read',
      prompt: 'select_account',
      nonce: csrf,
      state,
    });

    return {
      url: `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/authorize?${params.toString()}`,
      csrf,
    };
  }

  async handleMicrosoftAuth(
    code: string,
    redirect: string,
    expectedNonce: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const profile = await this.fetchMicrosoftProfile(code, expectedNonce);
    return this.completeExternalAuth(
      {
        provider: 'microsoft',
        providerUserId: profile.sub,
        email: profile.email,
        emailVerified: profile.emailVerified,
        fullName: profile.name,
        extraProfile: profile.tenantId
          ? { tenantId: profile.tenantId }
          : undefined,
      },
      { redirect, ipAddress, userAgent },
    );
  }

  /**
   * Builds the GitHub OAuth authorization URL.
   */
  buildGithubAuthUrl(
    redirect?: string,
    client?: string,
  ): { url: string; csrf: string } {
    const { clientId, clientSecret, redirectUri } = this.getGithubOAuthConfig();
    if (!clientId || !clientSecret) {
      throw new GoogleOAuthError('github_not_configured');
    }

    const csrf = crypto.randomBytes(32).toString('hex');
    const state = Buffer.from(
      JSON.stringify({
        redirect: AuthService.sanitizeRedirect(redirect),
        csrf,
        ...(client === 'mobile' ? { client: 'mobile' } : {}),
      }),
    ).toString('base64url');

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'read:user user:email',
      state,
    });

    return {
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
      csrf,
    };
  }

  async handleGithubAuth(
    code: string,
    redirect: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const profile = await this.fetchGithubProfile(code);
    return this.completeExternalAuth(
      {
        provider: 'github',
        providerUserId: profile.id,
        email: profile.email,
        emailVerified: profile.emailVerified,
        fullName: profile.name,
        picture: profile.avatarUrl,
        extraProfile: profile.login ? { username: profile.login } : undefined,
      },
      { redirect, ipAddress, userAgent },
    );
  }

  /**
   * Builds the Google OAuth 2.0 authorization URL.
   * Returns the CSRF nonce so the controller can bind it to the browser via cookie;
   * the callback rejects any `state` whose nonce does not match that cookie.
   */
  buildGoogleAuthUrl(redirect?: string): { url: string; csrf: string } {
    const { clientId, redirectUri } = this.getGoogleOAuthConfig();
    if (!clientId) {
      throw new GoogleOAuthError('google_not_configured');
    }

    const csrf = crypto.randomBytes(32).toString('hex');
    const state = Buffer.from(
      JSON.stringify({
        redirect: AuthService.sanitizeRedirect(redirect),
        csrf,
      }),
    ).toString('base64url');

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      prompt: 'select_account',
      state,
    });

    return {
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      csrf,
    };
  }

  /**
   * Exchanges the Google authorization code, finds or creates the user,
   * and issues a session exactly like login() (one active session policy).
   * New users either join the organization they were invited to (when arriving
   * from an /invite/:token link) or get a default "<Name>'s Workspace".
   */
  async handleGoogleAuth(
    code: string,
    redirect: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const profile = await this.fetchGoogleProfile(code);
    return this.completeGoogleAuth(profile, redirect, ipAddress, userAgent);
  }

  /**
   * POST /auth/google/mobile — native mobile Google sign-in.
   * Verifies a Google ID token minted for our own OAuth client (aud = GOOGLE_CLIENT_ID),
   * then runs the exact same find/create + session rules as the web Google flow.
   * Returns the login() response shape so the mobile app stores it like a password login.
   */
  async handleGoogleIdTokenAuth(
    idToken: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const profile = await this.verifyGoogleIdToken(idToken);
    const result = await this.completeGoogleAuth(
      profile,
      '/dashboard',
      ipAddress,
      userAgent,
    );
    const context = await this.getSessionContext(result.userId);
    return {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      user: context.user,
      organization: context.organization,
      isNewUser: result.isNewUser,
    };
  }

  private async completeGoogleAuth(
    profile: {
      sub: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    },
    redirect: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    return this.completeExternalAuth(
      {
        provider: 'google',
        providerUserId: profile.sub,
        email: profile.email ?? '',
        emailVerified: profile.email_verified === true,
        fullName: profile.name,
        picture: profile.picture,
      },
      { redirect, ipAddress, userAgent },
    );
  }

  /**
   * Unified external identity completion across Google, Microsoft, GitHub, OIDC, and SAML 2.0.
   * Enforces verified-email checks, Enterprise SSO domain matching + JIT provisioning/seat limits,
   * invite acceptance, single active web session policy, and security audit logging.
   */
  async completeExternalAuth(
    profile: ExternalAuthProfile,
    opts: {
      redirect: string;
      ipAddress?: string;
      userAgent?: string;
      enterpriseOrg?: {
        organizationId: string;
        domain: string;
        jitAutoProvision: boolean;
        ssoConfigId: string;
      };
    },
  ) {
    const isSso = Boolean(opts.enterpriseOrg);
    const unverifiedCode = isSso
      ? 'sso_email_unverified'
      : profile.provider === 'google'
        ? 'google_email_unverified'
        : `${profile.provider}_email_unverified`;
    const failedCode = isSso
      ? 'sso_failed'
      : profile.provider === 'google'
        ? 'google_failed'
        : `${profile.provider}_failed`;

    if (!profile.email || !profile.email.includes('@')) {
      throw new GoogleOAuthError(failedCode);
    }
    if (profile.emailVerified !== true) {
      throw new GoogleOAuthError(unverifiedCode);
    }

    const email = profile.email.toLowerCase().trim();
    const emailDomain = email.split('@')[1]?.toLowerCase() ?? '';
    if (opts.enterpriseOrg && emailDomain !== opts.enterpriseOrg.domain) {
      this.logger.warn(
        `[SSO] Domain mismatch for org ${opts.enterpriseOrg.organizationId}: expected @${opts.enterpriseOrg.domain}, got @${emailDomain}`,
      );
      throw new GoogleOAuthError('sso_domain_mismatch');
    }

    const fullName = profile.fullName?.trim() || email.split('@')[0] || 'User';
    const providerIdentity: ExternalIdentity = {
      id: profile.providerUserId,
      email,
      ...(profile.picture ? { picture: profile.picture } : {}),
      lastLogin: new Date().toISOString(),
      ...(profile.extraProfile ?? {}),
    };

    // Case-insensitive: register() stores emails as typed, external IdPs return normalized email.
    let user = await this.prisma.user.findFirst({
      where: { email: { equals: escapeLike(email), mode: 'insensitive' } },
      orderBy: { createdAt: 'asc' },
    });
    let isNewUser = false;
    let finalRedirect = opts.redirect;

    if (user) {
      if (!user.isActive || user.deletedAt) {
        throw new GoogleOAuthError('account_disabled');
      }

      const currentProfiles =
        (user.providerProfiles as Record<string, unknown> | null) || {};
      const nextProfiles: Record<string, unknown> = {
        ...currentProfiles,
        [profile.provider]: providerIdentity,
      };
      if (
        profile.provider === 'github' &&
        typeof profile.extraProfile?.username === 'string' &&
        !currentProfiles.githubUsername
      ) {
        nextProfiles.githubUsername = profile.extraProfile.username;
      }

      user = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          providerProfiles: nextProfiles as any,
          emailVerifiedAt: user.emailVerifiedAt || new Date(),
          fullName: user.fullName || fullName,
        },
      });

      if (opts.enterpriseOrg) {
        await this.ensureEnterpriseMembership(
          user.id,
          email,
          opts.enterpriseOrg,
        );
      }
    } else {
      isNewUser = true;
      const inviteToken = /^\/invite\/([^/?#]+)/.exec(opts.redirect)?.[1];
      if (inviteToken) {
        user = await this.createExternalUserFromInvite(
          email,
          fullName,
          profile.provider,
          providerIdentity,
          decodeURIComponent(inviteToken),
        );
        finalRedirect = '/dashboard';
      } else if (opts.enterpriseOrg) {
        user = await this.createExternalUserForEnterpriseSso(
          email,
          fullName,
          profile.provider,
          providerIdentity,
          opts.enterpriseOrg,
        );
      } else {
        user = await this.createExternalUserWithWorkspace(
          email,
          fullName,
          profile.provider,
          providerIdentity,
        );
      }
    }

    const { refreshToken, rawToken } = this.generateRefreshToken();
    const newLoginFamilyId = randomUUID();

    // ── One Active Session Per User (Web login) ──────────────────────────────
    await this.prisma.refreshToken.updateMany({
      where: {
        userId: user.id,
        isRevoked: false,
        expiresAt: { gt: new Date() },
        NOT: { deviceInfo: { path: ['client'], equals: 'extension' } },
      },
      data: {
        isRevoked: true,
        revokedAt: new Date(),
        replacedByTokenId: 'SESSION_DISPLACED',
      },
    });

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refreshToken.hash,
        familyId: newLoginFamilyId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
        ipAddress: opts.ipAddress,
        userAgent: opts.userAgent,
        deviceInfo: { client: 'web' },
      },
    });

    const accessToken = this.tokenService.generateAccessToken(
      user.id,
      user.email,
      newLoginFamilyId,
    );

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const preferredOrgId = opts.enterpriseOrg?.organizationId;
    const activeMembership =
      (preferredOrgId &&
        typeof this.prisma.organizationMember?.findUnique === 'function' &&
        (await this.prisma.organizationMember.findUnique({
          where: {
            organizationId_userId: {
              organizationId: preferredOrgId,
              userId: user.id,
            },
          },
          include: { organization: true },
        }))) ||
      (await this.resolveDefaultMembership(user.id));

    const auditOrgId = preferredOrgId ?? activeMembership?.organizationId;
    if (auditOrgId) {
      this.eventEmitter.emit('audit.log', {
        organizationId: auditOrgId,
        action: `user.login.${profile.provider}`,
        actorId: user.id,
        resourceType: 'USER',
        resourceId: user.id,
        metadata: {
          ipAddress: opts.ipAddress,
          userAgent: opts.userAgent,
          provider: profile.provider.toUpperCase(),
          ...(opts.enterpriseOrg
            ? { ssoConfigId: opts.enterpriseOrg.ssoConfigId }
            : {}),
        },
      });
    }

    return {
      accessToken,
      refreshToken: rawToken,
      redirect: finalRedirect,
      isNewUser,
      userId: user.id,
      preferredOrganizationId: preferredOrgId,
    };
  }

  private async ensureEnterpriseMembership(
    userId: string,
    email: string,
    enterpriseOrg: { organizationId: string; jitAutoProvision: boolean },
  ) {
    const existing = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: enterpriseOrg.organizationId,
          userId,
        },
      },
    });
    if (existing && existing.removedAt === null) {
      return;
    }

    // Check if there is a pending invitation for this org + email first
    const pendingInvite =
      typeof this.prisma.organizationInvitation?.findFirst === 'function'
        ? await this.prisma.organizationInvitation.findFirst({
            where: {
              organizationId: enterpriseOrg.organizationId,
              email: { equals: escapeLike(email), mode: 'insensitive' },
              status: 'PENDING',
              expiresAt: { gt: new Date() },
            },
          })
        : null;

    if (!pendingInvite && !enterpriseOrg.jitAutoProvision) {
      throw new GoogleOAuthError('sso_user_not_invited');
    }

    await this.assertOrgSeatCapacity(enterpriseOrg.organizationId);

    await this.prisma.$transaction(async (tx) => {
      if (pendingInvite) {
        await tx.organizationInvitation.update({
          where: { id: pendingInvite.id },
          data: { status: 'ACCEPTED', updatedBy: userId },
        });
      }
      if (existing) {
        await tx.organizationMember.update({
          where: { id: existing.id },
          data: {
            removedAt: null,
            role: 'MEMBER',
            joinedAt: new Date(),
            updatedBy: userId,
          },
        });
      } else {
        await tx.organizationMember.create({
          data: {
            organizationId: enterpriseOrg.organizationId,
            userId,
            role: 'MEMBER',
            invitedBy: pendingInvite?.invitedBy ?? null,
            createdBy: userId,
            updatedBy: userId,
          },
        });
      }
    });
  }

  private async assertOrgSeatCapacity(organizationId: string) {
    if (typeof this.prisma.organizationMember?.count !== 'function') return;
    const [activeCount, sub] = await Promise.all([
      this.prisma.organizationMember.count({
        where: { organizationId, removedAt: null },
      }),
      typeof this.prisma.subscription?.findUnique === 'function'
        ? this.prisma.subscription.findUnique({
            where: { organizationId },
            select: { plan: true, status: true, currentPeriodEnd: true },
          })
        : Promise.resolve(null),
    ]);

    let effectivePlan = 'FREE';
    if (sub) {
      if (sub.status === 'ACTIVE') effectivePlan = sub.plan;
      else if (
        sub.status === 'CANCELLED' &&
        sub.currentPeriodEnd &&
        sub.currentPeriodEnd > new Date()
      ) {
        effectivePlan = sub.plan;
      }
    }
    const maxSeats = ENTERPRISE_USER_LIMITS[effectivePlan] ?? 2;
    if (activeCount >= maxSeats) {
      throw new GoogleOAuthError('sso_seat_limit_reached');
    }
  }

  async issueMobileExchangeCode(payload: {
    userId: string;
    redirect: string;
    isNewUser: boolean;
    preferredOrganizationId?: string;
    provider: string;
  }): Promise<string> {
    const rawCode = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawCode).digest('hex');
    await this.prisma.ssoFlowChallenge.create({
      data: {
        kind: 'MOBILE_EXCHANGE',
        tokenHash,
        payload,
        expiresAt: new Date(Date.now() + 2 * 60 * 1000),
      },
    });
    return rawCode;
  }

  async redeemMobileExchangeCode(
    rawCode: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    if (!rawCode || typeof rawCode !== 'string' || rawCode.length < 16) {
      throw new UnauthorizedException('Invalid SSO exchange code');
    }
    const tokenHash = crypto.createHash('sha256').update(rawCode).digest('hex');
    const now = new Date();
    const record = await this.prisma.ssoFlowChallenge.findUnique({
      where: { tokenHash },
    });
    if (
      !record ||
      record.kind !== 'MOBILE_EXCHANGE' ||
      record.consumedAt !== null ||
      record.expiresAt <= now
    ) {
      throw new UnauthorizedException('Expired or invalid SSO exchange code');
    }

    const updated = await this.prisma.ssoFlowChallenge.updateMany({
      where: { id: record.id, consumedAt: null },
      data: { consumedAt: now },
    });
    if (updated.count !== 1) {
      throw new UnauthorizedException('SSO exchange code already redeemed');
    }

    const p = record.payload as {
      userId: string;
      isNewUser?: boolean;
      preferredOrganizationId?: string;
      provider?: string;
    };
    const user = await this.usersService.findById(p.userId);
    if (!user || !user.isActive || user.deletedAt) {
      throw new UnauthorizedException('Session is no longer valid');
    }

    const { refreshToken, rawToken } = this.generateRefreshToken();
    const newFamilyId = randomUUID();
    await this.prisma.refreshToken.updateMany({
      where: {
        userId: user.id,
        isRevoked: false,
        expiresAt: { gt: now },
        NOT: { deviceInfo: { path: ['client'], equals: 'extension' } },
      },
      data: {
        isRevoked: true,
        revokedAt: now,
        replacedByTokenId: 'SESSION_DISPLACED',
      },
    });
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refreshToken.hash,
        familyId: newFamilyId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        ipAddress,
        userAgent,
        deviceInfo: { client: 'mobile' },
      },
    });

    const accessToken = this.tokenService.generateAccessToken(
      user.id,
      user.email,
      newFamilyId,
    );
    const context = await this.getSessionContext(
      user.id,
      p.preferredOrganizationId,
    );

    return {
      accessToken,
      refreshToken: rawToken,
      user: context.user,
      organization: context.organization,
      isNewUser: Boolean(p.isNewUser),
    };
  }

  /** Validates a Google ID token with Google's tokeninfo endpoint (checks signature server-side). */
  private async verifyGoogleIdToken(idToken: string) {
    const { clientId } = this.getGoogleOAuthConfig();
    if (!clientId) {
      throw new GoogleOAuthError('google_not_configured');
    }

    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
    );
    if (!res.ok) {
      throw new GoogleOAuthError('google_failed');
    }

    const claims = (await res.json()) as {
      aud?: string;
      iss?: string;
      exp?: string;
      sub?: string;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
      picture?: string;
    };

    const validIssuer =
      claims.iss === 'accounts.google.com' ||
      claims.iss === 'https://accounts.google.com';
    const notExpired = Number(claims.exp) * 1000 > Date.now();
    if (claims.aud !== clientId || !validIssuer || !notExpired || !claims.sub) {
      throw new GoogleOAuthError('google_failed');
    }

    return {
      sub: claims.sub,
      email: claims.email,
      email_verified:
        claims.email_verified === true || claims.email_verified === 'true',
      name: claims.name,
      picture: claims.picture,
    };
  }

  /**
   * Returns the same { user, organization } shape that login() returns, for the
   * currently authenticated user. Used by the OAuth callback page to hydrate the
   * client session without passing profile data through the URL.
   */
  async getSessionContext(userId: string, preferredOrganizationId?: string) {
    const user = await this.usersService.findById(userId);
    if (!user || !user.isActive || user.deletedAt) {
      throw new UnauthorizedException('Session is no longer valid');
    }

    const preferredMembership =
      preferredOrganizationId &&
      typeof this.prisma.organizationMember?.findUnique === 'function'
        ? await this.prisma.organizationMember.findUnique({
            where: {
              organizationId_userId: {
                organizationId: preferredOrganizationId,
                userId: user.id,
              },
            },
            include: { organization: true },
          })
        : null;
    const firstMembership =
      preferredMembership && preferredMembership.removedAt === null
        ? preferredMembership
        : await this.resolveDefaultMembership(user.id);

    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        isSuperAdmin: user.isSuperAdmin ?? false,
      },
      organization: firstMembership
        ? { ...firstMembership.organization, role: firstMembership.role }
        : null,
    };
  }

  /**
   * Resolves the user's default active organization (excluding removed memberships).
   * If an earlier auto-created personal workspace has 0 vaults and a newer active
   * org already has vaults (e.g. an invited org), prefers the first non-empty org.
   */
  private async resolveDefaultMembership(userId: string) {
    if (typeof this.prisma.organizationMember?.findMany === 'function') {
      const memberships = await this.prisma.organizationMember.findMany({
        where: { userId, removedAt: null },
        include: { organization: true },
        orderBy: { joinedAt: 'asc' },
      });
      if (memberships.length <= 1) {
        return memberships[0] ?? null;
      }

      if (typeof this.prisma.vault?.count === 'function') {
        const vaultCounts = await Promise.all(
          memberships.map((m) =>
            this.prisma.vault.count({
              where: { organizationId: m.organizationId, deletedAt: null },
            }),
          ),
        );
        const firstNonEmptyIdx = vaultCounts.findIndex((count) => count > 0);
        if (firstNonEmptyIdx !== -1) {
          return memberships[firstNonEmptyIdx];
        }
      }

      return memberships[memberships.length - 1];
    }

    return this.prisma.organizationMember.findFirst({
      where: { userId, removedAt: null },
      include: { organization: true },
      orderBy: { joinedAt: 'asc' },
    });
  }

  private async fetchGoogleProfile(code: string) {
    const { clientId, clientSecret, redirectUri } = this.getGoogleOAuthConfig();
    if (!clientId || !clientSecret) {
      throw new GoogleOAuthError('google_not_configured');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text().catch(() => '');
      this.logger.error(
        `Google token exchange failed: ${tokenRes.status} ${errText}`,
      );
      throw new GoogleOAuthError('google_failed');
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      throw new GoogleOAuthError('google_failed');
    }

    const profileRes = await fetch(
      'https://openidconnect.googleapis.com/v1/userinfo',
      { headers: { Authorization: `Bearer ${tokenData.access_token}` } },
    );
    if (!profileRes.ok) {
      this.logger.error(`Google userinfo failed: ${profileRes.status}`);
      throw new GoogleOAuthError('google_failed');
    }

    return (await profileRes.json()) as {
      sub: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
  }

  private async fetchMicrosoftProfile(
    code: string,
    expectedNonce: string,
  ): Promise<{
    sub: string;
    email: string;
    emailVerified: boolean;
    name?: string;
    tenantId?: string;
  }> {
    const { clientId, clientSecret, tenantId, redirectUri } =
      this.getMicrosoftOAuthConfig();
    if (!clientId || !clientSecret) {
      throw new GoogleOAuthError('microsoft_not_configured');
    }

    const tokenRes = await fetch(
      `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          scope: 'openid email profile User.Read',
        }).toString(),
      },
    );

    if (!tokenRes.ok) {
      const errText = await tokenRes.text().catch(() => '');
      this.logger.error(
        `Microsoft token exchange failed: ${tokenRes.status} ${errText}`,
      );
      throw new GoogleOAuthError('microsoft_failed');
    }

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      id_token?: string;
    };
    if (!tokenData.id_token) {
      throw new GoogleOAuthError('microsoft_failed');
    }

    const jwks = createRemoteJWKSet(
      new URL(
        `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/discovery/v2.0/keys`,
      ),
    );
    let claims: Record<string, unknown>;
    try {
      const verified = await jwtVerify(tokenData.id_token, jwks, {
        audience: clientId,
      });
      claims = verified.payload as Record<string, unknown>;
    } catch (err: unknown) {
      this.logger.warn(
        `Microsoft ID token verification failed: ${(err as Error).message}`,
      );
      throw new GoogleOAuthError('microsoft_failed');
    }

    const tid = typeof claims.tid === 'string' ? claims.tid : '';
    const expectedIssuer = `https://login.microsoftonline.com/${tid}/v2.0`;
    if (
      !tid ||
      claims.iss !== expectedIssuer ||
      (expectedNonce && claims.nonce !== expectedNonce)
    ) {
      throw new GoogleOAuthError('microsoft_failed');
    }

    // Check Microsoft verified email claim or xms_edov (Email Domain Owner Verified).
    if (claims.email_verified === false || claims.xms_edov === false) {
      throw new GoogleOAuthError('microsoft_email_unverified');
    }

    let email =
      (typeof claims.email === 'string' ? claims.email : '') ||
      (typeof claims.preferred_username === 'string' &&
      !claims.preferred_username.includes('#EXT#')
        ? claims.preferred_username
        : '');
    let name = typeof claims.name === 'string' ? claims.name : undefined;

    if ((!email || !email.includes('@')) && tokenData.access_token) {
      const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (meRes.ok) {
        const me = (await meRes.json()) as {
          mail?: string;
          userPrincipalName?: string;
          displayName?: string;
        };
        const candidate =
          me.mail ||
          (me.userPrincipalName && !me.userPrincipalName.includes('#EXT#')
            ? me.userPrincipalName
            : '');
        if (candidate && candidate.includes('@')) {
          email = candidate;
        }
        if (!name && me.displayName) name = me.displayName;
      }
    }

    const sub = typeof claims.sub === 'string' ? claims.sub : '';
    if (!sub || !email || !email.includes('@')) {
      throw new GoogleOAuthError('microsoft_email_unverified');
    }

    return {
      sub,
      email,
      emailVerified:
        claims.email_verified !== false && claims.xms_edov !== false,
      name,
      tenantId: tid,
    };
  }

  private async fetchGithubProfile(code: string): Promise<{
    id: string;
    email: string;
    emailVerified: boolean;
    name?: string;
    avatarUrl?: string;
    login?: string;
  }> {
    const { clientId, clientSecret, redirectUri } = this.getGithubOAuthConfig();
    if (!clientId || !clientSecret) {
      throw new GoogleOAuthError('github_not_configured');
    }

    const tokenRes = await fetch(
      'https://github.com/login/oauth/access_token',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
        }).toString(),
      },
    );

    if (!tokenRes.ok) {
      this.logger.error(`GitHub token exchange failed: ${tokenRes.status}`);
      throw new GoogleOAuthError('github_failed');
    }

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      error?: string;
    };
    if (!tokenData.access_token) {
      throw new GoogleOAuthError('github_failed');
    }

    const ghHeaders = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'WITHUS-Auth',
    };

    const [userRes, emailsRes] = await Promise.all([
      fetch('https://api.github.com/user', { headers: ghHeaders }),
      fetch('https://api.github.com/user/emails', { headers: ghHeaders }),
    ]);

    if (!userRes.ok || !emailsRes.ok) {
      this.logger.error(
        `GitHub profile fetch failed: user=${userRes.status} emails=${emailsRes.status}`,
      );
      throw new GoogleOAuthError('github_failed');
    }

    const ghUser = (await userRes.json()) as {
      id: number | string;
      login?: string;
      name?: string;
      avatar_url?: string;
    };
    const ghEmails = (await emailsRes.json()) as Array<{
      email: string;
      primary: boolean;
      verified: boolean;
    }>;

    // Require GitHub-verified email; prefer primary verified email.
    const verifiedPrimary = ghEmails.find((e) => e.primary && e.verified);
    const anyVerified = verifiedPrimary ?? ghEmails.find((e) => e.verified);
    if (!anyVerified?.email) {
      throw new GoogleOAuthError('github_email_unverified');
    }

    return {
      id: String(ghUser.id),
      email: anyVerified.email,
      emailVerified: true,
      name: ghUser.name || ghUser.login,
      avatarUrl: ghUser.avatar_url,
      login: ghUser.login,
    };
  }

  /**
   * External-auth-only accounts get an unusable random password so the existing
   * non-null passwordHash column is satisfied. They can set a real password
   * later through the forgot-password flow.
   */
  private async unusablePasswordHash() {
    return HashService.hash(crypto.randomBytes(32).toString('hex'));
  }

  private async createExternalUserWithWorkspace(
    email: string,
    fullName: string,
    provider: string,
    identity: ExternalIdentity,
  ) {
    const passwordHash = await this.unusablePasswordHash();

    const baseSlug =
      fullName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)+/g, '') || 'workspace';
    let slug = baseSlug;
    const existingOrg = await this.prisma.organization.findUnique({
      where: { slug },
    });
    if (existingOrg) {
      slug = `${baseSlug}-${randomUUID().substring(0, 6)}`;
    }

    const providerProfiles: Record<string, unknown> = { [provider]: identity };
    if (provider === 'github' && typeof identity.username === 'string') {
      providerProfiles.githubUsername = identity.username;
    }

    const { user, organization } = await this.prisma.$transaction(
      async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            email,
            fullName,
            passwordHash,
            emailVerifiedAt: new Date(),
            providerProfiles: providerProfiles as any,
          },
        });
        const createdOrg = await tx.organization.create({
          data: {
            name: `${fullName}'s Workspace`,
            slug,
            createdBy: createdUser.id,
          },
        });
        await tx.organizationMember.create({
          data: {
            userId: createdUser.id,
            organizationId: createdOrg.id,
            role: 'OWNER',
          },
        });
        return { user: createdUser, organization: createdOrg };
      },
    );

    this.eventEmitter.emit(
      'organization.created',
      new OrganizationCreatedEvent(organization.id, organization.name, user.id),
    );

    return user;
  }

  private async createExternalUserFromInvite(
    email: string,
    fullName: string,
    provider: string,
    identity: ExternalIdentity,
    inviteToken: string,
  ) {
    const tokenHash = crypto
      .createHash('sha256')
      .update(inviteToken)
      .digest('hex');
    const invitation = await this.prisma.organizationInvitation.findUnique({
      where: { tokenHash },
    });
    if (
      !invitation ||
      invitation.status !== 'PENDING' ||
      new Date() > invitation.expiresAt
    ) {
      throw new GoogleOAuthError('invite_invalid');
    }
    if (invitation.email.toLowerCase() !== email) {
      throw new GoogleOAuthError('invite_email_mismatch');
    }

    const passwordHash = await this.unusablePasswordHash();
    const providerProfiles: Record<string, unknown> = { [provider]: identity };
    if (provider === 'github' && typeof identity.username === 'string') {
      providerProfiles.githubUsername = identity.username;
    }

    const user = await this.prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email,
          fullName,
          passwordHash,
          emailVerifiedAt: new Date(),
          providerProfiles: providerProfiles as any,
        },
      });
      await tx.organizationInvitation.update({
        where: { id: invitation.id },
        data: { status: 'ACCEPTED', updatedBy: createdUser.id },
      });
      await tx.organizationMember.create({
        data: {
          organizationId: invitation.organizationId,
          userId: createdUser.id,
          role: 'MEMBER', // Default role — admin can promote later
          invitedBy: invitation.invitedBy,
          createdBy: createdUser.id,
          updatedBy: createdUser.id,
        },
      });
      return createdUser;
    });

    this.eventEmitter.emit(
      'invitation.accepted',
      new InvitationAcceptedEvent(invitation.organizationId, user.id),
    );

    return user;
  }

  private async createExternalUserForEnterpriseSso(
    email: string,
    fullName: string,
    provider: string,
    identity: ExternalIdentity,
    enterpriseOrg: { organizationId: string; jitAutoProvision: boolean },
  ) {
    const pendingInvite =
      typeof this.prisma.organizationInvitation?.findFirst === 'function'
        ? await this.prisma.organizationInvitation.findFirst({
            where: {
              organizationId: enterpriseOrg.organizationId,
              email: { equals: escapeLike(email), mode: 'insensitive' },
              status: 'PENDING',
              expiresAt: { gt: new Date() },
            },
          })
        : null;

    if (!pendingInvite && !enterpriseOrg.jitAutoProvision) {
      throw new GoogleOAuthError('sso_user_not_invited');
    }

    await this.assertOrgSeatCapacity(enterpriseOrg.organizationId);
    const passwordHash = await this.unusablePasswordHash();

    const user = await this.prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email,
          fullName,
          passwordHash,
          emailVerifiedAt: new Date(),
          providerProfiles: { [provider]: identity } as any,
        },
      });
      if (pendingInvite) {
        await tx.organizationInvitation.update({
          where: { id: pendingInvite.id },
          data: { status: 'ACCEPTED', updatedBy: createdUser.id },
        });
      }
      await tx.organizationMember.create({
        data: {
          organizationId: enterpriseOrg.organizationId,
          userId: createdUser.id,
          role: 'MEMBER',
          invitedBy: pendingInvite?.invitedBy ?? null,
          createdBy: createdUser.id,
          updatedBy: createdUser.id,
        },
      });
      return createdUser;
    });

    if (pendingInvite) {
      this.eventEmitter.emit(
        'invitation.accepted',
        new InvitationAcceptedEvent(enterpriseOrg.organizationId, user.id),
      );
    }

    return user;
  }
}

export type ExternalIdentity = {
  id: string;
  email: string;
  picture?: string;
  lastLogin: string;
  [key: string]: unknown;
};

export interface ExternalAuthProfile {
  provider: 'google' | 'microsoft' | 'github' | 'oidc' | 'saml';
  providerUserId: string;
  email: string;
  emailVerified: boolean;
  fullName?: string;
  picture?: string;
  extraProfile?: Record<string, unknown>;
}

/**
 * Error carrying a stable, user-safe code. The controller passes only the code
 * to the frontend (never raw messages), which maps it to fixed copy.
 */
export class GoogleOAuthError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = 'GoogleOAuthError';
  }
}
export const ExternalAuthError = GoogleOAuthError;
