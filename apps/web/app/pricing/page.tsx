'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { useAuth } from '../../lib/auth/AuthContext';
import { useOrgMembers, useUpdateOrganization, useOrganization } from '../../hooks/useOrganization';
import {
  Check,
  X,
  CreditCard,
  Users,
  Zap,
  Shield,
  Clock,
  Sparkles,
  Building2,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  HelpCircle,
  ArrowRight,
  Layers,
  Activity,
  CheckCircle2,
  Printer,
  Copy,
} from 'lucide-react';
import {
  PRICING_CONFIG,
  PLAN_FEATURES,
  TOTAL_PLATFORM_COUNT,
  CURRENCY_SYMBOL,
  ANNUAL_SAVINGS_LABEL,
} from '../../lib/subscription/pricing.config';
import {
  getBillingCalculation,
  formatINR,
  formatMonthly,
  formatAnnual,
} from '../../lib/subscription/billing';
import type { BillingCycle, PlanTier } from '../../lib/subscription/types';
import { useOrgSubscription, useInitiatePayment, useCancelSubscription, usePaymentReceipt } from '../../hooks/useBilling';
import { Loader2 } from 'lucide-react';
import { useToast } from '../../components/common/Toast';

// ─── Feature Matrix Value Renderer ───────────────────────────────────────────

type FeatureValue = boolean | string | number | null;

function FeatureCell({ value }: { value: FeatureValue }) {
  if (value === true)
    return (
      <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
        <Check className="w-3 h-3 stroke-[3]" />
      </span>
    );
  if (value === false)
    return (
      <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-400 dark:text-zinc-600">
        <X className="w-3 h-3 stroke-[2.5]" />
      </span>
    );
  return (
    <span className="text-[11px] font-bold text-premium-main tracking-tight font-number">
      {String(value ?? '—')}
    </span>
  );
}

// ─── Plan Badge ───────────────────────────────────────────────────────────────

function PlanBadge({ plan, currentPlan }: { plan: PlanTier; currentPlan: PlanTier }) {
  if (plan !== currentPlan) return null;
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 rounded-full">
      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
      Current Plan
    </span>
  );
}

// ─── Payment Confirmation Modal (Enterprise Pop-up Receipt) ──────────────────

