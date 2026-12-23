import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  RazorpayInvoiceResponse,
  RazorpayOrderCreateRequest,
  RazorpayOrderResponse,
  RazorpayPaymentLinkCreateRequest,
  RazorpayPaymentLinkResponse,
  RazorpayPaymentResponse,
  RazorpayPlanCreateRequest,
  RazorpayPlanResponse,
  RazorpayRefundResponse,
  RazorpaySubscriptionCreateRequest,
  RazorpaySubscriptionPatchRequest,
  RazorpaySubscriptionResponse,
} from './razorpay-types';

export const RAZORPAY_API_TIMEOUT_MS = 15_000;

/**
 * RazorpayGatewayService
 *
 * All outbound REST calls to Razorpay v1 API using Node native fetch (no SDK lock-in).
 * Authentication: Basic base64(RAZORPAY_KEY_ID:RAZORPAY_KEY_SECRET).
 *
 * Designed strictly parallel to HdfcGatewayService:
 *   - Read-only & checkout creation calls apply RAZORPAY_API_TIMEOUT_MS
 *   - Cancels / refunds surface clear sanitized gateway messages
 *   - Safe dormant initialization when BILLING_PROVIDER === 'hdfc'
 */
@Injectable()
export class RazorpayGatewayService {
  private readonly logger = new Logger(RazorpayGatewayService.name);
  private readonly baseUrl: string;
  private readonly keyId: string;
  private readonly keySecret: string;
  private readonly authHeader: string;

  constructor(private readonly config: ConfigService) {
    const readOpt = (key: string, fallback = ''): string => {
      try {
        return typeof this.config.get === 'function'
          ? (this.config.get<string>(key) ?? fallback)
          : fallback;
      } catch {
        return fallback;
      }
    };

    this.baseUrl = readOpt('RAZORPAY_BASE_URL', 'https://api.razorpay.com/v1')
      .trim()
      .replace(/\/+$/, '');
    this.keyId = readOpt('RAZORPAY_KEY_ID').trim();
    this.keySecret = readOpt('RAZORPAY_KEY_SECRET').trim();
    this.authHeader =
      this.keyId && this.keySecret
        ? `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`
        : '';
  }

  isConfigured(): boolean {
    return Boolean(this.keyId && this.keySecret && this.authHeader);
  }

  getPublicKeyId(): string {
    if (!this.keyId) {
      throw new InternalServerErrorException(
        'Razorpay key ID is not configured',
      );
    }
    return this.keyId;
  }

