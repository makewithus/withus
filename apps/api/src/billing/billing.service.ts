import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  InternalServerErrorException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  BillingCycle,
  Payment,
  PlanTier,
  Subscription,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
// [HDFC CODE PRESERVED FOR FUTURE USE]
import { HdfcGatewayService } from './hdfc/hdfc-gateway.service';
import { HdfcSignatureService } from './hdfc/hdfc-signature.service';
import {
  SubscriptionService,
  isLatestCheckoutUnpaid,
} from './subscription/subscription.service';
import type {
  HdfcOrderStatusResponse,
  HdfcReturnUrlParams,
  HdfcWebhookPayload,
} from './hdfc/hdfc-types';
import { HDFC_WEBHOOK_EVENTS } from './hdfc/hdfc-types';
import { RazorpayGatewayService } from './razorpay/razorpay-gateway.service';
import { RazorpaySignatureService } from './razorpay/razorpay-signature.service';
import type {
  RazorpayPaymentResponse,
  RazorpayVerifyBody,
  RazorpayWebhookPayload,
} from './razorpay/razorpay-types';
import { RAZORPAY_WEBHOOK_EVENTS } from './razorpay/razorpay-types';
import * as crypto from 'crypto';

// ─── Plan pricing constants (mirrored server-side from billing.ts) ────────────
// These are the source of truth for server-side billing calculations.
// NEVER trust amounts from the client.
const PLAN_BASE_PRICES: Record<string, Record<string, number | null>> = {
  PRO: { MONTHLY: 499, ANNUAL: 4990 },
  BUSINESS: { MONTHLY: 999, ANNUAL: 9990 },
};
const INCLUDED_SEATS: Record<string, number> = { PRO: 5, BUSINESS: 15 };
const EXTRA_USER_RATES: Record<string, Record<string, number | null>> = {
  PRO: { MONTHLY: 50, ANNUAL: 500 },
  BUSINESS: { MONTHLY: 50, ANNUAL: null }, // Annual extra-user rate TBD — keep null until confirmed
};
// Note: mandate max amounts are now read from HDFC_MAX_AMOUNT_PRO / HDFC_MAX_AMOUNT_BUSINESS env vars
// (not hardcoded — wired through ConfigService in BillingService constructor)
const GRACE_PERIOD_DAYS = 3;
const MAX_FAILURES_BEFORE_EXPIRE = 3;

// ─── Checkout reconciliation (abandoned return URL) ───────────────────────────
// HDFC order_expiry is ~15 min after creation; 20 min leaves a buffer so the
// sweep never races a customer who is still on the payment page.
const RECONCILE_MIN_AGE_MS = 20 * 60 * 1000;
// NEW orders stay NEW at HDFC forever — stop polling them after 24h.
const RECONCILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RECONCILE_BATCH_SIZE = 20;
// Stop a run early if HDFC looks unavailable rather than hammering it.
const RECONCILE_MAX_CONSECUTIVE_ERRORS = 3;
// Terminal declines that settle a checkout as FAILED. Every other non-CHARGED
// status (NEW, PENDING_VBV, AUTHORIZING, AUTO_REFUNDED, capture/void states, …)
// is left PENDING for a human or a later run — never guessed.
const CHECKOUT_DECLINED_STATUSES: ReadonlySet<string> = new Set([
  'AUTHENTICATION_FAILED',
  'AUTHORIZATION_FAILED',
  'JUSPAY_DECLINED',
]);

