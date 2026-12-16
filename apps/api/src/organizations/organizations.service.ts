import {
  Injectable,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { CreateOrganizationDto, UpdateOrganizationDto } from '@repo/types';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  OrganizationCreatedEvent,
  MemberInvitedEvent,
  InvitationAcceptedEvent,
} from './organizations.events';
import { ORG_CONFIG } from '@repo/config';
import { SessionsService } from '../sessions/sessions.service';
import { EntitlementService } from '../billing/subscription/entitlement.service';

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    private readonly sessionsService: SessionsService,
    private readonly entitlements: EntitlementService,
  ) {}

  private async generateUniqueSlug(baseName: string): Promise<string> {
    const baseSlug = baseName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    let slug = baseSlug;
    let counter = 1;

    while (true) {
      const exists = await this.prisma.organization.findUnique({
        where: { slug },
      });
      if (!exists) {
        return slug;
      }
      counter++;
      slug = `${baseSlug}-${counter}`;
    }
  }

  async create(userId: string, dto: CreateOrganizationDto) {
    // Enforce maximum organizations per user
    const existingCount = await this.prisma.organizationMember.count({
      where: { userId, removedAt: null },
    });
    if (existingCount >= ORG_CONFIG.MAX_ORGS_PER_USER) {
      throw new BadRequestException(
        `You cannot belong to more than ${ORG_CONFIG.MAX_ORGS_PER_USER} organizations.`,
      );
    }

    const slug = await this.generateUniqueSlug(dto.name);

    const organization = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: dto.name,
          slug,
          createdBy: userId,
          updatedBy: userId,
        },
      });

      await tx.organizationMember.create({
        data: {
          organizationId: org.id,
          userId: userId,
          role: 'OWNER',
          createdBy: userId,
          updatedBy: userId,
        },
      });

      // Seed a FREE Subscription row immediately so that:
      // 1. ComplianceGate shows the mandatory platform-selection popup on first load.
      // 2. confirmPlatformSelection (which calls subscription.update) never hits "Record not found".
      // complianceState starts as PLATFORM_SELECTION_REQUIRED — overrides the schema @default(COMPLIANT)
      // which exists only to protect existing rows during past migrations.
      await tx.subscription.create({
        data: {
          organizationId: org.id,
          plan: 'FREE',
          status: 'FREE',
          complianceState: 'PLATFORM_SELECTION_REQUIRED',
        },
      });

      return org;
    });

    this.eventEmitter.emit(
      'organization.created',
      new OrganizationCreatedEvent(organization.id, organization.name, userId),
    );

    return organization;
  }

  async findAllForUser(userId: string) {
    const memberships = await this.prisma.organizationMember.findMany({
      where: { userId, removedAt: null },
      include: {
        organization: true,
      },
      orderBy: { joinedAt: 'desc' },
    });

    return memberships.map((m) => m.organization);
  }

  async findMembershipsForUser(userId: string) {
    const memberships = await this.prisma.organizationMember.findMany({
      where: { userId, removedAt: null },
      include: {
        organization: true,
      },
      orderBy: { joinedAt: 'desc' },
    });

    return memberships.map((m) => ({
      ...m.organization,
      role: m.role,
    }));
  }

  async findOne(orgId: string) {
    return this.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  }

  async getMembers(orgId: string) {
    const members = await this.prisma.organizationMember.findMany({
      where: { organizationId: orgId, removedAt: null },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            isActive: true,
            providerProfiles: true,
          },
        },
      },
      orderBy: { joinedAt: 'asc' },
    });
    return members;
  }

  async update(userId: string, orgId: string, dto: UpdateOrganizationDto) {
    const updated = await this.prisma.organization.update({
      where: { id: orgId },
      data: {
        ...dto,
        updatedBy: userId,
      },
    });

    if (dto.otpApprovalRequired !== undefined) {
      this.eventEmitter.emit('audit.log', {
        organizationId: orgId,
        actorId: userId,
        action: 'organization.otp_approval_updated',
        resourceType: 'ORGANIZATION',
        resourceId: orgId,
        metadata: { otpApprovalRequired: dto.otpApprovalRequired },
      });
    }

    return updated;
  }

  async invite(userId: string, orgId: string, email: string) {
    // Subscription entitlement check — additive on top of existing RBAC
    await this.entitlements.assertCanAddUser(orgId);

    const rawToken = crypto.randomBytes(16).toString('base64url');
    const tokenHash = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');
    const expiresAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

    await this.prisma.organizationInvitation.upsert({
      where: {
        organizationId_email: {
          organizationId: orgId,
          email,
        },
      },
      update: {
        tokenHash,
        expiresAt,
        status: 'PENDING',
        invitedBy: userId,
        updatedBy: userId,
      },
      create: {
        organizationId: orgId,
        email,
        tokenHash,
        expiresAt,
        invitedBy: userId,
        createdBy: userId,
        updatedBy: userId,
      },
    });

    this.eventEmitter.emit(
      'member.invited',
      new MemberInvitedEvent(orgId, email, userId, rawToken),
    );

    return { rawToken };
  }

  async acceptInvite(userId: string, rawToken: string) {
    const tokenHash = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');

    const invitation = await this.prisma.organizationInvitation.findUnique({
      where: { tokenHash },
    });

    if (!invitation) {
      throw new ConflictException('Invalid invitation token');
    }

    if (invitation.status !== 'PENDING') {
      throw new ConflictException(`Invitation is ${invitation.status}`);
    }

    if (new Date() > invitation.expiresAt) {
      await this.prisma.organizationInvitation.update({
        where: { id: invitation.id },
        data: { status: 'EXPIRED' },
      });
      throw new ConflictException('Invitation expired');
    }

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    if (user.email.toLowerCase() !== invitation.email.toLowerCase()) {
      throw new ConflictException(
        'This invitation was sent to a different email address',
      );
    }

    let memberRole: string = 'MEMBER';
    let joinedOrganization: any = null;

    await this.prisma.$transaction(async (tx) => {
      await tx.organizationInvitation.update({
        where: { id: invitation.id },
        data: { status: 'ACCEPTED', updatedBy: userId },
      });

      const existingMember =
        typeof tx.organizationMember?.findUnique === 'function'
          ? await tx.organizationMember.findUnique({
              where: {
                organizationId_userId: {
                  organizationId: invitation.organizationId,
                  userId,
                },
              },
            })
          : null;

      if (existingMember) {
        if (existingMember.removedAt !== null) {
          // Subscription entitlement check — only consumes a seat if restoring a removed member
          await this.entitlements.assertCanAddUser(invitation.organizationId);
          if (typeof tx.organizationMember.update === 'function') {
            await tx.organizationMember.update({
              where: { id: existingMember.id },
              data: {
                role: 'MEMBER',
                removedAt: null,
                invitedBy: invitation.invitedBy,
                updatedBy: userId,
              },
            });
          }
          memberRole = 'MEMBER';
        } else {
          memberRole = existingMember.role;
        }
      } else {
        // Subscription entitlement check — additive on top of existing RBAC
        // Check here (not only at invite) because the invitee might accept after plan downgrade
        await this.entitlements.assertCanAddUser(invitation.organizationId);

        await tx.organizationMember.create({
          data: {
            organizationId: invitation.organizationId,
            userId: userId,
            role: 'MEMBER',
            invitedBy: invitation.invitedBy,
            createdBy: userId,
            updatedBy: userId,
          },
        });
      }

      if (typeof tx.organization?.findUnique === 'function') {
        joinedOrganization = await tx.organization.findUnique({
          where: { id: invitation.organizationId },
        });
      }
    });

    this.eventEmitter.emit(
      'invitation.accepted',
      new InvitationAcceptedEvent(invitation.organizationId, userId),
    );

    return {
      success: true,
      ...(joinedOrganization
        ? { organization: { ...joinedOrganization, role: memberRole } }
        : {}),
    };
  }

  async getPendingInvitations(orgId: string) {
    return this.prisma.organizationInvitation.findMany({
      where: { organizationId: orgId, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        status: true,
        expiresAt: true,
        createdAt: true,
        invitedBy: true,
      },
    });
  }

  async cancelInvitation(orgId: string, inviteId: string, userId: string) {
    const invite = await this.prisma.organizationInvitation.findFirst({
      where: { id: inviteId, organizationId: orgId, status: 'PENDING' },
    });
    if (!invite) {
      throw new ConflictException('Invitation not found or already processed');
    }
    return this.prisma.organizationInvitation.update({
      where: { id: inviteId },
      data: { status: 'REVOKED', updatedBy: userId },
    });
  }

  async changeMemberRole(
    orgId: string,
    memberId: string,
    role: 'ADMIN' | 'MEMBER',
    requestorId: string,
  ) {
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: memberId, organizationId: orgId, removedAt: null },
    });
    if (!member) throw new ConflictException('Member not found');
    if (member.role === 'OWNER') {
      throw new ConflictException('Cannot change the role of an OWNER');
    }

    // Subscription entitlement check for ADMIN role — additive on top of existing RBAC
    if (role === 'ADMIN') {
      await this.entitlements.assertCanAddAdmin(orgId);
    }

    return this.prisma.organizationMember.update({
      where: { id: memberId },
      data: { role, updatedBy: requestorId },
      include: { user: { select: { id: true, email: true, fullName: true } } },
    });
  }

  async removeMember(orgId: string, memberId: string, requestorId: string) {
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: memberId, organizationId: orgId, removedAt: null },
    });
    if (!member) throw new ConflictException('Member not found');
    if (member.role === 'OWNER') {
      throw new ConflictException('Cannot remove the OWNER of an organization');
    }
    if (member.userId === requestorId) {
      throw new ConflictException('You cannot remove yourself');
    }
    return this.prisma.organizationMember.update({
      where: { id: memberId },
      data: { removedAt: new Date(), updatedBy: requestorId },
    });
  }

  /**
   * Offboard a member: revoke all their WITHUS-controlled access in sequence.
   *
   * NOTE: This is intentionally NOT wrapped in a single Prisma transaction.
   * revokeAllForGrantee() calls external integration providers (GitHub, Vercel,
   * GoDaddy) and emits events — these side-effects cannot be rolled back by
   * a database transaction. Partial-failure handling:
   *   - If session revocation fails for individual sessions, they are marked
   *     REVOKE_FAILED and the scheduler will retry them. The offboard continues.
   *   - If refresh-token revocation fails, it is a non-fatal Prisma error and
   *     is caught — offboarding continues.
   *   - If approval cancellation fails, it is non-fatal — offboarding continues.
   *   - removeMember() is called last. If any prior step threw uncaught, this
   *     will NOT be reached and membership is preserved for retry.
   *   - A single audit event is emitted after all steps complete.
   */
  async offboardMember(orgId: string, memberId: string, requestorId: string) {
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: memberId, organizationId: orgId, removedAt: null },
      include: { user: { select: { id: true, email: true, fullName: true } } },
    });
    if (!member) throw new ConflictException('Member not found');
    if (member.role === 'OWNER') {
      throw new ConflictException(
        'Cannot offboard the OWNER of an organization',
      );
    }
    if (member.userId === requestorId) {
      throw new ConflictException('You cannot offboard yourself');
    }

    const userId = member.userId;

    // Step 1 — Revoke all active delegated sessions (reuses existing primitive).
    // Individual integration revocations that fail are set to REVOKE_FAILED and
    // retried by the scheduler — they do not abort offboarding.
    const sessionResult = await this.sessionsService.revokeAllForGrantee(
      orgId,
      userId,
      requestorId,
    );

    // Step 2 — Invalidate all WITHUS refresh tokens for this user.
    // Pattern reused from password-reset flow (auth.service.ts).
    // The user's existing short-lived access JWT (≤15 min TTL) remains valid
    // until natural expiry — this is a known limitation, not fixed here.
    let refreshRevokedCount = 0;
    try {
      const result = await this.prisma.refreshToken.updateMany({
        where: { userId, isRevoked: false },
        data: { isRevoked: true, revokedAt: new Date() },
      });
      refreshRevokedCount = result.count;
    } catch {
      // Non-fatal: session access is already gone via step 1.
    }

    // Step 3 — Cancel any pending approval requests FROM this user.
    // This prevents an already-submitted request from being auto-approved
    // after the user has been offboarded.
    let approvalCancelledCount = 0;
    try {
      const result = await this.prisma.approvalRequest.updateMany({
        where: {
          organizationId: orgId,
          requesterId: userId,
          status: 'PENDING',
        },
        data: {
          status: 'REJECTED',
          reason: 'Cancelled: requestor was offboarded',
          resolvedAt: new Date(),
          resolvedBy: requestorId,
        },
      });
      approvalCancelledCount = result.count;
    } catch {
      // Non-fatal.
    }

    // Step 4 — Remove the membership (reuses existing removeMember primitive).
    await this.removeMember(orgId, memberId, requestorId);

    // Step 5 — Emit a single top-level audit event for the offboarding action.
    this.eventEmitter.emit('audit.log', {
      organizationId: orgId,
      actorId: requestorId,
      action: 'member.offboarded',
      resourceType: 'USER',
      resourceId: userId,
      metadata: {
        email: member.user?.email,
        name: member.user?.fullName,
        sessionsRevoked: sessionResult.revokedCount,
        sessionsSkipped: sessionResult.skippedCount,
        refreshTokensRevoked: refreshRevokedCount,
        approvalsCancelled: approvalCancelledCount,
      },
    });

    return {
      success: true,
      sessionsRevoked: sessionResult.revokedCount,
      refreshTokensRevoked: refreshRevokedCount,
      approvalsCancelled: approvalCancelledCount,
    };
  }
}
