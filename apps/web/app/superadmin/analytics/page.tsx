'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { superAdminApi } from '../../../lib/api/superadmin';
import { formatDate } from '../../../lib/formatters';
import {
  SuperAdminPageHeader,
  SuperAdminCard,
  SuperAdminKpiCard,
  SuperAdminBadge,
  SuperAdminRefreshButton,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  formatGatewayReason,
  formatEnumLabel,
  getErrorMessage,
} from '../../../components/super-admin/SuperAdminUi';
import {
  BarChart3,
  TrendingUp,
  Users,
  Zap,
  Clock,
  Repeat,
  Target,
  AlertCircle,
  TrendingDown,
} from 'lucide-react';

type TabKey = 'all' | 'activation' | 'retention' | 'conversion';

const TABS: { key: TabKey; label: string; href: string }[] = [
  { key: 'all', label: 'All Metrics', href: '/superadmin/analytics' },
  {
    key: 'activation',
    label: 'Activation',
    href: '/superadmin/analytics?tab=activation',
  },
  {
    key: 'retention',
    label: 'Retention',
    href: '/superadmin/analytics?tab=retention',
  },
  {
    key: 'conversion',
    label: 'Conversion & Churn',
    href: '/superadmin/analytics?tab=conversion',
  },
];

interface RetentionCohort {
  eligibleUsers: number;
  retainedUsers: number;
  rate: number | null;
}

interface AnalyticsResponse {
  acquisition?: { newOrgs: number; newUsers: number };
  activation?: {
    totalOrgs: number;
    orgsWithSession: number;
    orgsWithVault: number;
    activationRate: number;
    medianHoursToFirstVault: number | null;
    medianHoursToFirstSession: number | null;
  };
  engagement?: {
    activeUsersLast7d: number;
    activeUsersLast30d: number;
    auditEventsInPeriod: number;
    credentialEvents: number;
    approvalEvents: number;
    sessionEvents: number;
  };
  retention?: {
    d7: RetentionCohort;
    d30: RetentionCohort;
    d90: RetentionCohort;
    note: string;
  };
  conversion?: {
    totalOrgs: number;
    freeOrgs: number;
    activePaidOrgs: number;
    everPaidOrgs: number;
    proOrgs: number;
    businessOrgs: number;
    conversionRate: number;
  };
  churn?: {
    cancelledOrgs: number;
    expiredOrgs: number;
    pastDueOrgs: number;
    paidChurnRate: number | null;
    recentReasons: {
      orgId: string;
      orgName?: string;
      status: string;
      reason: string;
      at: string;
    }[];
  };
}

function AnalyticsContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const rawTab = searchParams?.get('tab');
  const activeTab: TabKey =
    rawTab === 'activation' || rawTab === 'retention' || rawTab === 'conversion'
      ? rawTab
      : 'all';

  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState(30);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getProductAnalytics(days);
      setData(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load product analytics.'));
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const showAll = activeTab === 'all';
  const showActivation = showAll || activeTab === 'activation';
  const showRetention = showAll || activeTab === 'retention';
  const showConversion = showAll || activeTab === 'conversion';

  const formatMedian = (val: number | null | undefined) => {
    if (val === null || val === undefined) return '—';
    return val < 1 ? `${Math.round(val * 60)}m` : `${val}h`;
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="PRODUCT & COHORT TELEMETRY"
        title="Product Analytics"
        description="Acquisition, activation speed, portal audit retention, conversion, and churn — strictly from database records."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] rounded-lg shadow-sm">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => router.push(t.href)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    activeTab === t.key
                      ? 'bg-[#0071E3] text-white shadow-sm'
                      : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="h-9 px-3 text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] bg-white dark:bg-[#1C1C1E] border border-[#D2D2D7] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40 shadow-sm"
            >
              <option value={7}>Last 7 Days</option>
              <option value={30}>Last 30 Days</option>
              <option value={90}>Last 90 Days</option>
            </select>
            <SuperAdminRefreshButton loading={loading} onClick={fetchData} />
          </div>
        }
      />

      {error && <SuperAdminErrorBanner message={error} onRetry={fetchData} />}

      {loading && !data ? (
        <SuperAdminLoadingBlock label="Calculating database metrics..." />
      ) : !data ? null : (
        <div className="space-y-6">
          {/* Acquisition & Engagement (on Overview) */}
          {showAll && (
            <>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#86868B] mb-3">
                  Acquisition & Engagement ({days}d Window)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <SuperAdminKpiCard
                    icon={TrendingUp}
                    label="New Organizations"
                    value={data.acquisition?.newOrgs ?? 0}
                    sub={`Created in last ${days} days`}
                    tone="green"
                  />
                  <SuperAdminKpiCard
                    icon={Users}
                    label="New Users"
                    value={data.acquisition?.newUsers ?? 0}
                    sub={`Registered in last ${days} days`}
                    tone="blue"
                  />
                  <SuperAdminKpiCard
                    icon={Users}
                    label="Active Users (7d / 30d)"
                    value={`${data.engagement?.activeUsersLast7d ?? 0} / ${data.engagement?.activeUsersLast30d ?? 0}`}
                    sub="Unique users with recorded activity"
                    tone="purple"
                  />
                  <SuperAdminKpiCard
                    icon={BarChart3}
                    label="Portal Events (Period)"
                    value={data.engagement?.auditEventsInPeriod ?? 0}
                    sub={`${data.engagement?.credentialEvents ?? 0} secret · ${data.engagement?.sessionEvents ?? 0} session · ${data.engagement?.approvalEvents ?? 0} approval`}
                    tone="neutral"
                  />
                </div>
              </div>
            </>
          )}

          {/* Activation */}
          {showActivation && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#86868B] mb-3">
                Activation & Time to Value
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <SuperAdminKpiCard
                  icon={Zap}
                  label="Orgs with Vault"
                  value={data.activation?.orgsWithVault ?? 0}
                  sub={`Out of ${data.activation?.totalOrgs ?? 0} active organizations`}
                  tone="blue"
                />
                <SuperAdminKpiCard
                  icon={Zap}
                  label="Orgs with First Session"
                  value={data.activation?.orgsWithSession ?? 0}
                  sub={`${data.activation?.activationRate ?? 0}% organization activation rate`}
                  tone="green"
                />
                <SuperAdminKpiCard
                  icon={Clock}
                  label="Median Time to First Vault"
                  value={formatMedian(data.activation?.medianHoursToFirstVault)}
                  sub="Org creation → first Vault created"
                  tone="purple"
                />
                <SuperAdminKpiCard
                  icon={Clock}
                  label="Median Time to First Session"
                  value={formatMedian(data.activation?.medianHoursToFirstSession)}
                  sub="Org creation → first delegated session"
                  tone="amber"
                />
              </div>
            </div>
          )}

          {/* Retention */}
          {showRetention && (
            <div className="space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#86868B]">
                  Audit-Activity User Retention Cohorts
                </p>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[#86868B]">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {data.retention?.note}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[
                  { label: '7-Day Retention', cohort: data.retention?.d7 },
                  { label: '30-Day Retention', cohort: data.retention?.d30 },
                  { label: '90-Day Retention', cohort: data.retention?.d90 },
                ].map(({ label, cohort }) => (
                  <SuperAdminKpiCard
                    key={label}
                    icon={Repeat}
                    label={label}
                    value={
                      cohort?.rate !== null && cohort?.rate !== undefined
                        ? `${cohort.rate}%`
                        : 'Insufficient age'
                    }
                    sub={
                      cohort && cohort.eligibleUsers > 0
                        ? `${cohort.retainedUsers} of ${cohort.eligibleUsers} eligible users active after horizon`
                        : 'No registered users old enough yet'
                    }
                    tone={cohort?.rate !== null && cohort?.rate !== undefined ? 'blue' : 'neutral'}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Conversion & Churn */}
          {showConversion && (
            <div className="space-y-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#86868B]">
                Conversion & Subscription Churn
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <SuperAdminKpiCard
                  icon={Target}
                  label="Ever-Paid Conversion Rate"
                  value={`${data.conversion?.conversionRate ?? 0}%`}
                  sub={`${data.conversion?.everPaidOrgs ?? 0} of ${data.conversion?.totalOrgs ?? 0} orgs charged`}
                  tone="green"
                />
                <SuperAdminKpiCard
                  icon={Users}
                  label="Plan Mix"
                  value={`${data.conversion?.activePaidOrgs ?? 0} Paid`}
                  sub={`Free: ${data.conversion?.freeOrgs ?? 0} · Pro: ${data.conversion?.proOrgs ?? 0} · Biz: ${data.conversion?.businessOrgs ?? 0}`}
                  tone="blue"
                />
                <SuperAdminKpiCard
                  icon={TrendingDown}
                  label="Paid Churn Rate"
                  value={
                    data.churn?.paidChurnRate !== null &&
                    data.churn?.paidChurnRate !== undefined
                      ? `${data.churn.paidChurnRate}%`
                      : 'No paid base'
                  }
                  sub={`${data.churn?.cancelledOrgs ?? 0} cancelled · ${data.churn?.expiredOrgs ?? 0} expired`}
                  tone="amber"
                />
                <SuperAdminKpiCard
                  icon={AlertCircle}
                  label="Past-Due Grace"
                  value={data.churn?.pastDueOrgs ?? 0}
                  sub="Subscriptions currently retrying renewal"
                  tone={(data.churn?.pastDueOrgs ?? 0) > 0 ? 'red' : 'neutral'}
                />
              </div>

              {(data.churn?.recentReasons?.length ?? 0) > 0 && (
                <SuperAdminCard className="overflow-hidden">
                  <div className="px-5 py-3 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
                    <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                      Recorded Cancellation & Payment Failure Reasons
                    </h2>
                  </div>
                  <div className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                    {(data.churn?.recentReasons || []).map((r, idx) => (
                      <div
                        key={`${r.orgId}-${idx}`}
                        className="px-5 py-3 flex items-center justify-between gap-4 text-xs"
                      >
                        <div className="min-w-0 flex items-center gap-2.5 flex-wrap">
                          <SuperAdminBadge
                            tone={r.status === 'PAST_DUE' ? 'red' : 'amber'}
                          >
                            {formatEnumLabel(r.status)}
                          </SuperAdminBadge>
                          <Link
                            href={`/superadmin/organizations/${r.orgId}`}
                            className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] hover:text-[#0071E3] transition-colors whitespace-nowrap"
                          >
                            {r.orgName || 'Organization'}
                          </Link>
                          <span className="text-[#6E6E73] dark:text-[#AEAEB2] truncate">
                            {formatGatewayReason(r.reason)}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#86868B] font-number flex-shrink-0">
                          {formatDate(r.at)}
                        </span>
                      </div>
                    ))}
                  </div>
                </SuperAdminCard>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<SuperAdminLoadingBlock label="Loading analytics..." />}>
      <AnalyticsContent />
    </Suspense>
  );
}
