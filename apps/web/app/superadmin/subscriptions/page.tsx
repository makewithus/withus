'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { superAdminApi } from '../../../lib/api/superadmin';
import { formatDate, formatDateTime } from '../../../lib/formatters';
import {
  SuperAdminPageHeader,
  SuperAdminCard,
  SuperAdminKpiCard,
  SuperAdminChartCard,
  SuperAdminBadge,
  SuperAdminRefreshButton,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  SuperAdminEmptyBlock,
  SuperAdminPagination,
  formatInr,
  formatGatewayReason,
  formatEnumLabel,
  getErrorMessage,
} from '../../../components/super-admin/SuperAdminUi';
import {
  CreditCard,
  IndianRupee,
  Building2,
  Receipt,
  TrendingDown,
  AlertTriangle,
  CheckCircle2,
  Search,
  ExternalLink,
  RotateCcw,
} from 'lucide-react';

type TabKey = 'overview' | 'customers' | 'revenue' | 'churn';

const TABS: { key: TabKey; label: string; href: string }[] = [
  { key: 'overview', label: 'Overview', href: '/superadmin/subscriptions' },
  {
    key: 'customers',
    label: 'Customers',
    href: '/superadmin/subscriptions?tab=customers',
  },
  {
    key: 'revenue',
    label: 'Payments & Revenue',
    href: '/superadmin/subscriptions?tab=revenue',
  },
  {
    key: 'churn',
    label: 'Churn & Compliance',
    href: '/superadmin/subscriptions?tab=churn',
  },
];

function statusTone(status: string): 'green' | 'amber' | 'red' | 'blue' | 'neutral' {
  switch (status) {
    case 'ACTIVE':
    case 'SUCCESS':
    case 'COMPLIANT':
      return 'green';
    case 'PENDING':
    case 'CANCELLED':
    case 'PLATFORM_SELECTION_REQUIRED':
    case 'UPGRADE_PROMPT':
      return 'amber';
    case 'PAST_DUE':
    case 'FAILED':
    case 'TEAM_CLEANUP_REQUIRED':
      return 'red';
    case 'REFUNDED':
      return 'blue';
    default:
      return 'neutral';
  }
}

interface SubscriptionCustomerRow {
  id: string;
  name: string;
  slug: string;
  ownerEmail?: string | null;
  plan: string;
  billingCycle: string;
  status: string;
  complianceState: string;
  totalAmount: number;
  mrrContribution: number;
  currentPeriodEnd?: string | null;
  paymentsCount: number;
  failureCount: number;
  cancelReason?: string | null;
  lastFailureReason?: string | null;
}

interface SubscriptionPaymentRow {
  id: string;
  gatewayProvider?: string;
  hdfcOrderId: string;
  hdfcTxnId?: string | null;
  razorpayPaymentId?: string | null;
  razorpayOrderId?: string | null;
  type: string;
  amount: number;
  refundedAmount?: number | null;
  seatsAtCharge: number;
  status: string;
  failureReason?: string | null;
  processedAt?: string | null;
  createdAt: string;
  subscription?: {
    plan?: string;
    billingCycle?: string;
    organization?: { id: string; name: string } | null;
  } | null;
}

interface SubscriptionsResponse {
  summary: {
    freeOrgs: number;
    pendingOrgs: number;
    totalOrgs: number;
    proOrgs: number;
    businessOrgs: number;
    complianceIssuesCount: number;
    pastDueOrgs: number;
    activeMrr: number;
    activeArr: number;
    collectedTotal: number;
    collectedLast30d: number;
    refundedTotal: number;
    avgRevenuePerPayingOrg: number | null;
    everPaidOrgsCount: number;
    conversionRate: number;
    failedPayments30d: number;
    cancelledOrgs: number;
    expiredOrgs: number;
  };
  revenueSeries: {
    date: string;
    revenue: number;
    activations: number;
    cancellations: number;
  }[];
  customers: {
    data: SubscriptionCustomerRow[];
    total: number;
    page: number;
    totalPages: number;
  };
  payments: {
    data: SubscriptionPaymentRow[];
    total: number;
  };
  churnList: SubscriptionCustomerRow[];
}

function SubscriptionsContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const rawTab = searchParams?.get('tab');
  const activeTab: TabKey =
    rawTab === 'customers' || rawTab === 'revenue' || rawTab === 'churn'
      ? rawTab
      : 'overview';

  const [data, setData] = useState<SubscriptionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [planFilter, setPlanFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getSubscriptions({
        page,
        limit: 20,
        search: debouncedSearch || undefined,
        plan: planFilter !== 'ALL' ? planFilter : undefined,
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
      });
      setData(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load subscription & payment telemetry.'));
    } finally {
      setLoading(false);
    }
  }, [page, debouncedSearch, planFilter, statusFilter]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const summary = data?.summary;
  const revenueSeries = (data?.revenueSeries || []).map((r) => {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(r.date)
      ? new Date(`${r.date}T00:00:00Z`)
      : null;
    const axisLabel =
      parsed && !Number.isNaN(parsed.getTime())
        ? parsed.toLocaleDateString('en-GB', {
            day: '2-digit',
            month: 'short',
            timeZone: 'UTC',
          })
        : r.date.slice(5);
    return {
      date: axisLabel,
      fullDate: r.date,
      Revenue: r.revenue,
      Activations: r.activations,
      Cancellations: r.cancellations,
    };
  });
  const customers = data?.customers?.data || [];
  const payments = data?.payments?.data || [];
  const churnList = data?.churnList || [];

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="PAYMENT GATEWAY BILLING"
        title="Subscriptions & Revenue"
        description="Real-time subscription tiers, INR billing ledger, compliance locks, and churn tracking."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] rounded-lg shadow-sm">
              {TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => router.push(tab.href)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    activeTab === tab.key
                      ? 'bg-[#0071E3] text-white shadow-sm'
                      : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <SuperAdminRefreshButton loading={loading} onClick={fetchData} />
          </div>
        }
      />

      {error && <SuperAdminErrorBanner message={error} onRetry={fetchData} />}

      {loading && !data ? (
        <SuperAdminLoadingBlock label="Loading billing and payment ledger..." />
      ) : !summary ? null : (
        <>
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <SuperAdminKpiCard
                  icon={Building2}
                  label="Free Tier Organizations"
                  value={summary.freeOrgs}
                  sub={`${summary.pendingOrgs} pending checkout · ${summary.totalOrgs} total orgs`}
                  tone="neutral"
                />
                <SuperAdminKpiCard
                  icon={CreditCard}
                  label="Pro Plan Organizations"
                  value={summary.proOrgs}
                  sub="Active / grace-period Pro orgs"
                  tone="blue"
                />
                <SuperAdminKpiCard
                  icon={CreditCard}
                  label="Business Plan Organizations"
                  value={summary.businessOrgs}
                  sub="Active / grace-period Business orgs"
                  tone="purple"
                />
                <SuperAdminKpiCard
                  icon={AlertTriangle}
                  label="Compliance / Past-Due"
                  value={summary.complianceIssuesCount + summary.pastDueOrgs}
                  sub={`${summary.pastDueOrgs} past-due · ${summary.complianceIssuesCount} non-compliant`}
                  tone={
                    summary.complianceIssuesCount + summary.pastDueOrgs > 0
                      ? 'amber'
                      : 'green'
                  }
                />

                <SuperAdminKpiCard
                  icon={IndianRupee}
                  label="Active MRR"
                  value={formatInr(summary.activeMrr)}
                  sub={`Annualized ARR: ${formatInr(summary.activeArr)}`}
                  tone="green"
                />
                <SuperAdminKpiCard
                  icon={Receipt}
                  label="Total Collected (Net)"
                  value={formatInr(summary.collectedTotal)}
                  sub={`Last 30d: ${formatInr(summary.collectedLast30d)} · Refunded: ${formatInr(summary.refundedTotal)}`}
                  tone="blue"
                />
                <SuperAdminKpiCard
                  icon={IndianRupee}
                  label="Avg Collected / Paying Org"
                  value={formatInr(summary.avgRevenuePerPayingOrg)}
                  sub={`${summary.everPaidOrgsCount} orgs ever charged · ${summary.conversionRate}% org conversion`}
                  tone="purple"
                />
                <SuperAdminKpiCard
                  icon={TrendingDown}
                  label="Failed Payments (30d)"
                  value={summary.failedPayments30d}
                  sub={`${summary.cancelledOrgs} cancelled · ${summary.expiredOrgs} expired orgs`}
                  tone={summary.failedPayments30d > 0 ? 'red' : 'neutral'}
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <SuperAdminChartCard
                  title="30-Day Revenue Trend (INR)"
                  subtitle="Net confirmed payments received by day"
                  data={revenueSeries}
                  defaultType="bar"
                  loading={loading}
                  height={210}
                  series={[
                    {
                      key: 'Revenue',
                      label: 'Revenue',
                      color: '#34C759',
                      valueFormat: 'inr',
                    },
                  ]}
                />

                <SuperAdminChartCard
                  title="Subscription Lifecycle (30 Days)"
                  subtitle="Plan activations vs cancellations recorded in audit logs"
                  data={revenueSeries}
                  defaultType="bar"
                  loading={loading}
                  height={210}
                  series={[
                    { key: 'Activations', label: 'Activations', color: '#0071E3' },
                    { key: 'Cancellations', label: 'Cancellations', color: '#FF3B30' },
                  ]}
                />
              </div>
            </div>
          )}

          {activeTab === 'customers' && (
            <div className="space-y-4">
              <SuperAdminCard className="p-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                  <div className="relative md:col-span-6">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#86868B]" />
                    <input
                      type="text"
                      placeholder="Search organization name or owner email..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="w-full h-9 pl-9 pr-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <select
                      value={planFilter}
                      onChange={(e) => {
                        setPlanFilter(e.target.value);
                        setPage(1);
                      }}
                      className="w-full h-9 px-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
                    >
                      <option value="ALL">All Plans</option>
                      <option value="FREE">Free</option>
                      <option value="PRO">Pro</option>
                      <option value="BUSINESS">Business</option>
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <select
                      value={statusFilter}
                      onChange={(e) => {
                        setStatusFilter(e.target.value);
                        setPage(1);
                      }}
                      className="w-full h-9 px-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="FREE">Free</option>
                      <option value="ACTIVE">Active Paid</option>
                      <option value="PENDING">Pending Checkout</option>
                      <option value="PAST_DUE">Past Due</option>
                      <option value="CANCELLED">Cancelled</option>
                      <option value="EXPIRED">Expired</option>
                    </select>
                  </div>
                  <div className="md:col-span-1 flex justify-end">
                    {(search || planFilter !== 'ALL' || statusFilter !== 'ALL') && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch('');
                          setPlanFilter('ALL');
                          setStatusFilter('ALL');
                          setPage(1);
                        }}
                        className="h-9 px-3 w-full text-xs font-medium text-[#FF3B30] bg-[#FF3B30]/10 rounded-lg hover:bg-[#FF3B30]/15 flex items-center justify-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" /> Reset
                      </button>
                    )}
                  </div>
                </div>
              </SuperAdminCard>

              <SuperAdminCard className="overflow-hidden">
                {customers.length === 0 ? (
                  <SuperAdminEmptyBlock
                    title="No organizations match these billing filters"
                    description="Adjust the plan or subscription status filters."
                  />
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                        <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                          <tr>
                            {[
                              'Organization',
                              'Plan',
                              'Status',
                              'Compliance',
                              'MRR / Amount',
                              'Renewal / Period End',
                              'Txns',
                              'Action',
                            ].map((h, idx) => (
                              <th
                                key={h}
                                className={`px-5 py-3 text-[11px] font-semibold text-[#86868B] uppercase tracking-wider ${
                                  idx === 7 ? 'text-right' : 'text-left'
                                }`}
                              >
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                          {customers.map((c) => (
                            <tr
                              key={c.id}
                              className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                            >
                              <td className="px-5 py-3.5 whitespace-nowrap">
                                <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                                  {c.name}
                                </p>
                                <p className="text-[11px] text-[#86868B]">
                                  {c.ownerEmail || `Handle: ${c.slug}`}
                                </p>
                              </td>
                              <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                                <SuperAdminBadge tone={c.plan === 'FREE' ? 'neutral' : 'blue'}>
                                  {formatEnumLabel(c.plan)}
                                  {c.plan !== 'FREE'
                                    ? ` · ${formatEnumLabel(c.billingCycle)}`
                                    : ''}
                                </SuperAdminBadge>
                              </td>
                              <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                                <SuperAdminBadge tone={statusTone(c.status)}>
                                  {formatEnumLabel(c.status)}
                                </SuperAdminBadge>
                              </td>
                              <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                                <SuperAdminBadge tone={statusTone(c.complianceState)}>
                                  {formatEnumLabel(c.complianceState)}
                                </SuperAdminBadge>
                              </td>
                              <td className="px-5 py-3.5 whitespace-nowrap text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                                {c.mrrContribution > 0
                                  ? `${formatInr(c.mrrContribution)}/mo`
                                  : c.totalAmount > 0
                                    ? formatInr(c.totalAmount)
                                    : '₹0'}
                              </td>
                              <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B] font-number">
                                {c.currentPeriodEnd ? formatDate(c.currentPeriodEnd) : '—'}
                              </td>
                              <td className="px-5 py-3.5 whitespace-nowrap text-xs font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                                {c.paymentsCount}
                              </td>
                              <td className="px-5 py-3.5 whitespace-nowrap text-right text-xs">
                                <Link
                                  href={`/superadmin/organizations/${c.id}`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] bg-white dark:bg-[#2C2C2E] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] hover:bg-[#F5F5F7] dark:hover:bg-[#38383A]"
                                >
                                  <ExternalLink className="w-3 h-3" /> Details
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <SuperAdminPagination
                      page={data.customers.page}
                      totalPages={data.customers.totalPages}
                      totalItems={data.customers.total}
                      itemLabel="organizations"
                      onPageChange={setPage}
                    />
                  </>
                )}
              </SuperAdminCard>
            </div>
          )}

          {activeTab === 'revenue' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <SuperAdminKpiCard
                  icon={IndianRupee}
                  label="Collected Revenue (All Time)"
                  value={formatInr(summary.collectedTotal)}
                  sub="Confirmed net INR from Payment ledger"
                  tone="green"
                />
                <SuperAdminKpiCard
                  icon={Receipt}
                  label="Last 30 Days Collected"
                  value={formatInr(summary.collectedLast30d)}
                  sub={`${data.payments.total} total payment transactions`}
                  tone="blue"
                />
                <SuperAdminKpiCard
                  icon={TrendingDown}
                  label="Total Refunded"
                  value={formatInr(summary.refundedTotal)}
                  sub={`${summary.failedPayments30d} failed attempts in last 30d`}
                  tone="amber"
                />
              </div>

              <SuperAdminCard className="overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Recent Payment Gateway Ledger
                  </h2>
                  <span className="text-xs text-[#86868B] font-number">
                    Latest {payments.length} of {data.payments.total}
                  </span>
                </div>
                {payments.length === 0 ? (
                  <SuperAdminEmptyBlock
                    title="No payment transactions recorded yet"
                    description="Gateway checkout orders, subscription renewals, and refunds will appear here automatically."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                      <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                        <tr>
                          {[
                            'Order / Txn ID',
                            'Organization',
                            'Type',
                            'Plan',
                            'Amount',
                            'Seats',
                            'Status',
                            'Date',
                          ].map((h, i) => (
                            <th
                              key={h}
                              className={`px-5 py-3 text-[11px] font-semibold text-[#86868B] uppercase tracking-wider ${
                                i === 7 ? 'text-right' : 'text-left'
                              }`}
                            >
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                        {payments.map((p) => (
                          <tr
                            key={p.id}
                            className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                          >
                            <td className="px-5 py-3.5 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <p className="text-xs font-mono font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                                  {p.hdfcOrderId}
                                </p>
                                {p.gatewayProvider && (
                                  <SuperAdminBadge tone={p.gatewayProvider === 'RAZORPAY' ? 'blue' : 'neutral'}>
                                    {formatEnumLabel(p.gatewayProvider)}
                                  </SuperAdminBadge>
                                )}
                              </div>
                              {(p.razorpayPaymentId || p.hdfcTxnId) && (
                                <p className="text-[10px] font-mono text-[#86868B]">
                                  ref: {p.razorpayPaymentId || p.hdfcTxnId}
                                </p>
                              )}
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                              {p.subscription?.organization?.id ? (
                                <Link
                                  href={`/superadmin/organizations/${p.subscription.organization.id}`}
                                  className="hover:text-[#0071E3] transition-colors"
                                >
                                  {p.subscription.organization.name}
                                </Link>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B]">
                              {formatEnumLabel(p.type)}
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                              <SuperAdminBadge>
                                {formatEnumLabel(p.subscription?.plan || '—')} ·{' '}
                                {formatEnumLabel(p.subscription?.billingCycle || '—')}
                              </SuperAdminBadge>
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                              {formatInr(p.amount)}
                              {p.refundedAmount ? (
                                <span className="block text-[10px] text-[#0071E3]">
                                  Refunded: {formatInr(p.refundedAmount)}
                                </span>
                              ) : null}
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-xs font-number text-[#86868B]">
                              {p.seatsAtCharge}
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                              <SuperAdminBadge tone={statusTone(p.status)}>
                                {formatEnumLabel(p.status)}
                              </SuperAdminBadge>
                              {p.failureReason && (
                                <p
                                  className="text-[10px] text-[#FF3B30] mt-0.5 max-w-[210px] truncate"
                                  title={formatGatewayReason(p.failureReason)}
                                >
                                  {formatGatewayReason(p.failureReason)}
                                </p>
                              )}
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B] text-right font-number">
                              {formatDateTime(p.processedAt || p.createdAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </SuperAdminCard>
            </div>
          )}

          {activeTab === 'churn' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <SuperAdminKpiCard
                  icon={TrendingDown}
                  label="Cancelled Subscriptions"
                  value={summary.cancelledOrgs}
                  sub="Owner cancelled (active until period end)"
                  tone="amber"
                />
                <SuperAdminKpiCard
                  icon={AlertTriangle}
                  label="Past Due (Grace Period)"
                  value={summary.pastDueOrgs}
                  sub="Auto-debit retry in progress"
                  tone={summary.pastDueOrgs > 0 ? 'red' : 'neutral'}
                />
                <SuperAdminKpiCard
                  icon={CheckCircle2}
                  label="Compliance Action Required"
                  value={summary.complianceIssuesCount}
                  sub="Platform lock or team seat cleanup pending"
                  tone={summary.complianceIssuesCount > 0 ? 'amber' : 'green'}
                />
              </div>

              <SuperAdminCard className="overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
                  <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    At-Risk, Cancelled, Expired & Non-Compliant Organizations
                  </h2>
                </div>
                {churnList.length === 0 ? (
                  <SuperAdminEmptyBlock
                    title="No churned or non-compliant organizations"
                    description="All active organizations are currently compliant with zero pending billing failures."
                    icon={CheckCircle2}
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                      <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                        <tr>
                          {[
                            'Organization',
                            'Plan / Status',
                            'Compliance State',
                            'Failures',
                            'Reason / Details',
                            'Action',
                          ].map((h, i) => (
                            <th
                              key={h}
                              className={`px-5 py-3 text-[11px] font-semibold text-[#86868B] uppercase tracking-wider ${
                                i === 5 ? 'text-right' : 'text-left'
                              }`}
                            >
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                        {churnList.map((c) => (
                          <tr
                            key={c.id}
                            className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                          >
                            <td className="px-5 py-3.5 whitespace-nowrap">
                              <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                                {c.name}
                              </p>
                              <p className="text-[11px] text-[#86868B]">
                                {c.ownerEmail || `Handle: ${c.slug}`}
                              </p>
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                              <div className="flex items-center gap-1.5">
                                <SuperAdminBadge>{formatEnumLabel(c.plan)}</SuperAdminBadge>
                                <SuperAdminBadge tone={statusTone(c.status)}>
                                  {formatEnumLabel(c.status)}
                                </SuperAdminBadge>
                              </div>
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                              <SuperAdminBadge tone={statusTone(c.complianceState)}>
                                {formatEnumLabel(c.complianceState)}
                              </SuperAdminBadge>
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-xs font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                              {c.failureCount}
                            </td>
                            <td className="px-5 py-3.5 text-xs text-[#86868B] max-w-xs truncate">
                              {formatGatewayReason(c.cancelReason || c.lastFailureReason)}
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-right text-xs">
                              <Link
                                href={`/superadmin/organizations/${c.id}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] bg-white dark:bg-[#2C2C2E] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]"
                              >
                                <ExternalLink className="w-3 h-3" /> Inspect
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </SuperAdminCard>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function SubscriptionsPage() {
  return (
    <Suspense fallback={<SuperAdminLoadingBlock label="Loading subscriptions..." />}>
      <SubscriptionsContent />
    </Suspense>
  );
}
