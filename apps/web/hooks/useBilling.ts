'use client';
import { useState, useEffect, useCallback } from 'react';
import { billingApi } from '../lib/api/billing';
import type { SubscriptionStatusResponse, PlanTier, BillingCycle } from '../lib/api/billing';

/**
 * useOrgSubscription
 *
 * Fetches and returns the organization's current subscription status.
 * Returns null subscription if the org is on FREE plan (no DB row).
 * Refreshes when orgId changes.
 */
export function useOrgSubscription(orgId: string | null) {
  const [subscription, setSubscription] = useState<SubscriptionStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [initialized, setInitialized] = useState(false); // true only after first real fetch with an orgId
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!orgId) {
      // No orgId yet — stay in loading state; don't mark as initialized
      setLoading(true);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await billingApi.getStatus(orgId);
      // If no subscription row, default to FREE
      setSubscription(data ?? { plan: 'FREE', billingCycle: 'MONTHLY', status: 'FREE' });
    } catch (err: unknown) {
      setError((err as Error).message ?? 'Failed to load subscription');
    } finally {
      setLoading(false);
      setInitialized(true);
    }
  }, [orgId]);

  useEffect(() => { void refresh(); }, [refresh]);

  return { subscription, loading, initialized, error, refresh };
}

/**
 * Loads the official Razorpay Checkout.js script once when Razorpay is active.
 */
export function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if ((window as unknown as { Razorpay?: unknown }).Razorpay) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      if (existing.dataset.loaded === 'true') {
        resolve(true);
        return;
      }
      if (existing.dataset.error === 'true') {
        existing.remove();
      } else {
        existing.addEventListener('load', () => resolve(true), { once: true });
        existing.addEventListener('error', () => resolve(false), { once: true });
        return;
      }
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = 'true';
      resolve(true);
    };
    script.onerror = () => {
      script.dataset.error = 'true';
      script.remove();
      resolve(false);
    };
    document.body.appendChild(script);
  });
}

interface RazorpayHandlerResponse {
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
  razorpay_signature: string;
}

/**
 * useInitiatePayment
 *
 * Handles the payment initiation flow for both Razorpay (modal + redirect fallback)
 * and HDFC SmartGateway (preserved redirect link).
 *
 * Security: the backend calculates the actual amount — we only send plan/cycle.
 */
