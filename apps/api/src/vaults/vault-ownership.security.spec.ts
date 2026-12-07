import { ForbiddenException } from '@nestjs/common';
import { ApprovalType } from '@repo/types';
import { VaultsService } from './vaults.service';
import { EntitlementService } from '../billing/subscription/entitlement.service';
import { ApprovalPolicyService } from '../approvals/approval-policy.service';
import { ApprovalsService } from '../approvals/approvals.service';

describe('Vault Ownership, Approval Scoping & Platform Selection Guards', () => {
  const orgId = 'org-1';
  const ownerId = 'owner-1';
  const adminId = 'admin-1';
  const memberA = 'member-a';
  const memberB = 'member-b';

  const membersTable = [
    {
      organizationId: orgId,
      userId: ownerId,
      role: 'OWNER',
      removedAt: null,
      joinedAt: new Date('2026-01-01'),
      user: { id: ownerId, fullName: 'Org Owner', email: 'owner@test.com' },
    },
    {
      organizationId: orgId,
      userId: adminId,
      role: 'ADMIN',
      removedAt: null,
      joinedAt: new Date('2026-01-02'),
      user: { id: adminId, fullName: 'Org Admin', email: 'admin@test.com' },
    },
    {
      organizationId: orgId,
      userId: memberA,
      role: 'MEMBER',
      removedAt: null,
      joinedAt: new Date('2026-01-03'),
      user: { id: memberA, fullName: 'Member A', email: 'a@test.com' },
    },
    {
      organizationId: orgId,
      userId: memberB,
      role: 'MEMBER',
      removedAt: null,
      joinedAt: new Date('2026-01-04'),
      user: { id: memberB, fullName: 'Member B', email: 'b@test.com' },
    },
  ];

  function createMemberMock(
    list: Array<{
      organizationId: string;
      userId: string;
      role: string;
      removedAt: Date | null;
      joinedAt: Date;
      user: { id: string; fullName: string; email: string };
    }> = membersTable,
  ) {
    return {
      findMany: jest.fn().mockResolvedValue(list),
      findUnique: jest.fn(({ where }: any) => {
        const uid = where?.organizationId_userId?.userId;
        return Promise.resolve(list.find((m) => m.userId === uid) ?? null);
      }),
    };
  }

  describe('VaultsService ownership & enrichment', () => {
    it('saves createdBy on createVault and maps legacy null createdBy to org OWNER', async () => {
      const prisma: any = {
        vault: {
          create: jest.fn().mockResolvedValue({
            id: 'v-new',
            organizationId: orgId,
            name: 'My GitHub Vault',
            description: null,
            platformId: 'GITHUB',
            createdBy: memberA,
          }),
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'v-legacy',
              organizationId: orgId,
              name: 'Legacy Owner Vault',
              description: null,
              platformId: 'GITHUB',
              createdBy: null,
            },
          ]),
          count: jest.fn().mockResolvedValue(1),
        },
        organizationMember: createMemberMock(),
      };
      const events: any = { emit: jest.fn() };
      const svc = new VaultsService(prisma, events, undefined as any);

      const created = await svc.createVault(orgId, memberA, {
        name: 'My GitHub Vault',
        platformId: 'GITHUB',
      });
      expect(prisma.vault.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organizationId: orgId,
          createdBy: memberA,
          platformId: 'GITHUB',
        }),
      });
      expect((created as any).ownerRole).toBe('MEMBER');

      const list = await svc.getVaults(orgId, 1, 20);
      expect((list.items[0] as any).createdBy).toBe(ownerId);
      expect((list.items[0] as any).ownerRole).toBe('OWNER');
      expect((list.items[0] as any).ownerEmail).toBe('owner@test.com');
    });

    it('lets MEMBER manage & reveal own vault while blocking OWNER/ADMIN from modifying or revealing it', async () => {
      const prisma: any = {
        vault: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'v-mem',
            createdBy: memberA,
          }),
        },
        organizationMember: createMemberMock(),
      };
      const svc = new VaultsService(
        prisma,
        { emit: jest.fn() } as any,
        undefined as any,
      );

      // Creator (MEMBER) has full access on their own vault
      for (const action of [
        'update',
        'delete',
        'secret_write',
        'secret_reveal',
      ] as const) {
        await expect(
          svc.assertCanManageVault(orgId, 'v-mem', memberA, action),
        ).resolves.toBeUndefined();
      }

      // Active MEMBER creator's vault cannot be modified, deleted, written, or revealed by OWNER, ADMIN, or Member B
      for (const actor of [ownerId, adminId, memberB]) {
        for (const action of [
          'update',
          'delete',
          'secret_write',
          'secret_reveal',
        ] as const) {
          await expect(
            svc.assertCanManageVault(orgId, 'v-mem', actor, action),
          ).rejects.toThrow(ForbiddenException);
        }
      }
    });

    it('allows OWNER (and only OWNER) to delete orphaned vault after MEMBER leaves, while preserving ADMIN shared rights on OWNER vaults', async () => {
      const inactiveList = membersTable.map((m) =>
        m.userId === memberA ? { ...m, removedAt: new Date() } : m,
      );
      const prisma: any = {
        vault: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'v-mem-orphan',
            createdBy: memberA,
          }),
        },
        organizationMember: createMemberMock(inactiveList),
      };
      const svc = new VaultsService(
        prisma,
        { emit: jest.fn() } as any,
        undefined as any,
      );

      await expect(
        svc.assertCanManageVault(orgId, 'v-mem-orphan', ownerId, 'delete'),
      ).resolves.toBeUndefined();
      await expect(
        svc.assertCanManageVault(
          orgId,
          'v-mem-orphan',
          ownerId,
          'secret_reveal',
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        svc.assertCanManageVault(orgId, 'v-mem-orphan', adminId, 'delete'),
      ).rejects.toThrow(ForbiddenException);

      // Owner-created vault keeps ADMIN edit/reveal rights and OWNER delete rights
      prisma.vault.findFirst.mockResolvedValue({
        id: 'v-owner',
        createdBy: ownerId,
      });
      await expect(
        svc.assertCanManageVault(orgId, 'v-owner', adminId, 'secret_reveal'),
      ).resolves.toBeUndefined();
      await expect(
        svc.assertCanManageVault(orgId, 'v-owner', adminId, 'delete'),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        svc.assertCanManageVault(orgId, 'v-owner', memberA, 'secret_write'),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('EntitlementService.confirmPlatformSelection role guard', () => {
    it('blocks MEMBER from confirming org platforms while allowing OWNER and ADMIN', async () => {
      const prisma: any = {
        organizationMember: createMemberMock(),
        subscription: { upsert: jest.fn().mockResolvedValue({}) },
      };
      const svc = new EntitlementService(prisma);

      await expect(
        svc.confirmPlatformSelection(orgId, ['GITHUB', 'VERCEL'], memberA),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        svc.confirmPlatformSelection(orgId, ['GITHUB', 'VERCEL'], ownerId),
      ).resolves.toBeUndefined();

      await expect(
        svc.confirmPlatformSelection(orgId, ['GITHUB', 'VERCEL'], adminId),
      ).resolves.toBeUndefined();
    });
  });

  describe('ApprovalPolicyService & ApprovalsService member-vault delegation', () => {
    it('auto-approves MEMBER sharing own vault and requires approval when OWNER/ADMIN requests MEMBER vault', async () => {
      const prisma: any = {
        organizationMember: createMemberMock(),
        vault: {
          findMany: jest.fn(({ where }: any) => {
            const ids: string[] = where?.id?.in ?? [];
            const all = [
              { id: 'v-mem', createdBy: memberA },
              { id: 'v-owner', createdBy: ownerId },
            ];
            return Promise.resolve(all.filter((v) => ids.includes(v.id)));
          }),
        },
        secret: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const policy = new ApprovalPolicyService(prisma);

      // MEMBER granting access to own vault -> no approval required
      await expect(
        policy.requiresApproval(
          orgId,
          memberA,
          ApprovalType.DELEGATED_SESSION,
          {
            scope: 'VAULT',
            resourceId: 'v-mem',
          },
        ),
      ).resolves.toBe(false);

      // ADMIN/OWNER requesting access to MEMBER's vault -> approval required from memberA
      await expect(
        policy.requiresApproval(
          orgId,
          ownerId,
          ApprovalType.DELEGATED_SESSION,
          {
            scope: 'VAULT',
            resourceId: 'v-mem',
          },
        ),
      ).resolves.toBe(true);

      // MEMBER requesting access to OWNER's vault -> approval required from owner/admin
      await expect(
        policy.requiresApproval(
          orgId,
          memberA,
          ApprovalType.DELEGATED_SESSION,
          {
            scope: 'VAULT',
            resourceId: 'v-owner',
          },
        ),
      ).resolves.toBe(true);
    });

    it('lets ONLY member vault owner resolve requests for member vault and blocks ADMIN/OWNER from approving it', async () => {
      const pendingList = [
        {
          id: 'req-for-mem',
          organizationId: orgId,
          requesterId: ownerId,
          type: ApprovalType.DELEGATED_SESSION,
          requestPayload: { scope: 'VAULT', resourceId: 'v-mem' },
          status: 'PENDING',
        },
        {
          id: 'req-for-owner',
          organizationId: orgId,
          requesterId: memberB,
          type: ApprovalType.DELEGATED_SESSION,
          requestPayload: { scope: 'VAULT', resourceId: 'v-owner' },
          status: 'PENDING',
        },
      ];

      const prisma: any = {
        organizationMember: createMemberMock(),
        vault: {
          findMany: jest.fn(({ where }: any) => {
            const ids: string[] = where?.id?.in ?? [];
            const all = [
              { id: 'v-mem', createdBy: memberA },
              { id: 'v-owner', createdBy: ownerId },
            ];
            return Promise.resolve(all.filter((v) => ids.includes(v.id)));
          }),
        },
        secret: { findMany: jest.fn().mockResolvedValue([]) },
        approvalRequest: {
          findMany: jest.fn().mockResolvedValue(pendingList),
        },
        $transaction: jest.fn((cb: any) =>
          cb({
            approvalRequest: {
              findUnique: jest.fn().mockResolvedValue(pendingList[0]),
              update: jest
                .fn()
                .mockResolvedValue({ ...pendingList[0], status: 'APPROVED' }),
            },
          }),
        ),
      };

      const sessionsService: any = {
        enrichSessionsWithResourceNames: jest.fn((arr) =>
          Promise.resolve(
            arr.map(() => ({ resourceName: 'Vault', platformId: 'GITHUB' })),
          ),
        ),
        createSession: jest.fn().mockResolvedValue({ id: 'sess-1' }),
      };

      const svc = new ApprovalsService(
        prisma,
        { emit: jest.fn() } as any,
        sessionsService,
      );

      // Pending visibility filtering
      const memberPending = await svc.getPendingApprovals(orgId, memberA);
      expect(memberPending.map((r: any) => r.id)).toEqual(['req-for-mem']);

      const adminPending = await svc.getPendingApprovals(orgId, adminId);
      expect(adminPending.map((r: any) => r.id)).toEqual(['req-for-owner']);

      // ADMIN cannot approve Member A's vault request
      await expect(
        svc.resolveApprovalRequest(orgId, 'req-for-mem', adminId, 'APPROVED'),
      ).rejects.toThrow(ForbiddenException);

      // Member A CAN approve request for Member A's vault
      await expect(
        svc.resolveApprovalRequest(orgId, 'req-for-mem', memberA, 'APPROVED'),
      ).resolves.toMatchObject({ status: 'APPROVED' });
      expect(sessionsService.createSession).toHaveBeenCalledWith(
        orgId,
        memberA,
        { scope: 'VAULT', resourceId: 'v-mem' },
        expect.anything(),
      );
    });
  });
});
