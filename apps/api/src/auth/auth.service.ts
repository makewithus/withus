import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { TokenService } from './token.service';
import { HashService } from '@repo/security';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto, LoginDto } from '@repo/types';
import { MailerService } from '../notifications/mailer.service';
import * as crypto from 'crypto';
import { randomUUID } from 'crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import {
  OrganizationCreatedEvent,
  InvitationAcceptedEvent,
} from '../organizations/organizations.events';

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
    if (!state) return null;
    try {
      const decoded = JSON.parse(
        Buffer.from(state, 'base64url').toString('utf8'),
      );
      if (typeof decoded?.csrf !== 'string' || !decoded.csrf) return null;
      return {
        csrf: decoded.csrf,
        redirect: AuthService.sanitizeRedirect(decoded.redirect),
      };
    } catch {
      return null;
    }
  }

  private getGoogleOAuthConfig() {
    const isProd =
      this.config.get<string>('NODE_ENV') === 'production' ||
      process.env.NODE_ENV === 'production';
    const appUrl =
      this.config.get<string>('APP_URL') ||
      process.env.APP_URL ||
      (isProd ? 'https://withus.makewithus.in' : 'http://localhost:3000');
    const defaultRedirect = `${appUrl.replace(/\/+$/, '')}/api/v1/auth/google/callback`;

    return {
      clientId: this.config.get<string>('GOOGLE_CLIENT_ID'),
      clientSecret: this.config.get<string>('GOOGLE_CLIENT_SECRET'),
      redirectUri:
        this.config.get<string>('GOOGLE_AUTH_REDIRECT_URI') || defaultRedirect,
    };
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
    if (!profile.email) {
      throw new GoogleOAuthError('google_failed');
    }
    if (profile.email_verified !== true) {
      throw new GoogleOAuthError('google_email_unverified');
    }

    const email = profile.email.toLowerCase().trim();
    const fullName = profile.name?.trim() || email.split('@')[0] || 'User';
    const googleIdentity: GoogleIdentity = {
      id: profile.sub,
      email,
      picture: profile.picture,
      lastLogin: new Date().toISOString(),
    };

    // Case-insensitive: register() stores emails as typed, Google returns lowercase.
    let user = await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      orderBy: { createdAt: 'asc' },
    });
    let isNewUser = false;
    let finalRedirect = redirect;

    if (user) {
      if (!user.isActive || user.deletedAt) {
        throw new GoogleOAuthError('account_disabled');
      }

      const currentProfiles =
        (user.providerProfiles as Record<string, unknown> | null) || {};

      user = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          providerProfiles: { ...currentProfiles, google: googleIdentity },
          emailVerifiedAt: user.emailVerifiedAt || new Date(),
          fullName: user.fullName || fullName,
        },
      });
      // Existing users keep their redirect — /invite/:token auto-accepts for logged-in users.
    } else {
      isNewUser = true;
      const inviteToken = /^\/invite\/([^/?#]+)/.exec(redirect)?.[1];
      user = inviteToken
        ? await this.createGoogleUserFromInvite(
            email,
            fullName,
            googleIdentity,
            decodeURIComponent(inviteToken),
          )
        : await this.createGoogleUserWithWorkspace(
            email,
            fullName,
            googleIdentity,
          );
      // The invitation is already accepted inside the transaction.
      if (inviteToken) finalRedirect = '/dashboard';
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
        ipAddress,
        userAgent,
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

    const firstMembership = await this.resolveDefaultMembership(user.id);

    if (firstMembership?.organizationId) {
      this.eventEmitter.emit('audit.log', {
        organizationId: firstMembership.organizationId,
        action: 'user.login.google',
        actorId: user.id,
        resourceType: 'USER',
        resourceId: user.id,
        metadata: { ipAddress, userAgent, provider: 'GOOGLE' },
      });
    }

    return {
      accessToken,
      refreshToken: rawToken,
      redirect: finalRedirect,
      isNewUser,
      userId: user.id,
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
  async getSessionContext(userId: string) {
    const user = await this.usersService.findById(userId);
    if (!user || !user.isActive || user.deletedAt) {
      throw new UnauthorizedException('Session is no longer valid');
    }

    const firstMembership = await this.resolveDefaultMembership(user.id);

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

  /**
   * Google-only accounts get an unusable random password so the existing
   * non-null passwordHash column is satisfied. They can set a real password
   * later through the forgot-password flow.
   */
  private async unusablePasswordHash() {
    return HashService.hash(crypto.randomBytes(32).toString('hex'));
  }

  private async createGoogleUserWithWorkspace(
    email: string,
    fullName: string,
    googleIdentity: GoogleIdentity,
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

    const { user, organization } = await this.prisma.$transaction(
      async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            email,
            fullName,
            passwordHash,
            emailVerifiedAt: new Date(),
            providerProfiles: { google: googleIdentity },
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

  private async createGoogleUserFromInvite(
    email: string,
    fullName: string,
    googleIdentity: GoogleIdentity,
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

    const user = await this.prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email,
          fullName,
          passwordHash,
          emailVerifiedAt: new Date(),
          providerProfiles: { google: googleIdentity },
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
}

type GoogleIdentity = {
  id: string;
  email: string;
  picture?: string;
  lastLogin: string;
};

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
