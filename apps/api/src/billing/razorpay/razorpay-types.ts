/**
 * Razorpay Gateway TypeScript types & webhook event definitions.
 * Covers Plans, Subscriptions, Orders, Payment Links, Payments, Refunds, and Webhooks.
 */

export interface RazorpayPlanCreateRequest {
  period: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  item: {
    name: string;
    amount: number; // paise
    currency: 'INR';
    description?: string;
  };
  notes?: Record<string, string>;
}

export interface RazorpayPlanResponse {
  id: string;
  entity: 'plan';
  interval: number;
  period: string;
  item: {
    id: string;
    name: string;
    amount: number;
    currency: string;
  };
  notes?: Record<string, string>;
}

export interface RazorpaySubscriptionCreateRequest {
  plan_id: string;
  total_count: number;
  quantity?: number;
  customer_notify?: 0 | 1 | boolean;
  start_at?: number;
  addons?: Array<{
    item: {
      name: string;
      amount: number; // paise
      currency: 'INR';
    };
  }>;
  notes?: Record<string, string>;
}

export interface RazorpaySubscriptionResponse {
  id: string;
  entity: 'subscription';
  plan_id: string;
  customer_id?: string | null;
  status:
    | 'created'
    | 'authenticated'
    | 'active'
    | 'pending'
    | 'halted'
    | 'cancelled'
    | 'completed'
    | 'expired'
    | 'paused';
  current_start?: number | null;
  current_end?: number | null;
  ended_at?: number | null;
  quantity?: number;
  charge_at?: number | null;
  short_url?: string;
  payment_method?: string;
  notes?: Record<string, string>;
}

export interface RazorpaySubscriptionPatchRequest {
  plan_id?: string;
  quantity?: number;
  remaining_count?: number;
  schedule_change_at?: 'now' | 'cycle_end';
}

export interface RazorpayOrderCreateRequest {
  amount: number; // paise
  currency: 'INR';
  receipt: string;
  payment_capture?: boolean;
  notes?: Record<string, string>;
}

export interface RazorpayOrderResponse {
  id: string;
  entity: 'order';
  amount: number; // paise
  amount_paid: number;
  amount_due: number;
  currency: string;
  receipt: string;
  status: 'created' | 'attempted' | 'paid';
  notes?: Record<string, string>;
  created_at: number;
}

export interface RazorpayPaymentLinkCreateRequest {
  amount: number; // paise
  currency: 'INR';
  accept_partial?: boolean;
  reference_id: string;
  description: string;
  expire_by?: number;
  customer?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  notify?: {
    sms?: boolean;
    email?: boolean;
  };
  reminder_enable?: boolean;
  callback_url: string;
  callback_method: 'get';
  notes?: Record<string, string>;
}

export interface RazorpayPaymentLinkResponse {
  id: string;
  entity: 'payment_link';
  short_url: string;
  status: 'created' | 'partially_paid' | 'expired' | 'cancelled' | 'paid';
  amount: number; // paise
  amount_paid: number;
  currency: string;
  reference_id?: string;
  order_id?: string;
  payments?: Array<{
    payment_id?: string;
    amount?: number;
    status?: string;
  }>;
  notes?: Record<string, string>;
}

export interface RazorpayPaymentResponse {
  id: string;
  entity: 'payment';
  amount: number; // paise
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  order_id?: string | null;
  invoice_id?: string | null;
  method?: string;
  vpa?: string | null;
  card_id?: string | null;
  token_id?: string | null;
  captured?: boolean;
  description?: string;
  error_code?: string | null;
  error_description?: string | null;
  error_reason?: string | null;
  notes?: Record<string, string>;
  created_at: number;
}

export interface RazorpayInvoiceResponse {
  id: string;
  entity: 'invoice';
  subscription_id?: string | null;
  order_id?: string | null;
  payment_id?: string | null;
  status: string;
  amount: number; // paise
  currency: string;
}

export interface RazorpayRefundResponse {
  id: string;
  entity: 'refund';
  amount: number; // paise
  currency: string;
  payment_id: string;
  status: 'pending' | 'processed' | 'failed';
}

export interface RazorpayVerifyBody {
  internalOrderId: string;
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
  razorpay_signature: string;
}

export interface RazorpayWebhookPayload {
  entity: 'event';
  account_id?: string;
  event: string;
  contains?: string[];
  payload?: {
    payment?: { entity: RazorpayPaymentResponse };
    subscription?: { entity: RazorpaySubscriptionResponse };
    invoice?: { entity: RazorpayInvoiceResponse };
    payment_link?: { entity: RazorpayPaymentLinkResponse };
    refund?: { entity: RazorpayRefundResponse };
  };
  created_at?: number;
}

export const RAZORPAY_WEBHOOK_EVENTS = {
  SUBSCRIPTION_AUTHENTICATED: 'subscription.authenticated',
  SUBSCRIPTION_ACTIVATED: 'subscription.activated',
  SUBSCRIPTION_CHARGED: 'subscription.charged',
  SUBSCRIPTION_PENDING: 'subscription.pending',
  SUBSCRIPTION_HALTED: 'subscription.halted',
  SUBSCRIPTION_CANCELLED: 'subscription.cancelled',
  SUBSCRIPTION_COMPLETED: 'subscription.completed',
  PAYMENT_CAPTURED: 'payment.captured',
  PAYMENT_FAILED: 'payment.failed',
  PAYMENT_LINK_PAID: 'payment_link.paid',
  PAYMENT_LINK_EXPIRED: 'payment_link.expired',
  INVOICE_PAYMENT_FAILED: 'invoice.payment_failed',
  REFUND_PROCESSED: 'refund.processed',
} as const;