export function useInitiatePayment(
  orgId: string | null,
  options?: { onSuccess?: (orderId: string) => void; onError?: (msg: string) => void },
) {
  const [initiating, setInitiating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initiate = useCallback(
    async (plan: PlanTier, billingCycle: BillingCycle, phone: string) => {
      if (!orgId) return;
      setInitiating(true);
      setError(null);
      try {
        const result = await billingApi.initiatePayment(orgId, plan, billingCycle, phone);

        if (result?.provider === 'razorpay' && result.keyId) {
          const loaded = await loadRazorpayCheckoutScript();
          const RzpCtor = (
            window as unknown as {
              Razorpay?: new (opts: Record<string, unknown>) => {
                open: () => void;
                on: (evt: string, cb: (res: { error?: { description?: string } }) => void) => void;
              };
            }
          ).Razorpay;

          if (!loaded || !RzpCtor) {
            if (result.paymentLink) {
              window.location.href = result.paymentLink;
              return;
            }
            throw new Error('Could not load Razorpay checkout.');
          }

          const checkoutOptions: Record<string, unknown> = {
            key: result.keyId,
            name: result.name || 'WITHUS',
            description: result.description || `${plan} (${billingCycle})`,
            ...(result.subscriptionId
              ? { subscription_id: result.subscriptionId }
              : {
                  order_id: result.gatewayOrderId,
                  amount: result.amount,
                  currency: result.currency || 'INR',
                }),
            prefill: result.prefill,
            notes: { internalOrderId: result.orderId },
            theme: { color: '#0071E3' },
            modal: {
              ondismiss: () => setInitiating(false),
            },
            handler: async (resp: RazorpayHandlerResponse) => {
              try {
                const verified = await billingApi.verifyRazorpayPayment(orgId, {
                  internalOrderId: result.orderId,
                  razorpay_payment_id: resp.razorpay_payment_id,
                  razorpay_order_id: resp.razorpay_order_id,
                  razorpay_subscription_id: resp.razorpay_subscription_id,
                  razorpay_signature: resp.razorpay_signature,
                });
                setInitiating(false);
                if (verified.success) {
                  if (options?.onSuccess) {
                    options.onSuccess(verified.orderId);
                  } else {
                    window.location.href = verified.redirectPath;
                  }
                } else {
                  const msg = 'Payment verification is pending. Please refresh shortly.';
                  setError(msg);
                  options?.onError?.(msg);
                }
              } catch (verifyErr: unknown) {
                const msg =
                  (verifyErr as Error)?.message ?? 'Payment signature verification failed';
                setError(msg);
                options?.onError?.(msg);
                setInitiating(false);
              }
            },
          };

          const rzp = new RzpCtor(checkoutOptions);
          rzp.on('payment.failed', (failEvent) => {
            const msg =
              failEvent?.error?.description || 'Payment declined or cancelled.';
            setError(msg);
            options?.onError?.(msg);
            setInitiating(false);
          });
          rzp.open();
          return;
        }

        // [HDFC CODE PRESERVED FOR FUTURE USE]
        // Redirect customer to HDFC checkout link (or hosted payment link)
        if (result && result.paymentLink) {
          window.location.href = result.paymentLink;
        } else {
          setError('Could not get payment link from server.');
          setInitiating(false);
        }
      } catch (err: unknown) {
        const msg = (err as Error).message ?? 'Failed to initiate payment';
        setError(msg);
        options?.onError?.(msg);
        setInitiating(false);
      }
    },
    [orgId, options],
  );

  return { initiate, initiating, error };
}

/**
 * useCancelSubscription
 *
 * Handles cancellation — marks subscription as CANCELLED.
 * Service continues until currentPeriodEnd.
 */
export function useCancelSubscription(orgId: string | null) {
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cancel = useCallback(
    async (reason?: string): Promise<SubscriptionStatusResponse | null> => {
      if (!orgId) return null;
      setCancelling(true);
      setError(null);
      try {
        const result = await billingApi.cancelSubscription(orgId, reason);
        return result;
      } catch (err: unknown) {
        setError((err as Error).message ?? 'Failed to cancel subscription');
        return null;
      } finally {
        setCancelling(false);
      }
    },
    [orgId],
  );

  return { cancel, cancelling, error };
}

/**
 * useComplianceStatus
 *
 * Fetches the compliance status for an org.
 * Returns complianceState, selectedPlatforms, selectionLockedUntil, plan,
 * activeUserCount, and userLimit.
 *
 * Used by:
 *  - ComplianceGate (platform selection gate)
 *  - DowngradeCleanupBanner (over-limit downgrade cleanup)
 *
 * Both read-only, no mutations.
 */
export function useComplianceStatus(orgId: string | null) {
  const [status, setStatus] = useState<import('../lib/api/billing').ComplianceStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await (await import('../lib/api/billing')).billingApi.getComplianceStatus(orgId);
      setStatus(data);
    } catch (err: unknown) {
      setError((err as Error).message ?? 'Failed to load compliance status');
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => { void refresh(); }, [refresh]);

  return { status, loading, error, refresh };
}

/**
 * usePaymentReceipt
 *
 * Fetches the payment receipt for a successful HDFC order.
 */
export function usePaymentReceipt(orgId: string | null, orderId: string | null) {
  const [receipt, setReceipt] = useState<import('../lib/api/billing').PaymentReceipt | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchReceipt = useCallback(async () => {
    if (!orgId || !orderId) return;
    setLoading(true);
    setError(null);
    try {
      const { billingApi } = await import('../lib/api/billing');
      const data = await billingApi.getPaymentReceipt(orgId, orderId);
      setReceipt(data);
    } catch (err: unknown) {
      setError((err as Error).message ?? 'Failed to load payment receipt');
    } finally {
      setLoading(false);
    }
  }, [orgId, orderId]);

  useEffect(() => {
    void fetchReceipt();
  }, [fetchReceipt]);

  return { receipt, loading, error, fetchReceipt };
}
