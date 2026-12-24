import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as crypto from 'crypto';
import { BillingService } from '../billing.service';
import { HdfcGatewayService } from '../hdfc/hdfc-gateway.service';
import { HdfcSignatureService } from '../hdfc/hdfc-signature.service';
import { SubscriptionService } from '../subscription/subscription.service';
import { PrismaService } from '../../prisma/prisma.service';
import { csrfMiddleware } from '../../common/middleware/csrf.middleware';
import { RazorpayGatewayService } from './razorpay-gateway.service';
import { RazorpaySignatureService } from './razorpay-signature.service';
import {
  RAZORPAY_WEBHOOK_EVENTS,
  type RazorpayWebhookPayload,
} from './razorpay-types';

const TEST_KEY_SECRET = 'rzp_test_secret_1234567890';
const TEST_WEBHOOK_SECRET = 'whsec_test_secret_1234567890';

function hmacHex(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

describe('Razorpay Billing — Parity, Signatures & Lifecycle Tests', () => {
  let service: BillingService;
  let sigService: RazorpaySignatureService;

  const mockEnv: Record<string, string> = {
    BILLING_PROVIDER: 'razorpay',
    RAZORPAY_BILLING_MODE: 'subscriptions',
    RAZORPAY_KEY_ID: 'rzp_test_withus001',
    RAZORPAY_KEY_SECRET: TEST_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
    APP_URL: 'https://app.withus.example',
    API_PUBLIC_URL: 'https://api.withus.example',
  };

  const mockConfig = {
    get: jest.fn((key: string) => mockEnv[key]),
    getOrThrow: jest.fn((key: string) => {
      if (mockEnv[key] !== undefined) return mockEnv[key];
      throw new Error(`Missing env key ${key}`);
    }),
  };

  const mockRazorpay = {
    isConfigured: jest.fn(() => true),
    getPublicKeyId: jest.fn(() => mockEnv.RAZORPAY_KEY_ID),
    getMode: jest.fn(() =>
      (mockEnv.RAZORPAY_KEY_ID ?? '').startsWith('rzp_test_') ? 'test' : 'live',
    ),
    createPlan: jest.fn(),
    createSubscription: jest.fn(),
    fetchSubscription: jest.fn(),
    patchSubscription: jest.fn(),
    cancelSubscription: jest.fn(),
    createOrder: jest.fn(),
    fetchOrder: jest.fn(),
    fetchOrderPayments: jest.fn(),
    createPaymentLink: jest.fn(),
    fetchPaymentLink: jest.fn(),
    fetchPayment: jest.fn(),
    fetchInvoice: jest.fn(),
    fetchSubscriptionInvoices: jest.fn(),
    refundPayment: jest.fn(),
  };

  const mockSubscriptions = {
    findByOrgId: jest.fn(),
    countActiveSeats: jest.fn(),
    setPending: jest.fn(),
    activate: jest.fn(),
    markPastDue: jest.fn(),
    expire: jest.fn(),
    cancel: jest.fn(),
    releaseUnpaidPastDue: jest.fn(),
  };

  const mockPrisma = {
    organization: {
      findUnique: jest.fn().mockResolvedValue({ settings: {} }),
      update: jest.fn().mockResolvedValue({}),
    },
    billingGatewayPlan: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    payment: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    subscription: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
  };

  const mockEventEmitter = { emit: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.payment.findFirst.mockReset();
    mockPrisma.payment.findUnique.mockReset();
    mockPrisma.payment.update.mockReset().mockResolvedValue({});
    mockPrisma.subscription.findUnique.mockReset();
    mockPrisma.subscription.findFirst.mockReset();
    mockPrisma.subscription.update.mockReset();
    mockSubscriptions.findByOrgId.mockReset();
    mockRazorpay.fetchInvoice.mockReset();
    mockRazorpay.fetchPayment.mockReset();
    mockRazorpay.fetchSubscription.mockReset();
    mockRazorpay.cancelSubscription.mockReset();
    mockEnv.BILLING_PROVIDER = 'razorpay';
    mockEnv.RAZORPAY_BILLING_MODE = 'subscriptions';
    mockEnv.RAZORPAY_KEY_SECRET = TEST_KEY_SECRET;
    mockEnv.RAZORPAY_KEY_ID = 'rzp_test_withus001';

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BillingService,
        HdfcGatewayService,
        HdfcSignatureService,
        RazorpaySignatureService,
        { provide: RazorpayGatewayService, useValue: mockRazorpay },
        { provide: SubscriptionService, useValue: mockSubscriptions },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfig },
        { provide: EventEmitter2, useValue: mockEventEmitter },
      ],
    }).compile();

    service = module.get(BillingService);
    sigService = module.get(RazorpaySignatureService);
  });

  it('boots cleanly with BILLING_PROVIDER=razorpay even when HDFC_* env vars are absent', () => {
    expect(service.getBillingProvider()).toBe('razorpay');
    expect(service.getRazorpayBillingMode()).toBe('subscriptions');
  });

  describe('RazorpaySignatureService', () => {
    it('verifies subscription, order, payment-link, and webhook HMAC signatures strictly', () => {
      const subSig = hmacHex('pay_123|sub_456', TEST_KEY_SECRET);
      expect(
        sigService.verifySubscriptionCheckoutSignature({
          paymentId: 'pay_123',
          subscriptionId: 'sub_456',
          signature: subSig,
        }),
      ).toBe(true);
      expect(
        sigService.verifySubscriptionCheckoutSignature({
          paymentId: 'pay_123',
          subscriptionId: 'sub_tampered',
          signature: subSig,
        }),
      ).toBe(false);

      const orderSig = hmacHex('order_999|pay_123', TEST_KEY_SECRET);
      expect(
        sigService.verifyOrderCheckoutSignature({
          orderId: 'order_999',
          paymentId: 'pay_123',
          signature: orderSig,
        }),
      ).toBe(true);

      const linkSig = hmacHex('plink_1|wPM123|paid|pay_123', TEST_KEY_SECRET);
      expect(
        sigService.verifyPaymentLinkCallbackSignature({
          paymentLinkId: 'plink_1',
          referenceId: 'wPM123',
          status: 'paid',
          paymentId: 'pay_123',
          signature: linkSig,
        }),
      ).toBe(true);

      const rawBody = Buffer.from('{"event":"subscription.charged"}', 'utf8');
      const whSig = hmacHex(rawBody.toString('utf8'), TEST_WEBHOOK_SECRET);
      expect(() =>
        sigService.verifyWebhookSignature(rawBody, whSig),
      ).not.toThrow();
      expect(() =>
        sigService.verifyWebhookSignature(rawBody, 'wrong_sig'),
      ).toThrow();
    });
  });

  describe('Subscriptions & Orders initiation + seat pricing parity', () => {
    it('computes extra seats server-side (₹499 + 2*₹50 = ₹599), caches plan, and initiates subscription', async () => {
      mockSubscriptions.findByOrgId.mockResolvedValue({ status: 'FREE' });
      mockSubscriptions.countActiveSeats.mockResolvedValue(7);
      mockPrisma.billingGatewayPlan.findUnique.mockResolvedValue(null);
      mockRazorpay.createPlan.mockResolvedValue({ id: 'plan_pro_599' });
      mockPrisma.billingGatewayPlan.create.mockResolvedValue({});
      mockPrisma.payment.create.mockResolvedValue({ id: 'pay-row-1' });
      mockRazorpay.createSubscription.mockResolvedValue({
        id: 'sub_rzp_001',
        status: 'created',
      });
      mockPrisma.subscription.update.mockResolvedValue({});
      mockPrisma.payment.update.mockResolvedValue({});

      const res = await service.initiatePayment(
        'org-uuid-1111',
        'owner@withus.in',
        'PRO',
        'MONTHLY',
        '9876543210',
      );

      expect(mockRazorpay.createPlan).toHaveBeenCalledTimes(1);
      const planArg = (
        mockRazorpay.createPlan.mock.calls as unknown[][]
      )[0]?.[0] as {
        period: string;
        interval: number;
        item: { amount: number; currency: string };
      };
      expect(planArg.period).toBe('monthly');
      expect(planArg.interval).toBe(1);
      expect(planArg.item.amount).toBe(59900);
      expect(planArg.item.currency).toBe('INR');
      expect(mockRazorpay.createSubscription).toHaveBeenCalledWith(
        expect.objectContaining({ plan_id: 'plan_pro_599' }),
      );
      expect(res.provider).toBe('razorpay');
      expect(res.billingMode).toBe('subscriptions');
      expect(res.subscriptionId).toBe('sub_rzp_001');
      expect(res.amount).toBe(59900);
      expect(res.orderId).toMatch(/^wPM/);
      expect(res.paymentLink).toContain('/billing/razorpay-checkout?orderId=');
    });

    it('uses mobile Payment Link callback in orders fallback mode when client=mobile', async () => {
      mockEnv.RAZORPAY_BILLING_MODE = 'orders';
      mockSubscriptions.findByOrgId.mockResolvedValue({ status: 'FREE' });
      mockSubscriptions.countActiveSeats.mockResolvedValue(3);
      mockPrisma.payment.create.mockResolvedValue({ id: 'pay-row-2' });
      mockRazorpay.createPaymentLink.mockResolvedValue({
        id: 'plink_mobile_1',
        short_url: 'https://rzp.io/i/mobiletest',
        order_id: 'order_mob_1',
      });
      mockPrisma.payment.update.mockResolvedValue({});

      const res = await service.initiatePayment(
        'org-uuid-1111',
        'owner@withus.in',
        'PRO',
        'MONTHLY',
        '9876543210',
        { mobile: true },
      );

      expect(res.orderId).toMatch(/^aPM/);
      expect(res.paymentLink).toBe('https://rzp.io/i/mobiletest');
      expect(mockRazorpay.createPaymentLink).toHaveBeenCalledTimes(1);
      const linkArg = (
        mockRazorpay.createPaymentLink.mock.calls as unknown[][]
      )[0]?.[0] as {
        amount: number;
        callback_method: string;
        callback_url: string;
      };
      expect(linkArg.amount).toBe(49900);
      expect(linkArg.callback_method).toBe('get');
      expect(linkArg.callback_url).toContain(
        '/api/v1/billing/razorpay/return?internal_order_id=aPM',
      );
    });
  });

  describe('Verification, amount cross-check & webhook lifecycle', () => {
    it('rejects invalid modal signatures cleanly with ForbiddenException', async () => {
      mockPrisma.payment.findUnique.mockResolvedValue({
        id: 'pay-row-1',
        hdfcOrderId: 'wPM123',
        gatewayProvider: 'RAZORPAY',
        razorpaySubscriptionId: 'sub_rzp_001',
        subscription: { organizationId: 'org-1' },
      });

      await expect(
        service.verifyRazorpayCheckout('org-1', {
          internalOrderId: 'wPM123',
          razorpay_payment_id: 'pay_rzp_1',
          razorpay_subscription_id: 'sub_rzp_001',
          razorpay_signature: 'tampered',
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(mockRazorpay.fetchPayment).not.toHaveBeenCalled();
    });

    it('rejects amount mismatch against Razorpay API before activating (F-002)', async () => {
      const sig = hmacHex('pay_rzp_1|sub_rzp_001', TEST_KEY_SECRET);
      mockPrisma.payment.findUnique
        .mockResolvedValueOnce({
          id: 'pay-row-1',
          hdfcOrderId: 'wPM123',
          gatewayProvider: 'RAZORPAY',
          razorpaySubscriptionId: 'sub_rzp_001',
          amount: 499,
          currency: 'INR',
          status: 'PENDING',
          subscription: { organizationId: 'org-1' },
        })
        .mockResolvedValueOnce({ id: 'pay-row-1', status: 'PENDING' });

      mockRazorpay.fetchPayment.mockResolvedValue({
        id: 'pay_rzp_1',
        amount: 100, // tampered ₹1 instead of ₹499
        currency: 'INR',
        status: 'captured',
      });

      const out = await service.verifyRazorpayCheckout('org-1', {
        internalOrderId: 'wPM123',
        razorpay_payment_id: 'pay_rzp_1',
        razorpay_subscription_id: 'sub_rzp_001',
        razorpay_signature: sig,
      });

      expect(out.success).toBe(false);
      expect(out.redirectPath).toBe('/pricing?error=payment_validation_failed');
      expect(mockSubscriptions.activate).not.toHaveBeenCalled();
    });

    it('activates subscription when Razorpay payment is captured and amount matches exact paise', async () => {
      const sig = hmacHex('pay_rzp_1|sub_rzp_001', TEST_KEY_SECRET);
      const dbPayment = {
        id: 'pay-row-1',
        subscriptionId: 'sub-row-1',
        hdfcOrderId: 'wPM123',
        gatewayProvider: 'RAZORPAY',
        type: 'MANDATE_REGISTRATION',
        razorpaySubscriptionId: 'sub_rzp_001',
        amount: 499,
        currency: 'INR',
        seatsAtCharge: 5,
        status: 'PENDING',
        subscription: { organizationId: 'org-1' },
      };

      mockPrisma.payment.findUnique
        .mockResolvedValueOnce(dbPayment)
        .mockResolvedValueOnce(dbPayment);
      mockRazorpay.fetchPayment.mockResolvedValue({
        id: 'pay_rzp_1',
        amount: 49900,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
      });
      mockPrisma.subscription.findUnique.mockResolvedValue({
        id: 'sub-row-1',
        organizationId: 'org-1',
        status: 'PENDING',
        plan: 'PRO',
        billingCycle: 'MONTHLY',
        baseAmount: 499,
        extraUsers: 0,
        totalAmount: 499,
      });
      mockPrisma.payment.update.mockResolvedValue({});
      mockPrisma.subscription.update.mockResolvedValue({});
      mockSubscriptions.activate.mockResolvedValue({});

      const out = await service.verifyRazorpayCheckout('org-1', {
        internalOrderId: 'wPM123',
        razorpay_payment_id: 'pay_rzp_1',
        razorpay_subscription_id: 'sub_rzp_001',
        razorpay_signature: sig,
      });

      expect(out.success).toBe(true);
      expect(mockPrisma.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-1',
            status: 'PENDING',
            totalAmount: 499,
          }),
          data: expect.objectContaining({ status: 'ACTIVE', totalAmount: 499 }),
        }),
      );
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'audit.log',
        expect.objectContaining({
          action: 'billing.subscription_activated',
        }),
      );
    });

    it('handles recurring subscription.charged and subscription.halted webhooks idempotently', async () => {
      mockPrisma.payment.findUnique.mockResolvedValueOnce(null); // not yet recorded
      mockPrisma.payment.findFirst.mockResolvedValueOnce(null); // not initial checkout -> renewal!
      mockPrisma.subscription.findFirst.mockResolvedValue({
        id: 'sub-row-1',
        organizationId: 'org-1',
        status: 'ACTIVE',
        plan: 'PRO',
        billingCycle: 'MONTHLY',
        currentPeriodEnd: new Date('2026-12-31T00:00:00Z'),
        baseAmount: 499,
        extraUsers: 0,
        totalAmount: 499,
      });
      mockSubscriptions.countActiveSeats.mockResolvedValue(5);
      const createdRenewal = {
        id: 'pay-ren-1',
        subscriptionId: 'sub-row-1',
        hdfcOrderId: 'rPM123',
        type: 'RECURRING_EXECUTION',
        amount: 499,
        seatsAtCharge: 5,
        status: 'PENDING',
      };
      mockPrisma.payment.create.mockResolvedValue(createdRenewal);
      mockPrisma.payment.findUnique.mockResolvedValueOnce(createdRenewal);
      mockRazorpay.fetchPayment.mockResolvedValue({
        id: 'pay_renewal_2',
        amount: 49900,
        currency: 'INR',
        status: 'captured',
        method: 'card',
      });
      mockPrisma.subscription.findUnique.mockResolvedValue({
        id: 'sub-row-1',
        organizationId: 'org-1',
        status: 'ACTIVE',
        plan: 'PRO',
        billingCycle: 'MONTHLY',
        currentPeriodEnd: new Date('2026-12-31T00:00:00Z'),
      });
      mockPrisma.payment.update.mockResolvedValue({});
      mockPrisma.subscription.update.mockResolvedValue({});
      mockSubscriptions.activate.mockResolvedValue({});

      await service.handleRazorpayWebhook({
        entity: 'event',
        event: RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_CHARGED,
        payload: {
          subscription: {
            entity: {
              entity: 'subscription',
              id: 'sub_rzp_001',
              plan_id: 'plan_1',
              status: 'active',
            },
          },
          payment: {
            entity: {
              entity: 'payment',
              id: 'pay_renewal_2',
              amount: 49900,
              currency: 'INR',
              status: 'captured',
              created_at: 1,
            },
          },
        },
      });

      expect(mockPrisma.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ organizationId: 'org-1' }),
          data: expect.objectContaining({ status: 'ACTIVE' }),
        }),
      );

      mockPrisma.subscription.findFirst.mockResolvedValueOnce({
        id: 'sub-row-1',
        organizationId: 'org-1',
        gatewayProvider: 'RAZORPAY',
        razorpaySubscriptionId: 'sub_rzp_001',
        status: 'PAST_DUE',
      });
      await service.handleRazorpayWebhook({
        entity: 'event',
        event: RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_HALTED,
        payload: {
          subscription: {
            entity: {
              entity: 'subscription',
              id: 'sub_rzp_001',
              plan_id: 'plan_1',
              status: 'halted',
            },
          },
        },
      });
      expect(mockRazorpay.cancelSubscription).toHaveBeenCalledWith(
        'sub_rzp_001',
        false,
      );
      expect(mockSubscriptions.expire).toHaveBeenCalledWith('org-1');
    });

    it('cancels active Razorpay subscription with cancel_at_cycle_end=true and supports refunds', async () => {
      mockSubscriptions.findByOrgId.mockResolvedValue({
        id: 'sub-row-1',
        organizationId: 'org-1',
        gatewayProvider: 'RAZORPAY',
        razorpaySubscriptionId: 'sub_rzp_001',
        status: 'ACTIVE',
        currentPeriodEnd: new Date('2027-01-10T00:00:00Z'),
      });
      mockRazorpay.cancelSubscription.mockResolvedValue({
        status: 'cancelled',
      });
      mockSubscriptions.cancel.mockResolvedValue({ status: 'CANCELLED' });

      await service.cancelSubscription('org-1', 'Switching plan');
      expect(mockRazorpay.cancelSubscription).toHaveBeenCalledWith(
        'sub_rzp_001',
        true,
      );

      mockPrisma.payment.findUnique.mockResolvedValue({
        id: 'pay-row-1',
        status: 'SUCCESS',
        gatewayProvider: 'RAZORPAY',
        razorpayPaymentId: 'pay_rzp_1',
      });
      mockRazorpay.refundPayment.mockResolvedValue({
        id: 'rfnd_rzp_1',
        status: 'processed',
      });
      await service.refundPayment('pay-row-1', 499);
      expect(mockRazorpay.refundPayment).toHaveBeenCalledWith(
        'pay_rzp_1',
        49900,
      );
      expect(mockPrisma.payment.update).toHaveBeenCalledWith({
        where: { id: 'pay-row-1' },
        data: {
          status: 'REFUNDED',
          refundedAmount: 499,
          refundRequestId: 'rfnd_rzp_1',
        },
      });
    });
  });

  describe('HDFC preserved path validation & CSRF / reconciliation safety', () => {
    it('guards invalid missing phone under Razorpay just like HDFC', async () => {
      await expect(
        service.initiatePayment(
          'org-1',
          'owner@withus.in',
          'PRO',
          'MONTHLY',
          '123',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('exempts Razorpay webhook and return POSTs from CSRF while enforcing CSRF on verify endpoint', () => {
      const makeReq = (path: string) =>
        ({
          method: 'POST',
          path,
          cookies: { sdap_csrf: 'token123' },
          header: () => undefined,
        }) as unknown as Parameters<typeof csrfMiddleware>[0];
      const res = {
        cookie: jest.fn(),
      } as unknown as Parameters<typeof csrfMiddleware>[1];

      const nextWebhook = jest.fn();
      csrfMiddleware(
        makeReq('/api/v1/billing/razorpay/webhook'),
        res,
        nextWebhook,
      );
      expect(nextWebhook).toHaveBeenCalledTimes(1);

      const nextReturn = jest.fn();
      csrfMiddleware(
        makeReq('/api/v1/billing/razorpay/return'),
        res,
        nextReturn,
      );
      expect(nextReturn).toHaveBeenCalledTimes(1);

      const nextVerify = jest.fn();
      expect(() =>
        csrfMiddleware(
          makeReq('/api/v1/organizations/org-1/billing/razorpay/verify'),
          res,
          nextVerify,
        ),
      ).toThrow(ForbiddenException);
    });

    it('skips dormant HDFC rows safely during Razorpay reconciliation without tripping circuit breaker', async () => {
      mockPrisma.payment.findMany.mockResolvedValue([
        {
          id: 'legacy-hdfc-1',
          hdfcOrderId: 'wPM_OLD_HDFC',
          gatewayProvider: 'HDFC',
          type: 'MANDATE_REGISTRATION',
          status: 'PENDING',
        },
        {
          id: 'rzp-pending-1',
          hdfcOrderId: 'wPM_RZP_1',
          gatewayProvider: 'RAZORPAY',
          razorpayPaymentLinkId: 'plink_1',
          type: 'MANDATE_REGISTRATION',
          status: 'PENDING',
        },
      ]);
      mockRazorpay.fetchPaymentLink.mockResolvedValue({
        id: 'plink_1',
        status: 'expired',
      });

      const summary = await service.reconcilePendingCheckouts({ dryRun: true });
      expect(summary.scanned).toBe(2);
      expect(summary.leftPending).toBe(1);
      expect(summary.failed).toBe(1);
      expect(summary.errors).toBe(0);
    });
  });

  describe('Production Security & Lifecycle Hardening', () => {
    it('rejects cross-subscription ID substitution attack in verifyRazorpayCheckout', async () => {
      mockPrisma.payment.findUnique.mockResolvedValue({
        id: 'pay-row-victim',
        hdfcOrderId: 'wPMVICTIM1',
        gatewayProvider: 'RAZORPAY',
        status: 'PENDING',
        amount: 499,
        seatsAtCharge: 1,
        razorpaySubscriptionId: 'sub_victim',
        subscriptionId: 'sub-db-victim',
        subscription: { organizationId: 'org-1' },
      });

      const attackerSig = hmacHex('pay_attacker|sub_attacker', TEST_KEY_SECRET);
      await expect(
        service.verifyRazorpayCheckout('org-1', {
          internalOrderId: 'wPMVICTIM1',
          razorpay_payment_id: 'pay_attacker',
          razorpay_subscription_id: 'sub_attacker',
          razorpay_signature: attackerSig,
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(mockSubscriptions.activate).not.toHaveBeenCalled();
    });

    it('rejects confirmation when fetched invoice belongs to a different subscription', async () => {
      const subSig = hmacHex('pay_cross|sub_expected', TEST_KEY_SECRET);
      mockPrisma.payment.findUnique
        .mockResolvedValueOnce({
          id: 'pay-row-inv',
          hdfcOrderId: 'wPMINV1',
          gatewayProvider: 'RAZORPAY',
          status: 'PENDING',
          amount: 499,
          seatsAtCharge: 1,
          razorpaySubscriptionId: 'sub_expected',
          subscriptionId: 'sub-db-1',
          subscription: { organizationId: 'org-1' },
        })
        .mockResolvedValueOnce({
          id: 'pay-row-inv',
          status: 'PENDING',
        });

      mockRazorpay.fetchPayment.mockResolvedValue({
        id: 'pay_cross',
        status: 'captured',
        amount: 49900,
        currency: 'INR',
        invoice_id: 'inv_foreign',
      });
      mockRazorpay.fetchInvoice.mockResolvedValue({
        id: 'inv_foreign',
        entity: 'invoice',
        subscription_id: 'sub_foreign',
        payment_id: 'pay_cross',
        status: 'paid',
        amount: 49900,
        currency: 'INR',
      });

      const out = await service.verifyRazorpayCheckout('org-1', {
        internalOrderId: 'wPMINV1',
        razorpay_payment_id: 'pay_cross',
        razorpay_subscription_id: 'sub_expected',
        razorpay_signature: subSig,
      });

      expect(out.success).toBe(false);
      expect(out.redirectPath).toBe('/pricing?error=payment_validation_failed');
      expect(mockSubscriptions.activate).not.toHaveBeenCalled();
    });

    it('blocks duplicate razorpayPaymentId reuse on a different payment row (P2002)', async () => {
      const sig = hmacHex('pay_stolen|sub_2', TEST_KEY_SECRET);
      mockPrisma.payment.findUnique
        .mockResolvedValueOnce({
          id: 'pay-row-2',
          hdfcOrderId: 'wPMDUP2',
          gatewayProvider: 'RAZORPAY',
          status: 'PENDING',
          type: 'MANDATE_REGISTRATION',
          amount: 499,
          seatsAtCharge: 1,
          razorpaySubscriptionId: 'sub_2',
          subscriptionId: 'sub-db-2',
          subscription: { organizationId: 'org-2' },
        })
        .mockResolvedValueOnce({ id: 'pay-row-2', status: 'PENDING' })
        .mockResolvedValueOnce({
          razorpayPaymentId: null,
          status: 'PENDING',
        });
      mockPrisma.subscription.findUnique.mockResolvedValue({
        id: 'sub-db-2',
        organizationId: 'org-2',
        status: 'PENDING',
        plan: 'PRO',
        billingCycle: 'MONTHLY',
        baseAmount: 499,
        extraUsers: 0,
        extraUserRate: 0,
        totalAmount: 499,
      });
      mockRazorpay.fetchPayment.mockResolvedValue({
        id: 'pay_stolen',
        status: 'captured',
        amount: 49900,
        currency: 'INR',
      });
      mockPrisma.payment.update.mockRejectedValueOnce({ code: 'P2002' });

      const out = await service.verifyRazorpayCheckout('org-2', {
        internalOrderId: 'wPMDUP2',
        razorpay_payment_id: 'pay_stolen',
        razorpay_subscription_id: 'sub_2',
        razorpay_signature: sig,
      });

      expect(out.success).toBe(false);
      expect(out.redirectPath).toBe('/pricing?error=payment_validation_failed');
      expect(mockSubscriptions.activate).not.toHaveBeenCalled();
    });

    it('fails closed without hardcoded fallback secret when RAZORPAY_KEY_SECRET is unset', async () => {
      delete mockEnv.RAZORPAY_KEY_SECRET;
      await expect(
        service.getPublicRazorpayCheckoutContext('wPM1', 'a'.repeat(64)),
      ).rejects.toThrow(InternalServerErrorException);
    });

    it('returns mobile cancelUrl and hides prefill PII once checkout payment is settled', async () => {
      const sig = hmacHex('checkout:aPMMOBILE1', TEST_KEY_SECRET);
      mockPrisma.payment.findUnique.mockResolvedValue({
        id: 'pay-mob-1',
        hdfcOrderId: 'aPMMOBILE1',
        gatewayProvider: 'RAZORPAY',
        status: 'SUCCESS',
        amount: 499,
        currency: 'INR',
        razorpaySubscriptionId: 'sub_mob',
        subscription: {
          plan: 'PRO',
          billingCycle: 'MONTHLY',
          razorpaySubscriptionId: 'sub_mob',
          organization: {
            settings: { billingPhone: '9876543210' },
            members: [{ user: { email: 'owner@withus.example' } }],
          },
        },
      });

      const ctx = await service.getPublicRazorpayCheckoutContext(
        'aPMMOBILE1',
        sig,
      );
      expect(ctx.alreadyPaid).toBe(true);
      expect(ctx.cancelUrl).toBe(
        'https://app.withus.example/m/billing-return.html?error=payment_failed&order_id=aPMMOBILE1',
      );
      expect(ctx.prefill).toEqual({ email: '', contact: '' });
    });

    it('marks orphaned PENDING payment FAILED when createSubscription fails and blocks PAST_DUE re-initiate', async () => {
      mockSubscriptions.findByOrgId.mockResolvedValueOnce({
        status: 'PAST_DUE',
      });
      await expect(
        service.initiatePayment(
          'org-1',
          'owner@withus.example',
          'PRO',
          'MONTHLY',
          '9876543210',
        ),
      ).rejects.toThrow(ConflictException);

      mockSubscriptions.findByOrgId.mockResolvedValueOnce({ status: 'FREE' });
      mockSubscriptions.countActiveSeats.mockResolvedValue(1);
      mockPrisma.billingGatewayPlan.findUnique.mockResolvedValue({
        gatewayPlanId: 'plan_cached',
      });
      mockPrisma.payment.create.mockResolvedValue({ id: 'pay-orphan-1' });
      mockRazorpay.createSubscription.mockRejectedValueOnce(
        new Error('Razorpay 503'),
      );

      await expect(
        service.initiatePayment(
          'org-1',
          'owner@withus.example',
          'PRO',
          'MONTHLY',
          '9876543210',
        ),
      ).rejects.toThrow('Razorpay 503');

      const calls = mockPrisma.payment.update.mock.calls as Array<
        [{ where: { id: string }; data: { status: string } }]
      >;
      const updateCall = calls[0]?.[0];
      expect(updateCall?.where.id).toBe('pay-orphan-1');
      expect(updateCall?.data.status).toBe('FAILED');
    });

    it('ignores delayed payment.failed webhook after order/invoice already became SUCCESS', async () => {
      mockPrisma.payment.findFirst.mockResolvedValue({
        id: 'pay-row-done',
        hdfcOrderId: 'wPMRETRYOK',
        status: 'SUCCESS',
      });

      await service.handleRazorpayWebhook({
        entity: 'event',
        event: RAZORPAY_WEBHOOK_EVENTS.PAYMENT_FAILED,
        payload: {
          payment: {
            entity: {
              id: 'pay_failed_attempt_1',
              entity: 'payment',
              order_id: 'order_inv_1',
              invoice_id: 'inv_retry_1',
              status: 'failed',
              amount: 49900,
              currency: 'INR',
              created_at: 1700000000,
              error_description: 'UPI collect expired',
              notes: { internalOrderId: 'wPMRETRYOK' },
            },
          },
          subscription: {
            entity: {
              id: 'sub_active_1',
              entity: 'subscription',
              plan_id: 'plan_1',
              status: 'active',
            },
          },
        },
      });

      expect(mockSubscriptions.markPastDue).not.toHaveBeenCalled();
      expect(mockPrisma.payment.update).not.toHaveBeenCalled();
    });

    it('reconciles abandoned active Razorpay subscription via paid invoice lookup', async () => {
      mockPrisma.payment.findMany.mockResolvedValue([
        {
          id: 'pay-sub-abandoned',
          hdfcOrderId: 'wPMSUBABANDONED',
          gatewayProvider: 'RAZORPAY',
          razorpaySubscriptionId: 'sub_abandoned',
          type: 'MANDATE_REGISTRATION',
          status: 'PENDING',
          amount: 499,
          seatsAtCharge: 1,
          subscriptionId: 'sub-db-1',
        },
      ]);
      mockRazorpay.fetchSubscription.mockResolvedValue({
        id: 'sub_abandoned',
        status: 'active',
      });
      mockRazorpay.fetchSubscriptionInvoices.mockResolvedValue({
        entity: 'collection',
        count: 1,
        items: [
          {
            id: 'inv_abandoned_paid',
            entity: 'invoice',
            subscription_id: 'sub_abandoned',
            order_id: 'order_inv_abandoned',
            payment_id: 'pay_abandoned_1',
            status: 'paid',
            amount: 49900,
            currency: 'INR',
          },
        ],
      });
      mockPrisma.payment.findUnique.mockResolvedValue({
        id: 'pay-sub-abandoned',
        status: 'PENDING',
      });
      mockRazorpay.fetchPayment.mockResolvedValue({
        id: 'pay_abandoned_1',
        order_id: 'order_inv_abandoned',
        invoice_id: 'inv_abandoned_paid',
        status: 'captured',
        method: 'upi',
        amount: 49900,
        currency: 'INR',
      });
      mockRazorpay.fetchInvoice.mockResolvedValue({
        id: 'inv_abandoned_paid',
        entity: 'invoice',
        subscription_id: 'sub_abandoned',
        order_id: 'order_inv_abandoned',
        payment_id: 'pay_abandoned_1',
        status: 'paid',
        amount: 49900,
        currency: 'INR',
      });
      mockPrisma.subscription.findUnique.mockResolvedValue({
        id: 'sub-db-1',
        organizationId: 'org-1',
        status: 'PENDING',
        plan: 'PRO',
        billingCycle: 'MONTHLY',
        baseAmount: 499,
        extraUsers: 0,
        extraUserRate: 0,
        totalAmount: 499,
      });

      const summary = await service.reconcilePendingCheckouts({
        dryRun: false,
      });
      expect(summary.charged).toBe(1);
      expect(summary.errors).toBe(0);
      expect(mockPrisma.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-1',
            status: 'PENDING',
            totalAmount: 499,
          }),
          data: expect.objectContaining({ status: 'ACTIVE', totalAmount: 499 }),
        }),
      );
    });

    it('completes local cancel when remote Razorpay subscription is already cancelled', async () => {
      mockSubscriptions.findByOrgId.mockResolvedValue({
        id: 'sub-db-1',
        organizationId: 'org-1',
        status: 'ACTIVE',
        gatewayProvider: 'RAZORPAY',
        razorpaySubscriptionId: 'sub_already_cancelled',
        currentPeriodEnd: new Date(Date.now() + 86400_000),
      });
      mockRazorpay.cancelSubscription.mockRejectedValue(
        new Error('Razorpay API GET/POST failed: already cancelled'),
      );
      mockRazorpay.fetchSubscription.mockResolvedValue({
        id: 'sub_already_cancelled',
        status: 'cancelled',
      });
      mockSubscriptions.cancel.mockResolvedValue({ status: 'CANCELLED' });

      const out = await service.cancelSubscription(
        'org-1',
        'Customer requested',
      );
      expect(out.status).toBe('CANCELLED');
      expect(mockSubscriptions.cancel).toHaveBeenCalledWith(
        'org-1',
        'Customer requested',
      );
    });

    it('clears PENDING payments on SUBSCRIPTION_CANCELLED and handles SUBSCRIPTION_COMPLETED cleanly', async () => {
      mockPrisma.subscription.findFirst.mockResolvedValueOnce({
        id: 'sub-pending-1',
        organizationId: 'org-1',
        status: 'PENDING',
        razorpaySubscriptionId: 'sub_pending_cancel',
        currentPeriodEnd: null,
      });

      await service.handleRazorpayWebhook({
        entity: 'event',
        event: RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_CANCELLED,
        payload: {
          subscription: {
            entity: {
              id: 'sub_pending_cancel',
              entity: 'subscription',
              plan_id: 'plan_1',
              status: 'cancelled',
            },
          },
        },
      });

      expect(mockPrisma.payment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            razorpaySubscriptionId: 'sub_pending_cancel',
            status: 'PENDING',
          },
        }),
      );
      expect(mockSubscriptions.expire).toHaveBeenCalledWith('org-1');

      mockPrisma.subscription.findFirst.mockResolvedValueOnce({
        id: 'sub-done-1',
        organizationId: 'org-2',
        status: 'ACTIVE',
        razorpaySubscriptionId: 'sub_completed_1',
        currentPeriodEnd: new Date(Date.now() + 86400_000),
      });

      await service.handleRazorpayWebhook({
        entity: 'event',
        event: RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_COMPLETED,
        payload: {
          subscription: {
            entity: {
              id: 'sub_completed_1',
              entity: 'subscription',
              plan_id: 'plan_1',
              status: 'completed',
            },
          },
        },
      });

      expect(mockSubscriptions.cancel).toHaveBeenCalledWith(
        'org-2',
        'Subscription completed all billing cycles',
      );
    });

    it('clears PENDING payments on SUBSCRIPTION_CANCELLED and handles SUBSCRIPTION_COMPLETED cleanly', async () => {
      mockPrisma.subscription.findFirst.mockResolvedValueOnce({
        id: 'sub-pending-1',
        organizationId: 'org-1',
        status: 'PENDING',
        razorpaySubscriptionId: 'sub_pending_cancel',
        currentPeriodEnd: null,
      });

      await service.handleRazorpayWebhook({
        entity: 'event',
        event: RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_CANCELLED,
        payload: {
          subscription: {
            entity: {
              id: 'sub_pending_cancel',
              entity: 'subscription',
              plan_id: 'plan_1',
              status: 'cancelled',
            },
          },
        },
      });

      expect(mockPrisma.payment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            razorpaySubscriptionId: 'sub_pending_cancel',
            status: 'PENDING',
          },
        }),
      );
      expect(mockSubscriptions.expire).toHaveBeenCalledWith('org-1');

      mockPrisma.subscription.findFirst.mockResolvedValueOnce({
        id: 'sub-done-1',
        organizationId: 'org-2',
        status: 'ACTIVE',
        razorpaySubscriptionId: 'sub_completed_1',
        currentPeriodEnd: new Date(Date.now() + 86400_000),
      });

      await service.handleRazorpayWebhook({
        entity: 'event',
        event: RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_COMPLETED,
        payload: {
          subscription: {
            entity: {
              id: 'sub_completed_1',
              entity: 'subscription',
              plan_id: 'plan_1',
              status: 'completed',
            },
          },
        },
      });

      expect(mockSubscriptions.cancel).toHaveBeenCalledWith(
        'org-2',
        'Subscription completed all billing cycles',
      );
    });

    it('verifies multi-secret 64-hex mismatch authoritatively via Razorpay API only when captured and bound cleanly', async () => {
      const primarySecretSig = hmacHex(
        'pay_primary1|sub_multi_1',
        'different_primary_secret',
      );
      mockPrisma.payment.findUnique
        .mockResolvedValueOnce({
          id: 'pay-multi-1',
          hdfcOrderId: 'wPMMULTI1',
          gatewayProvider: 'RAZORPAY',
          status: 'PENDING',
          type: 'MANDATE_REGISTRATION',
          amount: 499,
          seatsAtCharge: 1,
          razorpaySubscriptionId: 'sub_multi_1',
          subscriptionId: 'sub-db-multi-1',
          subscription: { organizationId: 'org-1' },
        })
        .mockResolvedValueOnce({ id: 'pay-multi-1', status: 'PENDING' });
      mockPrisma.subscription.findUnique.mockResolvedValue({
        id: 'sub-db-multi-1',
        organizationId: 'org-1',
        status: 'PENDING',
        plan: 'PRO',
        billingCycle: 'MONTHLY',
        baseAmount: 499,
        extraUsers: 0,
        extraUserRate: 0,
        totalAmount: 499,
      });
      mockRazorpay.fetchPayment.mockResolvedValue({
        id: 'pay_primary1',
        status: 'captured',
        method: 'card',
        amount: 49900,
        currency: 'INR',
        invoice_id: 'inv_multi_1',
        notes: { internalOrderId: 'wPMMULTI1' },
      });
      mockRazorpay.fetchInvoice.mockResolvedValue({
        id: 'inv_multi_1',
        entity: 'invoice',
        subscription_id: 'sub_multi_1',
        payment_id: 'pay_primary1',
        status: 'paid',
        amount: 49900,
        currency: 'INR',
      });

      const out = await service.verifyRazorpayCheckout('org-1', {
        internalOrderId: 'wPMMULTI1',
        razorpay_payment_id: 'pay_primary1',
        razorpay_subscription_id: 'sub_multi_1',
        razorpay_signature: primarySecretSig,
      });

      expect(out.success).toBe(true);
      expect(mockPrisma.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ organizationId: 'org-1' }),
          data: expect.objectContaining({ status: 'ACTIVE' }),
        }),
      );

      // Still rejects if 64-hex mismatch points to uncaptured / unknown payment
      mockPrisma.payment.findUnique
        .mockResolvedValueOnce({
          id: 'pay-multi-2',
          hdfcOrderId: 'wPMMULTI2',
          gatewayProvider: 'RAZORPAY',
          status: 'PENDING',
          amount: 499,
          seatsAtCharge: 1,
          razorpaySubscriptionId: 'sub_multi_2',
          subscriptionId: 'sub-db-multi-2',
          subscription: { organizationId: 'org-1' },
        })
        .mockResolvedValueOnce({ id: 'pay-multi-2', status: 'PENDING' });
      mockRazorpay.fetchPayment.mockRejectedValueOnce(
        new Error('404 Not found'),
      );

      await expect(
        service.verifyRazorpayCheckout('org-1', {
          internalOrderId: 'wPMMULTI2',
          razorpay_payment_id: 'pay_fake64',
          razorpay_subscription_id: 'sub_multi_2',
          razorpay_signature: 'a'.repeat(64),
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('verifies multi-secret 64-hex mismatch authoritatively via Razorpay API only when captured and bound cleanly', async () => {
      const primarySecretSig = hmacHex(
        'pay_primary1|sub_multi_1',
        'different_primary_secret',
      );
      mockPrisma.payment.findUnique
        .mockResolvedValueOnce({
          id: 'pay-multi-1',
          hdfcOrderId: 'wPMMULTI1',
          gatewayProvider: 'RAZORPAY',
          status: 'PENDING',
          type: 'MANDATE_REGISTRATION',
          amount: 499,
          seatsAtCharge: 1,
          razorpaySubscriptionId: 'sub_multi_1',
          subscriptionId: 'sub-db-multi-1',
          subscription: { organizationId: 'org-1' },
        })
        .mockResolvedValueOnce({ id: 'pay-multi-1', status: 'PENDING' });
      mockPrisma.subscription.findUnique.mockResolvedValue({
        id: 'sub-db-multi-1',
        organizationId: 'org-1',
        status: 'PENDING',
        plan: 'PRO',
        billingCycle: 'MONTHLY',
        baseAmount: 499,
        extraUsers: 0,
        extraUserRate: 0,
        totalAmount: 499,
      });
      mockRazorpay.fetchPayment.mockResolvedValue({
        id: 'pay_primary1',
        status: 'captured',
        method: 'card',
        amount: 49900,
        currency: 'INR',
        invoice_id: 'inv_multi_1',
        notes: { internalOrderId: 'wPMMULTI1' },
      });
      mockRazorpay.fetchInvoice.mockResolvedValue({
        id: 'inv_multi_1',
        entity: 'invoice',
        subscription_id: 'sub_multi_1',
        payment_id: 'pay_primary1',
        status: 'paid',
        amount: 49900,
        currency: 'INR',
      });

      const out = await service.verifyRazorpayCheckout('org-1', {
        internalOrderId: 'wPMMULTI1',
        razorpay_payment_id: 'pay_primary1',
        razorpay_subscription_id: 'sub_multi_1',
        razorpay_signature: primarySecretSig,
      });

      expect(out.success).toBe(true);
      expect(mockPrisma.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ organizationId: 'org-1' }),
          data: expect.objectContaining({ status: 'ACTIVE' }),
        }),
      );

      // Still rejects if 64-hex mismatch points to uncaptured / unknown payment
      mockPrisma.payment.findUnique
        .mockResolvedValueOnce({
          id: 'pay-multi-2',
          hdfcOrderId: 'wPMMULTI2',
          gatewayProvider: 'RAZORPAY',
          status: 'PENDING',
          amount: 499,
          seatsAtCharge: 1,
          razorpaySubscriptionId: 'sub_multi_2',
          subscriptionId: 'sub-db-multi-2',
          subscription: { organizationId: 'org-1' },
        })
        .mockResolvedValueOnce({ id: 'pay-multi-2', status: 'PENDING' });
      mockRazorpay.fetchPayment.mockRejectedValueOnce(
        new Error('404 Not found'),
      );

      await expect(
        service.verifyRazorpayCheckout('org-1', {
          internalOrderId: 'wPMMULTI2',
          razorpay_payment_id: 'pay_fake64',
          razorpay_subscription_id: 'sub_multi_2',
          razorpay_signature: 'a'.repeat(64),
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Audit fixes RZP-1 / RZP-2 / RZP-4', () => {
    const subRow = {
      id: 'sub-row-9',
      organizationId: 'org-9',
      status: 'ACTIVE',
      plan: 'PRO',
      billingCycle: 'MONTHLY',
      currentPeriodEnd: new Date('2026-12-31T00:00:00Z'),
      baseAmount: 499,
      extraUsers: 0,
      totalAmount: 499,
    };
    // 8 seats today would price at 649, but Razorpay charged the 499 plan.
    const pendingRenewal = {
      id: 'pay-ren-9',
      subscriptionId: 'sub-row-9',
      hdfcOrderId: 'rPM999',
      type: 'RECURRING_EXECUTION',
      gatewayProvider: 'RAZORPAY',
      amount: 499,
      seatsAtCharge: 8,
      status: 'PENDING',
      razorpaySubscriptionId: 'sub_rzp_9',
      razorpayOrderId: 'order_ren_9',
    };
    const chargedEvent: RazorpayWebhookPayload = {
      entity: 'event',
      event: RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_CHARGED,
      payload: {
        subscription: {
          entity: {
            entity: 'subscription',
            id: 'sub_rzp_9',
            plan_id: 'plan_9',
            status: 'active',
          },
        },
        payment: {
          entity: {
            entity: 'payment',
            id: 'pay_ren_9',
            amount: 49900,
            currency: 'INR',
            status: 'captured',
            order_id: 'order_ren_9',
            created_at: 1,
          },
        },
      },
    };

    const mockConfirmPath = () => {
      mockPrisma.payment.findUnique
        .mockResolvedValueOnce(null) // alreadyRecorded by razorpayPaymentId
        .mockResolvedValueOnce(pendingRenewal); // confirm: current row
      mockPrisma.subscription.findFirst.mockResolvedValueOnce(subRow);
      mockRazorpay.fetchPayment.mockResolvedValueOnce({
        id: 'pay_ren_9',
        amount: 49900,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
        order_id: 'order_ren_9',
      });
      mockPrisma.subscription.findUnique.mockResolvedValueOnce(subRow);
      mockPrisma.payment.update.mockResolvedValue({});
      mockPrisma.subscription.update.mockResolvedValue({});
      mockSubscriptions.activate.mockResolvedValue({});
    };

    it('RZP-1: a retried subscription.charged reuses the existing renewal row instead of creating a duplicate', async () => {
      mockConfirmPath();
      mockPrisma.payment.findFirst
        .mockResolvedValueOnce(null) // no pending initial checkout
        .mockResolvedValueOnce(pendingRenewal); // row left by the failed first attempt

      await service.handleRazorpayWebhook(chargedEvent);

      expect(mockPrisma.payment.create).not.toHaveBeenCalled();
      expect(mockPrisma.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'ACTIVE' }),
        }),
      );
    });

    it('RZP-1: a concurrent duplicate create (P2002) falls back to the row the other delivery made', async () => {
      mockConfirmPath();
      mockSubscriptions.countActiveSeats.mockResolvedValueOnce(8);
      mockPrisma.payment.findFirst
        .mockResolvedValueOnce(null) // no pending initial checkout
        .mockResolvedValueOnce(null) // not there yet
        .mockResolvedValueOnce(pendingRenewal); // created by the parallel delivery
      mockPrisma.payment.create.mockRejectedValueOnce({ code: 'P2002' });

      await service.handleRazorpayWebhook(chargedEvent);

      expect(mockPrisma.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'ACTIVE' }),
        }),
      );
    });

    it('RZP-1: skips when the renewal row is already SUCCESS', async () => {
      mockPrisma.payment.findUnique.mockResolvedValueOnce(null);
      mockPrisma.subscription.findFirst.mockResolvedValueOnce(subRow);
      mockPrisma.payment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...pendingRenewal, status: 'SUCCESS' });

      await service.handleRazorpayWebhook(chargedEvent);

      expect(mockPrisma.payment.create).not.toHaveBeenCalled();
      expect(mockRazorpay.fetchPayment).not.toHaveBeenCalled();
      expect(mockSubscriptions.activate).not.toHaveBeenCalled();
    });

    it('RZP-2: renewal keeps the amount actually charged when seats changed since', async () => {
      mockConfirmPath();
      mockPrisma.payment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(pendingRenewal);

      await service.handleRazorpayWebhook(chargedEvent);

      expect(mockPrisma.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { organizationId: 'org-9' },
          data: expect.objectContaining({ totalAmount: 499, baseAmount: 499 }),
        }),
      );
    });

    it('RZP-4: payment-link return ignores the unsigned internal_order_id when looking up the payment', async () => {
      const sig = hmacHex('plink_9|wPMOWN9|paid|pay_link_9', TEST_KEY_SECRET);
      mockPrisma.payment.findFirst.mockResolvedValueOnce(null);

      const res = await service.handleRazorpayReturn({
        razorpay_payment_link_id: 'plink_9',
        razorpay_payment_link_reference_id: 'wPMOWN9',
        razorpay_payment_link_status: 'paid',
        razorpay_payment_id: 'pay_link_9',
        razorpay_signature: sig,
        internal_order_id: 'wPMVICTIM',
      });

      expect(res.redirectPath).toBe('/pricing?error=payment_not_found');
      expect(res.orderId).toBe('wPMOWN9');
      expect(mockPrisma.payment.findFirst).toHaveBeenCalledWith({
        where: {
          OR: [
            { razorpayPaymentLinkId: 'plink_9' },
            { hdfcOrderId: 'wPMOWN9' },
          ],
        },
      });
    });

    it('RZP-4: payment-link return refuses a non-Razorpay payment row', async () => {
      const sig = hmacHex('plink_9|wPMHDFC1|paid|pay_link_9', TEST_KEY_SECRET);
      mockPrisma.payment.findFirst.mockResolvedValueOnce({
        id: 'pay-hdfc-1',
        hdfcOrderId: 'wPMHDFC1',
        gatewayProvider: 'HDFC',
        status: 'PENDING',
      });

      const res = await service.handleRazorpayReturn({
        razorpay_payment_link_id: 'plink_9',
        razorpay_payment_link_reference_id: 'wPMHDFC1',
        razorpay_payment_link_status: 'paid',
        razorpay_payment_id: 'pay_link_9',
        razorpay_signature: sig,
      });

      expect(res.redirectPath).toBe('/pricing?error=payment_not_found');
      expect(mockRazorpay.fetchPayment).not.toHaveBeenCalled();
    });
  });

  describe('Production-readiness hardening regressions', () => {
    it('blocks ₹499 checkout from activating a ₹9,990 Business annual subscription', async () => {
      const oldPayment = {
        id: 'pay-old-499',
        subscriptionId: 'sub-row-1',
        type: 'MANDATE_REGISTRATION',
        status: 'PENDING',
        gatewayProvider: 'RAZORPAY',
        hdfcOrderId: 'wPMOLD499',
        razorpaySubscriptionId: 'sub_old_499',
        amount: 499,
        seatsAtCharge: 2,
      };
      const newerSub = {
        id: 'sub-row-1',
        organizationId: 'org-1',
        status: 'PENDING',
        plan: 'BUSINESS',
        billingCycle: 'ANNUAL',
        baseAmount: 9990,
        extraUsers: 0,
        totalAmount: 9990,
      };
      mockPrisma.subscription.findUnique.mockResolvedValueOnce(newerSub);
      mockPrisma.payment.findFirst.mockResolvedValueOnce({
        id: 'pay-new-9990',
        hdfcOrderId: 'wPMNEW9990',
      });
      mockPrisma.payment.update.mockResolvedValueOnce({});
      mockRazorpay.fetchPayment.mockResolvedValueOnce({
        id: 'pay_rzp_499',
        status: 'captured',
        amount: 49900,
        currency: 'INR',
        method: 'upi',
      });

      const out = await (service as any).confirmRazorpayPayment(
        oldPayment,
        'pay_rzp_499',
        'verify',
        undefined,
        'sub_old_499',
      );

      expect(out.redirectPath).toBe('/pricing?error=payment_review');
      expect(mockPrisma.payment.update).toHaveBeenCalledTimes(1);
      expect(mockPrisma.subscription.update).not.toHaveBeenCalled();
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'audit.log',
        expect.objectContaining({
          action: 'billing.payment_needs_review',
          metadata: expect.objectContaining({
            reason: 'CHARGED_PLAN_AMOUNT_MISMATCH',
            expectedAmount: 9990,
            paidAmount: 499,
          }),
        }),
      );
    });

    it('separates test and live BillingGatewayPlan cache keys', async () => {
      mockPrisma.billingGatewayPlan.findUnique.mockResolvedValue(null);
      mockPrisma.billingGatewayPlan.create.mockResolvedValue({});
      mockRazorpay.createPlan
        .mockResolvedValueOnce({ id: 'plan_test_1' })
        .mockResolvedValueOnce({ id: 'plan_live_1' });

      mockEnv.RAZORPAY_KEY_ID = 'rzp_test_withus001';
      await (service as any).ensureRazorpayPlan('PRO', 'MONTHLY', 499);
      mockEnv.RAZORPAY_KEY_ID = 'rzp_live_withus999';
      await (service as any).ensureRazorpayPlan('PRO', 'MONTHLY', 499);

      expect(mockPrisma.billingGatewayPlan.findUnique).toHaveBeenNthCalledWith(
        1,
        {
          where: {
            provider_mode_plan_billingCycle_amountInr: {
              provider: 'RAZORPAY',
              mode: 'test',
              plan: 'PRO',
              billingCycle: 'MONTHLY',
              amountInr: 499,
            },
          },
        },
      );
      expect(mockPrisma.billingGatewayPlan.findUnique).toHaveBeenNthCalledWith(
        2,
        {
          where: {
            provider_mode_plan_billingCycle_amountInr: {
              provider: 'RAZORPAY',
              mode: 'live',
              plan: 'PRO',
              billingCycle: 'MONTHLY',
              amountInr: 499,
            },
          },
        },
      );
      mockEnv.RAZORPAY_KEY_ID = 'rzp_test_withus001';
    });

    it('cancels superseded Razorpay subscription on re-checkout and flags webhook charges on old subscriptions', async () => {
      mockSubscriptions.findByOrgId.mockResolvedValueOnce({
        id: 'sub-row-1',
        organizationId: 'org-1',
        status: 'PENDING',
        gatewayProvider: 'RAZORPAY',
        razorpaySubscriptionId: 'sub_old_rzp',
      });
      mockSubscriptions.countActiveSeats.mockResolvedValueOnce(1);
      mockSubscriptions.setPending.mockResolvedValueOnce({});
      mockPrisma.payment.create.mockResolvedValueOnce({ id: 'pay-new-1' });
      mockPrisma.billingGatewayPlan.findUnique.mockResolvedValueOnce({
        externalPlanId: 'plan_test_1',
      });
      mockRazorpay.createSubscription.mockResolvedValueOnce({
        id: 'sub_new_rzp',
      });
      mockPrisma.subscription.update.mockResolvedValueOnce({});
      mockPrisma.payment.update.mockResolvedValueOnce({});
      mockRazorpay.cancelSubscription.mockRejectedValueOnce(
        new Error('Razorpay down'),
      );

      await service.initiatePayment(
        'org-1',
        'owner@acme.com',
        'PRO',
        'MONTHLY',
        '9876543210',
      );

      expect(mockRazorpay.cancelSubscription).toHaveBeenCalledWith(
        'sub_old_rzp',
        false,
      );
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'audit.log',
        expect.objectContaining({
          action: 'billing.payment_needs_review',
          metadata: expect.objectContaining({
            reason: 'SUPERSEDED_SUBSCRIPTION_CANCEL_FAILED',
            previousRazorpaySubscriptionId: 'sub_old_rzp',
            newRazorpaySubscriptionId: 'sub_new_rzp',
          }),
        }),
      );

      mockPrisma.payment.findUnique.mockResolvedValueOnce(null);
      mockPrisma.payment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'pay-old-sub',
          subscriptionId: 'sub-row-1',
          hdfcOrderId: 'wPMOLD',
          amount: 499,
        });
      mockPrisma.subscription.findFirst.mockResolvedValueOnce(null);
      mockPrisma.subscription.findUnique.mockResolvedValueOnce({
        id: 'sub-row-1',
        organizationId: 'org-1',
        status: 'ACTIVE',
      });

      await service.handleRazorpayWebhook({
        entity: 'event',
        event: RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_CHARGED,
        payload: {
          subscription: {
            entity: {
              id: 'sub_old_rzp',
              entity: 'subscription',
              plan_id: 'plan_old',
              status: 'active',
            },
          },
          payment: {
            entity: {
              id: 'pay_old_double',
              entity: 'payment',
              amount: 49900,
              currency: 'INR',
              status: 'captured',
              created_at: Math.floor(Date.now() / 1000),
            },
          },
        },
      });

      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'audit.log',
        expect.objectContaining({
          action: 'billing.payment_needs_review',
          metadata: expect.objectContaining({
            reason: 'CHARGE_ON_SUPERSEDED_SUBSCRIPTION',
            supersededRazorpaySubscriptionId: 'sub_old_rzp',
          }),
        }),
      );
    });

    it('records payment without activating if subscription changes concurrently before atomic transaction (P2025)', async () => {
      const pendingPay = {
        id: 'pay-race-1',
        subscriptionId: 'sub-row-1',
        type: 'MANDATE_REGISTRATION',
        status: 'PENDING',
        gatewayProvider: 'RAZORPAY',
        hdfcOrderId: 'wPMRACE1',
        razorpaySubscriptionId: 'sub_race',
        amount: 499,
        seatsAtCharge: 2,
      };
      mockPrisma.subscription.findUnique
        .mockResolvedValueOnce({
          id: 'sub-row-1',
          organizationId: 'org-1',
          status: 'PENDING',
          plan: 'PRO',
          billingCycle: 'MONTHLY',
          baseAmount: 499,
          extraUsers: 0,
          totalAmount: 499,
        })
        .mockResolvedValueOnce({
          id: 'sub-row-1',
          organizationId: 'org-1',
          status: 'PENDING',
          totalAmount: 9990,
        });
      mockPrisma.payment.findFirst.mockResolvedValueOnce({
        id: 'pay-race-1',
        hdfcOrderId: 'wPMRACE1',
      });
      mockPrisma.$transaction.mockRejectedValueOnce({ code: 'P2025' });
      mockPrisma.payment.findUnique.mockResolvedValueOnce({
        status: 'PENDING',
      });
      mockPrisma.payment.update.mockResolvedValueOnce({});
      mockRazorpay.fetchPayment.mockResolvedValueOnce({
        id: 'pay_race_rzp',
        status: 'captured',
        amount: 49900,
        currency: 'INR',
      });

      const out = await (service as any).confirmRazorpayPayment(
        pendingPay,
        'pay_race_rzp',
        'verify',
        undefined,
        'sub_race',
      );

      expect(out.redirectPath).toBe('/pricing?error=payment_review');
      // Array args to $transaction are eagerly built in JS before P2025 rejects; the fallback call commits payment-only.
      expect(mockPrisma.payment.update).toHaveBeenCalledTimes(2);
      expect(mockPrisma.payment.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { id: 'pay-race-1', status: { in: ['PENDING', 'FAILED'] } },
          data: expect.objectContaining({ status: 'SUCCESS' }),
        }),
      );
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'audit.log',
        expect.objectContaining({
          action: 'billing.payment_needs_review',
          metadata: expect.objectContaining({
            reason: 'CHARGED_STALE_OR_MISMATCHED_CHECKOUT',
            expectedAmount: 9990,
            paidAmount: 499,
          }),
        }),
      );
    });

    it('reconciles missed Razorpay renewal invoice and missed cancellation during renewal sweep', async () => {
      const futureEnd = new Date(Date.now() + 2 * 60 * 60 * 1000);
      const sub = {
        id: 'sub-row-sync',
        organizationId: 'org-sync',
        status: 'ACTIVE',
        gatewayProvider: 'RAZORPAY',
        razorpaySubscriptionId: 'sub_missed_1',
        razorpayPlanId: 'plan_1',
        razorpayPaymentMethod: 'card',
        plan: 'PRO',
        billingCycle: 'MONTHLY',
        baseAmount: 499,
        extraUsers: 0,
        extraUserRate: 50,
        totalAmount: 499,
        currentPeriodEnd: futureEnd,
      };
      mockRazorpay.fetchSubscription.mockResolvedValueOnce({
        id: 'sub_missed_1',
        status: 'completed',
      });
      mockRazorpay.fetchSubscriptionInvoices.mockResolvedValueOnce({
        items: [
          {
            id: 'inv_missed_1',
            subscription_id: 'sub_missed_1',
            order_id: 'order_missed_1',
            payment_id: 'pay_missed_1',
            status: 'paid',
            amount: 49900,
          },
        ],
      });
      mockPrisma.payment.findUnique.mockResolvedValueOnce(null);
      mockPrisma.payment.findFirst.mockResolvedValueOnce(null);
      mockSubscriptions.countActiveSeats.mockResolvedValueOnce(2);
      const createdRenewal = {
        id: 'pay-missed-1',
        subscriptionId: 'sub-row-sync',
        type: 'RECURRING_EXECUTION',
        status: 'PENDING',
        gatewayProvider: 'RAZORPAY',
        hdfcOrderId: 'rPMMISSED1',
        razorpaySubscriptionId: 'sub_missed_1',
        razorpayOrderId: 'order_missed_1',
        razorpayInvoiceId: 'inv_missed_1',
        amount: 499,
        seatsAtCharge: 2,
      };
      mockPrisma.payment.create.mockResolvedValueOnce(createdRenewal);
      mockRazorpay.fetchPayment.mockResolvedValueOnce({
        id: 'pay_missed_1',
        status: 'captured',
        amount: 49900,
        currency: 'INR',
        order_id: 'order_missed_1',
        invoice_id: 'inv_missed_1',
      });
      mockRazorpay.fetchInvoice.mockResolvedValueOnce({
        id: 'inv_missed_1',
        entity: 'invoice',
        subscription_id: 'sub_missed_1',
        order_id: 'order_missed_1',
        payment_id: 'pay_missed_1',
        status: 'paid',
        amount: 49900,
        currency: 'INR',
      });
      mockPrisma.subscription.findUnique.mockResolvedValueOnce(sub);
      mockPrisma.payment.update.mockResolvedValueOnce({});
      mockPrisma.subscription.update.mockResolvedValueOnce({});
      mockSubscriptions.cancel.mockResolvedValueOnce({});

      await service.processRenewal(sub as any);

      expect(mockPrisma.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { organizationId: 'org-sync' },
          data: expect.objectContaining({ status: 'ACTIVE', totalAmount: 499 }),
        }),
      );
      expect(mockSubscriptions.cancel).toHaveBeenCalledWith(
        'org-sync',
        'Razorpay subscription completed',
      );
    });

    it('applies temporary ₹1 override only for RAZORPAY_LIVE_TEST_EMAIL on PRO MONTHLY', async () => {
      mockEnv.RAZORPAY_LIVE_TEST_EMAIL = 'tester@withus.example';
      try {
        mockSubscriptions.findByOrgId.mockResolvedValue(null);
        mockSubscriptions.countActiveSeats.mockResolvedValue(1);
        mockSubscriptions.setPending.mockResolvedValue({});
        mockPrisma.payment.create.mockResolvedValue({ id: 'pay-rs1' });
        mockPrisma.billingGatewayPlan.findUnique.mockResolvedValue({
          externalPlanId: 'plan_rs1',
        });
        mockRazorpay.createSubscription.mockResolvedValue({ id: 'sub_rs1' });
        mockPrisma.subscription.update.mockResolvedValue({});
        mockPrisma.payment.update.mockResolvedValue({});

        const testRes = await service.initiatePayment(
          'org-test',
          'Tester@Withus.Example',
          'PRO',
          'MONTHLY',
          '9876543210',
        );
        expect(testRes.amount).toBe(100);
        expect(mockPrisma.payment.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ amount: 1 }),
          }),
        );

        const otherRes = await service.initiatePayment(
          'org-other',
          'customer@other.com',
          'PRO',
          'MONTHLY',
          '9876543210',
        );
        expect(otherRes.amount).toBe(49900);

        const annualRes = await service.initiatePayment(
          'org-test',
          'tester@withus.example',
          'PRO',
          'ANNUAL',
          '9876543210',
        );
        expect(annualRes.amount).toBe(499000);
      } finally {
        delete mockEnv.RAZORPAY_LIVE_TEST_EMAIL;
      }
    });
  });
});