export interface CheckoutReconcileSummary {
  dryRun: boolean;
  skipped: boolean; // a previous run was still in progress
  scanned: number;
  charged: number;
  failed: number;
  leftPending: number;
  errors: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Generate a unique HDFC-compatible ID: strictly ≤ 20 chars, alphanumeric, non-sequential, starts with a letter */
/**
 * Order-ID prefix for checkouts started from the WITHUS mobile app. The return-URL handler
 * sends these customers to the app's return page instead of the web pricing page.
 * Web orders keep 'wPM'. Nothing else reads the prefix.
 */
export const MOBILE_ORDER_PREFIX = 'aPM';

/** True when an HDFC order id was created by a mobile-app checkout. */
export function isMobileOrderId(orderId: unknown): boolean {
  return typeof orderId === 'string' && orderId.startsWith(MOBILE_ORDER_PREFIX);
}

export function generateHdfcId(prefix: string): string {
  // prefix e.g. 'wPM' (3 chars) + 16 crypto random alphanumeric chars = 19 chars total (always < 21)
  const randomChars = crypto
    .randomBytes(12)
    .toString('base64url')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  return `${prefix}${randomChars}`.substring(0, 20);
}

/** Format an INR integer as a decimal string for HDFC APIs (e.g. 499 → "499.00") */
function formatAmount(inr: number): string {
  return inr.toFixed(2);
}

/**
 * Calculate billing amount server-side. Returns null if not calculable (e.g. BUSINESS ANNUAL).
 * This mirrors the logic in apps/web/lib/subscription/billing.ts — server is authoritative.
 */
function calculateBillingAmount(
  plan: PlanTier,
  billingCycle: BillingCycle,
  activeSeats: number,
): {
  baseAmount: number;
  extraUsers: number;
  extraUserRate: number;
  totalAmount: number;
} | null {
  const base = PLAN_BASE_PRICES[plan]?.[billingCycle];
  if (base === null || base === undefined) return null;

  const included = INCLUDED_SEATS[plan] ?? 5;
  const extraUsers = Math.max(0, activeSeats - included);
  const extraUserRate = EXTRA_USER_RATES[plan]?.[billingCycle] ?? null;

  if (extraUsers > 0 && extraUserRate === null) return null; // Cannot calculate

  const totalAmount = base + extraUsers * (extraUserRate ?? 0);
  return {
    baseAmount: base,
    extraUsers,
    extraUserRate: extraUserRate ?? 0,
    totalAmount,
  };
}

/**
 * Add one billing period to a date, anchored to the given start.
 * MONTHLY = add 1 month; ANNUAL = add 1 year.
 */
function addBillingPeriod(from: Date, cycle: BillingCycle): Date {
  const d = new Date(from);
  if (cycle === 'MONTHLY') {
    d.setMonth(d.getMonth() + 1);
  } else {
    d.setFullYear(d.getFullYear() + 1);
  }
  return d;
}

// ─── BillingService ───────────────────────────────────────────────────────────

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  private readonly paymentPageClientId: string;
  private readonly returnUrl: string;
  private readonly mandateMaxAmounts: Record<string, string>;
  private readonly activeRenewalSubIds = new Set<string>();
  private reconcileRunning = false;
  // createdAt of the last checkout examined, so 20-per-run batches rotate through
  // all candidates instead of re-polling the same oldest NEW orders every run.
  private reconcileCursor: Date | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly hdfc: HdfcGatewayService,
    private readonly signature: HdfcSignatureService,
    private readonly subscriptions: SubscriptionService,
    private readonly config: ConfigService,
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly razorpay?: RazorpayGatewayService,
    @Optional() private readonly razorpaySig?: RazorpaySignatureService,
  ) {
    // [HDFC CODE PRESERVED FOR FUTURE USE]
    // Require HDFC_* env vars only when BILLING_PROVIDER !== 'razorpay'.
    const activeProvider = this.getBillingProvider();
    const readHdfcCfg = (key: string): string => {
      if (activeProvider !== 'razorpay') {
        return this.config.getOrThrow<string>(key);
      }
      try {
        return typeof this.config.get === 'function'
          ? (this.config.get<string>(key) ?? '')
          : this.config.getOrThrow<string>(key);
      } catch {
        return '';
      }
    };

    this.paymentPageClientId = readHdfcCfg('HDFC_PAYMENT_PAGE_CLIENT_ID');
    this.returnUrl = readHdfcCfg('HDFC_RETURN_URL');
    this.mandateMaxAmounts = {
      PRO: readHdfcCfg('HDFC_MAX_AMOUNT_PRO'),
      BUSINESS: readHdfcCfg('HDFC_MAX_AMOUNT_BUSINESS'),
    };
  }

  getBillingProvider(): 'hdfc' | 'razorpay' {
    try {
      const raw =
        typeof this.config.get === 'function'
          ? this.config.get<string>('BILLING_PROVIDER')
          : undefined;
      if (raw?.trim().toLowerCase() === 'razorpay') return 'razorpay';
    } catch {
      // Fallback to HDFC when ConfigService mock only implements getOrThrow
    }
    return 'hdfc';
  }

  getRazorpayBillingMode(): 'subscriptions' | 'orders' {
    try {
      const raw =
        typeof this.config.get === 'function'
          ? this.config.get<string>('RAZORPAY_BILLING_MODE')
          : undefined;
      if (raw?.trim().toLowerCase() === 'orders') return 'orders';
    } catch {
      // Default to subscriptions for 1:1 recurring parity
    }
    return 'subscriptions';
  }

  private getConfigOpt(key: string, fallback = ''): string {
    try {
      if (typeof this.config.get === 'function') {
        return (this.config.get<string>(key) ?? fallback).trim();
      }
    } catch {
      // ignore
    }
    return fallback;
  }

  private createCheckoutLaunchSig(internalOrderId: string): string {
    const secret = this.getConfigOpt('RAZORPAY_KEY_SECRET');
    if (!secret) {
      throw new InternalServerErrorException(
        'Razorpay checkout signing key is unavailable (RAZORPAY_KEY_SECRET missing)',
      );
    }
    return crypto
      .createHmac('sha256', secret)
      .update(`checkout:${internalOrderId}`)
      .digest('hex');
  }

  private getRazorpayReturnUrl(internalOrderId?: string): string {
    const explicit = this.getConfigOpt('RAZORPAY_RETURN_URL');
    const port = process.env.PORT ?? '4000';
    const apiBase =
      this.getConfigOpt('API_PUBLIC_URL') ||
      this.getConfigOpt('API_URL') ||
      `http://localhost:${port}`;
    const base =
      explicit ||
      `${apiBase.replace(/\/+$/, '')}/api/v1/billing/razorpay/return`;
    if (!internalOrderId) return base;
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}internal_order_id=${encodeURIComponent(internalOrderId)}`;
  }

  private getAppBaseUrl(): string {
    return (
      this.getConfigOpt('APP_URL') ||
      process.env.APP_URL ||
      'http://localhost:3000'
    ).replace(/\/+$/, '');
  }

  // ─── 1. Initiate Payment ────────────────────────────────────────────────────

  /**
   * Creates a new payment session with mandate registration.
   * Called when an org owner clicks "Upgrade" on the pricing page.
   *
   * Security: amount calculated server-side from org member count.
   * Never trusts client-sent amount.
   */
  async initiatePayment(
    organizationId: string,
    ownerEmail: string,
    plan: PlanTier,
    billingCycle: BillingCycle,
    customerPhone?: string,
    options: { mobile?: boolean } = {},
  ): Promise<{
    paymentLink: string;
    orderId: string;
    provider?: 'hdfc' | 'razorpay';
    billingMode?: 'subscriptions' | 'orders';
    keyId?: string;
    subscriptionId?: string;
    gatewayOrderId?: string;
    amount?: number;
    currency?: string;
    name?: string;
    description?: string;
    prefill?: { email: string; contact: string };
  }> {
    let resolvedPhone = customerPhone?.trim();

    // If phone not supplied in payload, attempt to load from organization.settings.billingPhone
    if (!resolvedPhone && (this.prisma as any).organization?.findUnique) {
      try {
        const org = await (this.prisma as any).organization.findUnique({
          where: { id: organizationId },
          select: { settings: true },
        });
        const orgSettings = (org?.settings as Record<string, any>) || {};
        if (
          orgSettings.billingPhone &&
          typeof orgSettings.billingPhone === 'string'
        ) {
          resolvedPhone = orgSettings.billingPhone.trim();
        }
      } catch (err) {
        this.logger.warn(
          `Could not read org billingPhone: ${(err as Error).message}`,
        );
      }
    }

    // Guard: phone must be exactly 10 digits — validated server-side (F-003)
    // Frontend validation is a UX aid only; we do not trust it.
    // Never log the phone value.
    if (!resolvedPhone || !/^\d{10}$/.test(resolvedPhone)) {
      throw new BadRequestException(
        'A valid 10-digit mobile number is required for payment processing',
      );
    }

    // Persist phone to organization settings if not already stored
    if ((this.prisma as any).organization?.update) {
      try {
        const org = await (this.prisma as any).organization.findUnique({
          where: { id: organizationId },
          select: { settings: true },
        });
        const currentSettings = (org?.settings as Record<string, any>) || {};
        if (currentSettings.billingPhone !== resolvedPhone) {
          await (this.prisma as any).organization.update({
            where: { id: organizationId },
            data: {
              settings: {
                ...currentSettings,
                billingPhone: resolvedPhone,
              },
            },
          });
        }
      } catch (err) {
        this.logger.warn(
          `Failed to persist billingPhone to org settings: ${(err as Error).message}`,
        );
      }
    }

    // Guard: no duplicate active or past-due subscriptions
    const existing = await this.subscriptions.findByOrgId(organizationId);
    if (existing?.status === 'ACTIVE' || existing?.status === 'PAST_DUE') {
      throw new ConflictException(
        'Organization already has an active subscription',
      );
    }

    // Count active seats (server-side authority)
    const activeSeats =
      await this.subscriptions.countActiveSeats(organizationId);

    // Calculate amount server-side
    const billing = calculateBillingAmount(plan, billingCycle, activeSeats);
    if (!billing) {
      throw new BadRequestException(
        `Cannot calculate billing amount for ${plan} ${billingCycle} plan with ${activeSeats} seats. Please contact support.`,
      );
    }

    let { baseAmount, extraUsers, extraUserRate, totalAmount } = billing;

    // shortcut: temporary ₹1 live Razorpay test override (only one allowlisted email, PRO MONTHLY only); remove after live check.
    if (
      this.getBillingProvider() === 'razorpay' &&
      plan === 'PRO' &&
      billingCycle === 'MONTHLY'
    ) {
      const liveTestEmail = (
        typeof this.config?.get === 'function'
          ? (this.config.get<string>('RAZORPAY_LIVE_TEST_EMAIL') ?? '')
          : ''
      )
        .trim()
        .toLowerCase();
      if (liveTestEmail && ownerEmail.trim().toLowerCase() === liveTestEmail) {
        baseAmount = 1;
        extraUsers = 0;
        extraUserRate = 0;
        totalAmount = 1;
        this.logger.warn(
          `[RAZORPAY LIVE TEST] Applying ₹1 override for org ${organizationId} (${plan} ${billingCycle})`,
        );
      }
    }

    // Generate stable internal order ID (wPM web / aPM mobile)
    const orderId = generateHdfcId(
      options.mobile ? MOBILE_ORDER_PREFIX : 'wPM',
    );

    if (this.getBillingProvider() === 'razorpay') {
      return this.initiateRazorpayPayment({
        organizationId,
        ownerEmail,
        resolvedPhone,
        plan,
        billingCycle,
        activeSeats,
        baseAmount,
        extraUsers,
        extraUserRate,
        totalAmount,
        internalOrderId: orderId,
        mobile: Boolean(options.mobile),
        previousRzpSubId:
          existing?.gatewayProvider === 'RAZORPAY'
            ? existing.razorpaySubscriptionId
            : null,
      });
    }

    // [HDFC CODE PRESERVED FOR FUTURE USE]
    const mandateId = generateHdfcId('mnd'); // Mandate ID — stored on Subscription
    const customerId = `cust-${organizationId.substring(0, 8)}`;

    // Record as PENDING before calling HDFC (if HDFC fails, we can clean up)
    await this.subscriptions.setPending(organizationId, {
      plan,
      billingCycle,
      gatewayProvider: 'HDFC',
      hdfcCustomerId: customerId,
      hdfcMandateId: mandateId,
      baseAmount,
      extraUsers,
      extraUserRate,
      totalAmount,
    });

    // Create PENDING payment record
    await this.prisma.payment.create({
      data: {
        subscription: { connect: { organizationId } },
        type: 'MANDATE_REGISTRATION',
        status: 'PENDING',
        hdfcOrderId: orderId,
        amount: totalAmount,
        seatsAtCharge: activeSeats,
      },
    });

    // Mandate date range: today → +3 years
    const today = new Date();
    const mandateEnd = new Date(today);
    mandateEnd.setFullYear(today.getFullYear() + 3);
    const fmt = (d: Date) => d.toISOString().split('T')[0];

    // Call HDFC Session API with mandate registration
    const session = await this.hdfc.createSessionWithMandate({
      order_id: orderId,
      amount: formatAmount(totalAmount),
      customer_id: customerId,
      customer_email: ownerEmail,
      customer_phone: resolvedPhone, // Validated 10-digit number for HDFC mandate registration
      payment_page_client_id: this.paymentPageClientId,
      action: 'paymentPage',
      currency: 'INR',
      return_url: this.returnUrl,
      description: `WITHUS ${plan} — ${billingCycle} Subscription`,
      options: { create_mandate: 'REQUIRED' },
      mandate: {
        max_amount: this.mandateMaxAmounts[plan] ?? '5000', // falls back to PRO default
        frequency: billingCycle === 'MONTHLY' ? 'MONTH' : 'YEAR',
        mandate_id: mandateId,
        start_date: today.toISOString().split('T')[0] as string,
        end_date: mandateEnd.toISOString().split('T')[0] as string,
      },
    });

    this.logger.log(
      `[INITIATE] Session created for org ${organizationId}, order ${orderId}`,
    );
    const paymentLink = session.payment_links?.web;
    if (!paymentLink) {
      throw new InternalServerErrorException(
        'HDFC API did not return a payment link',
      );
    }
    return { paymentLink, orderId };
  }

  // ─── 1b. Razorpay Checkout Initiation & Plan Sync ─────────────────────────

  private getRazorpayKeyMode(): 'test' | 'live' {
    if (!this.razorpay) return 'live';
    if (typeof this.razorpay.getMode === 'function') {
      return this.razorpay.getMode();
    }
    return this.razorpay.getPublicKeyId().startsWith('rzp_test_')
      ? 'test'
      : 'live';
  }

  private async ensureRazorpayPlan(
    plan: PlanTier,
    billingCycle: BillingCycle,
    amountInr: number,
  ): Promise<string> {
    if (!this.razorpay) {
      throw new InternalServerErrorException('Razorpay service unavailable');
    }
    const mode = this.getRazorpayKeyMode();
    const existing = await this.prisma.billingGatewayPlan.findUnique({
      where: {
        provider_mode_plan_billingCycle_amountInr: {
          provider: 'RAZORPAY',
          mode,
          plan,
          billingCycle,
          amountInr,
        },
      },
    });
    if (existing) return existing.externalPlanId;

    const rzpPlan = await this.razorpay.createPlan({
      period: billingCycle === 'MONTHLY' ? 'monthly' : 'yearly',
      interval: 1,
      item: {
        name: `WITHUS ${plan} ${billingCycle} (₹${amountInr})`,
        amount: amountInr * 100,
        currency: 'INR',
        description: `WITHUS ${plan} ${billingCycle} Subscription`,
      },
      notes: {
        withus_plan: plan,
        billing_cycle: billingCycle,
        amount_inr: String(amountInr),
        mode,
      },
    });

    try {
      await this.prisma.billingGatewayPlan.create({
        data: {
          provider: 'RAZORPAY',
          mode,
          plan,
          billingCycle,
          amountInr,
          externalPlanId: rzpPlan.id,
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const raced = await this.prisma.billingGatewayPlan.findUnique({
          where: {
            provider_mode_plan_billingCycle_amountInr: {
              provider: 'RAZORPAY',
              mode,
              plan,
              billingCycle,
              amountInr,
            },
          },
        });
        if (raced) return raced.externalPlanId;
      }
    }

    return rzpPlan.id;
  }

  private async initiateRazorpayPayment(opts: {
    organizationId: string;
    ownerEmail: string;
    resolvedPhone: string;
    plan: PlanTier;
    billingCycle: BillingCycle;
    activeSeats: number;
    baseAmount: number;
    extraUsers: number;
    extraUserRate: number;
    totalAmount: number;
    internalOrderId: string;
    mobile: boolean;
    previousRzpSubId?: string | null;
  }) {
    if (!this.razorpay) {
      throw new InternalServerErrorException(
        'Razorpay gateway is not initialized',
      );
    }

    const mode = this.getRazorpayBillingMode();
    const keyId = this.razorpay.getPublicKeyId();
    const customerRef = `cust-${opts.organizationId.substring(0, 8)}`;
    const appBase = this.getAppBaseUrl();
    const launchSig = this.createCheckoutLaunchSig(opts.internalOrderId);
    const hostedLauncherUrl = `${appBase}/billing/razorpay-checkout?orderId=${encodeURIComponent(opts.internalOrderId)}&sig=${encodeURIComponent(launchSig)}`;

    const previousRzpSubId = opts.previousRzpSubId ?? null;

    await this.subscriptions.setPending(opts.organizationId, {
      plan: opts.plan,
      billingCycle: opts.billingCycle,
      gatewayProvider: 'RAZORPAY',
      razorpayCustomerId: customerRef,
      baseAmount: opts.baseAmount,
      extraUsers: opts.extraUsers,
      extraUserRate: opts.extraUserRate,
      totalAmount: opts.totalAmount,
    });

    const payment = await this.prisma.payment.create({
      data: {
        subscription: { connect: { organizationId: opts.organizationId } },
        type: 'MANDATE_REGISTRATION',
        status: 'PENDING',
        gatewayProvider: 'RAZORPAY',
        hdfcOrderId: opts.internalOrderId,
        amount: opts.totalAmount,
        seatsAtCharge: opts.activeSeats,
      },
    });

    const description = `WITHUS ${opts.plan} — ${opts.billingCycle} Subscription`;
    const prefill = {
      email: opts.ownerEmail,
      contact: `+91${opts.resolvedPhone}`,
    };

    try {
      if (mode === 'subscriptions') {
        const rzpPlanId = await this.ensureRazorpayPlan(
          opts.plan,
          opts.billingCycle,
          opts.totalAmount,
        );
        const rzpSub = await this.razorpay.createSubscription({
          plan_id: rzpPlanId,
          total_count: opts.billingCycle === 'MONTHLY' ? 120 : 20,
          customer_notify: true,
          notes: {
            organizationId: opts.organizationId,
            internalOrderId: opts.internalOrderId,
            plan: opts.plan,
            billingCycle: opts.billingCycle,
            ownerEmail: opts.ownerEmail,
          },
        });

        await this.prisma.$transaction([
          this.prisma.subscription.update({
            where: { organizationId: opts.organizationId },
            data: {
              razorpaySubscriptionId: rzpSub.id,
              razorpayPlanId: rzpPlanId,
            },
          }),
          this.prisma.payment.update({
            where: { id: payment.id },
            data: { razorpaySubscriptionId: rzpSub.id },
          }),
        ]);

        // Best-effort cancel superseded Razorpay subscription so old checkout cannot double-charge.
        if (previousRzpSubId && previousRzpSubId !== rzpSub.id) {
          try {
            await this.razorpay.cancelSubscription(previousRzpSubId, false);
          } catch (cancelErr: unknown) {
            this.logger.error(
              `[RAZORPAY INIT] Failed to cancel superseded subscription ${previousRzpSubId} for org ${opts.organizationId}: ${(cancelErr as Error).message}`,
            );
            this.eventEmitter.emit('audit.log', {
              organizationId: opts.organizationId,
              actorId: null,
              action: 'billing.payment_needs_review',
              resourceType: 'PAYMENT',
              resourceId: payment.id,
              metadata: {
                reason: 'SUPERSEDED_SUBSCRIPTION_CANCEL_FAILED',
                previousRazorpaySubscriptionId: previousRzpSubId,
                newRazorpaySubscriptionId: rzpSub.id,
                error: (cancelErr as Error).message,
              },
            });
          }
        }

        this.logger.log(
          `[RAZORPAY INIT] Subscription ${rzpSub.id} created for org ${opts.organizationId}, ref ${opts.internalOrderId}`,
        );

        return {
          provider: 'razorpay' as const,
          billingMode: 'subscriptions' as const,
          keyId,
          orderId: opts.internalOrderId,
          subscriptionId: rzpSub.id,
          paymentLink: hostedLauncherUrl,
          amount: opts.totalAmount * 100,
          currency: 'INR',
          name: 'WITHUS',
          description,
          prefill,
        };
      }

      if (opts.mobile) {
        const link = await this.razorpay.createPaymentLink({
          amount: opts.totalAmount * 100,
          currency: 'INR',
          accept_partial: false,
          reference_id: opts.internalOrderId,
          description,
          customer: {
            email: opts.ownerEmail,
            contact: `+91${opts.resolvedPhone}`,
          },
          notify: { sms: false, email: true },
          callback_url: this.getRazorpayReturnUrl(opts.internalOrderId),
          callback_method: 'get',
          notes: {
            organizationId: opts.organizationId,
            internalOrderId: opts.internalOrderId,
            plan: opts.plan,
            billingCycle: opts.billingCycle,
          },
        });

        await this.prisma.payment.update({
          where: { id: payment.id },
          data: {
            razorpayPaymentLinkId: link.id,
            razorpayOrderId: link.order_id ?? null,
          },
        });

        return {
          provider: 'razorpay' as const,
          billingMode: 'orders' as const,
          keyId,
          orderId: opts.internalOrderId,
          paymentLink: link.short_url,
          amount: opts.totalAmount * 100,
          currency: 'INR',
          name: 'WITHUS',
          description,
          prefill,
        };
      }

      const rzpOrder = await this.razorpay.createOrder({
        amount: opts.totalAmount * 100,
        currency: 'INR',
        receipt: opts.internalOrderId,
        payment_capture: true,
        notes: {
          organizationId: opts.organizationId,
          internalOrderId: opts.internalOrderId,
          plan: opts.plan,
          billingCycle: opts.billingCycle,
          ownerEmail: opts.ownerEmail,
        },
      });

      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { razorpayOrderId: rzpOrder.id },
      });

      this.logger.log(
        `[RAZORPAY INIT] Order ${rzpOrder.id} created for org ${opts.organizationId}, ref ${opts.internalOrderId}`,
      );

      return {
        provider: 'razorpay' as const,
        billingMode: 'orders' as const,
        keyId,
        orderId: opts.internalOrderId,
        gatewayOrderId: rzpOrder.id,
        paymentLink: hostedLauncherUrl,
        amount: opts.totalAmount * 100,
        currency: 'INR',
        name: 'WITHUS',
        description,
        prefill,
      };
    } catch (err: unknown) {
      await this.prisma.payment
        .update({
          where: { id: payment.id },
          data: {
            status: 'FAILED',
            failureReason:
              (err as Error)?.message?.slice(0, 500) ||
              'Razorpay checkout session creation failed',
            processedAt: new Date(),
          },
        })
        .catch(() => undefined);
      throw err;
    }
  }

  async getPublicRazorpayCheckoutContext(orderId: string, sig: string) {
    const cleanOrderId = orderId?.trim();
    const cleanSig = sig?.trim();
    if (!cleanOrderId || !cleanSig || !/^[a-f0-9]{64}$/i.test(cleanSig)) {
      throw new BadRequestException('Invalid checkout reference');
    }
    const expected = this.createCheckoutLaunchSig(cleanOrderId);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(cleanSig.toLowerCase(), 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new ForbiddenException('Invalid checkout launch signature');
    }
    if (!this.razorpay) {
      throw new InternalServerErrorException('Razorpay service unavailable');
    }

    const payment = await this.prisma.payment.findUnique({
      where: { hdfcOrderId: cleanOrderId },
      include: {
        subscription: {
          include: {
            organization: {
              select: {
                settings: true,
                members: {
                  where: { role: 'OWNER', removedAt: null },
                  select: { user: { select: { email: true } } },
                  take: 1,
                },
              },
            },
          },
        },
      },
    });

    if (!payment || payment.gatewayProvider !== 'RAZORPAY') {
      throw new NotFoundException('Checkout session not found');
    }

    const isPending = payment.status === 'PENDING';
    const settings =
      (payment.subscription.organization?.settings as Record<string, any>) ||
      {};
    const phone =
      isPending && typeof settings.billingPhone === 'string'
        ? settings.billingPhone.trim()
        : '';
    const email = isPending
      ? payment.subscription.organization?.members?.[0]?.user?.email || ''
      : '';
    const cancelUrl = isMobileOrderId(payment.hdfcOrderId)
      ? `${this.getAppBaseUrl()}/m/billing-return.html?error=payment_failed&order_id=${encodeURIComponent(payment.hdfcOrderId)}`
      : `${this.getAppBaseUrl()}/pricing?error=payment_failed`;

    return {
      keyId: this.razorpay.getPublicKeyId(),
      orderId: payment.hdfcOrderId,
      subscriptionId:
        payment.razorpaySubscriptionId ??
        payment.subscription.razorpaySubscriptionId ??
        null,
      gatewayOrderId: payment.razorpayOrderId ?? null,
      amount: payment.amount * 100,
      currency: payment.currency || 'INR',
      name: 'WITHUS',
      description: `WITHUS ${payment.subscription.plan} — ${payment.subscription.billingCycle} Subscription`,
      callbackUrl: this.getRazorpayReturnUrl(payment.hdfcOrderId),
      cancelUrl,
      alreadyPaid: payment.status === 'SUCCESS',
      prefill: {
        email,
        contact: phone ? `+91${phone}` : '',
      },
    };
  }

  async verifyRazorpayCheckout(
    organizationId: string,
    body: RazorpayVerifyBody,
  ): Promise<{ success: boolean; orderId: string; redirectPath: string }> {
    if (!this.razorpay || !this.razorpaySig) {
      throw new InternalServerErrorException('Razorpay services unavailable');
    }
    const internalOrderId = body?.internalOrderId?.trim();
    const razorpayPaymentId = body?.razorpay_payment_id?.trim();
    const razorpaySignature = body?.razorpay_signature?.trim();
    const providedSubId = body?.razorpay_subscription_id?.trim() || undefined;
    const providedOrderId = body?.razorpay_order_id?.trim() || undefined;

    if (!internalOrderId || !razorpayPaymentId || !razorpaySignature) {
      throw new BadRequestException('Incomplete Razorpay verification payload');
    }

    const payment = await this.prisma.payment.findUnique({
      where: { hdfcOrderId: internalOrderId },
      include: { subscription: true },
    });
    if (
      !payment ||
      payment.subscription?.organizationId !== organizationId ||
      payment.gatewayProvider !== 'RAZORPAY'
    ) {
      throw new NotFoundException('Payment record not found for organization');
    }

    if (payment.razorpaySubscriptionId) {
      if (providedSubId && providedSubId !== payment.razorpaySubscriptionId) {
        this.logger.warn(
          `[RAZORPAY VERIFY] Subscription ID mismatch on ${internalOrderId}: expected ${payment.razorpaySubscriptionId}, got ${providedSubId}`,
        );
        throw new ForbiddenException('Razorpay subscription ID mismatch');
      }
    } else if (providedSubId) {
      throw new ForbiddenException(
        'Unexpected subscription ID for non-subscription payment',
      );
    }

    if (payment.razorpayOrderId) {
      if (providedOrderId && providedOrderId !== payment.razorpayOrderId) {
        this.logger.warn(
          `[RAZORPAY VERIFY] Order ID mismatch on ${internalOrderId}: expected ${payment.razorpayOrderId}, got ${providedOrderId}`,
        );
        throw new ForbiddenException('Razorpay order ID mismatch');
      }
    } else if (!payment.razorpaySubscriptionId && providedOrderId) {
      throw new ForbiddenException('Razorpay order ID mismatch');
    }

    const subId = payment.razorpaySubscriptionId;
    const orderId = payment.razorpayOrderId;

    const valid = subId
      ? this.razorpaySig.verifySubscriptionCheckoutSignature({
          paymentId: razorpayPaymentId,
          subscriptionId: subId,
          signature: razorpaySignature,
        })
      : orderId
        ? this.razorpaySig.verifyOrderCheckoutSignature({
            orderId,
            paymentId: razorpayPaymentId,
            signature: razorpaySignature,
          })
        : false;

    if (!valid) {
      const canFallbackGatewayVerify =
        /^[a-f0-9]{64}$/i.test(razorpaySignature) &&
        /^pay_[A-Za-z0-9]+$/.test(razorpayPaymentId) &&
        Boolean(subId || orderId);

      if (!canFallbackGatewayVerify) {
        this.logger.warn(
          `[RAZORPAY VERIFY] Signature verification failed for order ${internalOrderId}`,
        );
        throw new ForbiddenException('Invalid Razorpay payment signature');
      }

      this.logger.warn(
        `[RAZORPAY VERIFY] Checkout HMAC differed from configured key secret on ${internalOrderId} — attempting authoritative Razorpay API verification`,
      );
      try {
        const verified = await this.confirmRazorpayPayment(
          payment,
          razorpayPaymentId,
          'verify_modal',
          orderId ?? undefined,
          subId ?? undefined,
          undefined,
          true,
        );
        if (!verified.success) {
          throw new ForbiddenException('Invalid Razorpay payment signature');
        }
        return verified;
      } catch (err) {
        if (err instanceof ForbiddenException) throw err;
        this.logger.warn(
          `[RAZORPAY VERIFY] Authoritative gateway fallback failed on ${internalOrderId}: ${(err as Error).message}`,
        );
        throw new ForbiddenException('Invalid Razorpay payment signature');
      }
    }

    return this.confirmRazorpayPayment(
      payment,
      razorpayPaymentId,
      'verify_modal',
      orderId ?? undefined,
      subId ?? undefined,
    );
  }

  async handleRazorpayReturn(params: Record<string, string>): Promise<{
    success: boolean;
    orderId: string;
    redirectPath: string;
  }> {
    if (!this.razorpay || !this.razorpaySig) {
      return {
        success: false,
        orderId: params.internal_order_id || '',
        redirectPath: '/pricing?error=internal_error',
      };
    }

    if (params.razorpay_payment_link_id && params.razorpay_payment_id) {
      // Only the signed reference id may select the payment; internal_order_id is unsigned.
      const refId = params.razorpay_payment_link_reference_id || '';
      const sigValid = this.razorpaySig.verifyPaymentLinkCallbackSignature({
        paymentLinkId: params.razorpay_payment_link_id,
        referenceId: params.razorpay_payment_link_reference_id || '',
        status: params.razorpay_payment_link_status || '',
        paymentId: params.razorpay_payment_id,
        signature: params.razorpay_signature || '',
      });
      if (!sigValid) {
        return {
          success: false,
          orderId: refId,
          redirectPath: '/pricing?error=signature_invalid',
        };
      }
      const payment = await this.prisma.payment.findFirst({
        where: {
          OR: [
            { razorpayPaymentLinkId: params.razorpay_payment_link_id },
            ...(refId ? [{ hdfcOrderId: refId }] : []),
          ],
        },
      });
      if (!payment || payment.gatewayProvider !== 'RAZORPAY') {
        return {
          success: false,
          orderId: refId,
          redirectPath: '/pricing?error=payment_not_found',
        };
      }
      return this.confirmRazorpayPayment(
        payment,
        params.razorpay_payment_id,
        'return_url',
      );
    }

    const internalOrderId = (params.internal_order_id || '').trim();
    const rzpPaymentId = (params.razorpay_payment_id || '').trim();
    const rzpSubId = (params.razorpay_subscription_id || '').trim();
    const rzpOrderId = (params.razorpay_order_id || '').trim();
    const rzpSig = (params.razorpay_signature || '').trim();

    if (!rzpPaymentId || !rzpSig) {
      return {
        success: false,
        orderId: internalOrderId,
        redirectPath: '/pricing?error=payment_failed',
      };
    }

    const sigValid = rzpSubId
      ? this.razorpaySig.verifySubscriptionCheckoutSignature({
          paymentId: rzpPaymentId,
          subscriptionId: rzpSubId,
          signature: rzpSig,
        })
      : rzpOrderId
        ? this.razorpaySig.verifyOrderCheckoutSignature({
            orderId: rzpOrderId,
            paymentId: rzpPaymentId,
            signature: rzpSig,
          })
        : false;

    const canFallbackReturnVerify =
      !sigValid &&
      /^[a-f0-9]{64}$/i.test(rzpSig) &&
      /^pay_[A-Za-z0-9]+$/.test(rzpPaymentId) &&
      Boolean(rzpSubId || rzpOrderId);

    if (!sigValid && !canFallbackReturnVerify) {
      return {
        success: false,
        orderId: internalOrderId,
        redirectPath: '/pricing?error=signature_invalid',
      };
    }

    const payment = internalOrderId
      ? await this.prisma.payment.findUnique({
          where: { hdfcOrderId: internalOrderId },
        })
      : await this.prisma.payment.findFirst({
          where: {
            OR: [
              ...(rzpSubId
                ? [
                    {
                      razorpaySubscriptionId: rzpSubId,
                      type: 'MANDATE_REGISTRATION' as const,
                    },
                  ]
                : []),
              ...(rzpOrderId ? [{ razorpayOrderId: rzpOrderId }] : []),
            ],
          },
          orderBy: { createdAt: 'desc' },
        });

    if (!payment || payment.gatewayProvider !== 'RAZORPAY') {
      return {
        success: false,
        orderId: internalOrderId,
        redirectPath: '/pricing?error=payment_not_found',
      };
    }

    if (
      (payment.razorpaySubscriptionId &&
        rzpSubId !== payment.razorpaySubscriptionId) ||
      (!payment.razorpaySubscriptionId && rzpSubId) ||
      (payment.razorpayOrderId && rzpOrderId !== payment.razorpayOrderId) ||
      (!payment.razorpayOrderId &&
        !payment.razorpaySubscriptionId &&
        rzpOrderId)
    ) {
      this.logger.warn(
        `[RAZORPAY RETURN] Bound gateway ID mismatch on ${payment.hdfcOrderId}`,
      );
      return {
        success: false,
        orderId: payment.hdfcOrderId,
        redirectPath: '/pricing?error=payment_validation_failed',
      };
    }

    try {
      const res = await this.confirmRazorpayPayment(
        payment,
        rzpPaymentId,
        'return_url',
        payment.razorpayOrderId ?? undefined,
        payment.razorpaySubscriptionId ?? undefined,
        undefined,
        !sigValid,
      );
      if (!sigValid && !res.success) {
        return {
          success: false,
          orderId: payment.hdfcOrderId,
          redirectPath: '/pricing?error=signature_invalid',
        };
      }
      return res;
    } catch {
      return {
        success: false,
        orderId: payment.hdfcOrderId,
        redirectPath: '/pricing?error=signature_invalid',
      };
    }
  }

  private async confirmRazorpayPayment(
    payment: Payment,
    razorpayPaymentId: string,
    source: 'verify_modal' | 'return_url' | 'webhook' | 'scheduler',
    gatewayOrderId?: string,
    razorpaySubscriptionId?: string,
    prefetchedPayment?: RazorpayPaymentResponse,
    strictGatewayProof = false,
  ): Promise<{ success: boolean; orderId: string; redirectPath: string }> {
    if (!this.razorpay) {
      throw new InternalServerErrorException('Razorpay service unavailable');
    }
    const internalOrderId = payment.hdfcOrderId;
    const current = await this.prisma.payment.findUnique({
      where: { id: payment.id },
    });
    if (current?.status === 'SUCCESS') {
      return {
        success: true,
        orderId: internalOrderId,
        redirectPath: `/pricing?success=true&order_id=${internalOrderId}`,
      };
    }

    const rzpPayment =
      prefetchedPayment ??
      (await this.razorpay.fetchPayment(razorpayPaymentId));

    if (
      rzpPayment.currency !== 'INR' ||
      Number(rzpPayment.amount) !== payment.amount * 100
    ) {
      this.logger.error(
        `[RAZORPAY CONFIRM] Amount/currency mismatch on ${internalOrderId}: expected ${payment.amount * 100} INR, got ${rzpPayment.amount} ${rzpPayment.currency}`,
      );
      return {
        success: false,
        orderId: internalOrderId,
        redirectPath: '/pricing?error=payment_validation_failed',
      };
    }

    const expectedOrderId = payment.razorpayOrderId ?? gatewayOrderId;
    if (expectedOrderId && rzpPayment.order_id !== expectedOrderId) {
      this.logger.error(
        `[RAZORPAY CONFIRM] Order ID mismatch on ${internalOrderId}: expected ${expectedOrderId}, got ${rzpPayment.order_id}`,
      );
      return {
        success: false,
        orderId: internalOrderId,
        redirectPath: '/pricing?error=payment_validation_failed',
      };
    }

    if (
      payment.razorpaySubscriptionId &&
      razorpaySubscriptionId &&
      payment.razorpaySubscriptionId !== razorpaySubscriptionId
    ) {
      this.logger.error(
        `[RAZORPAY CONFIRM] Subscription ID mismatch on ${internalOrderId}: expected ${payment.razorpaySubscriptionId}, got ${razorpaySubscriptionId}`,
      );
      return {
        success: false,
        orderId: internalOrderId,
        redirectPath: '/pricing?error=payment_validation_failed',
      };
    }

    const boundSubId = payment.razorpaySubscriptionId ?? razorpaySubscriptionId;
    if (boundSubId && rzpPayment.invoice_id) {
      const invoice = await this.razorpay.fetchInvoice(rzpPayment.invoice_id);
      if (invoice.subscription_id !== boundSubId) {
        this.logger.error(
          `[RAZORPAY CONFIRM] Invoice ${rzpPayment.invoice_id} subscription mismatch on ${internalOrderId}: expected ${boundSubId}, got ${invoice.subscription_id}`,
        );
        return {
          success: false,
          orderId: internalOrderId,
          redirectPath: '/pricing?error=payment_validation_failed',
        };
      }
      if (
        strictGatewayProof &&
        invoice.payment_id &&
        invoice.payment_id !== rzpPayment.id
      ) {
        return {
          success: false,
          orderId: internalOrderId,
          redirectPath: '/pricing?error=payment_validation_failed',
        };
      }
    } else if (strictGatewayProof) {
      if (boundSubId && !rzpPayment.invoice_id) {
        return {
          success: false,
          orderId: internalOrderId,
          redirectPath: '/pricing?error=payment_validation_failed',
        };
      }
      if (!expectedOrderId || rzpPayment.order_id !== expectedOrderId) {
        return {
          success: false,
          orderId: internalOrderId,
          redirectPath: '/pricing?error=payment_validation_failed',
        };
      }
    }

    if (
      strictGatewayProof &&
      rzpPayment.notes?.internalOrderId &&
      rzpPayment.notes.internalOrderId !== internalOrderId
    ) {
      return {
        success: false,
        orderId: internalOrderId,
        redirectPath: '/pricing?error=payment_validation_failed',
      };
    }

    if (rzpPayment.status === 'failed') {
      const reason =
        rzpPayment.error_description ||
        rzpPayment.error_reason ||
        rzpPayment.error_code ||
        'Payment failed at gateway';
      const transitioned = await this.markPaymentFailed(payment, 'PENDING', {
        failureCode: rzpPayment.error_code ?? undefined,
        failureReason: reason,
        razorpayPaymentId: rzpPayment.id,
        razorpayOrderId: rzpPayment.order_id ?? gatewayOrderId ?? null,
      });
      if (transitioned) {
        await this.applyRenewalFailure(
          payment,
          reason,
          'Payment declined',
          'RAZORPAY_CONFIRM',
        );
      }
      return {
        success: false,
        orderId: internalOrderId,
        redirectPath: '/pricing?error=payment_failed',
      };
    }

    if (rzpPayment.status !== 'captured') {
      return {
        success: false,
        orderId: internalOrderId,
        redirectPath: '/pricing?status=pending',
      };
    }

    const sub = await this.prisma.subscription.findUnique({
      where: { id: payment.subscriptionId },
    });
    if (!sub) {
      return {
        success: false,
        orderId: internalOrderId,
        redirectPath: '/pricing?error=internal_error',
      };
    }

    const isRenewal = payment.type === 'RECURRING_EXECUTION';
    const periodStart =
      isRenewal && sub.currentPeriodEnd ? sub.currentPeriodEnd : new Date();
    const periodEnd = addBillingPeriod(periodStart, sub.billingCycle);

    let baseAmount = sub.baseAmount;
    let extraUsers = sub.extraUsers;
    let totalAmount = sub.totalAmount;
    if (isRenewal) {
      const calc = calculateBillingAmount(
        sub.plan,
        sub.billingCycle,
        payment.seatsAtCharge,
      );
      // Razorpay charges the plan amount, not today's seat count. Only adopt the
      // recalculated split when it equals what was charged; otherwise keep the
      // stored amounts so the seat-sync job still sees the drift and patches the plan.
      if (calc && calc.totalAmount === payment.amount) {
        baseAmount = calc.baseAmount;
        extraUsers = calc.extraUsers;
        totalAmount = calc.totalAmount;
      }
    }

    const effectiveSubId =
      razorpaySubscriptionId ?? payment.razorpaySubscriptionId;

    const recordPaymentOnly = async () => {
      await this.prisma.payment.update({
        where: { id: payment.id, status: { in: ['PENDING', 'FAILED'] } },
        data: {
          status: 'SUCCESS',
          razorpayPaymentId: rzpPayment.id,
          razorpayOrderId:
            rzpPayment.order_id ?? gatewayOrderId ?? payment.razorpayOrderId,
          razorpaySubscriptionId: effectiveSubId,
          razorpayInvoiceId: rzpPayment.invoice_id ?? payment.razorpayInvoiceId,
          processedAt: new Date(),
        },
      });
    };

    const handlePaymentUpdateError = async (err: any) => {
      if (err?.code === 'P2025') {
        const latestPay = await this.prisma.payment.findUnique({
          where: { id: payment.id },
          select: { status: true },
        });
        if (latestPay?.status === 'SUCCESS') {
          return {
            success: true,
            orderId: internalOrderId,
            redirectPath: `/pricing?success=true&order_id=${internalOrderId}`,
          };
        }
        // Subscription state/amount changed concurrently — record payment without activating.
        const currentSub = await this.prisma.subscription.findUnique({
          where: { id: payment.subscriptionId },
        });
        try {
          await recordPaymentOnly();
        } catch (nestedErr: any) {
          if (nestedErr?.code === 'P2025') {
            return {
              success: true,
              orderId: internalOrderId,
              redirectPath: `/pricing?success=true&order_id=${internalOrderId}`,
            };
          }
          throw nestedErr;
        }
        this.emitPaymentReview(currentSub ?? sub, payment, source, {
          reason: 'CHARGED_STALE_OR_MISMATCHED_CHECKOUT',
          expectedAmount: currentSub?.totalAmount ?? null,
          paidAmount: payment.amount,
          subscriptionStatus: currentSub?.status ?? null,
          razorpayPaymentId: rzpPayment.id,
        });
        return {
          success: true,
          orderId: internalOrderId,
          redirectPath: '/pricing?error=payment_review',
        };
      }
      if (err?.code === 'P2002') {
        if (source === 'webhook') {
          throw new ConflictException('Duplicate Razorpay payment ID');
        }
        const alreadySamePayment = await this.prisma.payment.findUnique({
          where: { id: payment.id },
          select: { razorpayPaymentId: true, status: true },
        });
        if (
          alreadySamePayment?.status === 'SUCCESS' &&
          alreadySamePayment.razorpayPaymentId === rzpPayment.id
        ) {
          return {
            success: true,
            orderId: internalOrderId,
            redirectPath: `/pricing?success=true&order_id=${internalOrderId}`,
          };
        }
        return {
          success: false,
          orderId: internalOrderId,
          redirectPath: '/pricing?error=payment_validation_failed',
        };
      }
      throw err;
    };

    const latestCheckout = !isRenewal
      ? await this.prisma.payment.findFirst({
          where: {
            subscriptionId: sub.id,
            type: 'MANDATE_REGISTRATION',
          },
          orderBy: { createdAt: 'desc' },
          select: { id: true, hdfcOrderId: true },
        })
      : null;

    if (!isRenewal && sub.status !== 'PENDING') {
      try {
        await recordPaymentOnly();
      } catch (err: any) {
        return handlePaymentUpdateError(err);
      }
      this.emitPaymentReview(sub, payment, source, {
        reason: 'CHARGED_WHILE_SUBSCRIPTION_NOT_PENDING',
        subscriptionStatus: sub.status,
        razorpayPaymentId: rzpPayment.id,
      });
      return {
        success: true,
        orderId: internalOrderId,
        redirectPath: `/pricing?success=true&order_id=${internalOrderId}`,
      };
    }

    if (
      !isRenewal &&
      (payment.amount !== sub.totalAmount ||
        Boolean(latestCheckout && latestCheckout.id !== payment.id))
    ) {
      try {
        await recordPaymentOnly();
      } catch (err: any) {
        return handlePaymentUpdateError(err);
      }
      this.emitPaymentReview(sub, payment, source, {
        reason:
          payment.amount !== sub.totalAmount
            ? 'CHARGED_PLAN_AMOUNT_MISMATCH'
            : 'CHARGED_STALE_OR_MISMATCHED_CHECKOUT',
        expectedAmount: sub.totalAmount,
        paidAmount: payment.amount,
        latestOrderId: latestCheckout?.hdfcOrderId ?? null,
        razorpayPaymentId: rzpPayment.id,
      });
      return {
        success: true,
        orderId: internalOrderId,
        redirectPath: '/pricing?error=payment_review',
      };
    }

    try {
      // Atomic payment settle + subscription activation so crashes cannot leave a paid org without a plan.
      await this.prisma.$transaction([
        this.prisma.payment.update({
          where: { id: payment.id, status: { in: ['PENDING', 'FAILED'] } },
          data: {
            status: 'SUCCESS',
            razorpayPaymentId: rzpPayment.id,
            razorpayOrderId:
              rzpPayment.order_id ?? gatewayOrderId ?? payment.razorpayOrderId,
            razorpaySubscriptionId: effectiveSubId,
            razorpayInvoiceId:
              rzpPayment.invoice_id ?? payment.razorpayInvoiceId,
            processedAt: new Date(),
          },
        }),
        this.prisma.subscription.update({
          where: {
            organizationId: sub.organizationId,
            ...(!isRenewal
              ? { status: 'PENDING', totalAmount: payment.amount }
              : {}),
          },
          data: {
            gatewayProvider: 'RAZORPAY',
            ...(rzpPayment.method
              ? { razorpayPaymentMethod: rzpPayment.method }
              : {}),
            ...(effectiveSubId
              ? { razorpaySubscriptionId: effectiveSubId }
              : {}),
            status: 'ACTIVE',
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
            baseAmount,
            extraUsers,
            totalAmount,
            failureCount: 0,
            lastFailureReason: null,
            graceUntil: null,
          },
        }),
      ]);
    } catch (err: any) {
      return handlePaymentUpdateError(err);
    }

    this.eventEmitter.emit('audit.log', {
      organizationId: sub.organizationId,
      actorId: null,
      action: isRenewal
        ? 'billing.renewal_success'
        : 'billing.subscription_activated',
      resourceType: 'SUBSCRIPTION',
      resourceId: sub.id,
      metadata: {
        provider: 'RAZORPAY',
        plan: sub.plan,
        billingCycle: sub.billingCycle,
        amount: totalAmount,
        seats: payment.seatsAtCharge,
        razorpayPaymentId: rzpPayment.id,
        source,
      },
    });

    return {
      success: true,
      orderId: internalOrderId,
      redirectPath: `/pricing?success=true&order_id=${internalOrderId}`,
    };
  }

  async handleRazorpayWebhook(payload: RazorpayWebhookPayload): Promise<void> {
    if (!this.razorpay) return;
    const event = payload?.event;
    const subEntity = payload?.payload?.subscription?.entity;
    const payEntity = payload?.payload?.payment?.entity;
    const linkEntity = payload?.payload?.payment_link?.entity;
    const refundEntity = payload?.payload?.refund?.entity;

    this.logger.log(`[RAZORPAY WEBHOOK] Received ${event}`);

    switch (event) {
      case RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_AUTHENTICATED:
      case RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_ACTIVATED:
      case RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_CHARGED: {
        if (!subEntity?.id || !payEntity?.id) break;
        const alreadyRecorded = await this.prisma.payment.findUnique({
          where: { razorpayPaymentId: payEntity.id },
        });
        if (alreadyRecorded?.status === 'SUCCESS') break;

        const pendingInitial = await this.prisma.payment.findFirst({
          where: {
            razorpaySubscriptionId: subEntity.id,
            type: 'MANDATE_REGISTRATION',
            status: { in: ['PENDING', 'FAILED'] },
          },
          orderBy: { createdAt: 'desc' },
        });
        if (pendingInitial) {
          await this.confirmRazorpayPayment(
            pendingInitial,
            payEntity.id,
            'webhook',
            payEntity.order_id ?? undefined,
            subEntity.id,
          );
          break;
        }

        const sub = await this.prisma.subscription.findFirst({
          where: { razorpaySubscriptionId: subEntity.id },
        });
        if (!sub) {
          const priorPay = await this.prisma.payment.findFirst({
            where: { razorpaySubscriptionId: subEntity.id },
            orderBy: { createdAt: 'desc' },
          });
          if (priorPay) {
            const currentSub = await this.prisma.subscription.findUnique({
              where: { id: priorPay.subscriptionId },
            });
            if (currentSub) {
              this.emitPaymentReview(currentSub, priorPay, 'webhook', {
                reason: 'CHARGE_ON_SUPERSEDED_SUBSCRIPTION',
                supersededRazorpaySubscriptionId: subEntity.id,
                razorpayPaymentId: payEntity.id,
                chargedInr: Math.round(Number(payEntity.amount) / 100),
              });
            }
          }
          break;
        }

        // A retried webhook (after a failed confirm) must reuse the row it already
        // created: razorpayOrderId is unique, so a second create would fail forever.
        const findExistingRenewal = () =>
          payEntity.order_id || payEntity.invoice_id
            ? this.prisma.payment.findFirst({
                where: {
                  subscriptionId: sub.id,
                  type: 'RECURRING_EXECUTION',
                  OR: [
                    ...(payEntity.order_id
                      ? [{ razorpayOrderId: payEntity.order_id }]
                      : []),
                    ...(payEntity.invoice_id
                      ? [{ razorpayInvoiceId: payEntity.invoice_id }]
                      : []),
                  ],
                },
                orderBy: { createdAt: 'desc' },
              })
            : Promise.resolve(null);

        let renewalPay = await findExistingRenewal();
        if (renewalPay?.status === 'SUCCESS') break;

        if (!renewalPay) {
          const activeSeats = await this.subscriptions.countActiveSeats(
            sub.organizationId,
          );
          const chargedInr = Math.round(Number(payEntity.amount) / 100);
          try {
            renewalPay = await this.prisma.payment.create({
              data: {
                subscription: { connect: { id: sub.id } },
                type: 'RECURRING_EXECUTION',
                status: 'PENDING',
                gatewayProvider: 'RAZORPAY',
                hdfcOrderId: generateHdfcId('rPM'),
                razorpaySubscriptionId: subEntity.id,
                razorpayOrderId: payEntity.order_id ?? null,
                razorpayInvoiceId: payEntity.invoice_id ?? null,
                amount: chargedInr,
                seatsAtCharge: activeSeats,
              },
            });
          } catch (err: any) {
            // Concurrent delivery of the same event created the row first.
            if (err?.code !== 'P2002') throw err;
            renewalPay = await findExistingRenewal();
            if (!renewalPay) throw err;
            if (renewalPay.status === 'SUCCESS') break;
          }
        }
        await this.confirmRazorpayPayment(
          renewalPay,
          payEntity.id,
          'webhook',
          payEntity.order_id ?? undefined,
          subEntity.id,
        );
        break;
      }

      case RAZORPAY_WEBHOOK_EVENTS.PAYMENT_LINK_PAID: {
        if (!linkEntity?.id || !payEntity?.id) break;
        const payment = await this.prisma.payment.findFirst({
          where: {
            OR: [
              { razorpayPaymentLinkId: linkEntity.id },
              ...(linkEntity.reference_id
                ? [{ hdfcOrderId: linkEntity.reference_id }]
                : []),
            ],
          },
        });
        if (payment) {
          await this.confirmRazorpayPayment(payment, payEntity.id, 'webhook');
        }
        break;
      }

      case RAZORPAY_WEBHOOK_EVENTS.PAYMENT_CAPTURED: {
        if (!payEntity?.id) break;
        const payment = await this.prisma.payment.findFirst({
          where: {
            OR: [
              { razorpayPaymentId: payEntity.id },
              ...(payEntity.order_id
                ? [{ razorpayOrderId: payEntity.order_id }]
                : []),
              ...(payEntity.notes?.internalOrderId
                ? [{ hdfcOrderId: payEntity.notes.internalOrderId }]
                : []),
            ],
          },
        });
        if (payment) {
          await this.confirmRazorpayPayment(
            payment,
            payEntity.id,
            'webhook',
            payEntity.order_id ?? undefined,
          );
        }
        break;
      }

      case RAZORPAY_WEBHOOK_EVENTS.PAYMENT_FAILED:
      case RAZORPAY_WEBHOOK_EVENTS.INVOICE_PAYMENT_FAILED: {
        if (!payEntity?.id && !payEntity?.order_id) break;
        const reason =
          payEntity.error_description ||
          payEntity.error_reason ||
          payEntity.error_code ||
          'Payment failed';
        const payment = await this.prisma.payment.findFirst({
          where: {
            OR: [
              ...(payEntity.id ? [{ razorpayPaymentId: payEntity.id }] : []),
              ...(payEntity.order_id
                ? [{ razorpayOrderId: payEntity.order_id }]
                : []),
              ...(payEntity.invoice_id
                ? [{ razorpayInvoiceId: payEntity.invoice_id }]
                : []),
              ...(payEntity.notes?.internalOrderId
                ? [{ hdfcOrderId: payEntity.notes.internalOrderId }]
                : []),
            ],
          },
        });
        if (payment) {
          if (payment.status !== 'PENDING') {
            // Do not overwrite SUCCESS/FAILED payments or mark active subs PAST_DUE
            // when a delayed webhook arrives for an earlier retry attempt inside checkout.
            break;
          }
          const moved = await this.markPaymentFailed(payment, 'PENDING', {
            failureCode: payEntity.error_code ?? undefined,
            failureReason: reason,
            razorpayPaymentId: payEntity.id,
            razorpayOrderId: payEntity.order_id ?? null,
          });
          if (moved) {
            await this.applyRenewalFailure(
              payment,
              reason,
              'Payment failed',
              'RAZORPAY_WEBHOOK',
            );
          }
        } else if (subEntity?.id) {
          const sub = await this.prisma.subscription.findFirst({
            where: { razorpaySubscriptionId: subEntity.id },
          });
          if (sub && sub.status === 'ACTIVE') {
            await this.subscriptions.markPastDue(sub.organizationId, reason);
          }
        }
        break;
      }

      case RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_PENDING: {
        if (!subEntity?.id) break;
        const sub = await this.prisma.subscription.findFirst({
          where: { razorpaySubscriptionId: subEntity.id },
        });
        if (sub && sub.status === 'ACTIVE') {
          await this.subscriptions.markPastDue(
            sub.organizationId,
            'Renewal payment pending retry at bank',
          );
        }
        break;
      }

      case RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_HALTED: {
        if (!subEntity?.id) break;
        const sub = await this.prisma.subscription.findFirst({
          where: { razorpaySubscriptionId: subEntity.id },
        });
        if (sub && sub.status !== 'EXPIRED' && sub.status !== 'FREE') {
          await this.revokeAndExpire(
            sub,
            'Razorpay halted subscription after exhausting renewal retries',
          );
        }
        break;
      }

      case RAZORPAY_WEBHOOK_EVENTS.PAYMENT_LINK_EXPIRED: {
        if (!linkEntity?.id) break;
        const payment = await this.prisma.payment.findFirst({
          where: {
            OR: [
              { razorpayPaymentLinkId: linkEntity.id },
              ...(linkEntity.reference_id
                ? [{ hdfcOrderId: linkEntity.reference_id }]
                : []),
            ],
          },
        });
        if (payment && payment.status === 'PENDING') {
          await this.markPaymentFailed(payment, 'PENDING', {
            failureReason: 'Payment link expired',
          });
        }
        break;
      }

      case RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_COMPLETED:
      case RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_CANCELLED: {
        if (!subEntity?.id) break;
        const sub = await this.prisma.subscription.findFirst({
          where: { razorpaySubscriptionId: subEntity.id },
        });
        if (!sub || sub.status === 'EXPIRED' || sub.status === 'FREE') break;
        const now = new Date();
        const reason =
          event === RAZORPAY_WEBHOOK_EVENTS.SUBSCRIPTION_COMPLETED
            ? 'Subscription completed all billing cycles'
            : 'Subscription cancelled via payment gateway';
        if (
          sub.status === 'ACTIVE' &&
          sub.currentPeriodEnd &&
          sub.currentPeriodEnd > now
        ) {
          await this.subscriptions.cancel(sub.organizationId, reason);
        } else if (sub.status === 'PENDING') {
          await this.prisma.payment.updateMany({
            where: {
              razorpaySubscriptionId: subEntity.id,
              status: 'PENDING',
            },
            data: {
              status: 'FAILED',
              failureReason: reason,
              processedAt: now,
            },
          });
          await this.subscriptions.expire(sub.organizationId);
        } else if (
          sub.status === 'PAST_DUE' ||
          (sub.currentPeriodEnd && sub.currentPeriodEnd <= now)
        ) {
          await this.subscriptions.expire(sub.organizationId);
        }
        break;
      }

      case RAZORPAY_WEBHOOK_EVENTS.REFUND_PROCESSED: {
        if (!refundEntity?.payment_id) break;
        const payment = await this.prisma.payment.findUnique({
          where: { razorpayPaymentId: refundEntity.payment_id },
        });
        if (payment) {
          await this.prisma.payment.update({
            where: { id: payment.id },
            data: {
              status: 'REFUNDED',
              refundedAmount: Math.round(Number(refundEntity.amount) / 100),
              refundRequestId: refundEntity.id,
            },
          });
        }
        break;
      }

      default:
        this.logger.debug(
          `[RAZORPAY WEBHOOK] Ignored unhandled event: ${event}`,
        );
    }
  }

  // ─── 2. Handle Return URL ───────────────────────────────────────────────────
  // [HDFC CODE PRESERVED FOR FUTURE USE]

  /**
   * Called when HDFC redirects the customer back after payment.
   * Verifies HMAC, then calls Order Status to confirm payment.
   * Idempotent — safe to call multiple times for the same order.
   */
  async handleReturn(params: HdfcReturnUrlParams): Promise<{
    success: boolean;
    orderId: string;
    redirectPath: string;
  }> {
    const orderId = params.order_id;
    if (!orderId)
      throw new BadRequestException('Missing order_id in return URL');

    // SECURITY: Verify HMAC — hard reject on failure (F-001).
    // Invalid or missing signature means the return URL was not issued by HDFC.
    // We do NOT fall through to Order Status API on signature failure — that path
    // could allow a tampered redirect to influence payment processing timing.
    const hmacValid = this.signature.verifyReturnUrl(params);
    if (!hmacValid) {
      this.logger.warn(
        `[RETURN] HMAC verification failed for order ${orderId} — rejecting return URL`,
      );
      return {
        success: false,
        orderId,
        redirectPath: '/pricing?error=signature_invalid',
      };
    }

    // Idempotency: find existing payment record
    const payment = await this.prisma.payment.findUnique({
      where: { hdfcOrderId: orderId },
    });
    if (!payment) {
      this.logger.warn(`[RETURN] No payment record found for order ${orderId}`);
      return {
        success: false,
        orderId,
        redirectPath: '/pricing?error=payment_not_found',
      };
    }

    // Already processed — idempotent return
    if (payment.status === 'SUCCESS') {
      this.logger.log(
        `[RETURN] Order ${orderId} already processed — idempotent return`,
      );
      return {
        success: true,
        orderId,
        redirectPath: `/pricing?success=true&order_id=${orderId}`,
      };
    }

    // Call Order Status API — this is the authoritative backend verification, not the browser redirect
    return this.confirmOrderAndActivate(payment, 'return_url');
  }

  // ─── 3. Handle Webhook ──────────────────────────────────────────────────────

  /**
   * Processes HDFC webhook events.
   * Authentication is handled by HdfcWebhookGuard (Basic Auth) before reaching here.
   * All processing is idempotent — HDFC may deliver events multiple times.
   */
  async handleWebhook(payload: HdfcWebhookPayload): Promise<void> {
    const { event_name, content } = payload;

    // Handle bank-initiated mandate events (P4-4)
    if (event_name === HDFC_WEBHOOK_EVENTS.MANDATE_REVOKED) {
      const mandateId =
        content?.mandate?.mandate_id ??
        content?.mandate?.id ??
        (content?.order as any)?.mandate_id ??
        (content as any)?.mandate_id;

      if (!mandateId) {
        this.logger.warn(
          `[WEBHOOK] Received MANDATE_REVOKED with no mandate ID`,
        );
        return;
      }

      this.logger.log(`[WEBHOOK] ${event_name} for mandate ${mandateId}`);
      await this.handleMandateRevokedWebhook(mandateId);
      return;
    }

    const order = content?.order;
    if (!order?.order_id) {
      this.logger.warn(
        `[WEBHOOK] Received event ${event_name} with no order data`,
      );
      return;
    }

    this.logger.log(`[WEBHOOK] ${event_name} for order ${order.order_id}`);

    switch (event_name) {
      case HDFC_WEBHOOK_EVENTS.ORDER_SUCCEEDED:
        await this.handleOrderSucceededWebhook(order.order_id);
        break;
      case HDFC_WEBHOOK_EVENTS.ORDER_FAILED:
        await this.handleOrderFailedWebhook(
          order.order_id,
          order.bank_error_message ?? 'Order failed',
        );
        break;
      default:
        this.logger.log(`[WEBHOOK] Unhandled event: ${event_name}`);
    }
  }

  private async handleOrderSucceededWebhook(orderId: string): Promise<void> {
    const payment = await this.prisma.payment.findUnique({
      where: { hdfcOrderId: orderId },
    });
    if (!payment) {
      this.logger.warn(`[WEBHOOK] No payment for order ${orderId}`);
      return;
    }
    if (payment.status === 'SUCCESS') {
      this.logger.log(
        `[WEBHOOK] Order ${orderId} already SUCCESS — idempotent`,
      );
      return;
    }
    await this.confirmOrderAndActivate(payment, 'webhook');
  }

  private async handleOrderFailedWebhook(
    orderId: string,
    reason: string,
  ): Promise<void> {
    const payment = await this.prisma.payment.findUnique({
      where: { hdfcOrderId: orderId },
    });
    if (!payment) {
      this.logger.warn(`[WEBHOOK] No payment for order ${orderId}`);
      return;
    }
    if (payment.status === 'FAILED') {
      this.logger.log(`[WEBHOOK] Order ${orderId} already FAILED — idempotent`);
      return;
    }

    // Protection against delayed/contradictory failure webhooks reversing a genuinely settled payment
    if (payment.status === 'SUCCESS') {
      const orderStatus = await this.hdfc.getOrderStatus(orderId);
      if (orderStatus.status === 'CHARGED') {
        this.logger.warn(
          `[WEBHOOK] Received ORDER_FAILED for settled order ${orderId}, but HDFC reports CHARGED — ignoring contradictory webhook`,
        );
        return;
      }
    }

    // Compare-and-set against the status we just read — if a concurrent return URL /
    // scheduler run changed it first, that run owns the transition.
    const transitioned = await this.markPaymentFailed(payment, payment.status, {
      failureReason: reason,
    });
    if (!transitioned) {
      this.logger.log(
        `[WEBHOOK] Order ${orderId} changed concurrently — failure not re-applied`,
      );
      return;
    }
    await this.applyRenewalFailure(
      payment,
      reason,
      `Payment failed`,
      'WEBHOOK',
    );
    this.logger.log(`[WEBHOOK] Order ${orderId} marked FAILED`);
  }

  /**
   * Compare-and-set a payment to FAILED. Only succeeds if the row is still in
   * `fromStatus`, so concurrent handlers record (and count) a failure once.
   * Returns false when another handler already moved the payment.
   */
  private async markPaymentFailed(
    payment: Payment,
    fromStatus: Payment['status'],
    details: {
      failureReason: string;
      failureCode?: string;
      hdfcTxnId?: string | null;
      razorpayPaymentId?: string | null;
      razorpayOrderId?: string | null;
    },
  ): Promise<boolean> {
    const { hdfcTxnId, razorpayPaymentId, razorpayOrderId, ...rest } = details;
    const data: Record<string, any> = {
      status: 'FAILED' as const,
      ...rest,
      ...(razorpayOrderId !== undefined ? { razorpayOrderId } : {}),
      processedAt: new Date(),
    };
    const where = { id: payment.id, status: fromStatus };
    try {
      await this.prisma.payment.update({
        where,
        data: {
          ...data,
          ...(hdfcTxnId !== undefined ? { hdfcTxnId } : {}),
          ...(razorpayPaymentId !== undefined ? { razorpayPaymentId } : {}),
        },
      });
      return true;
    } catch (error: any) {
      if (error?.code === 'P2025') return false;
      if (error?.code !== 'P2002') throw error;
    }
    try {
      await this.prisma.payment.update({ where, data });
      return true;
    } catch (error: any) {
      if (error?.code === 'P2025') return false;
      throw error;
    }
  }

  /**
   * Subscription consequences of a failed charge. Only renewal debits move the
   * subscription to PAST_DUE / EXPIRED — a failed first checkout
   * (MANDATE_REGISTRATION) never had a paid period or a registered mandate, so
   * it must not grant PAST_DUE grace access, schedule debits, or revoke anything.
   */
  private async applyRenewalFailure(
    payment: Payment,
    reason: string,
    expireLabel: string,
    logTag: string,
  ): Promise<void> {
    if (payment.type !== 'RECURRING_EXECUTION') {
      this.logger.log(
        `[${logTag}] Checkout order ${payment.hdfcOrderId} failed — subscription left unchanged`,
      );
      return;
    }
    const sub = await this.prisma.subscription.findUnique({
      where: { id: payment.subscriptionId },
    });
    if (!sub) return;
    const newFailureCount = (sub.failureCount ?? 0) + 1;
    if (newFailureCount >= MAX_FAILURES_BEFORE_EXPIRE) {
      await this.revokeAndExpire(
        sub,
        `${expireLabel} ${newFailureCount} times — grace period exhausted`,
      );
    } else {
      await this.subscriptions.markPastDue(sub.organizationId, reason);
      this.logger.warn(
        `[${logTag}] Org ${sub.organizationId} renewal failed (attempt ${newFailureCount}) → PAST_DUE`,
      );
    }
  }

  private async handleMandateRevokedWebhook(mandateId: string): Promise<void> {
    const sub = await this.prisma.subscription.findFirst({
      where: { hdfcMandateId: mandateId },
    });

    if (!sub) {
      this.logger.warn(
        `[WEBHOOK] Received MANDATE_REVOKED for unknown mandate ${mandateId}`,
      );
      return;
    }

    // Idempotency: if already EXPIRED or FREE, mandate revocation is already settled
    if (sub.status === 'EXPIRED' || sub.status === 'FREE') {
      this.logger.log(
        `[WEBHOOK] Mandate ${mandateId} revoked for org ${sub.organizationId}, but subscription already ${sub.status} — idempotent`,
      );
      return;
    }

    // If subscription is already CANCELLED, clear mandate ID to prevent renewal attempts
    if (sub.status === 'CANCELLED') {
      if (sub.hdfcMandateId) {
        await this.prisma.subscription.update({
          where: { id: sub.id },
          data: { hdfcMandateId: null },
        });
      }
      this.logger.log(
        `[WEBHOOK] Mandate ${mandateId} revoked for already CANCELLED subscription ${sub.id}`,
      );
      return;
    }

    const now = new Date();
    // If ACTIVE and customer already paid for current cycle:
    // Do NOT cut off access prematurely. Mark CANCELLED, nullify mandate ID so no future debits occur.
    // The subscription will run until currentPeriodEnd, where Sweep 4 (expireCancelledPeriodEnded)
    // will expire it and trigger downgrade compliance reset.
    if (
      sub.status === 'ACTIVE' &&
      sub.currentPeriodEnd &&
      sub.currentPeriodEnd > now
    ) {
      await this.subscriptions.cancel(
        sub.organizationId,
        'Mandate revoked by bank',
      );
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: { hdfcMandateId: null },
      });

      this.eventEmitter.emit('audit.log', {
        organizationId: sub.organizationId,
        actorId: null,
        action: 'billing.mandate_revoked',
        resourceType: 'SUBSCRIPTION',
        resourceId: sub.id,
        metadata: {
          mandateId,
          reason: 'Bank-initiated mandate revocation',
          reconciliation: 'CANCELLED_UNTIL_PERIOD_END',
          currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
        },
      });

      this.logger.log(
        `[WEBHOOK] Mandate ${mandateId} revoked — org ${sub.organizationId} subscription marked CANCELLED until period end ${sub.currentPeriodEnd.toISOString()}`,
      );
      return;
    }

    // If PAST_DUE or period has already lapsed, no valid paid cycle remains. Expire immediately.
    await this.subscriptions.expire(sub.organizationId);

    this.eventEmitter.emit('audit.log', {
      organizationId: sub.organizationId,
      actorId: null,
      action: 'billing.mandate_revoked',
      resourceType: 'SUBSCRIPTION',
      resourceId: sub.id,
      metadata: {
        mandateId,
        reason: 'Bank-initiated mandate revocation',
        reconciliation: 'EXPIRED_IMMEDIATELY',
      },
    });

    this.logger.log(
      `[WEBHOOK] Mandate ${mandateId} revoked — org ${sub.organizationId} subscription expired immediately (status was ${sub.status})`,
    );
  }

  // ─── 4. Confirm Order and Activate (shared by return URL + webhook) ─────────

  private async confirmOrderAndActivate(
    payment: Payment,
    source: 'return_url' | 'webhook' | 'scheduler',
    prefetchedStatus?: HdfcOrderStatusResponse,
  ): Promise<{ success: boolean; orderId: string; redirectPath: string }> {
    const orderId = payment.hdfcOrderId;

    // Idempotency guard: if payment is already marked SUCCESS in DB, do not re-activate or extend period twice
    const currentPayment = await this.prisma.payment.findUnique({
      where: { id: payment.id },
    });
    if (currentPayment?.status === 'SUCCESS') {
      this.logger.log(
        `[CONFIRM] Payment ${payment.id} for order ${orderId} already SUCCESS — idempotent (source: ${source})`,
      );
      return {
        success: true,
        orderId,
        redirectPath: `/pricing?success=true&order_id=${orderId}`,
      };
    }

    // Call Order Status API — backend confirms payment, never trust redirect params.
    // The reconciliation sweep passes the status it just fetched to avoid a second call.
    const orderStatus =
      prefetchedStatus ?? (await this.hdfc.getOrderStatus(orderId));
    this.logger.log(
      `[CONFIRM] Order ${orderId} HDFC status: ${orderStatus.status} (source: ${source})`,
    );

    // F-002: Cross-validate the Order Status response against our stored payment record.
    // The returned order_id, amount, and currency must match exactly.
    // A mismatch means the response does not belong to this payment — reject immediately.
    if (orderStatus.order_id !== orderId) {
      this.logger.error(
        `[CONFIRM] Order ID mismatch — expected ${orderId}, got ${orderStatus.order_id} (source: ${source})`,
      );
      return {
        success: false,
        orderId,
        redirectPath: '/pricing?error=payment_validation_failed',
      };
    }
    // HDFC returns amount as a number (e.g. 499 or 499.00). Our DB stores it as an integer (INR).
    // Strict numeric equality prevents fractional mismatches (e.g. 499.49 !== 499).
    if (Number(orderStatus.amount) !== payment.amount) {
      this.logger.error(
        `[CONFIRM] Amount mismatch — expected ${payment.amount}, got ${orderStatus.amount} (source: ${source})`,
      );
      return {
        success: false,
        orderId,
        redirectPath: '/pricing?error=payment_validation_failed',
      };
    }
    if (orderStatus.currency !== 'INR') {
      this.logger.error(
        `[CONFIRM] Currency mismatch — expected INR, got ${orderStatus.currency} (source: ${source})`,
      );
      return {
        success: false,
        orderId,
        redirectPath: '/pricing?error=payment_validation_failed',
      };
    }

    if (orderStatus.status !== 'CHARGED') {
      const txnId = orderStatus.txn_id?.trim() || null;

      // Non-terminal: still pending / authorizing — keep state PENDING
      if (
        orderStatus.status === 'NEW' ||
        orderStatus.status === 'PENDING_VBV' ||
        (orderStatus.status as string) === 'AUTHORIZING' ||
        (orderStatus.status as string) === 'PENDING'
      ) {
        if (txnId && !payment.hdfcTxnId) {
          try {
            await this.prisma.payment.update({
              where: { id: payment.id },
              data: { hdfcTxnId: txnId },
            });
          } catch {
            // Non-blocking in case of race / duplicate txn_id
          }
        }
        return {
          success: false,
          orderId,
          redirectPath: '/pricing?status=pending',
        };
      }
      // Terminal failure — store failure details and gateway txn_id.
      // Compare-and-set PENDING → FAILED: a repeat return URL hit, webhook or
      // scheduler run for the same order must not count the failure twice.
      const reason = orderStatus.bank_error_message ?? 'Payment declined';
      const transitioned = await this.markPaymentFailed(payment, 'PENDING', {
        failureCode: String(orderStatus.status_id),
        failureReason: reason,
        hdfcTxnId: txnId ?? payment.hdfcTxnId ?? null,
      });
      if (transitioned) {
        await this.applyRenewalFailure(
          payment,
          reason,
          'Payment declined',
          'CONFIRM',
        );
      } else {
        this.logger.log(
          `[CONFIRM] Order ${orderId} no longer PENDING — failure already recorded (source: ${source})`,
        );
      }
      return {
        success: false,
        orderId,
        redirectPath: '/pricing?error=payment_failed',
      };
    }

    // CHARGED — activate subscription
    const sub = await this.prisma.subscription.findUnique({
      where: { id: payment.subscriptionId },
    });
    if (!sub) {
      this.logger.error(`[CONFIRM] No subscription for payment ${payment.id}`);
      return {
        success: false,
        orderId,
        redirectPath: '/pricing?error=internal_error',
      };
    }

    // Billing anchor: periodStart = now (first activation); subsequent renewals use previousPeriodEnd
    const isRenewal = payment.type === 'RECURRING_EXECUTION';
    const periodStart =
      isRenewal && sub.currentPeriodEnd ? sub.currentPeriodEnd : new Date();
    const periodEnd = addBillingPeriod(periodStart, sub.billingCycle);

    let baseAmount = sub.baseAmount;
    let extraUsers = sub.extraUsers;
    let totalAmount = sub.totalAmount;

    if (isRenewal) {
      const billing = calculateBillingAmount(
        sub.plan,
        sub.billingCycle,
        payment.seatsAtCharge,
      );
      if (billing) {
        baseAmount = billing.baseAmount;
        extraUsers = billing.extraUsers;
        totalAmount = billing.totalAmount;
      }
    }

    try {
      await this.prisma.$transaction([
        // Compare-and-set: only one concurrent handler can move the payment to
        // SUCCESS, so the subscription is activated / extended exactly once.
        // FAILED is allowed as a source because HDFC CHARGED is authoritative.
        this.prisma.payment.update({
          where: { id: payment.id, status: { in: ['PENDING', 'FAILED'] } },
          data: {
            status: 'SUCCESS',
            hdfcTxnId: orderStatus.txn_id || null,
            processedAt: new Date(),
          },
        }),
      ]);
    } catch (error: any) {
      if (error.code === 'P2025') {
        this.logger.log(
          `[CONFIRM] Order ${orderId} already confirmed by a concurrent handler — not re-activating (source: ${source})`,
        );
        return {
          success: true,
          orderId,
          redirectPath: `/pricing?success=true&order_id=${orderId}`,
        };
      }
      if (error.code === 'P2002') {
        this.logger.error(
          `[CONFIRM] Duplicate transaction ID ${orderStatus.txn_id} detected for order ${orderId} (source: ${source})`,
        );
        if (source === 'webhook') {
          // Throw so the webhook controller returns 500 and HDFC stops reporting success
          throw new ConflictException('Duplicate transaction ID');
        }
        return {
          success: false,
          orderId,
          redirectPath: '/pricing?error=internal_error',
        };
      }
      throw error;
    }

    // A checkout charged after the subscription left PENDING (e.g. a second paid
    // checkout, or a late confirmation after another order activated it): the money
    // is recorded above, but re-activating would reset the paid period and attach
    // the wrong mandate. Flag it for manual refund / review instead.
    if (!isRenewal && sub.status !== 'PENDING') {
      this.logger.error(
        `[CONFIRM] Order ${orderId} CHARGED but subscription ${sub.id} is ${sub.status} — not activating, needs review (source: ${source})`,
      );
      this.emitPaymentReview(sub, payment, source, {
        reason: 'CHARGED_WHILE_SUBSCRIPTION_NOT_PENDING',
        subscriptionStatus: sub.status,
      });
      return {
        success: true,
        orderId,
        redirectPath: `/pricing?success=true&order_id=${orderId}`,
      };
    }

    if (!isRenewal && payment.amount !== sub.totalAmount) {
      this.logger.error(
        `[CONFIRM] Order ${orderId} CHARGED ₹${payment.amount} but subscription ${sub.id} expects ₹${sub.totalAmount} — not activating, needs review (source: ${source})`,
      );
      this.emitPaymentReview(sub, payment, source, {
        reason: 'CHARGED_PLAN_AMOUNT_MISMATCH',
        expectedAmount: sub.totalAmount,
        paidAmount: payment.amount,
      });
      return {
        success: true,
        orderId,
        redirectPath: '/pricing?error=payment_review',
      };
    }

    // setPending() overwrites hdfcMandateId on every checkout, so if a newer
    // checkout exists the stored mandate may not be the one this order registered.
    // Activate (the customer paid) but flag it before the first renewal.
    if (!isRenewal && payment.createdAt) {
      const newerCheckout = await this.prisma.payment.findFirst({
        where: {
          subscriptionId: payment.subscriptionId,
          type: 'MANDATE_REGISTRATION',
          createdAt: { gt: payment.createdAt },
        },
        select: { hdfcOrderId: true },
      });
      if (newerCheckout) {
        this.logger.warn(
          `[CONFIRM] Order ${orderId} activated but newer checkout ${newerCheckout.hdfcOrderId} exists — mandate ID may not match (source: ${source})`,
        );
        this.emitPaymentReview(sub, payment, source, {
          reason: 'MANDATE_ID_MAY_BELONG_TO_LATER_CHECKOUT',
          newerOrderId: newerCheckout.hdfcOrderId,
        });
      }
    }

    await this.subscriptions.activate(sub.organizationId, {
      periodStart,
      periodEnd,
      seatsAtCharge: payment.seatsAtCharge,
      baseAmount,
      extraUsers,
      totalAmount,
    });

    this.eventEmitter.emit('audit.log', {
      organizationId: sub.organizationId,
      actorId: null,
      action: isRenewal
        ? 'billing.renewal_success'
        : 'billing.subscription_activated',
      resourceType: 'SUBSCRIPTION',
      resourceId: sub.id,
      metadata: isRenewal
        ? {
            amount: totalAmount,
            seats: payment.seatsAtCharge,
            periodEnd: periodEnd.toISOString(),
            source,
          }
        : {
            plan: sub.plan,
            billingCycle: sub.billingCycle,
            amount: sub.totalAmount,
            source,
          },
    });

    this.logger.log(
      `[CONFIRM] Subscription ${isRenewal ? 'renewed' : 'activated'} for org ${sub.organizationId}, plan ${sub.plan}`,
    );
    return {
      success: true,
      orderId,
      redirectPath: `/pricing?success=true&order_id=${orderId}`,
    };
  }

  private emitPaymentReview(
    sub: Subscription,
    payment: Payment,
    source: string,
    details: Record<string, unknown>,
  ): void {
    this.eventEmitter.emit('audit.log', {
      organizationId: sub.organizationId,
      actorId: null,
      action: 'billing.payment_needs_review',
      resourceType: 'PAYMENT',
      resourceId: payment.id,
      metadata: {
        orderId: payment.hdfcOrderId,
        amount: payment.amount,
        source,
        ...details,
      },
    });
  }

  // ─── 4a. Reconcile abandoned checkouts (called by scheduler) ────────────────

  /**
   * Resolves first-checkout payments left PENDING because the customer's browser
   * never came back to the return URL (and no webhook arrived).
   *
   * Scope: MANDATE_REGISTRATION + PENDING, created 20 min – 24 h ago, 20 per run.
   * CHARGED and terminal declines go through confirmOrderAndActivate (same
   * validation and compare-and-set as the return URL). Everything else stays
   * PENDING. In dry-run mode HDFC is queried but nothing is written.
   */
  async reconcilePendingCheckouts(opts: {
    dryRun: boolean;
    now?: Date;
  }): Promise<CheckoutReconcileSummary> {
    const summary: CheckoutReconcileSummary = {
      dryRun: opts.dryRun,
      skipped: false,
      scanned: 0,
      charged: 0,
      failed: 0,
      leftPending: 0,
      errors: 0,
    };
    if (this.reconcileRunning) {
      this.logger.warn('[RECONCILE] Previous run still in progress — skipping');
      return { ...summary, skipped: true };
    }
    this.reconcileRunning = true;
    const tag = opts.dryRun ? '[RECONCILE DRY-RUN]' : '[RECONCILE]';

    try {
      const now = opts.now ?? new Date();
      const oldest = new Date(now.getTime() - RECONCILE_MAX_AGE_MS);
      const newest = new Date(now.getTime() - RECONCILE_MIN_AGE_MS);
      const from =
        this.reconcileCursor && this.reconcileCursor > oldest
          ? this.reconcileCursor
          : oldest;

      const candidates = await this.prisma.payment.findMany({
        where: {
          type: 'MANDATE_REGISTRATION',
          status: 'PENDING',
          createdAt: { gt: from, lte: newest },
        },
        orderBy: { createdAt: 'asc' },
        take: RECONCILE_BATCH_SIZE,
      });
      // A short batch means we reached the end — start from the oldest next run
      this.reconcileCursor =
        candidates.length < RECONCILE_BATCH_SIZE
          ? null
          : (candidates[candidates.length - 1]?.createdAt ?? null);

      let consecutiveErrors = 0;
      for (const payment of candidates) {
        summary.scanned++;
        const orderId = payment.hdfcOrderId;
        try {
          if (payment.gatewayProvider === 'RAZORPAY') {
            if (!this.razorpay) {
              summary.leftPending++;
              continue;
            }
            const rzpResult = await this.reconcileSingleRazorpayCheckout(
              payment,
              opts.dryRun,
              tag,
            );
            consecutiveErrors = 0;
            if (rzpResult === 'charged') summary.charged++;
            else if (rzpResult === 'failed') summary.failed++;
            else summary.leftPending++;
            continue;
          }

          // [HDFC CODE PRESERVED FOR FUTURE USE]
          if (
            typeof this.hdfc.isConfigured === 'function' &&
            !this.hdfc.isConfigured()
          ) {
            summary.leftPending++;
            continue;
          }
          const orderStatus = await this.hdfc.getOrderStatus(orderId);
          consecutiveErrors = 0;
          const status = orderStatus.status as string;

          if (status === 'CHARGED' || CHECKOUT_DECLINED_STATUSES.has(status)) {
            if (opts.dryRun) {
              await this.logDryRunDecision(tag, payment, orderStatus);
            } else {
              const result = await this.confirmOrderAndActivate(
                payment,
                'scheduler',
                orderStatus,
              );
              this.logger.log(
                `${tag} Order ${orderId} HDFC ${status} → ${result.redirectPath}`,
              );
            }
            if (status === 'CHARGED') summary.charged++;
            else summary.failed++;
          } else {
            summary.leftPending++;
            this.logger.log(
              `${tag} Order ${orderId} HDFC ${status} — left PENDING`,
            );
          }
        } catch (err: unknown) {
          summary.errors++;
          consecutiveErrors++;
          this.logger.warn(
            `${tag} Order ${orderId} could not be reconciled: ${(err as Error).message}`,
          );
          if (consecutiveErrors >= RECONCILE_MAX_CONSECUTIVE_ERRORS) {
            this.logger.error(
              `${tag} ${consecutiveErrors} consecutive errors — stopping this run`,
            );
            break;
          }
        }
      }

      if (summary.scanned > 0) {
        this.logger.log(
          `${tag} scanned=${summary.scanned} charged=${summary.charged} failed=${summary.failed} leftPending=${summary.leftPending} errors=${summary.errors}`,
        );
      }
      return summary;
    } finally {
      this.reconcileRunning = false;
    }
  }

  private async reconcileSingleRazorpayCheckout(
    payment: Payment,
    dryRun: boolean,
    tag: string,
  ): Promise<'charged' | 'failed' | 'pending'> {
    if (!this.razorpay) return 'pending';

    if (payment.razorpayPaymentLinkId) {
      const link = await this.razorpay.fetchPaymentLink(
        payment.razorpayPaymentLinkId,
      );
      if (link.status === 'paid') {
        const payId = link.payments?.find((p) => p.payment_id)?.payment_id;
        if (payId) {
          if (dryRun) {
            this.logger.log(
              `${tag} Razorpay PaymentLink ${payment.hdfcOrderId} paid → would activate`,
            );
            return 'charged';
          }
          await this.confirmRazorpayPayment(payment, payId, 'scheduler');
          return 'charged';
        }
      }
      if (link.status === 'expired' || link.status === 'cancelled') {
        if (!dryRun) {
          await this.markPaymentFailed(payment, 'PENDING', {
            failureReason: `Checkout link ${link.status}`,
          });
        }
        return 'failed';
      }
      return 'pending';
    }

    if (payment.razorpayOrderId) {
      const paymentsRes = await this.razorpay.fetchOrderPayments(
        payment.razorpayOrderId,
      );
      const captured = paymentsRes.items.find((p) => p.status === 'captured');
      if (captured) {
        if (dryRun) {
          this.logger.log(
            `${tag} Razorpay Order ${payment.hdfcOrderId} captured → would activate`,
          );
          return 'charged';
        }
        await this.confirmRazorpayPayment(
          payment,
          captured.id,
          'scheduler',
          payment.razorpayOrderId,
          undefined,
          captured,
        );
        return 'charged';
      }
      const failedOnly =
        paymentsRes.items.length > 0 &&
        paymentsRes.items.every((p) => p.status === 'failed');
      if (failedOnly) {
        if (!dryRun) {
          const last = paymentsRes.items[0];
          await this.markPaymentFailed(payment, 'PENDING', {
            failureCode: last?.error_code ?? undefined,
            failureReason: last?.error_description || 'Payment failed',
            razorpayPaymentId: last?.id,
          });
        }
        return 'failed';
      }
      return 'pending';
    }

    if (payment.razorpaySubscriptionId) {
      const rzpSub = await this.razorpay.fetchSubscription(
        payment.razorpaySubscriptionId,
      );
      if (
        rzpSub.status === 'active' ||
        rzpSub.status === 'authenticated' ||
        rzpSub.status === 'completed'
      ) {
        const invoicesRes = await this.razorpay.fetchSubscriptionInvoices(
          payment.razorpaySubscriptionId,
        );
        const paidInv = invoicesRes.items.find(
          (inv) =>
            inv.status === 'paid' &&
            Boolean(inv.payment_id) &&
            (!inv.subscription_id ||
              inv.subscription_id === payment.razorpaySubscriptionId),
        );
        if (paidInv?.payment_id) {
          if (dryRun) {
            this.logger.log(
              `${tag} Razorpay Subscription ${payment.hdfcOrderId} paid (invoice ${paidInv.id}) → would activate`,
            );
            return 'charged';
          }
          await this.confirmRazorpayPayment(
            payment,
            paidInv.payment_id,
            'scheduler',
            paidInv.order_id ?? undefined,
            payment.razorpaySubscriptionId,
          );
          return 'charged';
        }
      }
      if (rzpSub.status === 'cancelled' || rzpSub.status === 'expired') {
        if (!dryRun) {
          await this.markPaymentFailed(payment, 'PENDING', {
            failureReason: `Subscription ${rzpSub.status} before payment`,
          });
        }
        return 'failed';
      }
    }

    return 'pending';
  }

  /** Dry-run: report what confirmOrderAndActivate would do, without writing. */
  private async logDryRunDecision(
    tag: string,
    payment: Payment,
    orderStatus: HdfcOrderStatusResponse,
  ): Promise<void> {
    const orderId = payment.hdfcOrderId;
    if (
      orderStatus.order_id !== orderId ||
      Number(orderStatus.amount) !== payment.amount ||
      orderStatus.currency !== 'INR'
    ) {
      this.logger.warn(
        `${tag} Order ${orderId} would be SKIPPED — order status does not match payment (order_id/amount/currency)`,
      );
      return;
    }
    if (orderStatus.status !== 'CHARGED') {
      this.logger.log(
        `${tag} Order ${orderId} HDFC ${orderStatus.status} → would mark FAILED (subscription unchanged)`,
      );
      return;
    }
    const sub = await this.prisma.subscription.findUnique({
      where: { id: payment.subscriptionId },
    });
    const action =
      sub?.status === 'PENDING'
        ? 'would mark SUCCESS and ACTIVATE subscription'
        : `would mark SUCCESS, NOT activate (subscription ${sub?.status ?? 'missing'}) and raise review event`;
    this.logger.log(`${tag} Order ${orderId} HDFC CHARGED → ${action}`);
  }

  // ─── 4b. Get Payment Receipt (Safeguard 1 & 3) ──────────────────────────────
  async getPaymentReceipt(
    organizationId: string,
    userId: string,
    hdfcOrderId: string,
  ) {
    // Ensure the requesting user actually belongs to this organization
    const member = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
    });
    if (!member) {
      throw new ForbiddenException('User is not a member of this organization');
    }

    const sub = await this.subscriptions.findByOrgId(organizationId);
    if (!sub) return null;

    const payment = await this.prisma.payment.findFirst({
      where: {
        subscriptionId: sub.id,
        hdfcOrderId,
        status: 'SUCCESS',
      },
      select: {
        gatewayProvider: true,
        hdfcOrderId: true,
        hdfcTxnId: true,
        razorpayPaymentId: true,
        razorpayOrderId: true,
        amount: true,
        currency: true,
        processedAt: true,
      },
    });
    if (!payment) return null;
    return {
      gatewayProvider: payment.gatewayProvider,
      hdfcOrderId: payment.hdfcOrderId,
      hdfcTxnId: payment.hdfcTxnId ?? payment.razorpayPaymentId ?? null,
      razorpayPaymentId: payment.razorpayPaymentId ?? null,
      razorpayOrderId: payment.razorpayOrderId ?? null,
      amount: payment.amount,
      currency: payment.currency,
      processedAt: payment.processedAt,
    };
  }

  // ─── 5. Get Subscription Status ─────────────────────────────────────────────

  async getStatus(organizationId: string): Promise<Subscription | null> {
    return this.subscriptions.findByOrgId(organizationId);
  }

  // ─── 6. Cancel Subscription ─────────────────────────────────────────────────

  async cancelSubscription(
    organizationId: string,
    reason: string,
  ): Promise<Subscription> {
    const sub = await this.subscriptions.findByOrgId(organizationId);
    if (!sub || sub.status === 'FREE' || sub.status === 'EXPIRED') {
      throw new NotFoundException('No active subscription to cancel');
    }
    if (sub.status === 'CANCELLED') {
      throw new ConflictException('Subscription is already cancelled');
    }

    if (
      sub.gatewayProvider === 'RAZORPAY' &&
      sub.razorpaySubscriptionId &&
      this.razorpay
    ) {
      const cancelAtEnd = sub.status === 'ACTIVE' || sub.status === 'PAST_DUE';
      try {
        await this.razorpay.cancelSubscription(
          sub.razorpaySubscriptionId,
          cancelAtEnd,
        );
      } catch (err: unknown) {
        if (cancelAtEnd) {
          try {
            await this.razorpay.cancelSubscription(
              sub.razorpaySubscriptionId,
              false,
            );
          } catch (retryErr: unknown) {
            const remoteSub = await this.razorpay
              .fetchSubscription(sub.razorpaySubscriptionId)
              .catch(() => null);
            if (
              !remoteSub ||
              !['cancelled', 'completed', 'expired'].includes(remoteSub.status)
            ) {
              throw retryErr;
            }
          }
        } else {
          const remoteSub = await this.razorpay
            .fetchSubscription(sub.razorpaySubscriptionId)
            .catch(() => null);
          if (
            !remoteSub ||
            !['cancelled', 'completed', 'expired'].includes(remoteSub.status)
          ) {
            throw err;
          }
        }
      }
    }

    const updated = await this.subscriptions.cancel(organizationId, reason);

    this.eventEmitter.emit('audit.log', {
      organizationId,
      actorId: null,
      action: 'billing.subscription_cancelled',
      resourceType: 'SUBSCRIPTION',
      resourceId: sub.id,
      metadata: { reason, periodEnd: sub.currentPeriodEnd },
    });

    this.logger.log(
      `[CANCEL] Org ${organizationId} subscription cancelled — active until ${sub.currentPeriodEnd?.toISOString()}`,
    );
    return updated;
  }

  // ─── 6b. Force Expire (Dev/UAT only) ────────────────────────────────────────

  async forceExpireSubscription(organizationId: string): Promise<Subscription> {
    if (process.env.NODE_ENV === 'production') {
      throw new ForbiddenException(
        'Force expire is disabled in production environments',
      );
    }

    const sub = await this.subscriptions.findByOrgId(organizationId);
    if (!sub || sub.status === 'FREE' || sub.status === 'EXPIRED') {
      throw new NotFoundException(
        'No active or cancelled subscription to expire',
      );
    }

    if (
      sub.gatewayProvider === 'RAZORPAY' &&
      sub.razorpaySubscriptionId &&
      this.razorpay
    ) {
      try {
        await this.razorpay.cancelSubscription(
          sub.razorpaySubscriptionId,
          false,
        );
      } catch (err: unknown) {
        this.logger.warn(
          `[DEV EXPIRE] Razorpay cancel skipped for ${sub.razorpaySubscriptionId}: ${(err as Error).message}`,
        );
      }
    }

    const updated = await this.subscriptions.expire(organizationId);

    this.eventEmitter.emit('audit.log', {
      organizationId,
      actorId: null,
      action: 'billing.subscription_expired',
      resourceType: 'SUBSCRIPTION',
      resourceId: sub.id,
      metadata: { reason: 'Dev-forced expiration' },
    });

    this.logger.log(
      `[DEV EXPIRE] Org ${organizationId} subscription forcefully expired for testing.`,
    );
    return updated;
  }

  // ─── 7. Process Renewal (called by scheduler) ────────────────────────────────

  /**
   * Execute a mandate charge for a single subscription renewal.
   * Uses billing anchor: newPeriodStart = sub.currentPeriodEnd (not now).
   * HDFC requires initiation at least 25 hours before the debit date.
   * The scheduler finds subscriptions expiring within 26h to satisfy this.
   */
  async processRenewal(sub: Subscription): Promise<void> {
    const orgId = sub.organizationId;

    if (sub.gatewayProvider === 'RAZORPAY') {
      await this.syncOrSettleRazorpayRenewal(sub);
      return;
    }

    // [HDFC CODE PRESERVED FOR FUTURE USE]
    if (!sub.hdfcMandateId) {
      this.logger.warn(`[RENEWAL] Org ${orgId} has no mandateId — skipping`);
      return;
    }

    if (this.activeRenewalSubIds.has(sub.id)) {
      this.logger.warn(
        `[RENEWAL] Renewal already in progress for sub ${sub.id} (org ${orgId}) — skipping concurrent sweep`,
      );
      return;
    }

    this.activeRenewalSubIds.add(sub.id);
    try {
      // Check if there is already a PENDING renewal payment for this subscription
      const existingPending = await this.prisma.payment.findFirst({
        where: {
          subscriptionId: sub.id,
          type: 'RECURRING_EXECUTION',
          status: 'PENDING',
        },
      });
      if (existingPending) {
        this.logger.log(
          `[RENEWAL] Org ${orgId} already has pending renewal payment ${existingPending.hdfcOrderId} — polling order status`,
        );
        await this.confirmOrderAndActivate(existingPending, 'scheduler');
        return;
      }

      // Calculate current-cycle amount (seats may have changed)
      const activeSeats = await this.subscriptions.countActiveSeats(orgId);
      const billing = calculateBillingAmount(
        sub.plan,
        sub.billingCycle,
        activeSeats,
      );
      if (!billing) {
        this.logger.warn(
          `[RENEWAL] Cannot calculate amount for org ${orgId} (${sub.plan} ${sub.billingCycle}) — skipping`,
        );
        return;
      }

      const { baseAmount, extraUsers, extraUserRate, totalAmount } = billing;
      const orderId = generateHdfcId('rPM');

      // Create PENDING payment record (idempotency key = orderId)
      const payment = await this.prisma.payment.create({
        data: {
          subscription: { connect: { id: sub.id } },
          type: 'RECURRING_EXECUTION',
          status: 'PENDING',
          hdfcOrderId: orderId,
          amount: totalAmount,
          seatsAtCharge: activeSeats,
        },
      });

      try {
        const chargeRes = await this.hdfc.executeMandateCharge(
          sub.hdfcMandateId,
          {
            order_id: orderId,
            amount: formatAmount(totalAmount),
            currency: 'INR',
            customer_id: sub.hdfcCustomerId ?? `cust-${orgId.substring(0, 8)}`,
          },
        );

        if (chargeRes.status === 'FAILED') {
          throw new Error(`Mandate execution failed: ${chargeRes.status}`);
        }

        if (chargeRes.status === 'CHARGED') {
          await this.confirmOrderAndActivate(payment, 'scheduler');
        } else {
          this.logger.log(
            `[RENEWAL] Org ${orgId} mandate charge initiated (order ${orderId}, status ${chargeRes.status}) — payment PENDING awaiting authoritative confirmation`,
          );
        }
      } catch (err: unknown) {
        const reason = (err as Error).message;
        await this.prisma.payment.update({
          where: { id: payment.id },
          data: {
            status: 'FAILED',
            failureReason: reason,
            processedAt: new Date(),
          },
        });

        const newFailureCount = (sub.failureCount ?? 0) + 1;

        if (newFailureCount >= MAX_FAILURES_BEFORE_EXPIRE) {
          await this.revokeAndExpire(
            sub,
            `Renewal failed ${newFailureCount} times — grace period exhausted`,
          );
        } else {
          await this.subscriptions.markPastDue(orgId, reason);
          this.logger.warn(
            `[RENEWAL] Org ${orgId} renewal failed (attempt ${newFailureCount}) → PAST_DUE`,
          );
        }
      }
    } finally {
      this.activeRenewalSubIds.delete(sub.id);
    }
  }

  private async syncOrSettleRazorpayRenewal(sub: Subscription): Promise<void> {
    const orgId = sub.organizationId;
    const now = new Date();

    if (!sub.razorpaySubscriptionId) {
      if (sub.currentPeriodEnd && sub.currentPeriodEnd <= now) {
        await this.revokeAndExpire(
          sub,
          'Billing period ended — manual renewal required',
        );
      }
      return;
    }

    if (!this.razorpay) return;

    const rzpSub = await this.razorpay.fetchSubscription(
      sub.razorpaySubscriptionId,
    );
    if (rzpSub.status === 'halted' || rzpSub.status === 'expired') {
      await this.revokeAndExpire(sub, `Razorpay subscription ${rzpSub.status}`);
      return;
    }

    // Reconcile missed renewal invoices before checking cancellation or seat drift.
    if (
      (rzpSub.status === 'active' ||
        rzpSub.status === 'authenticated' ||
        rzpSub.status === 'completed') &&
      typeof this.razorpay.fetchSubscriptionInvoices === 'function'
    ) {
      try {
        const invoicesRes = await this.razorpay.fetchSubscriptionInvoices(
          sub.razorpaySubscriptionId,
        );
        const paidInvoices = (invoicesRes?.items ?? []).filter(
          (inv) =>
            inv.status === 'paid' &&
            Boolean(inv.payment_id) &&
            (!inv.subscription_id ||
              inv.subscription_id === sub.razorpaySubscriptionId),
        );
        for (const inv of paidInvoices) {
          const payId = inv.payment_id!;
          const already = await this.prisma.payment.findUnique({
            where: { razorpayPaymentId: payId },
            select: { status: true },
          });
          if (already?.status === 'SUCCESS') continue;

          const existingByInv = await this.prisma.payment.findFirst({
            where: {
              subscriptionId: sub.id,
              OR: [
                { razorpayInvoiceId: inv.id },
                ...(inv.order_id ? [{ razorpayOrderId: inv.order_id }] : []),
              ],
            },
            orderBy: { createdAt: 'desc' },
          });
          if (existingByInv?.status === 'SUCCESS') continue;

          let renewalPay = existingByInv;
          if (!renewalPay) {
            const activeSeats =
              await this.subscriptions.countActiveSeats(orgId);
            const chargedInr = Math.round(Number(inv.amount ?? 0) / 100);
            renewalPay = await this.prisma.payment.create({
              data: {
                subscription: { connect: { id: sub.id } },
                type: 'RECURRING_EXECUTION',
                status: 'PENDING',
                gatewayProvider: 'RAZORPAY',
                hdfcOrderId: generateHdfcId('rPM'),
                razorpaySubscriptionId: sub.razorpaySubscriptionId,
                razorpayOrderId: inv.order_id ?? null,
                razorpayInvoiceId: inv.id,
                amount: chargedInr,
                seatsAtCharge: activeSeats,
              },
            });
          }
          await this.confirmRazorpayPayment(
            renewalPay,
            payId,
            'scheduler',
            inv.order_id ?? undefined,
            sub.razorpaySubscriptionId,
          );
        }
      } catch (err: unknown) {
        this.logger.warn(
          `[RAZORPAY RENEWAL SYNC] Could not reconcile invoices for ${sub.razorpaySubscriptionId}: ${(err as Error).message}`,
        );
      }
    }

    if (rzpSub.status === 'cancelled' || rzpSub.status === 'completed') {
      if (
        sub.status === 'ACTIVE' &&
        sub.currentPeriodEnd &&
        sub.currentPeriodEnd > now
      ) {
        await this.subscriptions.cancel(
          orgId,
          `Razorpay subscription ${rzpSub.status}`,
        );
      } else if (sub.currentPeriodEnd && sub.currentPeriodEnd <= now) {
        await this.revokeAndExpire(
          sub,
          `Razorpay subscription ${rzpSub.status}`,
        );
      }
      return;
    }

    if (rzpSub.status === 'active') {
      const activeSeats = await this.subscriptions.countActiveSeats(orgId);
      const billing = calculateBillingAmount(
        sub.plan,
        sub.billingCycle,
        activeSeats,
      );
      if (
        billing &&
        billing.totalAmount !== sub.totalAmount &&
        sub.razorpayPaymentMethod === 'card'
      ) {
        const nextPlanId = await this.ensureRazorpayPlan(
          sub.plan,
          sub.billingCycle,
          billing.totalAmount,
        );
        if (nextPlanId !== sub.razorpayPlanId) {
          try {
            await this.razorpay.patchSubscription(sub.razorpaySubscriptionId, {
              plan_id: nextPlanId,
              schedule_change_at: 'cycle_end',
            });
            await this.prisma.subscription.update({
              where: { id: sub.id },
              data: {
                razorpayPlanId: nextPlanId,
                baseAmount: billing.baseAmount,
                extraUsers: billing.extraUsers,
                extraUserRate: billing.extraUserRate,
                totalAmount: billing.totalAmount,
              },
            });
          } catch (err: unknown) {
            this.logger.warn(
              `[RAZORPAY SEAT SYNC] Could not update subscription ${sub.razorpaySubscriptionId}: ${(err as Error).message}`,
            );
          }
        }
      }
    }
  }

  // ─── 8. Revoke mandate and expire subscription ───────────────────────────────

  async revokeAndExpire(sub: Subscription, reason: string): Promise<void> {
    if (
      sub.gatewayProvider === 'RAZORPAY' &&
      sub.razorpaySubscriptionId &&
      this.razorpay
    ) {
      try {
        await this.razorpay.cancelSubscription(
          sub.razorpaySubscriptionId,
          false,
        );
        this.logger.log(
          `[REVOKE] Razorpay subscription ${sub.razorpaySubscriptionId} cancelled for org ${sub.organizationId}`,
        );
      } catch (err: unknown) {
        this.logger.error(
          `[REVOKE] Failed to cancel Razorpay subscription ${sub.razorpaySubscriptionId}: ${(err as Error).message}`,
        );
      }
    } else if (sub.hdfcMandateId) {
      // [HDFC CODE PRESERVED FOR FUTURE USE]
      try {
        await this.hdfc.revokeMandate(sub.hdfcMandateId);
        this.logger.log(
          `[REVOKE] Mandate ${sub.hdfcMandateId} revoked for org ${sub.organizationId}`,
        );
      } catch (err: unknown) {
        this.logger.error(
          `[REVOKE] Failed to revoke mandate ${sub.hdfcMandateId}: ${(err as Error).message}`,
        );
        // Continue to expire — don't block expiry on mandate revoke failure
      }
    }

    await this.subscriptions.expire(sub.organizationId);

    this.eventEmitter.emit('audit.log', {
      organizationId: sub.organizationId,
      actorId: null,
      action: 'billing.subscription_expired',
      resourceType: 'SUBSCRIPTION',
      resourceId: sub.id,
      metadata: { reason },
    });

    this.logger.log(
      `[EXPIRE] Org ${sub.organizationId} subscription expired — reason: ${reason}`,
    );
  }

  // ─── 8b. Release PAST_DUE left by an unpaid first checkout ──────────────────

  /**
   * Renewal-job guard. Before the checkout-isolation fix, a failed first checkout
   * marked the subscription PAST_DUE although its mandate was never registered.
   * Such subscriptions must not be debited, revoked or expired: they go back to
   * PENDING (no HDFC call). Returns true if the subscription was handled here and
   * the caller must skip it.
   */
  async releaseIfUnpaidCheckout(sub: Subscription): Promise<boolean> {
    if (sub.status !== 'PAST_DUE') return false;
    if (!(await isLatestCheckoutUnpaid(this.prisma, sub.id))) return false;

    const released = await this.subscriptions.releaseUnpaidPastDue(
      sub.organizationId,
    );
    if (released) {
      this.eventEmitter.emit('audit.log', {
        organizationId: sub.organizationId,
        actorId: null,
        action: 'billing.unpaid_checkout_released',
        resourceType: 'SUBSCRIPTION',
        resourceId: sub.id,
        metadata: {
          reason:
            'PAST_DUE without a charged first checkout — returned to PENDING',
          hdfcMandateId: sub.hdfcMandateId,
        },
      });
      this.logger.warn(
        `[RENEWAL] Org ${sub.organizationId} was PAST_DUE from an unpaid first checkout — returned to PENDING, no debit/revoke`,
      );
    }
    return true;
  }

  // ─── 9. Refund ──────────────────────────────────────────────────────────────

  async refundPayment(paymentId: string, amount: number): Promise<void> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (!payment || payment.status !== 'SUCCESS')
      throw new BadRequestException('Payment not eligible for refund');

    if (payment.gatewayProvider === 'RAZORPAY') {
      if (!this.razorpay || !payment.razorpayPaymentId) {
        throw new BadRequestException(
          'Razorpay payment identifier missing for refund',
        );
      }
      const rzpRefund = await this.razorpay.refundPayment(
        payment.razorpayPaymentId,
        Math.round(amount * 100),
      );
      await this.prisma.payment.update({
        where: { id: paymentId },
        data: {
          status: rzpRefund.status === 'processed' ? 'REFUNDED' : 'SUCCESS',
          refundedAmount: amount,
          refundRequestId: rzpRefund.id,
        },
      });
      this.logger.log(
        `[RAZORPAY REFUND] Payment ${paymentId} refund ${rzpRefund.status} — ₹${amount}`,
      );
      return;
    }

    // [HDFC CODE PRESERVED FOR FUTURE USE]
    const refundRequestId = generateHdfcId('rfnd');
    const result = await this.hdfc.refundOrder(payment.hdfcOrderId, {
      unique_request_id: refundRequestId,
      amount,
    });

    await this.prisma.payment.update({
      where: { id: paymentId },
      data: {
        status: result.status === 'SUCCESS' ? 'REFUNDED' : 'SUCCESS',
        refundedAmount: amount,
        refundRequestId,
      },
    });

    this.logger.log(
      `[REFUND] Payment ${paymentId} refund ${result.status} — ₹${amount}`,
    );
  }
}