  getMode(): 'test' | 'live' {
    return this.keyId.startsWith('rzp_test_') ? 'test' : 'live';
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: object,
    timeoutMs: number | undefined = RAZORPAY_API_TIMEOUT_MS,
  ): Promise<T> {
    if (!this.isConfigured()) {
      throw new InternalServerErrorException(
        'Razorpay gateway is not configured (set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET)',
      );
    }

    const url = `${this.baseUrl}${path}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
      });
    } catch (err: unknown) {
      if ((err as Error)?.name === 'TimeoutError') {
        throw new Error(
          `Razorpay API ${method} ${path} timed out after ${timeoutMs}ms`,
        );
      }
      throw err;
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let parsedMsg = `Razorpay API ${method} ${path} returned ${res.status}`;
      try {
        const parsed = JSON.parse(text) as {
          error?: { description?: string; code?: string; reason?: string };
        };
        if (parsed?.error?.description) {
          parsedMsg = `${parsedMsg}: ${parsed.error.description}`;
        } else if (text) {
          parsedMsg = `${parsedMsg}: ${text.substring(0, 200)}`;
        }
      } catch {
        if (text) parsedMsg = `${parsedMsg}: ${text.substring(0, 200)}`;
      }
      throw new InternalServerErrorException(parsedMsg);
    }

    return res.json() as Promise<T>;
  }

  async createPlan(
    body: RazorpayPlanCreateRequest,
  ): Promise<RazorpayPlanResponse> {
    this.logger.log(
      `[PLAN] Creating Razorpay plan ${body.item.name} (${body.period} / ₹${body.item.amount / 100})`,
    );
    return this.request<RazorpayPlanResponse>('POST', '/plans', body);
  }

  async createSubscription(
    body: RazorpaySubscriptionCreateRequest,
  ): Promise<RazorpaySubscriptionResponse> {
    this.logger.log(
      `[SUBSCRIPTION] Creating Razorpay subscription for plan ${body.plan_id}`,
    );
    return this.request<RazorpaySubscriptionResponse>(
      'POST',
      '/subscriptions',
      body,
    );
  }

  async fetchSubscription(
    subscriptionId: string,
  ): Promise<RazorpaySubscriptionResponse> {
    return this.request<RazorpaySubscriptionResponse>(
      'GET',
      `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    );
  }

  async patchSubscription(
    subscriptionId: string,
    body: RazorpaySubscriptionPatchRequest,
  ): Promise<RazorpaySubscriptionResponse> {
    this.logger.log(
      `[SUBSCRIPTION] Updating Razorpay subscription ${subscriptionId}`,
    );
    return this.request<RazorpaySubscriptionResponse>(
      'PATCH',
      `/subscriptions/${encodeURIComponent(subscriptionId)}`,
      body,
      undefined,
    );
  }

  async cancelSubscription(
    subscriptionId: string,
    cancelAtCycleEnd: boolean,
  ): Promise<RazorpaySubscriptionResponse> {
    this.logger.log(
      `[SUBSCRIPTION] Cancelling ${subscriptionId} (cancel_at_cycle_end=${cancelAtCycleEnd})`,
    );
    return this.request<RazorpaySubscriptionResponse>(
      'POST',
      `/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,
      { cancel_at_cycle_end: cancelAtCycleEnd ? 1 : 0 },
      undefined,
    );
  }

  async createOrder(
    body: RazorpayOrderCreateRequest,
  ): Promise<RazorpayOrderResponse> {
    this.logger.log(`[ORDER] Creating Razorpay order receipt=${body.receipt}`);
    return this.request<RazorpayOrderResponse>('POST', '/orders', body);
  }

  async fetchOrder(orderId: string): Promise<RazorpayOrderResponse> {
    return this.request<RazorpayOrderResponse>(
      'GET',
      `/orders/${encodeURIComponent(orderId)}`,
    );
  }

  async fetchOrderPayments(
    orderId: string,
  ): Promise<{ items: RazorpayPaymentResponse[] }> {
    return this.request<{ items: RazorpayPaymentResponse[] }>(
      'GET',
      `/orders/${encodeURIComponent(orderId)}/payments`,
    );
  }

  async createPaymentLink(
    body: RazorpayPaymentLinkCreateRequest,
  ): Promise<RazorpayPaymentLinkResponse> {
    this.logger.log(
      `[PAYMENT LINK] Creating Razorpay Payment Link ref=${body.reference_id}`,
    );
    return this.request<RazorpayPaymentLinkResponse>(
      'POST',
      '/payment_links',
      body,
    );
  }

  async fetchPaymentLink(
    paymentLinkId: string,
  ): Promise<RazorpayPaymentLinkResponse> {
    return this.request<RazorpayPaymentLinkResponse>(
      'GET',
      `/payment_links/${encodeURIComponent(paymentLinkId)}`,
    );
  }

  async fetchPayment(paymentId: string): Promise<RazorpayPaymentResponse> {
    return this.request<RazorpayPaymentResponse>(
      'GET',
      `/payments/${encodeURIComponent(paymentId)}`,
    );
  }

  async fetchInvoice(invoiceId: string): Promise<RazorpayInvoiceResponse> {
    return this.request<RazorpayInvoiceResponse>(
      'GET',
      `/invoices/${encodeURIComponent(invoiceId)}`,
    );
  }

  async fetchSubscriptionInvoices(subscriptionId: string): Promise<{
    entity: string;
    count: number;
    items: RazorpayInvoiceResponse[];
  }> {
    return this.request<{
      entity: string;
      count: number;
      items: RazorpayInvoiceResponse[];
    }>(
      'GET',
      `/invoices?subscription_id=${encodeURIComponent(subscriptionId)}`,
    );
  }

  async refundPayment(
    paymentId: string,
    amountPaise: number,
    notes?: Record<string, string>,
  ): Promise<RazorpayRefundResponse> {
    this.logger.log(
      `[REFUND] Initiating Razorpay refund on ${paymentId} (${amountPaise} paise)`,
    );
    return this.request<RazorpayRefundResponse>(
      'POST',
      `/payments/${encodeURIComponent(paymentId)}/refund`,
      { amount: amountPaise, ...(notes ? { notes } : {}) },
      undefined,
    );
  }
}
