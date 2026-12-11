'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { superAdminApi } from '../../lib/api/superadmin';
import { SupportCard } from '../../components/common/SupportCard';
import {
  SuperAdminPageHeader,
  SuperAdminCard,
  SuperAdminKpiCard,
  SuperAdminChartCard,
  SuperAdminRefreshButton,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  formatInr,
  formatPlatformLabel,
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

function formatAxisDate(isoDate: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    const parsed = new Date(`${isoDate}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        timeZone: 'UTC',
      });
    }
  }
  return isoDate.slice(5);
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
        date: formatAxisDate(date),
        fullDate: date,
        Orgs: growthData.orgs?.[i] ?? 0,
        Users: growthData.users?.[i] ?? 0,
        Sessions: growthData.sessions?.[i] ?? 0,
        Events: growthData.auditEvents?.[i] ?? 0,
        Revenue: growthData.revenue?.[i] ?? 0,
        Activations: growthData.activations?.[i] ?? 0,
      }))
    : [];

  const maxPlatformSessions = Math.max(
    1,
    ...(overview?.topPlatforms?.map((p) => p.activeSessions) || [1]),
  );
  const totalSessions = Math.max(0, overview?.sessions.total ?? 0);
  const activeAlertsCount =
    (overview?.connections.failed ?? 0) + (overview?.billing.plans.pastDueOrgs ?? 0);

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
              sub={`Excludes ${overview.billing.plans.pendingOrgs} pending checkout · ${overview.billing.plans.expiredOrgs} expired`}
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
              label="Open Billing & Integration Alerts"
              value={activeAlertsCount}
              sub={`${overview.billing.plans.pastDueOrgs} past-due orgs · ${overview.billing.lifecycle.failedPaymentsInPeriod} failed txns (period)`}
              tone={activeAlertsCount > 0 ? 'red' : 'neutral'}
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
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <SuperAdminCard className="lg:col-span-6 p-5 h-full flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                      Delegated Session Lifecycle
                    </h2>
                    <p className="text-xs text-[#86868B] mt-0.5">
                      {totalSessions.toLocaleString()} total delegated sessions recorded
                    </p>
                  </div>
                  <div className="w-8 h-8 rounded-lg bg-[#0071E3]/10 text-[#0071E3] flex items-center justify-center flex-shrink-0">
                    <Server className="w-4 h-4" />
                  </div>
                </div>

                {totalSessions > 0 && (
                  <div className="w-full h-2.5 rounded-full overflow-hidden flex bg-[#F5F5F7] dark:bg-[#2C2C2E]">
                    {[
                      {
                        label: 'Active',
                        count: overview.sessions.active,
                        color: 'bg-[#34C759]',
                      },
                      {
                        label: 'Pending',
                        count: overview.sessions.pending,
                        color: 'bg-[#FF9500]',
                      },
                      {
                        label: 'Revoked',
                        count: overview.sessions.revoked,
                        color: 'bg-[#FF3B30]',
                      },
                      {
                        label: 'Revoke Failed',
                        count: overview.sessions.revokeFailed,
                        color: 'bg-[#AF52DE]',
                      },
                      {
                        label: 'Expired',
                        count: overview.sessions.expired,
                        color: 'bg-[#8E8E93]',
                      },
                    ]
                      .filter((s) => s.count > 0)
                      .map((s) => (
                        <div
                          key={s.label}
                          title={`${s.label}: ${s.count}`}
                          className={`${s.color} h-full transition-all`}
                          style={{ width: `${(s.count / totalSessions) * 100}%` }}
                        />
                      ))}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  {[
                    {
                      label: 'Active',
                      value: overview.sessions.active,
                      dot: 'bg-[#34C759]',
                      text: 'text-[#248A3D] dark:text-[#30D158]',
                      hint: 'Live access',
                    },
                    {
                      label: 'Pending',
                      value: overview.sessions.pending,
                      dot: 'bg-[#FF9500]',
                      text: 'text-[#C93400] dark:text-[#FF9F0A]',
                      hint: 'Awaiting grant',
                    },
                    {
                      label: 'Revoked',
                      value: overview.sessions.revoked,
                      dot: 'bg-[#FF3B30]',
                      text: 'text-[#D70015] dark:text-[#FF453A]',
                      hint: 'Ended early',
                    },
                    {
                      label: 'Failed',
                      value: overview.sessions.revokeFailed,
                      dot: 'bg-[#AF52DE]',
                      text: 'text-[#8944AB] dark:text-[#BF5AF2]',
                      hint: 'Revoke failed',
                    },
                    {
                      label: 'Expired',
                      value: overview.sessions.expired,
                      dot: 'bg-[#8E8E93]',
                      text: 'text-[#6E6E73] dark:text-[#AEAEB2]',
                      hint: 'Time elapsed',
                    },
                  ].map((s) => (
                    <div
                      key={s.label}
                      className="p-3 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/70 border border-[#E5E5EA] dark:border-[#38383A] flex flex-col justify-between min-h-[84px]"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`text-[11px] font-semibold whitespace-nowrap ${s.text}`}
                        >
                          {s.label}
                        </span>
                        <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${s.dot}`} />
                      </div>
                      <div className="mt-2">
                        <div className="text-xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number leading-none">
                          {s.value.toLocaleString()}
                        </div>
                        <p className="text-[10px] text-[#86868B] mt-1 whitespace-nowrap">
                          {s.hint}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-[#E5E5EA] dark:border-[#2C2C2E] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#86868B]">
                <span>
                  Active share:{' '}
                  <strong className="text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                    {totalSessions > 0
                      ? `${Math.round((overview.sessions.active / totalSessions) * 100)}%`
                      : '0%'}
                  </strong>
                </span>
                <span>
                  Period billing changes:{' '}
                  <strong className="text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                    {overview.billing.lifecycle.activationsInPeriod} activated ·{' '}
                    {overview.billing.lifecycle.cancellationsInPeriod} cancelled
                  </strong>
                </span>
              </div>
            </SuperAdminCard>

            <div className="lg:col-span-6 flex flex-col gap-4 h-full">
              <div className="grid grid-cols-3 gap-3">
                <SuperAdminCard className="p-4 flex flex-col justify-between">
                  <div className="flex items-center gap-1.5 text-[#86868B]">
                    <Database className="w-3.5 h-3.5 text-[#0071E3] flex-shrink-0" />
                    <span className="text-[11px] font-medium">Vaults</span>
                  </div>
                  <div className="mt-2">
                    <div className="text-xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number leading-tight">
                      {overview.vaults.total.toLocaleString()}
                    </div>
                    <p className="text-[10px] text-[#86868B] mt-0.5">
                      {overview.vaults.orgShared} shared · {overview.vaults.memberIsolated} isolated
                    </p>
                  </div>
                </SuperAdminCard>
                <SuperAdminCard className="p-4 flex flex-col justify-between">
                  <div className="flex items-center gap-1.5 text-[#86868B]">
                    <KeyRound className="w-3.5 h-3.5 text-[#34C759] flex-shrink-0" />
                    <span className="text-[11px] font-medium">Secrets</span>
                  </div>
                  <div className="mt-2">
                    <div className="text-xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number leading-tight">
                      {overview.secrets.total.toLocaleString()}
                    </div>
                    <p className="text-[10px] text-[#86868B] mt-0.5">
                      Encrypted credentials
                    </p>
                  </div>
                </SuperAdminCard>
                <SuperAdminCard className="p-4 flex flex-col justify-between">
                  <div className="flex items-center gap-1.5 text-[#86868B]">
                    <ShieldAlert className="w-3.5 h-3.5 text-[#AF52DE] flex-shrink-0" />
                    <span className="text-[11px] font-medium">Audit (7d)</span>
                  </div>
                  <div className="mt-2">
                    <div className="text-xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number leading-tight">
                      {overview.audit.eventsLast7Days.toLocaleString()}
                    </div>
                    <p className="text-[10px] text-[#86868B] mt-0.5">
                      Logged activity events
                    </p>
                  </div>
                </SuperAdminCard>
              </div>

              <SuperAdminCard className="p-4 flex-1 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Server className="w-3.5 h-3.5 text-[#0071E3]" />
                    <span className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                      Top Platforms by Active Sessions
                    </span>
                  </div>
                  <span className="text-[11px] text-[#86868B] font-number">
                    {overview.topPlatforms.length} active
                  </span>
                </div>
                {!overview.topPlatforms.length ? (
                  <p className="text-xs text-[#86868B] py-4 text-center">
                    No active platform sessions right now.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {overview.topPlatforms.map((p) => {
                      const pct = Math.max(
                        8,
                        Math.round((p.activeSessions / maxPlatformSessions) * 100),
                      );
                      return (
                        <div
                          key={p.provider}
                          className="grid grid-cols-12 items-center gap-3 text-xs"
                        >
                          <span className="col-span-4 font-medium text-[#1D1D1F] dark:text-[#F5F5F7] truncate">
                            {formatPlatformLabel(p.provider)}
                          </span>
                          <div className="col-span-5 h-2 rounded-full bg-[#F5F5F7] dark:bg-[#2C2C2E] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#0071E3] transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="col-span-3 text-right font-semibold text-[#86868B] font-number whitespace-nowrap">
                            {p.activeSessions}{' '}
                            {p.activeSessions === 1 ? 'session' : 'sessions'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </SuperAdminCard>
            </div>
          </div>

          {/* Row 3: Interactive Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SuperAdminChartCard
              title="Organization Growth"
              subtitle="Daily newly created workspaces"
              data={chartData}
              defaultType="area"
              loading={loading}
              series={[{ key: 'Orgs', label: 'Organizations', color: '#0071E3' }]}
            />

            <SuperAdminChartCard
              title="User Growth"
              subtitle="Daily newly registered accounts"
              data={chartData}
              defaultType="area"
              loading={loading}
              series={[{ key: 'Users', label: 'Users', color: '#AF52DE' }]}
            />

            <SuperAdminChartCard
              title="Collected Revenue (INR)"
              subtitle="Net confirmed payment gateway receipts per day"
              data={chartData}
              defaultType="bar"
              loading={loading}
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
              title="Paid Plan Activations"
              subtitle="Confirmed upgrades to Pro or Business plans"
              data={chartData}
              defaultType="bar"
              loading={loading}
              series={[
                { key: 'Activations', label: 'Activations', color: '#0071E3' },
              ]}
            />

            <SuperAdminChartCard
              title="Delegated Sessions Created"
              subtitle="Daily delegated access grants issued across workspaces"
              data={chartData}
              defaultType="area"
              loading={loading}
              series={[{ key: 'Sessions', label: 'Sessions', color: '#FF9500' }]}
            />

            <SuperAdminChartCard
              title="Security & Audit Activity"
              subtitle="Organization audit events recorded per day"
              data={chartData}
              defaultType="bar"
              loading={loading}
              series={[{ key: 'Events', label: 'Audit Events', color: '#5E5CE6' }]}
            />
          </div>

          <SupportCard />
        </>
      )}
    </div>
  );
}
