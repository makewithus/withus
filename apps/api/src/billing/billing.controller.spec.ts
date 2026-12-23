import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { EntitlementService } from './subscription/entitlement.service';
import { HdfcWebhookGuard } from './hdfc/hdfc-webhook.guard';
import { RazorpayWebhookGuard } from './razorpay/razorpay-webhook.guard';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../authorization/guards/permissions.guard';
import { AuthorizationService } from '../authorization/authorization.service';
import { MembershipResolver } from '../authorization/resolvers/membership.resolver';
import { PermissionEvaluator } from '../authorization/evaluators/permission.evaluator';
import { PolicyResolver } from '../authorization/resolvers/policy.resolver';
import { PrismaService } from '../prisma/prisma.service';

// HTTP-level check that both return URL verbs are actually routed — the bug was
// invisible to service-level tests because the decorators were the problem.
describe('BillingController — Return & Webhook routing (HDFC & Razorpay)', () => {
  let app: INestApplication;
  const billingService = {
    handleReturn: jest.fn(),
    handleRazorpayReturn: jest.fn(),
    handleRazorpayWebhook: jest.fn(),
  };
  const params = {
    order_id: 'wPMROUTE00000001',
    status: 'CHARGED',
    signature: 'sig',
    signature_algorithm: 'HMAC-SHA256',
  };

  beforeAll(async () => {
    process.env.APP_URL = 'https://app.example.com';
    const moduleRef = await Test.createTestingModule({
      controllers: [BillingController],
      providers: [
        { provide: BillingService, useValue: billingService },
        { provide: EntitlementService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(HdfcWebhookGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RazorpayWebhookGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    billingService.handleReturn.mockReset().mockResolvedValue({
      success: true,
      orderId: params.order_id,
      redirectPath: `/pricing?success=true&order_id=${params.order_id}`,
    });
  });

  it('POST (form body) reaches handleReturn and redirects to the app', async () => {
    const res = await request(app.getHttpServer())
      .post('/billing/return')
      .type('form')
      .send(params);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(
      'https://app.example.com/pricing?success=true&order_id=wPMROUTE00000001',
    );
    expect(billingService.handleReturn).toHaveBeenCalledWith(params);
  });

  it('GET (query string) reaches handleReturn and redirects to the app', async () => {
    const res = await request(app.getHttpServer())
      .get('/billing/return')
      .query(params);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(
      'https://app.example.com/pricing?success=true&order_id=wPMROUTE00000001',
    );
    expect(billingService.handleReturn).toHaveBeenCalledWith(params);
  });

  it('mobile-app orders (aPM) return to the app page, same query', async () => {
    billingService.handleReturn.mockResolvedValue({
      success: true,
      orderId: 'aPMROUTE00000001',
      redirectPath: '/pricing?success=true&order_id=aPMROUTE00000001',
    });
    const res = await request(app.getHttpServer())
      .get('/billing/return')
      .query({ ...params, order_id: 'aPMROUTE00000001' });

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(
      'https://app.example.com/m/billing-return.html?success=true&order_id=aPMROUTE00000001',
    );
  });

  it('mobile-app error returns also go to the app page', async () => {
    billingService.handleReturn.mockResolvedValue({
      success: false,
      orderId: 'aPMROUTE00000001',
      redirectPath: '/pricing?error=payment_validation_failed',
    });
    const res = await request(app.getHttpServer())
      .post('/billing/return')
      .type('form')
      .send({ ...params, order_id: 'aPMROUTE00000001' });

    expect(res.headers.location).toBe(
      'https://app.example.com/m/billing-return.html?error=payment_validation_failed',
    );
  });

  it('Razorpay GET/POST return routes mobile checkouts (aPM) back to /m/billing-return.html', async () => {
    billingService.handleRazorpayReturn.mockResolvedValue({
      success: true,
      orderId: 'aPMRZP00000001',
      redirectPath: '/pricing?success=true&order_id=aPMRZP00000001',
    });

    const getRes = await request(app.getHttpServer())
      .get('/billing/razorpay/return')
      .query({
        internal_order_id: 'aPMRZP00000001',
        razorpay_payment_id: 'pay_1',
      });

    expect(getRes.status).toBe(302);
    expect(getRes.headers.location).toBe(
      'https://app.example.com/m/billing-return.html?success=true&order_id=aPMRZP00000001',
    );

    const postRes = await request(app.getHttpServer())
      .post('/billing/razorpay/webhook')
      .send({ event: 'subscription.charged' });
    expect(postRes.status).toBe(200);
    expect(postRes.body).toEqual({ received: true });
    expect(billingService.handleRazorpayWebhook).toHaveBeenCalledWith({
      event: 'subscription.charged',
    });
  });
});

describe('BillingController — Organization RBAC & Input Validation', () => {
  let rbacApp: INestApplication;
  let currentUser: { id: string; userId: string; email: string } = {
    id: 'user-owner',
    userId: 'user-owner',
    email: 'owner@withus.example',
  };
  const mockOrgMemberFindUnique = jest.fn();
  const billingSvc = {
    initiatePayment: jest.fn().mockResolvedValue({
      orderId: 'wPMTEST001',
      paymentLink: 'https://app.example.com/billing/razorpay-checkout',
    }),
    verifyRazorpayCheckout: jest.fn().mockResolvedValue({
      success: true,
      orderId: 'wPMTEST001',
      redirectPath: '/pricing?success=true&order_id=wPMTEST001',
    }),
    getStatus: jest.fn().mockResolvedValue({ plan: 'FREE', status: 'FREE' }),
    cancelSubscription: jest.fn().mockResolvedValue({ status: 'CANCELLED' }),
    forceExpireSubscription: jest.fn().mockResolvedValue({ status: 'EXPIRED' }),
  };
  const entitlementSvc = {
    getComplianceStatus: jest
      .fn()
      .mockResolvedValue({ complianceState: 'COMPLIANT', plan: 'FREE' }),
    confirmPlatformSelection: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [BillingController],
      providers: [
        { provide: BillingService, useValue: billingSvc },
        { provide: EntitlementService, useValue: entitlementSvc },
        {
          provide: PrismaService,
          useValue: {
            organizationMember: { findUnique: mockOrgMemberFindUnique },
          },
        },
        PermissionsGuard,
        AuthorizationService,
        MembershipResolver,
        PermissionEvaluator,
        PolicyResolver,
        Reflector,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: ExecutionContext) => {
          const req = ctx.switchToHttp().getRequest<{
            user?: typeof currentUser;
          }>();
          req.user = currentUser;
          return true;
        },
      })
      .overrideGuard(HdfcWebhookGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RazorpayWebhookGuard)
      .useValue({ canActivate: () => true })
      .compile();

    rbacApp = moduleRef.createNestApplication();
    await rbacApp.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    currentUser = {
      id: 'user-owner',
      userId: 'user-owner',
      email: 'owner@withus.example',
    };
  });

  afterAll(async () => {
    await rbacApp?.close();
  });

  it('blocks non-members (cross-tenant IDOR) from initiating, reading, or cancelling billing', async () => {
    mockOrgMemberFindUnique.mockResolvedValue(null);

    const initRes = await request(rbacApp.getHttpServer())
      .post('/organizations/org-victim/billing/initiate')
      .send({ plan: 'PRO', billingCycle: 'MONTHLY', phone: '9876543210' });
    expect(initRes.status).toBe(404);
    expect(billingSvc.initiatePayment).not.toHaveBeenCalled();

    const statusRes = await request(rbacApp.getHttpServer()).get(
      '/organizations/org-victim/billing/status',
    );
    expect(statusRes.status).toBe(404);
    expect(billingSvc.getStatus).not.toHaveBeenCalled();

    const cancelRes = await request(rbacApp.getHttpServer())
      .post('/organizations/org-victim/billing/cancel')
      .send({ reason: 'malicious' });
    expect(cancelRes.status).toBe(404);
    expect(billingSvc.cancelSubscription).not.toHaveBeenCalled();
  });

  it('forbids MEMBER and ADMIN roles from initiate, verify, cancel, and dev force-expire', async () => {
    for (const role of ['MEMBER', 'ADMIN']) {
      mockOrgMemberFindUnique.mockResolvedValue({
        organizationId: 'org-1',
        userId: currentUser.id,
        role,
        removedAt: null,
      });

      const initRes = await request(rbacApp.getHttpServer())
        .post('/organizations/org-1/billing/initiate')
        .send({ plan: 'PRO', billingCycle: 'MONTHLY', phone: '9876543210' });
      expect(initRes.status).toBe(403);

      const verifyRes = await request(rbacApp.getHttpServer())
        .post('/organizations/org-1/billing/razorpay/verify')
        .send({
          internalOrderId: 'wPM1',
          razorpay_payment_id: 'pay_1',
          razorpay_signature: 'sig_1',
        });
      expect(verifyRes.status).toBe(403);

      const cancelRes = await request(rbacApp.getHttpServer())
        .post('/organizations/org-1/billing/cancel')
        .send({});
      expect(cancelRes.status).toBe(403);

      const expireRes = await request(rbacApp.getHttpServer()).post(
        '/organizations/org-1/billing/dev/force-expire',
      );
      expect(expireRes.status).toBe(403);
    }

    expect(billingSvc.initiatePayment).not.toHaveBeenCalled();
    expect(billingSvc.verifyRazorpayCheckout).not.toHaveBeenCalled();
    expect(billingSvc.cancelSubscription).not.toHaveBeenCalled();
  });

  it('allows active MEMBER to read compliance/status while routing compliance confirm through actor role check', async () => {
    mockOrgMemberFindUnique.mockResolvedValue({
      organizationId: 'org-1',
      userId: 'user-member',
      role: 'MEMBER',
      removedAt: null,
    });
    currentUser = {
      id: 'user-member',
      userId: 'user-member',
      email: 'member@withus.example',
    };

    const statusRes = await request(rbacApp.getHttpServer()).get(
      '/organizations/org-1/billing/status',
    );
    expect(statusRes.status).toBe(200);

    const compRes = await request(rbacApp.getHttpServer()).get(
      '/organizations/org-1/billing/compliance',
    );
    expect(compRes.status).toBe(200);

    const confirmRes = await request(rbacApp.getHttpServer())
      .post('/organizations/org-1/billing/compliance/confirm')
      .send({ platforms: ['GITHUB', 'VERCEL'] });
    expect(confirmRes.status).toBe(201);
    expect(entitlementSvc.confirmPlatformSelection).toHaveBeenCalledWith(
      'org-1',
      ['GITHUB', 'VERCEL'],
      'user-member',
    );
  });

  it('allows OWNER to initiate valid plans and rejects invalid plan/cycle payloads', async () => {
    mockOrgMemberFindUnique.mockResolvedValue({
      organizationId: 'org-1',
      userId: 'user-owner',
      role: 'OWNER',
      removedAt: null,
    });

    const badPlanRes = await request(rbacApp.getHttpServer())
      .post('/organizations/org-1/billing/initiate')
      .send({ plan: 'FREE', billingCycle: 'MONTHLY', phone: '9876543210' });
    expect(badPlanRes.status).toBe(400);

    const badCycleRes = await request(rbacApp.getHttpServer())
      .post('/organizations/org-1/billing/initiate')
      .send({ plan: 'PRO', billingCycle: 'WEEKLY', phone: '9876543210' });
    expect(badCycleRes.status).toBe(400);

    const okRes = await request(rbacApp.getHttpServer())
      .post('/organizations/org-1/billing/initiate')
      .send({ plan: 'PRO', billingCycle: 'MONTHLY', phone: '9876543210' });
    expect(okRes.status).toBe(201);
    expect(billingSvc.initiatePayment).toHaveBeenCalledWith(
      'org-1',
      'owner@withus.example',
      'PRO',
      'MONTHLY',
      '9876543210',
      { mobile: false },
    );
  });
});
