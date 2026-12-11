import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from '../auth/auth.service';
import { UsersService } from '../users/users.service';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { MailerService } from '../notifications/mailer.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import { OrganizationsService } from './organizations.service';
import { SessionsService } from '../sessions/sessions.service';
import { EntitlementService } from '../billing/subscription/entitlement.service';
import { NotificationListenerService } from '../notifications/notification-listener.service';
import { ApprovalRequestedEvent } from '../approvals/events/approval-requested.event';
import { ApprovalType, SessionScope, SessionPermission } from '@repo/types';

describe('Multi-org invite resolution & approval notifications', () => {
  describe('AuthService.getSessionContext (default active org resolution)', () => {
    let authService: AuthService;
    const mockPrisma: any = {
      organizationMember: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      vault: {
        count: jest.fn(),
      },
    };
    const mockUsersService = {
      findById: jest.fn().mockResolvedValue({
        id: 'u-1',
        email: 'member@test.com',
        fullName: 'Sub Member',
        isActive: true,
        deletedAt: null,
        isSuperAdmin: false,
      }),
    };

    beforeEach(async () => {
      jest.clearAllMocks();
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          AuthService,
          { provide: UsersService, useValue: mockUsersService },
          {
            provide: TokenService,
            useValue: { generateAccessToken: jest.fn() },
          },
          { provide: PrismaService, useValue: mockPrisma },
          { provide: MailerService, useValue: { send: jest.fn() } },
          { provide: EventEmitter2, useValue: { emit: jest.fn() } },
          { provide: ConfigService, useValue: { get: jest.fn() } },
        ],
      }).compile();
      authService = module.get(AuthService);
    });

    it('filters removedAt: null and prefers invited non-empty org over an empty personal workspace', async () => {
      mockPrisma.organizationMember.findMany.mockResolvedValue([
        {
          organizationId: 'org-empty',
          role: 'OWNER',
          organization: { id: 'org-empty', name: "Sub's Workspace" },
        },
        {
          organizationId: 'org-12-vaults',
          role: 'MEMBER',
          organization: { id: 'org-12-vaults', name: 'Main Company' },
        },
      ]);
      mockPrisma.vault.count
        .mockResolvedValueOnce(0) // org-empty
        .mockResolvedValueOnce(12); // org-12-vaults

      const res = await authService.getSessionContext('u-1');

      expect(mockPrisma.organizationMember.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'u-1', removedAt: null },
        }),
      );
      expect(res.organization).toMatchObject({
        id: 'org-12-vaults',
        name: 'Main Company',
        role: 'MEMBER',
      });
    });

    it('preserves first organization when the user already has vaults there', async () => {
      mockPrisma.organizationMember.findMany.mockResolvedValue([
        {
          organizationId: 'org-primary',
          role: 'OWNER',
          organization: { id: 'org-primary', name: 'Primary Corp' },
        },
        {
          organizationId: 'org-other',
          role: 'MEMBER',
          organization: { id: 'org-other', name: 'Other Corp' },
        },
      ]);
      mockPrisma.vault.count.mockResolvedValueOnce(5).mockResolvedValueOnce(3);

      const res = await authService.getSessionContext('u-1');

      expect(res.organization).toMatchObject({
        id: 'org-primary',
        role: 'OWNER',
      });
    });
  });

  describe('OrganizationsService.acceptInvite & findMembershipsForUser', () => {
    let orgService: OrganizationsService;
    const mockPrisma: any = {
      organizationInvitation: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      organizationMember: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      organization: {
        findUnique: jest.fn(),
      },
      user: {
        findUniqueOrThrow: jest.fn(),
      },
      $transaction: jest.fn(async (cb) => cb(mockPrisma)),
    };

    beforeEach(async () => {
      jest.clearAllMocks();
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          OrganizationsService,
          { provide: PrismaService, useValue: mockPrisma },
          { provide: EventEmitter2, useValue: { emit: jest.fn() } },
          { provide: SessionsService, useValue: {} },
          {
            provide: EntitlementService,
            useValue: {
              assertCanAddUser: jest.fn().mockResolvedValue(undefined),
              assertCanAddAdmin: jest.fn().mockResolvedValue(undefined),
            },
          },
        ],
      }).compile();
      orgService = module.get(OrganizationsService);
    });

    it('accepts invite case-insensitively, restores removed membership, and returns organization with role', async () => {
      mockPrisma.organizationInvitation.findUnique.mockResolvedValue({
        id: 'inv-1',
        organizationId: 'org-2',
        email: 'Member@Test.com',
        invitedBy: 'owner-1',
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 60_000),
      });
      mockPrisma.user.findUniqueOrThrow.mockResolvedValue({
        id: 'u-1',
        email: 'member@test.com',
      });
      mockPrisma.organizationMember.findUnique.mockResolvedValue({
        id: 'mem-1',
        organizationId: 'org-2',
        userId: 'u-1',
        role: 'MEMBER',
        removedAt: new Date(),
      });
      mockPrisma.organization.findUnique.mockResolvedValue({
        id: 'org-2',
        name: 'Target Org',
        slug: 'target-org',
      });

      const res = await orgService.acceptInvite('u-1', 'raw-token');

      expect(mockPrisma.organizationMember.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'mem-1' },
          data: expect.objectContaining({
            role: 'MEMBER',
            removedAt: null,
          }),
        }),
      );
      expect(res).toEqual({
        success: true,
        organization: {
          id: 'org-2',
          name: 'Target Org',
          slug: 'target-org',
          role: 'MEMBER',
        },
      });
    });

    it('findMembershipsForUser attaches role per active membership', async () => {
      mockPrisma.organizationMember.findMany.mockResolvedValue([
        { role: 'MEMBER', organization: { id: 'org-2', name: 'Org 2' } },
        { role: 'OWNER', organization: { id: 'org-1', name: 'Org 1' } },
      ]);

      const result = await orgService.findMembershipsForUser('u-1');
      expect(result).toEqual([
        { id: 'org-2', name: 'Org 2', role: 'MEMBER' },
        { id: 'org-1', name: 'Org 1', role: 'OWNER' },
      ]);
    });
  });

  describe('NotificationListenerService.handleApprovalRequested', () => {
    const mockMailer = { send: jest.fn().mockResolvedValue(undefined) };
    const mockPrisma: any = {
      vault: { findMany: jest.fn(), findUnique: jest.fn() },
      secret: { findMany: jest.fn(), findUnique: jest.fn() },
      organizationMember: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
      organization: { findUnique: jest.fn() },
      user: { findUnique: jest.fn() },
    };

    const listener = new NotificationListenerService(
      mockMailer as any,
      { get: jest.fn().mockReturnValue('https://app.withus.test') } as any,
      mockPrisma,
    );

    beforeEach(() => {
      jest.clearAllMocks();
      mockPrisma.organization.findUnique.mockResolvedValue({
        name: 'Acme Corp',
      });
      mockPrisma.user.findUnique.mockResolvedValue({
        fullName: 'Sub Member',
        email: 'sub@acme.com',
      });
    });

    it('emails active OWNER/ADMIN reviewers when a member requests access to an admin vault', async () => {
      mockPrisma.secret.findMany.mockResolvedValue([
        {
          id: 'sec-1',
          vault: {
            organizationId: 'org-1',
            createdBy: 'owner-1',
            deletedAt: null,
          },
        },
      ]);
      mockPrisma.secret.findUnique.mockResolvedValue({
        name: 'GitHub Login',
        vault: { name: 'GitHub Vault' },
      });
      mockPrisma.organizationMember.findMany
        .mockResolvedValueOnce([{ userId: 'owner-1', role: 'OWNER' }]) // resolveTargetVaultOwnersBatch
        .mockResolvedValueOnce([
          { user: { email: 'owner@acme.com' } },
          { user: { email: 'admin@acme.com' } },
        ]);

      await listener.handleApprovalRequested(
        new ApprovalRequestedEvent(
          'app-1',
          'org-1',
          'sub-1',
          ApprovalType.DELEGATED_SESSION,
          {
            granteeId: 'sub-1',
            scope: SessionScope.SECRET,
            resourceId: 'sec-1',
            permission: SessionPermission.EXTENSION,
            expiresAt: new Date(Date.now() + 3600_000),
          } as any,
        ),
      );

      expect(mockMailer.send).toHaveBeenCalledTimes(2);
      expect(mockMailer.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'owner@acme.com',
          subject: 'Access request from Sub Member (Acme Corp)',
        }),
      );
      expect(mockMailer.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'admin@acme.com',
        }),
      );
    });

    it('emails only the MEMBER vault owner when a request targets a member-owned vault', async () => {
      mockPrisma.secret.findMany.mockResolvedValue([
        {
          id: 'sec-m1',
          vault: {
            organizationId: 'org-1',
            createdBy: 'member-owner',
            deletedAt: null,
          },
        },
      ]);
      mockPrisma.secret.findUnique.mockResolvedValue({
        name: 'Private Secret',
        vault: { name: 'Member Vault' },
      });
      mockPrisma.organizationMember.findMany.mockResolvedValueOnce([
        { userId: 'member-owner', role: 'MEMBER' },
      ]);
      mockPrisma.organizationMember.findUnique.mockResolvedValue({
        removedAt: null,
        user: { email: 'member-owner@acme.com' },
      });

      await listener.handleApprovalRequested(
        new ApprovalRequestedEvent(
          'app-2',
          'org-1',
          'owner-1',
          ApprovalType.DELEGATED_SESSION,
          {
            granteeId: 'owner-1',
            scope: SessionScope.SECRET,
            resourceId: 'sec-m1',
            permission: SessionPermission.EXTENSION,
            expiresAt: new Date(Date.now() + 3600_000),
          } as any,
        ),
      );

      expect(mockMailer.send).toHaveBeenCalledTimes(1);
      expect(mockMailer.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'member-owner@acme.com',
        }),
      );
    });

    it('includes invite URL, interactive guide link, and PDF user guide link in invitation emails', async () => {
      mockPrisma.organization.findUnique.mockResolvedValue({
        name: 'Acme Corp',
      });
      mockPrisma.user.findUnique.mockResolvedValue({
        fullName: 'Owner Admin',
        email: 'owner@acme.com',
      });

      await listener.handleMemberInvited({
        organizationId: 'org-1',
        email: 'teammate@acme.com',
        inviterId: 'owner-1',
        rawToken: 'tok-invite-123456',
      });

      expect(mockMailer.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'teammate@acme.com',
          subject: 'You have been invited to join Acme Corp on WITHUS',
          html: expect.stringContaining(
            'https://app.withus.test/guide?role=collaborator',
          ),
          text: expect.stringContaining(
            'https://app.withus.test/downloads/WITHUS-User-Guide.pdf',
          ),
        }),
      );
      const sentPayload = mockMailer.send.mock.calls[0][0];
      expect(sentPayload.html).toContain(
        'https://app.withus.test/invite/tok-invite-123456',
      );
      expect(sentPayload.html).toContain(
        'https://app.withus.test/downloads/WITHUS-User-Guide.pdf',
      );
    });
  });
});
