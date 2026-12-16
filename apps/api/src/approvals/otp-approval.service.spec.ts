import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ApprovalRequestStatus, ApprovalType } from '@repo/types';
import { ApprovalsService } from './approvals.service';
import { ApprovalRequestedEvent } from './events/approval-requested.event';
import { NotificationListenerService } from '../notifications/notification-listener.service';

describe('OTP Extraction Owner Approval Flow', () => {
  describe('ApprovalsService (OTP_EXTRACTION)', () => {
    let rows: any[];
    let memberRoleByUser: Record<string, string>;
    let prisma: any;
    let eventEmitter: { emit: jest.Mock };
    let sessionsService: {
      createSession: jest.Mock;
      enrichSessionsWithResourceNames: jest.Mock;
    };
    let service: ApprovalsService;

    beforeEach(() => {
      rows = [];
      memberRoleByUser = {
        'owner-1': 'OWNER',
        'admin-1': 'ADMIN',
        'member-1': 'MEMBER',
      };

      prisma = {
        organizationMember: {
          findUnique: jest.fn(async ({ where }: any) => {
            const uid = where?.organizationId_userId?.userId;
            const role = memberRoleByUser[uid];
            return role ? { role, removedAt: null } : null;
          }),
        },
        approvalRequest: {
          findMany: jest.fn(async ({ where }: any) =>
            rows.filter(
              (r) =>
                r.organizationId === where.organizationId &&
                (!where.requesterId || r.requesterId === where.requesterId) &&
                (!where.type || r.type === where.type) &&
                (!where.status ||
                  (typeof where.status === 'string'
                    ? r.status === where.status
                    : where.status.in.includes(r.status))),
            ),
          ),
          findUnique: jest.fn(
            async ({ where }: any) =>
              rows.find((r) => r.id === where.id) ?? null,
          ),
          create: jest.fn(async ({ data }: any) => {
            const created = {
              id: `apr-${rows.length + 1}`,
              createdAt: new Date(),
              updatedAt: new Date(),
              resolvedAt: null,
              resolvedBy: null,
              reason: null,
              requester: { fullName: 'Collaborator', email: 'collab@acme.com' },
              ...data,
            };
            rows.unshift(created);
            return created;
          }),
          update: jest.fn(async ({ where, data }: any) => {
            const idx = rows.findIndex((r) => r.id === where.id);
            if (idx >= 0) {
              rows[idx] = { ...rows[idx], ...data };
            }
            return rows[idx];
          }),
        },
        $transaction: jest.fn(async (cb: any) => cb(prisma)),
      };

      eventEmitter = { emit: jest.fn() };
      sessionsService = {
        createSession: jest.fn(),
        enrichSessionsWithResourceNames: jest.fn(async (items: any[]) =>
          items.map(() => ({ resourceName: 'GitHub', platformId: 'GITHUB' })),
        ),
      };

      service = new ApprovalsService(
        prisma,
        eventEmitter as any,
        sessionsService as any,
      );
    });

    it('only OWNER sees and can resolve OTP_EXTRACTION requests (ADMIN/MEMBER blocked)', async () => {
      const created = await service.findOrCreateOtpApproval({
        organizationId: 'org-1',
        requesterId: 'member-1',
        sessionId: 'sess-1',
        scope: 'SECRET',
        resourceId: 'sec-1',
        platform: 'GITHUB',
        loginStartTime: 1000,
      });

      expect(created).toEqual({ state: 'PENDING', approvalId: 'apr-1' });
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        'approval.requested',
        expect.objectContaining({
          type: ApprovalType.OTP_EXTRACTION,
          organizationId: 'org-1',
          requesterId: 'member-1',
        }),
      );

      // ADMIN cannot see OTP_EXTRACTION in pending review list
      await expect(
        service.getPendingApprovals('org-1', 'admin-1'),
      ).resolves.toEqual([]);

      // OWNER sees it cleanly
      const ownerList = await service.getPendingApprovals('org-1', 'owner-1');
      expect(ownerList).toHaveLength(1);
      expect(ownerList[0]?.id).toBe('apr-1');

      // ADMIN cannot approve an OTP extraction request
      await expect(
        service.resolveApprovalRequest(
          'org-1',
          'apr-1',
          'admin-1',
          ApprovalRequestStatus.APPROVED,
        ),
      ).rejects.toThrow(ForbiddenException);

      // OWNER approves cleanly without spawning a new DelegatedSession
      await service.resolveApprovalRequest(
        'org-1',
        'apr-1',
        'owner-1',
        ApprovalRequestStatus.APPROVED,
      );
      expect(sessionsService.createSession).not.toHaveBeenCalled();

      // Check status -> APPROVED with original loginStartTime preserved
      const status = await service.checkOtpApprovalStatus(
        'org-1',
        'sess-1',
        'member-1',
        'apr-1',
      );
      expect(status).toEqual({
        status: 'APPROVED',
        approvalId: 'apr-1',
        loginStartTime: 1000,
      });

      // Single-use consumption marks consumedAt and rejects replay
      await service.consumeOtpApproval('apr-1');
      await expect(
        service.checkOtpApprovalStatus('org-1', 'sess-1', 'member-1', 'apr-1'),
      ).resolves.toEqual({
        status: 'ALREADY_CONSUMED',
        approvalId: 'apr-1',
      });
    });

    it('reuses active PENDING request instead of creating duplicates and handles rejection', async () => {
      const first = await service.findOrCreateOtpApproval({
        organizationId: 'org-1',
        requesterId: 'member-1',
        sessionId: 'sess-1',
        platform: 'VERCEL',
        loginStartTime: 2000,
      });
      const second = await service.findOrCreateOtpApproval({
        organizationId: 'org-1',
        requesterId: 'member-1',
        sessionId: 'sess-1',
        platform: 'VERCEL',
        loginStartTime: 2500,
      });
      expect(second).toEqual(first);
      expect(rows).toHaveLength(1);

      await service.resolveApprovalRequest(
        'org-1',
        first.approvalId,
        'owner-1',
        ApprovalRequestStatus.REJECTED,
        'Not authorized right now',
      );
      await expect(
        service.checkOtpApprovalStatus(
          'org-1',
          'sess-1',
          'member-1',
          first.approvalId,
        ),
      ).resolves.toEqual({
        status: 'REJECTED',
        approvalId: first.approvalId,
        reason: 'Not authorized right now',
      });
    });

    it('rejects status checks for another session or requester', async () => {
      const created = await service.findOrCreateOtpApproval({
        organizationId: 'org-1',
        requesterId: 'member-1',
        sessionId: 'sess-1',
        platform: 'GITHUB',
        loginStartTime: 3000,
      });

      await expect(
        service.checkOtpApprovalStatus(
          'org-1',
          'sess-other',
          'member-1',
          created.approvalId,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('NotificationListenerService (OTP_EXTRACTION)', () => {
    it('notifies ONLY OWNER members (never ADMIN) for OTP_EXTRACTION', async () => {
      const findManyMembers = jest
        .fn()
        .mockResolvedValue([{ user: { email: 'owner@acme.com' } }]);
      const prismaMock: any = {
        organizationMember: { findMany: findManyMembers },
        organization: {
          findUnique: jest.fn().mockResolvedValue({ name: 'Acme Corp' }),
        },
        user: {
          findUnique: jest
            .fn()
            .mockResolvedValue({
              fullName: 'Sam Member',
              email: 'sam@acme.com',
            }),
        },
        secret: {
          findUnique: jest.fn().mockResolvedValue({
            name: 'GitHub Main',
            vault: { name: 'Engineering' },
          }),
        },
      };
      const mailerMock = { send: jest.fn().mockResolvedValue(undefined) };
      const configMock = { get: jest.fn().mockReturnValue('https://app.test') };

      const listener = new NotificationListenerService(
        mailerMock as any,
        configMock as any,
        prismaMock,
      );

      await listener.handleApprovalRequested(
        new ApprovalRequestedEvent(
          'apr-otp-1',
          'org-1',
          'member-1',
          ApprovalType.OTP_EXTRACTION,
          {
            sessionId: 'sess-1',
            scope: 'SECRET',
            resourceId: 'sec-1',
            platform: 'GITHUB',
          },
        ),
      );

      expect(findManyMembers).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-1',
            role: 'OWNER',
          }),
        }),
      );
      expect(mailerMock.send).toHaveBeenCalledTimes(1);
      expect(mailerMock.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'owner@acme.com',
          subject: expect.stringContaining('OTP approval needed'),
        }),
      );
    });
  });
});
