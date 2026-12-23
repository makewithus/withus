import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SessionsService } from '../sessions/sessions.service';
import { ApprovalRequestStatus, ApprovalType } from '@repo/types';
import { CreateSessionDto } from '../sessions/dto/sessions.dto';
import { ApprovalRequestedEvent } from './events/approval-requested.event';
import { ApprovalApprovedEvent } from './events/approval-approved.event';
import { ApprovalRejectedEvent } from './events/approval-rejected.event';
import {
  resolveTargetVaultOwner,
  resolveTargetVaultOwnersBatch,
} from './approval-policy.service';

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    private readonly sessionsService: SessionsService,
  ) {}

  async createApprovalRequest(
    organizationId: string,
    requesterId: string,
    type: ApprovalType,
    payload: any,
  ) {
    const request = await this.prisma.approvalRequest.create({
      data: {
        organizationId,
        requesterId,
        type,
        requestPayload: payload,
        status: ApprovalRequestStatus.PENDING,
      },
    });

    this.eventEmitter.emit(
      'approval.requested',
      new ApprovalRequestedEvent(
        request.id,
        organizationId,
        requesterId,
        type,
        payload as CreateSessionDto,
      ),
    );

    return request;
  }

  async resolveApprovalRequest(
    organizationId: string,
    approvalId: string,
    resolvedByUserId: string,
    status: 'APPROVED' | 'REJECTED',
    reason?: string,
  ) {
    // 1. We must execute this inside a transaction to prevent race conditions on state machine
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.approvalRequest.findUnique({
        where: { id: approvalId },
      });

      if (!request || request.organizationId !== organizationId) {
        throw new NotFoundException('Approval request not found.');
      }

      if (request.status !== 'PENDING') {
        throw new BadRequestException(
          `Approval request is already ${request.status.toLowerCase()}.`,
        );
      }

      // Check that the requester is not approving their own request (unless we allow self-approval for some reason, but typically admins shouldn't approve their own requests if they fall into the workflow. Actually if they are admin they bypassed it. But just in case:)
      if (request.requesterId === resolvedByUserId) {
        throw new BadRequestException(
          'You cannot approve or reject your own request.',
        );
      }

      if (typeof this.prisma?.organizationMember?.findUnique === 'function') {
        const resolver = await this.prisma.organizationMember.findUnique({
          where: {
            organizationId_userId: {
              organizationId,
              userId: resolvedByUserId,
            },
          },
          select: { role: true, removedAt: true },
        });
        if (!resolver || resolver.removedAt !== null) {
          throw new ForbiddenException(
            'You are not an active member of this organization.',
          );
        }

        if (request.type === 'OTP_EXTRACTION') {
          if (resolver.role !== 'OWNER') {
            throw new ForbiddenException(
              'Only a workspace owner can approve or reject OTP extraction requests.',
            );
          }
        } else {
          const targetVault =
            request.type === 'DELEGATED_SESSION'
              ? await resolveTargetVaultOwner(
                  this.prisma,
                  organizationId,
                  request.requestPayload as any,
                )
              : null;

          if (targetVault?.isMemberOwned) {
            if (targetVault.createdBy !== resolvedByUserId) {
              throw new ForbiddenException(
                'Only the vault owner can approve or reject access requests for this vault.',
              );
            }
          } else if (resolver.role !== 'OWNER' && resolver.role !== 'ADMIN') {
            throw new ForbiddenException(
              'Only workspace owners or admins can approve or reject this request.',
            );
          }
        }
      }

      // 2. Update state
      const updatedRequest = await tx.approvalRequest.update({
        where: { id: approvalId },
        data: {
          status: status as any,
          resolvedAt: new Date(),
          resolvedBy: resolvedByUserId,
          reason,
        },
      });

      // 3. Side effects based on status
      if (status === 'APPROVED') {
        if (request.type === 'DELEGATED_SESSION') {
          const payload = request.requestPayload as unknown as CreateSessionDto;
          // We call SessionsService. Note that in a true unit-of-work we might want SessionsService to accept the tx client,
          // but Prisma doesn't easily support cross-service transaction injection without custom patterns.
          // For now, if createSession fails, the transaction will NOT rollback the createSession if it uses a separate Prisma client call.
          // Since createSession just inserts one row, it's generally safe. To be strictly transactional, SessionsService needs to accept tx.
          // For Phase 6, we'll just call it.
          await this.sessionsService.createSession(
            organizationId,
            resolvedByUserId, // The grantor of the session is the user who approved it
            payload,
            tx,
          );
        }

        this.eventEmitter.emit(
          'approval.approved',
          new ApprovalApprovedEvent(
            approvalId,
            organizationId,
            resolvedByUserId,
            reason,
          ),
        );
      } else {
        this.eventEmitter.emit(
          'approval.rejected',
          new ApprovalRejectedEvent(
            approvalId,
            organizationId,
            resolvedByUserId,
            reason,
          ),
        );
      }

      return updatedRequest;
    });
  }

  async getPendingApprovals(organizationId: string, viewerUserId?: string) {
    const requests = await this.prisma.approvalRequest.findMany({
      where: {
        organizationId,
        status: 'PENDING',
      },
      orderBy: { createdAt: 'desc' },
      include: {
        requester: { select: { fullName: true, email: true } },
      },
    });

    if (
      !viewerUserId ||
      typeof this.prisma?.organizationMember?.findUnique !== 'function'
    ) {
      return this.withResourceNames(requests);
    }

    const viewer = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId, userId: viewerUserId },
      },
      select: { role: true, removedAt: true },
    });
    if (!viewer || viewer.removedAt !== null) {
      return [];
    }

    const ownerships = await resolveTargetVaultOwnersBatch(
      this.prisma,
      organizationId,
      requests.map((r) => r.requestPayload as any),
    );

    const visibleRequests = requests.filter((req, idx) => {
      if (req.type === 'OTP_EXTRACTION') {
        return viewer.role === 'OWNER' && req.requesterId !== viewerUserId;
      }
      const target = ownerships[idx];
      if (viewer.role === 'MEMBER') {
        return (
          Boolean(target?.isMemberOwned) &&
          target?.createdBy === viewerUserId &&
          req.requesterId !== viewerUserId
        );
      }
      // OWNER / ADMIN review org/admin vaults and integrations, not a MEMBER's private vault.
      return !(target?.isMemberOwned && target.createdBy !== viewerUserId);
    });

    return this.withResourceNames(visibleRequests);
  }

  async getMyRequests(organizationId: string, requesterId: string) {
    const requests = await this.prisma.approvalRequest.findMany({
      where: {
        organizationId,
        requesterId,
      },
      orderBy: { createdAt: 'desc' },
    });
    return this.withResourceNames(requests);
  }

  // Adds resourceName + platformId (from the vault) so reviewers can see what platform is being requested.
  private async withResourceNames<T extends { requestPayload: unknown }>(
    requests: T[],
  ) {
    const enriched = await this.sessionsService.enrichSessionsWithResourceNames(
      requests.map((r) => {
        const p = (r.requestPayload ?? {}) as Partial<CreateSessionDto>;
        return {
          scope: p.scope ?? 'SECRET',
          resourceId: p.resourceId ?? '',
          integrationProvider: p.integrationProvider,
        };
      }),
    );
    return requests.map((r, i) => ({
      ...r,
      resourceName: enriched[i]?.resourceName ?? null,
      platformId:
        enriched[i]?.platformId ??
        (r.requestPayload as { platform?: string } | null)?.platform ??
        null,
    }));
  }

  private static readonly OTP_PENDING_TTL_MS = 10 * 60 * 1000;
  private static readonly OTP_APPROVED_TTL_MS = 5 * 60 * 1000;

  async findOrCreateOtpApproval(params: {
    organizationId: string;
    requesterId: string;
    sessionId: string;
    scope?: string;
    resourceId?: string;
    integrationProvider?: string | null;
    platform: string;
    loginStartTime: number;
  }): Promise<{
    state: 'PENDING' | 'APPROVED';
    approvalId: string;
    loginStartTime?: number;
  }> {
    const nowMs = Date.now();
    const recent = await this.prisma.approvalRequest.findMany({
      where: {
        organizationId: params.organizationId,
        requesterId: params.requesterId,
        type: ApprovalType.OTP_EXTRACTION,
        status: { in: ['PENDING', 'APPROVED'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 15,
    });

    for (const row of recent) {
      const p = (row.requestPayload ?? {}) as Record<string, any>;
      if (p.sessionId !== params.sessionId) continue;

      if (row.status === 'PENDING') {
        const age = nowMs - new Date(row.createdAt).getTime();
        if (age <= ApprovalsService.OTP_PENDING_TTL_MS) {
          return { state: 'PENDING', approvalId: row.id };
        }
        await this.prisma.approvalRequest.update({
          where: { id: row.id },
          data: {
            status: 'REJECTED',
            resolvedAt: new Date(),
            reason: 'Expired waiting for owner approval',
          },
        });
        continue;
      }

      if (row.status === 'APPROVED' && !p.consumedAt) {
        const refTime = row.resolvedAt
          ? new Date(row.resolvedAt).getTime()
          : new Date(row.createdAt).getTime();
        if (nowMs - refTime <= ApprovalsService.OTP_APPROVED_TTL_MS) {
          return {
            state: 'APPROVED',
            approvalId: row.id,
            loginStartTime:
              typeof p.loginStartTime === 'number'
                ? p.loginStartTime
                : undefined,
          };
        }
      }
    }

    const created = await this.createApprovalRequest(
      params.organizationId,
      params.requesterId,
      ApprovalType.OTP_EXTRACTION,
      {
        sessionId: params.sessionId,
        platform: params.platform,
        scope: params.scope ?? 'SECRET',
        resourceId: params.resourceId,
        ...(params.integrationProvider
          ? { integrationProvider: params.integrationProvider }
          : {}),
        loginStartTime: params.loginStartTime,
      },
    );

    return { state: 'PENDING', approvalId: created.id };
  }

  async checkOtpApprovalStatus(
    organizationId: string,
    sessionId: string,
    requesterId: string,
    approvalId: string,
  ): Promise<{
    status:
      | 'PENDING_APPROVAL'
      | 'APPROVED'
      | 'REJECTED'
      | 'EXPIRED'
      | 'ALREADY_CONSUMED';
    approvalId: string;
    reason?: string | null;
    loginStartTime?: number;
  }> {
    const request = await this.prisma.approvalRequest.findUnique({
      where: { id: approvalId },
    });
    const payload = (request?.requestPayload ?? {}) as Record<string, any>;

    if (
      !request ||
      request.organizationId !== organizationId ||
      request.requesterId !== requesterId ||
      request.type !== 'OTP_EXTRACTION' ||
      payload.sessionId !== sessionId
    ) {
      throw new NotFoundException('OTP approval request not found.');
    }

    if (request.status === 'REJECTED') {
      return {
        status: 'REJECTED',
        approvalId,
        reason: request.reason ?? null,
      };
    }

    const nowMs = Date.now();
    if (request.status === 'PENDING') {
      const age = nowMs - new Date(request.createdAt).getTime();
      if (age > ApprovalsService.OTP_PENDING_TTL_MS) {
        await this.prisma.approvalRequest.update({
          where: { id: approvalId },
          data: {
            status: 'REJECTED',
            resolvedAt: new Date(),
            reason: 'Expired waiting for owner approval',
          },
        });
        return { status: 'EXPIRED', approvalId };
      }
      return { status: 'PENDING_APPROVAL', approvalId };
    }

    if (payload.consumedAt) {
      return { status: 'ALREADY_CONSUMED', approvalId };
    }

    const refTime = request.resolvedAt
      ? new Date(request.resolvedAt).getTime()
      : new Date(request.createdAt).getTime();
    if (nowMs - refTime > ApprovalsService.OTP_APPROVED_TTL_MS) {
      return { status: 'EXPIRED', approvalId };
    }

    return {
      status: 'APPROVED',
      approvalId,
      loginStartTime:
        typeof payload.loginStartTime === 'number'
          ? payload.loginStartTime
          : undefined,
    };
  }

  async consumeOtpApproval(approvalId: string): Promise<void> {
    const request = await this.prisma.approvalRequest.findUnique({
      where: { id: approvalId },
    });
    if (!request) return;
    const payload = (request.requestPayload ?? {}) as Record<string, any>;
    await this.prisma.approvalRequest.update({
      where: { id: approvalId },
      data: {
        requestPayload: {
          ...payload,
          consumedAt: new Date().toISOString(),
        },
      },
    });
  }
}
