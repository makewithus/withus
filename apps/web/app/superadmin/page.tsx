'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { superAdminApi } from '../../lib/api/superadmin';
import { SupportCard } from '../../components/common/SupportCard';
import {
  SuperAdminPageHeader,
  SuperAdminCard,
  SuperAdminKpiCard,
  SuperAdminRefreshButton,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  formatInr,
  getErrorMessage,
} from '../../components/super-admin/SuperAdminUi';
import {
  Users,
  Building2,
  Database,
  KeyRound,
  Server,
  Wifi,
  WifiOff,
  CreditCard,
  AlertCircle,
  Calendar,
  IndianRupee,
  CheckSquare,
  ShieldAlert,
} from 'lucide-react';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';

interface Overview {
  users: { total: number; active: number; newInPeriod: number; inactive: number };
  organizations: { total: number; active: number; newInPeriod: number; inactive: number };
  vaults: { total: number; memberIsolated: number; orgShared: number };
  secrets: { total: number };
  sessions: {
    active: number;
    pending: number;
    revoked: number;
    revokeFailed: number;
    expired: number;
    total: number;
  };
  approvals: {
    pending: number;
    approvedInPeriod: number;
    rejectedInPeriod: number;
  };
  connections: { total: number; failed: number; disconnected: number; healthy: number };
  audit: { eventsLast7Days: number };
  topPlatforms: { provider: string; activeSessions: number }[];
  billing: {
    plans: {
      freeOrgs: number;
      proOrgs: number;
      businessOrgs: number;
      paidOrgs: number;
      pendingOrgs: number;
      pastDueOrgs: number;
      cancelledOrgs: number;
      expiredOrgs: number;
    };
    revenue: {
      currency: string;
      activeMrr: number;
      activeArr: number;
      collectedAllTime: number;
      collectedInPeriod: number;
      refundedInPeriod: number;
      payingOrgsCount: number;
      avgRevenuePerPayingOrg: number | null;
    };
    lifecycle: {
      activationsInPeriod: number;
      renewalsInPeriod: number;
      cancellationsInPeriod: number;
      expirationsInPeriod: number;
      failedPaymentsInPeriod: number;
      compliancePendingCount: number;
    };
  };
}

type TimeRange = 'today' | '7d' | '30d' | '3m' | '6m' | '1y' | 'custom';

const TIME_RANGES: { label: string; value: TimeRange; days: number | null }[] = [
  { label: 'Today', value: 'today', days: 1 },
  { label: '7D', value: '7d', days: 7 },
  { label: '30D', value: '30d', days: 30 },
  { label: '3M', value: '3m', days: 90 },
  { label: '6M', value: '6m', days: 180 },
  { label: '1Y', value: '1y', days: 365 },
  { label: 'Custom', value: 'custom', days: null },
];

interface GrowthSeries {
  labels: string[];
  orgs: number[];
  users: number[];
  sessions: number[];
  auditEvents: number[];
  revenue: number[];
  activations: number[];
}

interface TooltipPayloadItem {
  name?: string;
  value?: number | string;
  color?: string;
  dataKey?: string;
}

function CustomTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] rounded-xl p-3 shadow-lg text-xs space-y-1">
      <p className="font-semibold text-[#86868B] text-[10px]">{label}</p>
      {payload.map((p, idx) => (
        <p key={`${p.name}-${idx}`} style={{ color: p.color }} className="font-semibold">
          {p.name}:{' '}
          {p.dataKey === 'Revenue'
            ? `₹${Number(p.value).toLocaleString('en-IN')}`
            : p.value}
        </p>
      ))}
    </div>
  );
}

