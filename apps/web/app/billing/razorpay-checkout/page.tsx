'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { billingApi, type RazorpayCheckoutContextResponse } from '../../../lib/api/billing';
import { loadRazorpayCheckoutScript } from '../../../hooks/useBilling';
import { Loader2, AlertCircle, ShieldCheck } from 'lucide-react';

function RazorpayCheckoutLauncherContent() {
  const searchParams = useSearchParams();
  const orderId = searchParams?.get('orderId') ?? '';
  const sig = searchParams?.get('sig') ?? '';

  const [ctx, setCtx] = useState<RazorpayCheckoutContextResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(true);

  const launchCheckout = useCallback(async (checkoutCtx: RazorpayCheckoutContextResponse) => {
    setOpening(true);
    const loaded = await loadRazorpayCheckoutScript();
    const RzpCtor = (
      window as unknown as {
        Razorpay?: new (opts: Record<string, unknown>) => { open: () => void };
      }
    ).Razorpay;

    if (!loaded || !RzpCtor) {
      setError('Unable to load Razorpay Checkout script. Please check your connection.');
      setOpening(false);
      return;
    }

    const options: Record<string, unknown> = {
      key: checkoutCtx.keyId,
      name: checkoutCtx.name || 'WITHUS',
      description: checkoutCtx.description,
      ...(checkoutCtx.subscriptionId
        ? { subscription_id: checkoutCtx.subscriptionId }
        : {
            order_id: checkoutCtx.gatewayOrderId,
            amount: checkoutCtx.amount,
            currency: checkoutCtx.currency || 'INR',
          }),
      prefill: checkoutCtx.prefill,
      redirect: true,
      callback_url: checkoutCtx.callbackUrl,
      theme: { color: '#0071E3' },
      modal: {
        ondismiss: () => setOpening(false),
      },
    };

    const rzp = new RzpCtor(options);
    rzp.open();
    setOpening(false);
  }, []);

  useEffect(() => {
    if (!orderId || !sig) {
      setError('Invalid checkout link.');
      setOpening(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const data = await billingApi.getRazorpayCheckoutContext(orderId, sig);
        if (cancelled) return;
        setCtx(data);
        if (data.alreadyPaid) {
          const isMobile = data.orderId?.startsWith('aPM');
          window.location.href = isMobile
            ? `/m/billing-return.html?success=true&order_id=${encodeURIComponent(data.orderId)}`
            : `/pricing?success=true&order_id=${encodeURIComponent(data.orderId)}`;
          return;
        }
        await launchCheckout(data);
      } catch (err: unknown) {
        if (!cancelled) {
          setError((err as Error)?.message || 'Checkout session could not be loaded.');
          setOpening(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [orderId, sig, launchCheckout]);

  return (
    <div className="min-h-screen bg-[#09090B] text-[#F5F5F7] flex items-center justify-center p-6">
      <div className="max-w-sm w-full bg-[#1C1C1E] border border-[#2C2C2E] rounded-2xl p-6 text-center space-y-4 shadow-2xl">
        <div className="w-11 h-11 rounded-xl bg-[#0071E3]/15 text-[#3898FF] flex items-center justify-center mx-auto">
          {error ? <AlertCircle className="w-5 h-5 text-[#FF453A]" /> : <ShieldCheck className="w-5 h-5" />}
        </div>

        <h1 className="text-base font-semibold tracking-tight">
          {error ? 'Checkout Unavailable' : 'WITHUS Secure Checkout'}
        </h1>

        <p className="text-xs text-[#8E8E93] leading-relaxed">
          {error
            ? error
            : opening
              ? 'Opening Razorpay payment checkout...'
              : 'If the payment popup closed, click below to reopen checkout.'}
        </p>

        {!error && opening && (
          <div className="flex justify-center py-2">
            <Loader2 className="w-5 h-5 animate-spin text-[#0071E3]" />
          </div>
        )}

        {ctx && !opening && !error && (
          <button
            type="button"
            onClick={() => void launchCheckout(ctx)}
            className="w-full py-2.5 px-4 rounded-xl bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-semibold transition-colors"
          >
            Open Razorpay Checkout
          </button>
        )}

        <Link
          href="/pricing"
          className="inline-block text-xs text-[#8E8E93] hover:text-white underline"
        >
          Back to Pricing
        </Link>
      </div>
    </div>
  );
}

export default function RazorpayCheckoutPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#09090B] flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[#0071E3]" />
        </div>
      }
    >
      <RazorpayCheckoutLauncherContent />
    </Suspense>
  );
}
// Live Razorpay checkout launcher route.