function PaymentConfirmationModal({
  orderId,
  receipt,
  loading,
  onClose,
  currentPlan,
  billingCycle,
  organizationName,
  billedToEmail,
  activeSeats = 1,
}: {
  orderId: string | null;
  receipt: import('../../lib/api/billing').PaymentReceipt | null;
  loading: boolean;
  onClose: () => void;
  currentPlan: string;
  billingCycle: string;
  organizationName?: string;
  billedToEmail?: string;
  activeSeats?: number;
}) {
  const [copiedField, setCopiedField] = useState<string | null>(null);

  if (!orderId) return null;

  const isRazorpay = receipt?.gatewayProvider === 'RAZORPAY';
  const paymentRef = receipt?.razorpayPaymentId ?? receipt?.hdfcTxnId ?? null;
  const formattedDate = receipt?.processedAt
    ? new Date(receipt.processedAt).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

  const handlePrintReceipt = () => {
    if (typeof window === 'undefined' || !receipt) return;
    document.body.classList.add('withus-receipt-print');
    const cleanup = () => {
      document.body.classList.remove('withus-receipt-print');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 1500);
  };

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleCopyAll = () => {
    if (!receipt) return;
    const isRzp = receipt.gatewayProvider === 'RAZORPAY';
    const summary = [
      `WITHUS Payment Receipt`,
      isRzp
        ? `Merchant: MAKEWITHUS PRIVATE LIMITED (Razorpay)`
        : `Merchant: MAKEWITHUS PRIVATE LIMITED (Account: SG6138)`,
      `Order ID: ${receipt.hdfcOrderId}`,
      `Transaction ID: ${receipt.razorpayPaymentId ?? receipt.hdfcTxnId ?? 'Pending'}`,
      `Plan: ${currentPlan} (${billingCycle})`,
      `Amount: ${receipt.currency} ${receipt.amount}`,
      `Status: CHARGED`,
      `Date: ${receipt.processedAt ? new Date(receipt.processedAt).toLocaleString('en-IN') : new Date().toLocaleString('en-IN')}`,
    ].join('\n');
    navigator.clipboard.writeText(summary);
    setCopiedField('all');
    setTimeout(() => setCopiedField(null), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="relative w-full max-w-lg bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] rounded-xl shadow-2xl overflow-hidden my-8">
        {/* Top Success Header */}
        <div className="relative px-6 pt-6 pb-5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
          <button
            onClick={onClose}
            className="absolute top-4 right-4 p-1.5 rounded-md text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shadow-sm shrink-0">
              <CheckCircle2 className="w-7 h-7 stroke-[2.5]" />
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                Payment Confirmed
              </span>
              <h2 className="text-lg font-black text-zinc-900 dark:text-zinc-50 tracking-tight mt-1">
                Subscription Activated
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">
                {receipt?.gatewayProvider === 'RAZORPAY'
                  ? 'Official Transaction Receipt via Razorpay'
                  : 'Official Transaction Receipt via Payment Gateway'}
              </p>
            </div>
          </div>
        </div>

        {/* Modal Body / Receipt Card */}
        <div className="p-6 space-y-5">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-zinc-500">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
              <p className="text-xs font-semibold">Retrieving verified bank receipt...</p>
            </div>
          ) : receipt ? (
            <>
              {/* Amount Showcase Banner */}
              <div className="p-4 rounded-md bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 flex items-baseline justify-between">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-zinc-500">
                    Total Amount Paid
                  </span>
                  <div className="text-2xl font-black text-zinc-900 dark:text-zinc-100 font-number">
                    {receipt.currency === 'INR' ? '₹' : receipt.currency}{' '}
                    {receipt.amount.toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="text-right">
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 rounded-full">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    CHARGED
                  </span>
                  <p className="text-[10px] text-zinc-400 font-medium mt-1 font-number">
                    {receipt.processedAt ? new Date(receipt.processedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Settled'}
                  </p>
                </div>
              </div>

              {/* Itemized Receipt Table */}
              <div className="border border-zinc-200 dark:border-zinc-800 rounded-md overflow-hidden text-xs divide-y divide-zinc-100 dark:divide-zinc-800/80">
                <div className="p-3 bg-zinc-50/50 dark:bg-zinc-900/30 flex items-center justify-between">
                  <span className="text-zinc-500 font-medium">Merchant</span>
                  <span className="font-bold text-zinc-900 dark:text-zinc-100">
                    MAKEWITHUS PRIVATE LIMITED{' '}
                    <span className="text-[10px] text-zinc-400 font-normal font-number">
                      ({isRazorpay ? 'Razorpay' : 'SG6138'})
                    </span>
                  </span>
                </div>

                <div className="p-3 flex items-center justify-between gap-2">
                  <span className="text-zinc-500 font-medium">Order Number</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold font-mono text-zinc-900 dark:text-zinc-100">{receipt.hdfcOrderId}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(receipt.hdfcOrderId, 'orderId')}
                      className="p-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 transition-colors"
                      title="Copy Order ID"
                    >
                      {copiedField === 'orderId' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="p-3 flex items-center justify-between gap-2">
                  <span className="text-zinc-500 font-medium">
                    {receipt.gatewayProvider === 'RAZORPAY'
                      ? 'Payment Reference'
                      : 'Bank Transaction ID'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold font-mono text-zinc-900 dark:text-zinc-100">
                      {receipt.razorpayPaymentId ??
                        receipt.hdfcTxnId ??
                        'Pending Reference'}
                    </span>
                    {(receipt.razorpayPaymentId || receipt.hdfcTxnId) && (
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(
                            (receipt.razorpayPaymentId ?? receipt.hdfcTxnId)!,
                            'txnId',
                          )
                        }
                        className="p-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 transition-colors"
                        title="Copy Transaction ID"
                      >
                        {copiedField === 'txnId' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-3 flex items-center justify-between">
                  <span className="text-zinc-500 font-medium">Subscribed Plan</span>
                  <span className="font-black text-zinc-900 dark:text-zinc-100 uppercase tracking-wide">
                    {currentPlan} Tier · {billingCycle}
                  </span>
                </div>

                <div className="p-3 flex items-center justify-between">
                  <span className="text-zinc-500 font-medium">Gateway Protocol</span>
                  <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                    {receipt.gatewayProvider === 'RAZORPAY'
                      ? 'Razorpay Checkout (HMAC-SHA256)'
                      : 'HDFC SmartGateway Non-SDK Web (HMAC-SHA256)'}
                  </span>
                </div>
              </div>

              {/* Subscription Notice */}
              <div className="p-3 bg-zinc-50 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800 rounded-md text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed space-y-1">
                <p className="font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  Subscription Details
                </p>
                <p>
                  Your plan is active and will renew automatically at the end of each billing cycle. You can manage or cancel your subscription anytime from this page.
                </p>
              </div>
            </>
          ) : (
            <div className="p-4 bg-amber-500/10 border border-amber-500/20 rounded-md text-amber-700 dark:text-amber-400 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Payment order {orderId} was recorded. Bank receipt status is refreshing.</span>
            </div>
          )}
        </div>

        {/* Modal Actions */}
        <div className="p-4 bg-zinc-50 dark:bg-zinc-900/60 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrintReceipt}
              disabled={!receipt}
              className="px-3 py-2 text-xs font-bold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors rounded border border-zinc-200 dark:border-zinc-700 flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            {receipt && (
              <button
                type="button"
                onClick={handleCopyAll}
                className="px-3 py-2 text-xs font-bold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors rounded border border-zinc-200 dark:border-zinc-700 flex items-center gap-1.5"
              >
                {copiedField === 'all' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    Copied Summary
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Details
                  </>
                )}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 text-xs font-black uppercase tracking-wider text-white bg-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 hover:bg-zinc-700 dark:hover:bg-zinc-300 transition-colors rounded shadow-sm"
          >
            Done
          </button>
        </div>
      </div>

      {typeof document !== 'undefined' &&
        receipt &&
        createPortal(
          <div id="withus-printable-receipt">
            <div className="max-w-2xl mx-auto border border-zinc-200 rounded-xl overflow-hidden bg-white text-zinc-900">
              <div className="px-8 py-6 bg-zinc-950 text-white flex items-start justify-between">
                <div>
                  <div className="text-xl font-black tracking-tight">WITHUS</div>
                  <div className="text-xs text-zinc-300 mt-1">
                    MAKEWITHUS PRIVATE LIMITED
                  </div>
                </div>
                <div className="text-right">
                  <div className="inline-block px-2.5 py-1 rounded text-[10px] font-extrabold uppercase tracking-wider bg-emerald-500 text-white">
                    Payment Receipt
                  </div>
                  <div className="text-xs text-zinc-300 mt-2 font-mono">
                    #{receipt.hdfcOrderId}
                  </div>
                </div>
              </div>

              <div className="px-8 py-6 space-y-6">
                <div className="grid grid-cols-2 gap-6 pb-5 border-b border-zinc-200 text-xs">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                      Billed To
                    </div>
                    <div className="font-bold text-sm text-zinc-900 mt-1">
                      {organizationName || 'WITHUS Workspace'}
                    </div>
                    {billedToEmail && (
                      <div className="text-zinc-600 mt-0.5">{billedToEmail}</div>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                      Payment Date &amp; Status
                    </div>
                    <div className="font-semibold text-zinc-900 mt-1">
                      {formattedDate}
                    </div>
                    <div className="text-emerald-700 font-extrabold uppercase text-[11px] mt-0.5">
                      PAID · CHARGED
                    </div>
                  </div>
                </div>

                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200 text-[10px] uppercase tracking-wider text-zinc-500">
                      <th className="py-2 text-left font-bold">Description</th>
                      <th className="py-2 text-center font-bold">Seats</th>
                      <th className="py-2 text-right font-bold">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-zinc-100">
                      <td className="py-4">
                        <div className="font-bold text-sm text-zinc-900">
                          WITHUS {currentPlan} Tier ({billingCycle})
                        </div>
                        <div className="text-zinc-500 mt-0.5">
                          Automated recurring platform subscription
                        </div>
                      </td>
                      <td className="py-4 text-center font-semibold text-zinc-800">
                        {activeSeats}
                      </td>
                      <td className="py-4 text-right font-bold text-sm text-zinc-900">
                        {receipt.currency === 'INR' ? '₹' : receipt.currency}{' '}
                        {receipt.amount.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={2} className="pt-4 text-right font-bold text-zinc-600">
                        Total Amount Paid ({receipt.currency || 'INR'})
                      </td>
                      <td className="pt-4 text-right font-black text-lg text-zinc-950">
                        {receipt.currency === 'INR' ? '₹' : receipt.currency}{' '}
                        {receipt.amount.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  </tfoot>
                </table>

                <div className="rounded-lg bg-zinc-50 border border-zinc-200 p-4 text-xs space-y-2">
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Order Reference</span>
                    <span className="font-mono font-semibold text-zinc-900">
                      {receipt.hdfcOrderId}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">
                      {isRazorpay ? 'Razorpay Payment ID' : 'Transaction Reference'}
                    </span>
                    <span className="font-mono font-semibold text-zinc-900">
                      {paymentRef ?? 'Settled'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Payment Gateway</span>
                    <span className="font-semibold text-zinc-900">
                      {isRazorpay
                        ? 'Razorpay Checkout (HMAC-SHA256 Verified)'
                        : 'HDFC SmartGateway (SG6138)'}
                    </span>
                  </div>
                </div>

                <div className="pt-4 border-t border-zinc-200 text-[11px] text-zinc-500 flex items-center justify-between">
                  <span>Thank you for choosing WITHUS by MAKEWITHUS PRIVATE LIMITED.</span>
                  <span>Computer-generated receipt</span>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

// ─── Main Pricing Page Component ──────────────────────────────────────────────

export default function PricingPage() {
  const { user, organization, isLoading: isAuthLoading } = useAuth();
  const orgId = organization?.id ?? '';
  const { data: orgData } = useOrganization(orgId);
  const { data: membersData } = useOrgMembers(orgId);

  const [billingCycle, setBillingCycle] = useState<BillingCycle>('MONTHLY');
  const [showFeatureMatrix, setShowFeatureMatrix] = useState(true);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const { toast } = useToast();

  // Active users = members where removedAt IS NULL (admins included)
  const activeUsers: number = Array.isArray(membersData)
    ? membersData.filter((m: any) => !m.removedAt).length
    : 1;

  const { subscription, loading: subLoading, initialized: subInitialized, refresh: refreshSub } = useOrgSubscription(orgId);
  const { cancel, cancelling } = useCancelSubscription(orgId);
  const { mutate: updateOrg } = useUpdateOrganization(orgId);

  // ─── Phone collection modal state ────────────────────────────────────────────
  const [phoneModal, setPhoneModal] = useState<{ plan: PlanTier; billingCycle: BillingCycle } | null>(null);
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [successOrderId, setSuccessOrderId] = useState<string | null>(null);

  const { initiate, initiating } = useInitiatePayment(orgId, {
    onSuccess: (orderId) => {
      setSuccessOrderId(orderId);
      void refreshSub();
    },
    onError: (msg) => {
      toast('error', msg);
    },
  });

  const { receipt, loading: receiptLoading } = usePaymentReceipt(orgId, successOrderId);

  const getBillingPhone = (): string => {
    const fromOrg = (orgData as any)?.settings?.billingPhone;
    if (typeof fromOrg === 'string' && fromOrg.trim()) return fromOrg.trim();
    const fromSession = (organization as any)?.settings?.billingPhone;
    if (typeof fromSession === 'string' && fromSession.trim()) return fromSession.trim();
    return '';
  };

  const openPhoneModal = (plan: PlanTier, cycle: BillingCycle) => {
    const savedPhone = getBillingPhone();
    setPhoneInput(savedPhone);
    setPhoneError(null);
    setPhoneModal({ plan, billingCycle: cycle });
  };

  const handleUpgradeClick = (plan: PlanTier, cycle: BillingCycle) => {
    const savedPhone = getBillingPhone();
    if (/^\d{10}$/.test(savedPhone)) {
      // Configured in Workspace Settings: proceed directly to checkout without modal!
      void initiate(plan, cycle, savedPhone);
    } else {
      // Not yet configured or invalid: open modal
      openPhoneModal(plan, cycle);
    }
  };

  const handlePhoneSubmit = () => {
    if (!/^\d{10}$/.test(phoneInput)) {
      setPhoneError('Please enter a valid 10-digit mobile number (no country code)');
      return;
    }
    if (!phoneModal) return;

    // Automatically persist to organization settings so user is never asked again
    try {
      const currentSettings = (organization?.settings as any) || {};
      updateOrg({
        settings: {
          ...currentSettings,
          billingPhone: phoneInput,
        },
      });
    } catch {
      // Non-blocking
    }

    const { plan, billingCycle: cycle } = phoneModal;
    setPhoneModal(null);
    void initiate(plan, cycle, phoneInput);
  };

  // Detect HDFC redirect result from URL params and refetch subscription
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const success = params.get('success');
    const orderId = params.get('order_id');
    const error = params.get('error');
    const status = params.get('status');

    if (success === 'true' && orderId) {
      setSuccessOrderId(orderId);
      // Refetch subscription from backend to reflect new plan
      void refreshSub();
      // Clean URL
      window.history.replaceState({}, '', '/pricing');
    } else if (error) {
      const messages: Record<string, string> = {
        payment_failed: 'Payment failed or was declined. Please try again.',
        signature_invalid: 'Payment signature verification failed. No charge was applied.',
        payment_validation_failed: 'Payment validation failed. Please contact support if money was debited.',
        payment_not_found: 'Payment record not found. Please contact support.',
        internal_error: 'An internal error occurred. Please contact support.',
      };
      toast('error', `❌ ${messages[error] ?? 'Payment could not be processed.'}`);
      window.history.replaceState({}, '', '/pricing');
    } else if (status === 'pending') {
      toast('info', '⏳ Payment is being processed. Your plan will update shortly.');
      window.history.replaceState({}, '', '/pricing');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Show a toast message if the subscription has expired
  React.useEffect(() => {
    if (subscription?.status === 'EXPIRED') {
      toast('error', 'Your premium subscription has expired. You have been switched to the Free tier.');
    }
  }, [subscription?.status, toast]);

  // Determine effective plan and cycle based on status
  // If the plan is CANCELLED, we 'reset' the currentPlan to FREE in the UI
  // so the user can freely upgrade/resubscribe, even though the backend maintains the grace period.
  const isActive = subscription?.status === 'ACTIVE' || subscription?.status === 'PAST_DUE';
  const currentPlan: PlanTier = isActive ? subscription.plan : 'FREE';
  const currentBillingCycle: BillingCycle = isActive ? subscription.billingCycle : 'MONTHLY';

  const billing = {
    FREE: getBillingCalculation('FREE', billingCycle, activeUsers),
    PRO: getBillingCalculation('PRO', billingCycle, activeUsers),
    BUSINESS: getBillingCalculation('BUSINESS', billingCycle, activeUsers),
  };


  // ─── Categorized Feature Matrix ─────────────────────────────────────────────

  const featureSections: Array<{
    category: string;
    rows: Array<{
      label: string;
      free: FeatureValue;
      pro: FeatureValue;
      business: FeatureValue;
    }>;
  }> = [
    {
      category: 'Capacity & Pricing',
      rows: [
        {
          label: 'Included Base Users',
          free: `${PRICING_CONFIG.FREE.baseUsers} users`,
          pro: `${PRICING_CONFIG.PRO.baseUsers} users`,
          business: `${PRICING_CONFIG.BUSINESS.baseUsers} users`,
        },
        {
          label: 'Supported Platform Accounts',
          free: `2 of ${TOTAL_PLATFORM_COUNT} platforms`,
          pro: `All ${TOTAL_PLATFORM_COUNT} platforms`,
          business: `All ${TOTAL_PLATFORM_COUNT} platforms`,
        },
        {
          label: 'Extra User Billing Rate',
          free: 'Not allowed',
          pro: `${CURRENCY_SYMBOL}${PRICING_CONFIG.PRO.extraUserMonthly}/user/mo`,
          business: `${CURRENCY_SYMBOL}${PRICING_CONFIG.BUSINESS.extraUserMonthly}/user/mo`,
        },
        {
          label: 'Max Admin Slots Allowed',
          free: `${PLAN_FEATURES.FREE.adminLimit} admin`,
          pro: `${PLAN_FEATURES.PRO.adminLimit} admins`,
          business: 'Unlimited',
        },
      ],
    },
    {
      category: 'Core Security & Automation',
      rows: [
        {
          label: 'Automated OTP Retrieval (Gmail)',
          free: false,
          pro: true,
          business: true,
        },
        {
          label: 'Granular Module-Based Access Control',
          free: false,
          pro: false,
          business: true,
        },
        {
          label: 'Platform Integration Health Checks',
          free: false,
          pro: true,
          business: true,
        },
        {
          label: 'Audit Trail & Event Logging',
          free: 'Basic (Recent)',
          pro: 'Full History',
          business: 'Advanced & Exportable',
        },
      ],
    },
    {
      category: 'Governance & Operations',
      rows: [
        {
          label: 'Platform Selection Change Cooldown',
          free: `${PLAN_FEATURES.FREE.platformCooldownDays} Days`,
          pro: 'Instant (0 Days)',
          business: 'Instant (0 Days)',
        },
        {
          label: 'Dedicated Priority Support',
          free: false,
          pro: true,
          business: true,
        },
      ],
    },
  ];

  // ─── Plan Cards Metadata ───────────────────────────────────────────────────

  const plans: Array<{
    id: PlanTier;
    name: string;
    icon: React.ReactNode;
    tagline: string;
    highlighted: boolean;
    badgeText?: string;
  }> = [
    {
      id: 'FREE',
      name: 'Free',
      icon: <Shield className="w-5 h-5" />,
      tagline: 'Essential access delegation for small teams',
      highlighted: false,
    },
    {
      id: 'PRO',
      name: 'Pro',
      icon: <Zap className="w-5 h-5" />,
      tagline: 'Advanced automation & scaling team access',
      highlighted: true,
      badgeText: 'MOST POPULAR',
    },
    {
      id: 'BUSINESS',
      name: 'Business',
      icon: <Building2 className="w-5 h-5" />,
      tagline: 'Complete module control & priority ops',
      highlighted: false,
    },
  ];

  if (isAuthLoading || !subInitialized) {
    return (
      <DashboardShell>
        <div className="flex h-[50vh] items-center justify-center">
          <Loader2 className="w-8 h-8 text-premium-muted animate-spin" />
        </div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell>
      <div className="flex flex-col min-h-full">
        <div className="max-w-6xl mx-auto w-full px-6 py-6 space-y-6">
          <PaymentConfirmationModal
            orderId={successOrderId}
            receipt={receipt}
            loading={receiptLoading}
            onClose={() => setSuccessOrderId(null)}
            currentPlan={currentPlan}
            billingCycle={currentBillingCycle}
            organizationName={organization?.name}
            billedToEmail={user?.email}
            activeSeats={activeUsers}
          />

          {/* ─── Hero Header & Status Banner ─────────────────────────────────── */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E5E5EA] dark:border-[#2C2C2E] pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-[11px] font-semibold text-[#86868B] uppercase tracking-wider">
                  BILLING &amp; PLANS
                </span>
              </div>
              <h1 className="text-xl font-semibold tracking-tight text-[#1D1D1F] dark:text-white">
                Subscription &amp; Pricing
              </h1>
              <p className="text-xs text-[#86868B] font-normal max-w-xl">
                Scale your security infrastructure with flexible per-user billing. Seamlessly upgrade or adjust capacity at any time.
              </p>
            </div>

            {/* Active Seats Summary Card */}
            <div className="flex items-center gap-3 px-3.5 py-2 bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] shadow-[0_1px_3px_rgba(0,0,0,0.02)] rounded-xl">
              <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                <Users className="w-3.5 h-3.5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-[#86868B]">Active Org Seats</span>
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#F5F5F7] dark:bg-[#2C2C2E] text-[#1D1D1F] dark:text-white">
                    {activeUsers}
                  </span>
                </div>
                <p className="text-xs font-medium text-[#1D1D1F] dark:text-white mt-0.5">
                  {activeUsers} Member{activeUsers !== 1 ? 's' : ''} <span className="text-[10px] text-[#86868B]">(incl. Admins)</span>
                </p>
              </div>
            </div>
          </div>

          {/* ─── Billing Cycle Segmented Switcher ─────────────────────────────── */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-3 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#86868B]" />
              <span className="text-xs font-semibold text-[#1D1D1F] dark:text-white">Billing Cadence</span>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex p-1 bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg">
                <button
                  type="button"
                  onClick={() => setBillingCycle('MONTHLY')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    billingCycle === 'MONTHLY'
                      ? 'bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white shadow-sm'
                      : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white'
                  }`}
                  id="billing-cycle-monthly"
                >
                  Monthly Billing
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle('ANNUAL')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 ${
                    billingCycle === 'ANNUAL'
                      ? 'bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white shadow-sm'
                      : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white'
                  }`}
                  id="billing-cycle-annual"
                >
                  <span>Annual Billing</span>
                  <span className="px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 rounded">
                    Save 17%
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* ─── Plan Tier Cards Grid ─────────────────────────────────────────── */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {plans.map((plan) => {
              const calc = billing[plan.id];
              const isCurrent = plan.id === currentPlan && billingCycle === currentBillingCycle;
              const isOnDifferentCycleOfSamePlan = plan.id === currentPlan && billingCycle !== currentBillingCycle;
              const hasActiveSubscription = currentPlan !== 'FREE';
              const isHighlighted = plan.highlighted;

              return (
                <div
                  key={plan.id}
                  className={`relative flex flex-col rounded-xl overflow-hidden transition-colors shadow-[0_1px_3px_rgba(0,0,0,0.02)] ${
                    isHighlighted
                      ? 'bg-white dark:bg-[#1C1C1E] border-2 border-[#0071E3] ring-1 ring-[#0071E3]/20'
                      : 'bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E]'
                  }`}
                  id={`plan-card-${plan.id.toLowerCase()}`}
                >
                  {/* Highlight Banner */}
                  {plan.badgeText && (
                    <div className="w-full bg-[#0071E3] text-white text-[10px] font-medium uppercase tracking-wider py-1 text-center">
                      {plan.badgeText}
                    </div>
                  )}

                  <div className="p-5 flex flex-col justify-between flex-1 gap-5">
                    {/* Header & Title */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                          <div className={`p-2 rounded-lg border ${
                            isHighlighted 
                              ? 'bg-[#0071E3]/10 text-[#0071E3] border-[#0071E3]/20' 
                              : 'bg-[#F5F5F7] text-[#1D1D1F] dark:bg-[#2C2C2E] dark:text-[#F5F5F7] border-[#E5E5EA] dark:border-[#38383A]'
                          }`}>
                            {plan.icon}
                          </div>
                          <h3 className="text-sm font-semibold text-[#1D1D1F] dark:text-white tracking-tight">
                            {plan.name}
                          </h3>
                        </div>
                        <PlanBadge plan={plan.id} currentPlan={currentPlan} />
                      </div>
                      <p className="text-xs text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                        {plan.tagline}
                      </p>
                    </div>

                    {/* Price Section */}
                    <div className="space-y-2 py-3 border-y border-[#E5E5EA] dark:border-[#2C2C2E]">
                      {calc.totalAmount === null ? (
                        <div>
                          <div className="flex items-baseline gap-1">
                            <span className="text-2xl font-bold text-[#1D1D1F] dark:text-white tracking-tight">
                              {formatINR(calc.basePrice)}
                            </span>
                            <span className="text-xs font-normal text-[#86868B]">
                              /{billingCycle === 'MONTHLY' ? 'mo' : 'yr'}
                            </span>
                          </div>
                          <p className="text-[10px] font-medium text-amber-600 dark:text-amber-400 mt-1 flex items-center gap-1">
                            <AlertCircle className="w-3 h-3 shrink-0" />
                            Annual extra-user rate pending confirmation
                          </p>
                        </div>
                      ) : (
                        <div>
                          <div className="flex items-baseline gap-1">
                            <span className="text-2xl font-bold text-[#1D1D1F] dark:text-white tracking-tight">
                              {formatINR(calc.totalAmount)}
                            </span>
                            <span className="text-xs font-normal text-[#86868B]">
                              /{billingCycle === 'MONTHLY' ? 'month' : 'year'}
                            </span>
                          </div>
                          {plan.id !== 'FREE' && (
                            <p className="text-[10px] font-medium text-[#86868B] mt-0.5">
                              Base: {billingCycle === 'MONTHLY' ? formatMonthly(calc.basePrice) : formatAnnual(calc.basePrice)}
                              {' · '}Includes {PRICING_CONFIG[plan.id].baseUsers} users
                            </p>
                          )}
                        </div>
                      )}

                      {/* Extra User Itemized Calculation Pill */}
                      {calc.extraUsers > 0 && (
                        <div className="p-2 rounded-lg bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] space-y-0.5">
                          <div className="flex items-center justify-between text-[10px] font-medium text-[#1D1D1F] dark:text-white">
                            <span>Extra Users ({calc.extraUsers})</span>
                            <span>
                              +{calc.extraUsersCharge !== null ? formatINR(calc.extraUsersCharge) : 'TBD'}
                            </span>
                          </div>
                          <p className="text-[9px] text-[#86868B]">
                            {calc.extraUsers} user{calc.extraUsers > 1 ? 's' : ''} above {PRICING_CONFIG[plan.id].baseUsers} base limit @ {calc.extraUserRate !== null ? formatINR(calc.extraUserRate) : 'TBD'}/user
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Features Checklist */}
                    <div className="space-y-2">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-[#86868B]">
                        Key Entitlements
                      </span>
                      <ul className="space-y-1.5 text-xs text-[#1D1D1F] dark:text-[#F5F5F7]">
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                          <span>
                            <strong>{PRICING_CONFIG[plan.id].baseUsers} Active Users</strong> Included
                          </span>
                        </li>
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                          <span>
                            {plan.id === 'FREE'
                              ? `Select any ${PLAN_FEATURES.FREE.platformLimit} of ${TOTAL_PLATFORM_COUNT} platforms`
                              : `Access all ${TOTAL_PLATFORM_COUNT} supported platforms`}
                          </span>
                        </li>
                        {plan.id !== 'FREE' && (
                          <li className="flex items-start gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                            <span>
                              Extra Seats @ {CURRENCY_SYMBOL}{PRICING_CONFIG[plan.id as 'PRO' | 'BUSINESS'].extraUserMonthly}/user/mo
                            </span>
                          </li>
                        )}
                        {PLAN_FEATURES[plan.id].otpFetching && (
                          <li className="flex items-start gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                            <span>Automated Gmail OTP Extraction</span>
                          </li>
                        )}
                        {PLAN_FEATURES[plan.id].moduleBasedControl && (
                          <li className="flex items-start gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                            <span>Module-Level Element Redaction</span>
                          </li>
                        )}
                        {PLAN_FEATURES[plan.id].prioritySupport && (
                          <li className="flex items-start gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                            <span>Priority Operations Support</span>
                          </li>
                        )}
                      </ul>
                    </div>

                    {/* Action Button */}
                    <div className="pt-2">
                      {isCurrent ? (
                        <div className="flex flex-col gap-2">
                          <button
                            disabled={subscription?.status === 'ACTIVE' || initiating}
                            onClick={() => {
                              if (subscription?.status === 'PAST_DUE') {
                                handleUpgradeClick(plan.id, billingCycle);
                              }
                            }}
                            className={`w-full py-2.5 px-4 text-xs font-medium uppercase tracking-wider text-center transition-colors rounded-lg shadow-sm ${
                              subscription?.status === 'PAST_DUE' && !initiating
                                ? 'bg-rose-600 text-white hover:bg-rose-700'
                                : 'bg-[#F5F5F7] text-[#86868B] dark:bg-[#2C2C2E] dark:text-[#86868B] border border-[#E5E5EA] dark:border-[#38383A] cursor-not-allowed'
                            }`}
                            id={`cta-current-${plan.id.toLowerCase()}`}
                          >
                            {initiating ? (
                              <div className="flex items-center justify-center gap-2">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Processing...
                              </div>
                            ) : subscription?.status === 'PAST_DUE' ? (
                              'Retry Payment'
                            ) : (
                              'Active Subscription'
                            )}
                          </button>
                          {subscription?.currentPeriodEnd && subscription.status === 'ACTIVE' && (
                            <p className="text-[10px] text-center text-[#86868B]">
                              {(() => {
                                const end = new Date(subscription.currentPeriodEnd);
                                const now = new Date();
                                const diffTime = end.getTime() - now.getTime();
                                const daysLeft = Math.max(0, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));
                                return `Renews in ${daysLeft} days (${end.toLocaleDateString()})`;
                              })()}
                            </p>
                          )}
                        </div>
                      ) : isOnDifferentCycleOfSamePlan ? (
                        <button
                          disabled
                          className="w-full py-2.5 px-4 text-xs font-medium uppercase tracking-wider bg-[#F5F5F7] text-[#86868B] dark:bg-[#2C2C2E] dark:text-[#86868B] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg cursor-not-allowed text-center"
                          id={`cta-switch-cycle-${plan.id.toLowerCase()}`}
                        >
                          Active on {currentBillingCycle === 'MONTHLY' ? 'Monthly' : 'Annual'}
                        </button>
                      ) : plan.id === 'FREE' ? (
                        <button
                          disabled
                          className="w-full py-2.5 px-4 text-xs font-medium text-[#86868B] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg cursor-not-allowed text-center bg-[#F5F5F7] dark:bg-[#2C2C2E]/50"
                          id={`cta-downgrade-${plan.id.toLowerCase()}`}
                        >
                          Included Base Tier
                        </button>
                      ) : (
                        <button
                          disabled={initiating || calc.totalAmount === null || hasActiveSubscription}
                          onClick={() => {
                            if (plan.id === 'PRO' || plan.id === 'BUSINESS') {
                              handleUpgradeClick(plan.id, billingCycle);
                            }
                          }}
                          className={`w-full py-2.5 px-4 text-xs font-medium uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5 rounded-lg shadow-sm ${
                            initiating || calc.totalAmount === null || hasActiveSubscription
                              ? 'opacity-50 cursor-not-allowed bg-[#F5F5F7] text-[#86868B] dark:bg-[#2C2C2E] dark:text-[#86868B] border border-[#E5E5EA] dark:border-[#38383A]'
                              : isHighlighted
                                ? 'bg-[#0071E3] hover:bg-[#0077ED] text-white active:scale-[0.99]'
                                : 'bg-white text-[#1D1D1F] dark:bg-[#2C2C2E] dark:text-[#F5F5F7] border border-[#E5E5EA] dark:border-[#38383A] hover:bg-[#F5F5F7] dark:hover:bg-[#38383A]/80 active:scale-[0.99]'
                          }`}
                          id={`cta-upgrade-${plan.id.toLowerCase()}`}
                        >
                          {initiating ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ArrowRight className="w-3.5 h-3.5" />
                          )}
                          <span>{hasActiveSubscription ? 'Requires Cancellation' : `Upgrade to ${plan.name}`}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );

            })}
          </div>

          {/* ─── Subscription Status Banner ───────────────────────────────── */}
          {subscription && (subscription.status === 'ACTIVE' || subscription.status === 'PAST_DUE') && (
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
                  <Activity className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-[#1D1D1F] dark:text-white">Subscription Status: {subscription.status}</h4>
                  <p className="text-[11px] text-[#86868B] font-normal mt-0.5">
                    Plan: {subscription.plan} | Cycle: {subscription.billingCycle}
                  </p>
                  {subscription.currentPeriodEnd && (
                    <p className="text-[10px] font-medium text-[#86868B] mt-0.5">
                      {(() => {
                        const isPastDue = subscription.status === 'PAST_DUE';
                        const graceUntil = (subscription as any).graceUntil;
                        const targetDateStr = isPastDue && graceUntil ? graceUntil : subscription.currentPeriodEnd;
                        const end = new Date(targetDateStr);
                        const now = new Date();
                        const diffTime = end.getTime() - now.getTime();
                        const daysLeft = Math.max(0, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));
                        return `${isPastDue ? 'Grace period ends' : 'Renews'} in ${daysLeft} days (${end.toLocaleDateString()})`;
                      })()}
                    </p>
                  )}
                </div>
              </div>

              {/* Cancel Subscription Action */}
              {(subscription.status === 'ACTIVE' || subscription.status === 'PAST_DUE') && (
                <button
                  onClick={() => setShowCancelModal(true)}
                  disabled={cancelling}
                  className="px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 rounded-lg transition-colors flex items-center gap-1.5"
                >
                  {cancelling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                  <span>Cancel Plan</span>
                </button>
              )}
            </div>
          )}

          {/* ─── Expandable Feature Comparison Table ───────────────────────────── */}
          <div className="rounded-[28px] overflow-hidden bg-white/70 dark:bg-white/[0.03] backdrop-blur-xl border border-zinc-200/80 dark:border-white/10 shadow-sm">
            <button
              type="button"
              className="w-full flex items-center justify-between px-6 py-4 border-b border-zinc-200/80 dark:border-white/10 hover:bg-zinc-50 dark:hover:bg-white/[0.03] transition-colors"
              onClick={() => setShowFeatureMatrix(v => !v)}
              id="feature-matrix-toggle"
            >
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-4 h-4 text-premium-muted" />
                <span className="text-xs font-black uppercase tracking-wider text-premium-main">
                  Detailed Feature Breakdown
                </span>
              </div>
              <div className="flex items-center gap-2 text-premium-muted text-xs font-semibold">
                <span>{showFeatureMatrix ? 'Collapse Table' : 'Expand Matrix'}</span>
                {showFeatureMatrix ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </div>
            </button>

            {showFeatureMatrix && (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse" id="feature-comparison-table">
                  <thead>
                    <tr className="border-b border-zinc-200/80 dark:border-white/10 bg-zinc-100/50 dark:bg-white/[0.04]">
                      <th className="px-6 py-3.5 text-[10px] font-black uppercase tracking-wider text-premium-muted w-5/12">
                        System Capability / Module
                      </th>
                      <th className="px-4 py-3.5 text-center text-[10px] font-black uppercase tracking-wider text-premium-muted w-2/12">
                        Free
                      </th>
                      <th className="px-4 py-3.5 text-center text-[10px] font-black uppercase tracking-wider text-zinc-900 dark:text-zinc-100 bg-zinc-200/50 dark:bg-white/[0.08] w-2/12">
                        Pro
                      </th>
                      <th className="px-4 py-3.5 text-center text-[10px] font-black uppercase tracking-wider text-premium-muted w-3/12">
                        Business
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/80 dark:divide-white/10">
                    {featureSections.map((section) => (
                      <React.Fragment key={section.category}>
                        <tr className="bg-zinc-100 dark:bg-white/[0.02]">
                          <td
                            colSpan={4}
                            className="px-6 py-2 text-[10px] font-black uppercase tracking-widest text-premium-muted"
                          >
                            {section.category}
                          </td>
                        </tr>
                        {section.rows.map((row) => (
                          <tr key={row.label} className="hover:bg-zinc-50/80 dark:hover:bg-white/[0.02] transition-colors">
                            <td className="px-6 py-3 text-[11px] font-bold text-premium-main">
                              {row.label}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <FeatureCell value={row.free} />
                            </td>
                            <td className="px-4 py-3 text-center bg-zinc-50/50 dark:bg-white/[0.02]">
                              <FeatureCell value={row.pro} />
                            </td>
                            <td className="px-4 py-3 text-center">
                              <FeatureCell value={row.business} />
                            </td>
                          </tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* ─── Platform Selection Policy & Billing Calculation Rules ───────── */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Free Plan Policy */}
            <div className="p-5 rounded-2xl bg-white/70 dark:bg-white/[0.03] backdrop-blur-xl border border-zinc-200/80 dark:border-white/10 space-y-2.5 shadow-sm">
              <div className="flex items-center gap-2 text-premium-main">
                <AlertCircle className="w-4 h-4 text-premium-muted" />
                <h4 className="text-xs font-black uppercase tracking-wider">
                  Free Tier Platform Selection Rule
                </h4>
              </div>
              <p className="text-[11px] font-medium text-premium-muted leading-relaxed">
                Free accounts can select any <strong className="text-premium-main">2 of {TOTAL_PLATFORM_COUNT} supported platforms</strong>. To prevent abuse, once selected, a platform can only be replaced after a <strong className="text-premium-main">{PLAN_FEATURES.FREE.platformCooldownDays}-day waiting period</strong>.
              </p>
            </div>

            {/* Automated Seat Recalculation Rules */}
            <div className="p-5 rounded-2xl bg-white/70 dark:bg-white/[0.03] backdrop-blur-xl border border-zinc-200/80 dark:border-white/10 space-y-2.5 shadow-sm">
              <div className="flex items-center gap-2 text-premium-main">
                <Activity className="w-4 h-4 text-premium-muted" />
                <h4 className="text-xs font-black uppercase tracking-wider">
                  Automated Seat Recalculation
                </h4>
              </div>
              <p className="text-[11px] font-medium text-premium-muted leading-relaxed">
                Subscription totals automatically adjust as active organization members are added or removed. All admins and owners count towards the total active seat count.
              </p>
            </div>
          </div>

          {/* ─── Cancel Plan Modal ──────────────────────────────────────────────── */}
          {showCancelModal && subscription && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/80 backdrop-blur-sm">
              <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 max-w-md w-full shadow-2xl overflow-hidden rounded-[28px] flex flex-col">
                <div className="p-6 pb-0 flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="p-3 bg-rose-500/10 text-rose-600 rounded-full">
                      <AlertCircle className="w-6 h-6" />
                    </div>
                    <div>
                      <h3 className="text-lg font-black text-premium-main tracking-tight">Cancel Subscription</h3>
                      <p className="text-xs font-semibold text-premium-muted mt-1">
                        Are you sure you want to cancel your {subscription.plan} plan?
                      </p>
                    </div>
                  </div>
                </div>

                <div className="p-6 space-y-4">
                  <div className="bg-zinc-100/50 dark:bg-white/[0.04] border border-zinc-200/80 dark:border-white/10 p-4 rounded-2xl">
                    <p className="text-sm font-semibold text-premium-main">
                      Your subscription will remain active until the end of the current billing cycle.
                    </p>
                    {subscription.currentPeriodEnd && (
                      <div className="mt-3 flex items-center justify-between text-xs font-bold font-number">
                        <span className="text-premium-muted">Billing Cycle Ends:</span>
                        <span className="text-rose-600 dark:text-rose-400">
                          {(() => {
                            const end = new Date(subscription.currentPeriodEnd);
                            const now = new Date();
                            const diffTime = end.getTime() - now.getTime();
                            const daysLeft = Math.max(0, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));
                            return `${daysLeft} days remaining (${end.toLocaleDateString()})`;
                          })()}
                        </span>
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-premium-muted font-medium">
                    After cancellation, your organization will be downgraded to the FREE tier, and excess users or platforms will lose access.
                  </p>
                </div>

                <div className="p-4 bg-zinc-50 dark:bg-white/[0.02] border-t border-zinc-200/80 dark:border-white/10 flex justify-end gap-3">
                  <button
                    onClick={() => setShowCancelModal(false)}
                    disabled={cancelling}
                    className="px-5 py-2 text-xs font-bold text-premium-main hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors rounded-full"
                  >
                    Keep My Plan
                  </button>
                  <button
                    onClick={async () => {
                      await cancel();
                      void refreshSub();
                      setShowCancelModal(false);
                    }}
                    disabled={cancelling}
                    className="px-5 py-2 text-xs font-black uppercase tracking-wider text-white bg-rose-600 hover:bg-rose-700 transition-colors rounded-full flex items-center gap-2 shadow-sm"
                  >
                    {cancelling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    Confirm Cancellation
                  </button>
                </div>
              </div>
            </div>
          )}

        {/* ─── Phone Number Collection Modal ─────────────────────────────── */}
        {phoneModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 w-full max-w-md p-6 space-y-5 shadow-2xl rounded-[28px]">
              <div className="space-y-1">
                <h3 className="text-sm font-black uppercase tracking-wider text-premium-main flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-emerald-500" />
                  Billing Mobile Number
                </h3>
                <p className="text-xs font-semibold text-premium-muted leading-relaxed">
                  Please enter your 10-digit mobile number for transaction receipts and payment verification.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="billing-phone-input" className="text-[10px] font-black uppercase tracking-wider text-premium-muted">
                  10-Digit Mobile Number
                </label>
                <input
                  id="billing-phone-input"
                  type="tel"
                  inputMode="numeric"
                  pattern="\d{10}"
                  maxLength={10}
                  placeholder="e.g. 9876543210"
                  value={phoneInput}
                  onChange={(e) => {
                    setPhoneInput(e.target.value.replace(/\D/g, '').slice(0, 10));
                    setPhoneError(null);
                  }}
                  onKeyDown={(e) => { if (e.key === 'Enter') handlePhoneSubmit(); }}
                  className="w-full px-4 py-2.5 text-sm font-bold bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200/80 dark:border-white/10 rounded-full text-premium-main placeholder:text-premium-muted focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-mono tracking-wider"
                  autoFocus
                />
                {phoneError && (
                  <p className="text-[11px] font-bold text-rose-500 flex items-center gap-1.5">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    {phoneError}
                  </p>
                )}
                <p className="text-[10px] text-premium-muted font-medium pt-1">
                  💡 This number will be automatically saved to your{' '}
                  <Link href="/settings" className="text-premium-main underline font-bold hover:text-emerald-500">
                    Workspace Settings
                  </Link>{' '}
                  so you won't need to re-enter it.
                </p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPhoneModal(null)}
                  disabled={initiating}
                  className="px-5 py-2 text-xs font-bold text-premium-main hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors rounded-full"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  id="billing-phone-submit"
                  onClick={handlePhoneSubmit}
                  disabled={initiating || phoneInput.length !== 10}
                  className="px-6 py-2.5 text-xs font-black uppercase tracking-wider text-white bg-zinc-950 dark:bg-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-zinc-100 transition-all rounded-full flex items-center gap-2 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.99]"
                >
                  {initiating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />}
                  Save & Proceed to Payment
                </button>
              </div>
            </div>
          </div>
        )}

        </div>
      </div>
    </DashboardShell>
  );
}
