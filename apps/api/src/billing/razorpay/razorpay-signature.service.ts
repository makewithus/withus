import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

/**
 * RazorpaySignatureService
 *
 * Verifies cryptographic HMAC-SHA256 signatures for:
 *   1. Standard Checkout Orders: hmac(order_id + '|' + payment_id, keySecret)
 *   2. Subscriptions Checkout:   hmac(payment_id + '|' + subscription_id, keySecret)
 *   3. Payment Link Callbacks:   hmac(link_id + '|' + ref_id + '|' + status + '|' + payment_id, keySecret)
 *   4. Webhooks:                 hmac(rawBodyBuffer, RAZORPAY_WEBHOOK_SECRET)
 */
@Injectable()
export class RazorpaySignatureService {
  private readonly logger = new Logger(RazorpaySignatureService.name);
  private readonly keySecret: string;
  private readonly checkoutSecrets: string[];
  private readonly webhookSecret: string;

  constructor(private readonly config: ConfigService) {
    const readOpt = (key: string): string => {
      try {
        return typeof this.config.get === 'function'
          ? (this.config.get<string>(key) ?? '').trim()
          : '';
      } catch {
        return '';
      }
    };

    this.keySecret = readOpt('RAZORPAY_KEY_SECRET');
    const primaryOrExtra = [
      this.keySecret,
      ...readOpt('RAZORPAY_PRIMARY_SECRET')
        .split(',')
        .map((s) => s.trim()),
      ...readOpt('RAZORPAY_CHECKOUT_SECRETS')
        .split(',')
        .map((s) => s.trim()),
    ].filter(Boolean);
    this.checkoutSecrets = [...new Set(primaryOrExtra)];
    this.webhookSecret = readOpt('RAZORPAY_WEBHOOK_SECRET');
  }

  private safeHexCompare(
    payload: string | Buffer,
    secret: string,
    sig?: string,
  ): boolean {
    if (!secret || !sig) return false;
    const expected = crypto
      .createHmac('sha256', secret)
      .update(payload)
      .digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(sig.trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  private safeCheckoutCompare(payload: string, sig?: string): boolean {
    if (!sig || this.checkoutSecrets.length === 0) return false;
    return this.checkoutSecrets.some((secret) =>
      this.safeHexCompare(payload, secret, sig),
    );
  }

  verifyOrderCheckoutSignature(params: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean {
    if (!params.orderId || !params.paymentId || !params.signature) return false;
    return this.safeCheckoutCompare(
      `${params.orderId}|${params.paymentId}`,
      params.signature,
    );
  }

  verifySubscriptionCheckoutSignature(params: {
    paymentId: string;
    subscriptionId: string;
    signature: string;
  }): boolean {
    if (!params.paymentId || !params.subscriptionId || !params.signature) {
      return false;
    }
    return this.safeCheckoutCompare(
      `${params.paymentId}|${params.subscriptionId}`,
      params.signature,
    );
  }

  verifyPaymentLinkCallbackSignature(params: {
    paymentLinkId: string;
    referenceId: string;
    status: string;
    paymentId: string;
    signature: string;
  }): boolean {
    if (
      !params.paymentLinkId ||
      !params.referenceId ||
      !params.status ||
      !params.paymentId ||
      !params.signature
    ) {
      return false;
    }
    return this.safeCheckoutCompare(
      `${params.paymentLinkId}|${params.referenceId}|${params.status}|${params.paymentId}`,
      params.signature,
    );
  }

  verifyWebhookSignature(
    rawBody: Buffer | string | undefined,
    signatureHeader: string | undefined,
  ): void {
    if (!this.webhookSecret) {
      throw new UnauthorizedException(
        'Razorpay webhook secret is not configured',
      );
    }
    if (!rawBody || !signatureHeader) {
      throw new UnauthorizedException('Missing Razorpay webhook signature');
    }
    const ok = this.safeHexCompare(
      rawBody,
      this.webhookSecret,
      signatureHeader,
    );
    if (!ok) {
      this.logger.warn('[WEBHOOK] Razorpay HMAC signature mismatch');
      throw new UnauthorizedException('Invalid Razorpay webhook signature');
    }
  }
}
