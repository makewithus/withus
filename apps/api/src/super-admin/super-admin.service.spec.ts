import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { SuperAdminController } from './super-admin.controller';
import {
  SuperAdminService,
  formatGatewayErrorSummary,
} from './super-admin.service';

function createMockPrisma() {
  return {
    user: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
    },
    organization: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    vault: {
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    secret: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
      aggregate: jest.fn().mockResolvedValue({ _sum: { revealCount: 0 } }),
    },
    organizationMember: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    delegatedSession: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    approvalRequest: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    auditEvent: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    integrationConnection: {
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    subscription: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    payment: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    userPresence: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    refreshToken: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    platformAuditEvent: {
      create: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    $transaction: jest.fn().mockResolvedValue([]),
  };
}

describe('SuperAdminService & SuperAdminController', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let service: SuperAdminService;
  let controller: SuperAdminController;

  beforeEach(() => {
    prisma = createMockPrisma();
    service = new SuperAdminService(prisma as any);
    controller = new SuperAdminController(service);
  });

  it('logs platform-ecosystem and vault-analytics views with req.user.id, ipAddress, and userAgent', async () => {
    const req: any = {
      user: { id: 'admin-1', email: 'admin@makewithus.in' },
      ip: '203.0.113.10',
      headers: { 'user-agent': 'WithUsTestAgent/1.0' },
    };

    await controller.getPlatformEcosystem(req);
    await controller.getVaultAnalytics(req);

    expect(prisma.platformAuditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorId: 'admin-1',
        action: 'superadmin.viewed_platform_ecosystem',
        ipAddress: '203.0.113.10',
        userAgent: 'WithUsTestAgent/1.0',
      }),
    });
    expect(prisma.platformAuditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorId: 'admin-1',
        action: 'superadmin.viewed_vault_analytics',
        ipAddress: '203.0.113.10',
        userAgent: 'WithUsTestAgent/1.0',
      }),
    });
  });

  it('rejects malformed query parameters cleanly with BadRequestException', async () => {
    const req: any = { user: { id: 'admin-1' }, headers: {} };
    await expect(
      controller.getGrowthData('not-a-number', undefined, undefined, req),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.getOverview('2026-12-10', '2026-12-01', req),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.getOverview('invalid-date', undefined, req),
    ).rejects.toThrow(BadRequestException);
  });

  it('prevents self-revoke and revoking the last remaining active Super Admin', async () => {
    await expect(
      service.revokeSuperAdmin('admin-1', 'admin-1'),
    ).rejects.toThrow(ForbiddenException);

    prisma.user.findFirst.mockResolvedValue({
      id: 'admin-2',
      email: 'second@makewithus.in',
      isSuperAdmin: true,
      isActive: true,
    });
    prisma.user.count.mockResolvedValue(1);

    await expect(
      service.revokeSuperAdmin('admin-1', 'admin-2'),
    ).rejects.toThrow(ConflictException);
  });

  it('prevents deactivating self or promoting an inactive user', async () => {
    await expect(
      service.setUserActiveStatus('admin-1', 'admin-1', false),
    ).rejects.toThrow(ForbiddenException);

    prisma.user.findFirst.mockResolvedValue({
      id: 'u-inactive',
      email: 'disabled@makewithus.in',
      isActive: false,
      isSuperAdmin: false,
    });

    await expect(
      service.promoteSuperAdmin('admin-1', 'disabled@makewithus.in'),
    ).rejects.toThrow(BadRequestException);
  });

  it('maps normalized Monthly/Annual MRR, net Payment ledger minus refunds, and 12 platforms accurately', async () => {
    prisma.organization.count.mockResolvedValue(3);
    prisma.subscription.findMany.mockResolvedValue([
      {
        organizationId: 'org-pro',
        plan: 'PRO',
        billingCycle: 'MONTHLY',
        status: 'ACTIVE',
        totalAmount: 549,
        complianceState: 'COMPLIANT',
        cancelledAt: null,
      },
      {
        organizationId: 'org-biz',
        plan: 'BUSINESS',
        billingCycle: 'ANNUAL',
        status: 'ACTIVE',
        totalAmount: 12000,
        complianceState: 'COMPLIANT',
        cancelledAt: null,
      },
    ]);
    prisma.payment.findMany.mockResolvedValue([
      {
        amount: 549,
        refundedAmount: 0,
        subscription: { organizationId: 'org-pro' },
      },
      {
        amount: 12000,
        refundedAmount: 2000,
        subscription: { organizationId: 'org-biz' },
      },
    ]);

    const overview = await service.getOverview();
    expect(overview.billing.plans.proOrgs).toBe(1);
    expect(overview.billing.plans.businessOrgs).toBe(1);
    expect(overview.billing.plans.freeOrgs).toBe(1);
    expect(overview.billing.revenue.activeMrr).toBe(549 + 1000);
    expect(overview.billing.revenue.collectedAllTime).toBe(549 + 10000);
    expect(overview.billing.revenue.payingOrgsCount).toBe(2);

    prisma.userPresence.findMany.mockResolvedValue([
      { platform: 'MCA Portal', userId: 'u-1' },
      { platform: 'Income Tax Portal', userId: 'u-2' },
    ]);
    prisma.subscription.findMany.mockResolvedValue([
      { organizationId: 'org-free', selectedPlatforms: ['GITHUB', 'MCA'] },
    ]);
    prisma.vault.findMany.mockResolvedValue([
      { id: 'v-1', platformId: 'INCOMETAX', organizationId: 'org-1' },
    ]);

    const ecosystem = await service.getPlatformEcosystem();
    expect(ecosystem.platforms).toHaveLength(12);
    const mca = ecosystem.platforms.find((p) => p.id === 'MCA');
    const itr = ecosystem.platforms.find((p) => p.id === 'INCOMETAX');
    const github = ecosystem.platforms.find((p) => p.id === 'GITHUB');
    expect(mca?.activePresenceCount).toBe(1);
    expect(itr?.activePresenceCount).toBe(1);
    expect(itr?.vaultCount).toBe(1);
    expect(github?.otpSupport).toBe(true);
  });

  it('sanitizes raw HDFC gateway payloads and cryptic codes into human-readable summaries', () => {
    const rawHdfcFull =
      'HDFC API POST /txns returned 400: {"error_info":{"request_id":"73fd1999-e8df-474c-af5e-2cf289c7a099","fields":[{"field_name":"merchant_id","reason":"Field required but not passed."}],"code":"MISSING_MANDATORY_PARAMETER","category":"USER"}}';
    const rawHdfcTruncated =
      'HDFC API POST /txns returned 400: {"error_info":{"request_id":"73fd1999-e8df-474c-af5e-2cf289c7a099","fields":[{"field_name":"merchant_id","reason":"Field required but not passed."}],"code":"MISSING_MANDATORY_PARAMETER","category":"US';

    expect(formatGatewayErrorSummary(rawHdfcFull)).toBe(
      'Payment gateway configuration issue: missing merchant id',
    );
    expect(formatGatewayErrorSummary(rawHdfcTruncated)).toBe(
      'Payment gateway configuration issue: missing merchant id',
    );
    expect(formatGatewayErrorSummary('AUTHORIZATION_FAILED')).toBe(
      'Payment authorization failed',
    );
    expect(formatGatewayErrorSummary('User requested cancellation')).toBe(
      'User requested cancellation',
    );
    expect(formatGatewayErrorSummary('')).toBeNull();
    expect(formatGatewayErrorSummary(null)).toBeNull();
  });
});