export default function SuperAdminOverview() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [growthData, setGrowthData] = useState<GrowthSeries | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [timeRange, setTimeRange] = useState<TimeRange>('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  const isCustomInvalid =
    timeRange === 'custom' &&
    Boolean(customFrom && customTo && customFrom > customTo);

  const getDateRange = useCallback(
    (range: TimeRange) => {
      if (range === 'custom') {
        const from = customFrom
          ? new Date(`${customFrom}T00:00:00.000Z`)
          : new Date(Date.now() - 30 * 86400000);
        const to = customTo
          ? new Date(`${customTo}T23:59:59.999Z`)
          : new Date();
        const days = Math.max(
          1,
          Math.ceil((to.getTime() - from.getTime()) / 86400000),
        );
        return { from: from.toISOString(), to: to.toISOString(), days };
      }
      const now = new Date();
      const days = TIME_RANGES.find((r) => r.value === range)?.days || 30;
      const from = new Date(now.getTime() - days * 86400000);
      return { from: from.toISOString(), to: now.toISOString(), days };
    },
    [customFrom, customTo],
  );

  const fetchData = useCallback(
    async (range: TimeRange) => {
      if (range === 'custom' && (!customFrom || !customTo)) return;
      if (range === 'custom' && customFrom > customTo) return;
      try {
        setLoading(true);
        setError(null);
        const { from, to, days } = getDateRange(range);
        const [overviewRes, growthRes] = await Promise.all([
          superAdminApi.getOverview({ from, to }),
          superAdminApi.getGrowthData(
            range === 'custom' ? { from, to, days } : { days },
          ),
        ]);
        setOverview(overviewRes.data);
        setGrowthData(growthRes.data);
      } catch (e: unknown) {
        setError(getErrorMessage(e, 'Failed to load platform overview.'));
      } finally {
        setLoading(false);
      }
    },
    [getDateRange, customFrom, customTo],
  );

  useEffect(() => {
    if (timeRange !== 'custom') fetchData(timeRange);
  }, [fetchData, timeRange]);

  useEffect(() => {
    if (
      timeRange === 'custom' &&
      customFrom &&
      customTo &&
      customFrom <= customTo
    ) {
      fetchData('custom');
    }
  }, [customFrom, customTo, timeRange, fetchData]);

  const chartData = growthData?.labels
    ? growthData.labels.map((date: string, i: number) => ({
        date: date.slice(5),
        Orgs: growthData.orgs?.[i] ?? 0,
        Users: growthData.users?.[i] ?? 0,
        Sessions: growthData.sessions?.[i] ?? 0,
        Events: growthData.auditEvents?.[i] ?? 0,
        Revenue: growthData.revenue?.[i] ?? 0,
        Activations: growthData.activations?.[i] ?? 0,
      }))
    : [];

  const platformChartData =
    overview?.topPlatforms?.map((p) => ({
      name: p.provider,
      Sessions: p.activeSessions,
    })) ?? [];

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="WITHUS PLATFORM TELEMETRY"
        title="Platform Dashboard"
        description="Live operational, billing, and security metrics derived directly from WITHUS production state."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] rounded-lg p-1 shadow-sm">
              {TIME_RANGES.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => setTimeRange(r.value)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                    timeRange === r.value
                      ? 'bg-[#0071E3] text-white shadow-sm'
                      : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <SuperAdminRefreshButton
              loading={loading}
              onClick={() => fetchData(timeRange)}
            />
          </div>
        }
      />

      {/* Custom Date Range */}
      {timeRange === 'custom' && (
        <SuperAdminCard className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
            <Calendar className="w-4 h-4 text-[#0071E3]" />
            <span>Custom Date Range (UTC)</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-[#86868B]">
              <span>From</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="h-8 px-2.5 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-[#86868B]">
              <span>To</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                max={new Date().toISOString().split('T')[0]}
                className="h-8 px-2.5 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
              />
            </label>
            {isCustomInvalid && (
              <span className="text-[11px] font-medium text-[#FF3B30]">
                From date must be before To date
              </span>
            )}
          </div>
        </SuperAdminCard>
      )}

      {error && (
        <SuperAdminErrorBanner
          message={error}
          onRetry={() => fetchData(timeRange)}
        />
      )}

      {loading && !overview ? (
        <SuperAdminLoadingBlock label="Loading live platform metrics..." />
      ) : !overview ? null : (
        <>
          {/* Row 1: 12 Real KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <SuperAdminKpiCard
              icon={Building2}
              label="Total Organizations"
              value={overview.organizations.total}
              sub={`${overview.organizations.active} active · ${overview.organizations.inactive} inactive`}
              tone="blue"
            />
            <SuperAdminKpiCard
              icon={Building2}
              label="New Organizations"
              value={overview.organizations.newInPeriod}
              sub="Registered in selected period"
              tone="green"
            />
            <SuperAdminKpiCard
              icon={Users}
              label="Total Users"
              value={overview.users.total}
              sub={`${overview.users.active} active · ${overview.users.inactive} inactive`}
              tone="purple"
            />
            <SuperAdminKpiCard
              icon={Users}
              label="New Users"
              value={overview.users.newInPeriod}
              sub="Registered in selected period"
              tone="blue"
            />

            <SuperAdminKpiCard
              icon={CreditCard}
              label="Free Tier Organizations"
              value={overview.billing.plans.freeOrgs}
              sub={`${overview.billing.plans.pendingOrgs} pending checkout · ${overview.billing.plans.expiredOrgs} expired`}
              tone="neutral"
            />
            <SuperAdminKpiCard
              icon={CreditCard}
              label="Paid Tier Organizations"
              value={overview.billing.plans.paidOrgs}
              sub={`Pro: ${overview.billing.plans.proOrgs} · Business: ${overview.billing.plans.businessOrgs}`}
              tone="green"
            />
            <SuperAdminKpiCard
              icon={IndianRupee}
              label="Active MRR"
              value={formatInr(overview.billing.revenue.activeMrr)}
              sub={`ARR: ${formatInr(overview.billing.revenue.activeArr)} · ${overview.billing.revenue.payingOrgsCount} paying orgs`}
              tone="blue"
            />
            <SuperAdminKpiCard
              icon={IndianRupee}
              label="Collected Revenue (Period)"
              value={formatInr(overview.billing.revenue.collectedInPeriod)}
              sub={`All-time net: ${formatInr(overview.billing.revenue.collectedAllTime)}`}
              tone="green"
            />

            <SuperAdminKpiCard
              icon={Wifi}
              label="Native Integrations"
              value={overview.connections.total}
              sub={`${overview.connections.healthy} active · ${overview.connections.failed} error`}
              tone="blue"
            />
            <SuperAdminKpiCard
              icon={WifiOff}
              label="Billing / Integration Alerts"
              value={
                overview.connections.failed +
                overview.billing.lifecycle.failedPaymentsInPeriod +
                overview.billing.plans.pastDueOrgs
              }
              sub={`${overview.billing.plans.pastDueOrgs} past-due · ${overview.billing.lifecycle.failedPaymentsInPeriod} failed txns`}
              tone={
                overview.connections.failed +
                  overview.billing.plans.pastDueOrgs >
                0
                  ? 'red'
                  : 'neutral'
              }
            />
            <SuperAdminKpiCard
              icon={CheckSquare}
              label="Pending Access Approvals"
              value={overview.approvals.pending}
              sub={`Period: ${overview.approvals.approvedInPeriod} approved · ${overview.approvals.rejectedInPeriod} rejected`}
              tone={overview.approvals.pending > 0 ? 'amber' : 'neutral'}
            />
            <SuperAdminKpiCard
              icon={AlertCircle}
              label="Compliance Action Pending"
              value={overview.billing.lifecycle.compliancePendingCount}
              sub="Orgs awaiting Free-tier platform pick or cleanup"
              tone={
                overview.billing.lifecycle.compliancePendingCount > 0
                  ? 'amber'
                  : 'neutral'
              }
            />
          </div>

          {/* Row 2: Sessions + Vaults & Top Platforms */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SuperAdminCard className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Delegated Session Lifecycle
                  </h2>
                  <p className="text-[11px] text-[#86868B] mt-0.5">
                    {overview.sessions.total.toLocaleString()} total delegated sessions recorded
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {[
                  {
                    label: 'Active',
                    value: overview.sessions.active,
                    dot: 'bg-[#34C759]',
                    text: 'text-[#248A3D] dark:text-[#30D158]',
                  },
                  {
                    label: 'Pending',
                    value: overview.sessions.pending,
                    dot: 'bg-[#FF9500]',
                    text: 'text-[#C93400] dark:text-[#FF9F0A]',
                  },
                  {
                    label: 'Revoked',
                    value: overview.sessions.revoked,
                    dot: 'bg-[#FF3B30]',
                    text: 'text-[#D70015] dark:text-[#FF453A]',
                  },
                  {
                    label: 'Revoke Failed',
                    value: overview.sessions.revokeFailed,
                    dot: 'bg-[#FF9500]',
                    text: 'text-[#FF3B30]',
                  },
                  {
                    label: 'Expired',
                    value: overview.sessions.expired,
                    dot: 'bg-[#86868B]',
                    text: 'text-[#86868B]',
                  },
                ].map((s) => (
                  <div
                    key={s.label}
                    className="p-3 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/70 border border-[#E5E5EA] dark:border-[#38383A] space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wider ${s.text}`}
                      >
                        {s.label}
                      </span>
                      <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />
                    </div>
                    <div className="text-xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                      {s.value}
                    </div>
                  </div>
                ))}
              </div>
            </SuperAdminCard>

            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <SuperAdminCard className="p-4 space-y-1">
                  <div className="flex items-center gap-1.5 text-[#86868B]">
                    <Database className="w-3.5 h-3.5" />
                    <span className="text-[11px] font-medium">Vaults</span>
                  </div>
                  <div className="text-2xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                    {overview.vaults.total}
                  </div>
                  <p className="text-[10px] text-[#86868B]">
                    {overview.vaults.memberIsolated} member-isolated
                  </p>
                </SuperAdminCard>
                <SuperAdminCard className="p-4 space-y-1">
                  <div className="flex items-center gap-1.5 text-[#86868B]">
                    <KeyRound className="w-3.5 h-3.5" />
                    <span className="text-[11px] font-medium">Secrets</span>
                  </div>
                  <div className="text-2xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                    {overview.secrets.total}
                  </div>
                  <p className="text-[10px] text-[#86868B]">Encrypted credentials</p>
                </SuperAdminCard>
                <SuperAdminCard className="p-4 space-y-1">
                  <div className="flex items-center gap-1.5 text-[#86868B]">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span className="text-[11px] font-medium">Audit (7d)</span>
                  </div>
                  <div className="text-2xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                    {overview.audit.eventsLast7Days}
                  </div>
                  <p className="text-[10px] text-[#86868B]">Logged org events</p>
                </SuperAdminCard>
              </div>

              <SuperAdminCard className="p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Server className="w-3.5 h-3.5 text-[#0071E3]" />
                  <span className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Top Platforms by Active Sessions
                  </span>
                </div>
                {!overview.topPlatforms.length ? (
                  <p className="text-xs text-[#86868B] py-1">
                    No active platform sessions right now.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {overview.topPlatforms.map((p) => (
                      <div
                        key={p.provider}
                        className="flex items-center justify-between text-xs"
                      >
                        <span className="font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {p.provider}
                        </span>
                        <span className="font-semibold text-[#86868B] font-number">
                          {p.activeSessions} session
                          {p.activeSessions !== 1 ? 's' : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </SuperAdminCard>
            </div>
          </div>

          {/* Row 3: Real Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SuperAdminCard className="p-5 space-y-3">
              <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                Organization Growth
              </p>
              {loading || !chartData.length ? (
                <div className="h-44 animate-pulse bg-[#F5F5F7] dark:bg-[#2C2C2E] rounded-lg" />
              ) : (
                <ResponsiveContainer width="100%" height={180}>
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.15)" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} tickLine={false} />
                    <YAxis tick={{ fontSize: 10 }} tickLine={false} width={28} />
                    <Tooltip content={<CustomTooltip />} />
                    <Line
                      type="monotone"
                      dataKey="Orgs"
                      stroke="#0071E3"
                      strokeWidth={2}
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </SuperAdminCard>

            <SuperAdminCard className="p-5 space-y-3">
              <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                User Growth
              </p>
              {loading || !chartData.length ? (
                <div className="h-44 animate-pulse bg-[#F5F5F7] dark:bg-[#2C2C2E] rounded-lg" />
              ) : (
                <ResponsiveContainer width="100%" height={180}>
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.15)" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} tickLine={false} />
                    <YAxis tick={{ fontSize: 10 }} tickLine={false} width={28} />
                    <Tooltip content={<CustomTooltip />} />
                    <Line
                      type="monotone"
                      dataKey="Users"
                      stroke="#AF52DE"
                      strokeWidth={2}
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </SuperAdminCard>

            <SuperAdminCard className="p-5 space-y-3">
              <div>
                <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Collected Revenue (INR)
                </p>
                <p className="text-[11px] text-[#86868B]">
                  Net confirmed HDFC payments per day
                </p>
              </div>
              {loading || !chartData.length ? (
                <div className="h-44 animate-pulse bg-[#F5F5F7] dark:bg-[#2C2C2E] rounded-lg" />
              ) : (
                <ResponsiveContainer width="100%" height={180}>
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.15)" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} tickLine={false} />
                    <YAxis tick={{ fontSize: 10 }} tickLine={false} width={40} />
                    <Tooltip content={<CustomTooltip />} />
                    <Bar dataKey="Revenue" fill="#34C759" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </SuperAdminCard>

            <SuperAdminCard className="p-5 space-y-3">
              <div>
                <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Paid Plan Activations
                </p>
                <p className="text-[11px] text-[#86868B]">
                  Confirmed Free → Pro / Business activations
                </p>
              </div>
              {loading || !chartData.length ? (
                <div className="h-44 animate-pulse bg-[#F5F5F7] dark:bg-[#2C2C2E] rounded-lg" />
              ) : (
                <ResponsiveContainer width="100%" height={180}>
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.15)" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} tickLine={false} />
                    <YAxis tick={{ fontSize: 10 }} tickLine={false} width={28} />
                    <Tooltip content={<CustomTooltip />} />
                    <Bar dataKey="Activations" fill="#0071E3" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </SuperAdminCard>

            <SuperAdminCard className="p-5 space-y-3">
              <div>
                <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Platform Usage
                </p>
                <p className="text-[11px] text-[#86868B]">
                  Active delegated sessions resolved across all 12 platforms
                </p>
              </div>
              {platformChartData.length === 0 ? (
                <div className="h-44 flex items-center justify-center text-xs text-[#86868B]">
                  No active sessions on any platform.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={180}>
                  <BarChart data={platformChartData} layout="vertical">
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="rgba(128,128,128,0.15)"
                      horizontal={false}
                    />
                    <XAxis type="number" tick={{ fontSize: 10 }} tickLine={false} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      tick={{ fontSize: 10 }}
                      tickLine={false}
                      width={76}
                    />
                    <Tooltip content={<CustomTooltip />} />
                    <Bar dataKey="Sessions" fill="#0071E3" radius={[0, 3, 3, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </SuperAdminCard>

            <SuperAdminCard className="p-5 space-y-3">
              <div>
                <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Security & Audit Activity
                </p>
                <p className="text-[11px] text-[#86868B]">
                  Organization audit events recorded per day
                </p>
              </div>
              {loading || !chartData.length ? (
                <div className="h-44 animate-pulse bg-[#F5F5F7] dark:bg-[#2C2C2E] rounded-lg" />
              ) : (
                <ResponsiveContainer width="100%" height={180}>
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.15)" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} tickLine={false} />
                    <YAxis tick={{ fontSize: 10 }} tickLine={false} width={28} />
                    <Tooltip content={<CustomTooltip />} />
                    <Bar dataKey="Events" fill="#5E5CE6" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </SuperAdminCard>
          </div>

          <SupportCard />
        </>
      )}
    </div>
  );
}
