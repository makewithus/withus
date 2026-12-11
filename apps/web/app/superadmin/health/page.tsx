'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { superAdminApi } from '../../../lib/api/superadmin';
import { formatDateTime } from '../../../lib/formatters';
import {
  SuperAdminPageHeader,
  SuperAdminCard,
  SuperAdminKpiCard,
  SuperAdminBadge,
  SuperAdminRefreshButton,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  SuperAdminEmptyBlock,
  SuperAdminPagination,
  formatAuditAction,
  formatEnumLabel,
  formatPlatformLabel,
  getErrorMessage,
} from '../../../components/super-admin/SuperAdminUi';
import {
  HeartPulse,
  Database,
  Cpu,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  Server,
  Plug2,
  ExternalLink,
} from 'lucide-react';

type TabKey = 'overview' | 'integrations' | 'server' | 'errors';

const TABS: { key: TabKey; label: string; href: string }[] = [
  { key: 'overview', label: 'Overview', href: '/superadmin/health' },
  {
    key: 'integrations',
    label: 'Integrations',
    href: '/superadmin/health?tab=integrations',
  },
  {
    key: 'server',
    label: 'Server & Runtime',
    href: '/superadmin/health?tab=server',
  },
  {
    key: 'errors',
    label: 'Error Events',
    href: '/superadmin/health?tab=errors',
  },
];

function statusTone(status: string): 'green' | 'amber' | 'red' | 'neutral' {
  if (status === 'operational' || status === 'ACTIVE') return 'green';
  if (status === 'degraded') return 'amber';
  if (status === 'down' || status === 'ERROR') return 'red';
  return 'neutral';
}

function StatusIcon({ status }: { status: string }) {
  if (status === 'operational' || status === 'ACTIVE') {
    return <CheckCircle2 className="w-4 h-4 text-[#34C759]" />;
  }
  if (status === 'degraded') {
    return <AlertTriangle className="w-4 h-4 text-[#FF9500]" />;
  }
  if (status === 'down' || status === 'ERROR') {
    return <XCircle className="w-4 h-4 text-[#FF3B30]" />;
  }
  return <Clock className="w-4 h-4 text-[#86868B]" />;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

interface HealthIntegrationRow {
  provider: string;
  status: string;
  count: number;
}

interface HealthResponse {
  api: { status: string; uptimeSeconds: number; nodeVersion: string };
  database: { status: string; latencyMs: number };
  redis: { configured: boolean; status: string; latencyMs: number | null };
  memory: {
    heapUsedMb: number;
    heapTotalMb: number;
    rssMb: number;
    heapThresholdMb: number;
    status: string;
  };
  integrations: HealthIntegrationRow[];
  errors: {
    auditFailuresLastHour: number;
    revokeFailedSessions: number;
    failedPayments24h: number;
    errorConnections: number;
  };
}

interface HealthAuditEventRow {
  id: string;
  action: string;
  resourceType?: string | null;
  createdAt: string;
  actor?: { email?: string } | null;
  organization?: { name?: string } | null;
}

interface HealthErrorsResponse {
  data: HealthAuditEventRow[];
  total: number;
  page: number;
  totalPages: number;
}

function HealthContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const rawTab = searchParams?.get('tab');
  const activeTab: TabKey =
    rawTab === 'integrations' || rawTab === 'server' || rawTab === 'errors'
      ? rawTab
      : 'overview';

  const [data, setData] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);

  const [errorsData, setErrorsData] = useState<HealthErrorsResponse | null>(null);
  const [errorsLoading, setErrorsLoading] = useState(false);
  const [errorsError, setErrorsError] = useState<string | null>(null);
  const [errorsPage, setErrorsPage] = useState(1);

  const fetchHealth = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getSystemHealth();
      setData(res.data);
      setLastRefresh(new Date());
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load system health telemetry.'));
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchErrorEvents = useCallback(async () => {
    try {
      setErrorsLoading(true);
      setErrorsError(null);
      const res = await superAdminApi.getGlobalAudit({
        page: errorsPage,
        limit: 15,
        tab: 'security',
      });
      setErrorsData(res.data);
    } catch (e: unknown) {
      setErrorsError(getErrorMessage(e, 'Failed to load security & error events.'));
    } finally {
      setErrorsLoading(false);
    }
  }, [errorsPage]);

  useEffect(() => {
    fetchHealth();
    const interval = setInterval(fetchHealth, 30_000);
    return () => clearInterval(interval);
  }, [fetchHealth]);

  useEffect(() => {
    if (activeTab === 'errors') {
      fetchErrorEvents();
    }
  }, [activeTab, fetchErrorEvents]);

  const integrations = data?.integrations || [];
  const integrationMap = new Map<string, Record<string, number>>();
  for (const row of integrations) {
    if (!integrationMap.has(row.provider)) integrationMap.set(row.provider, {});
    integrationMap.get(row.provider)![row.status] = row.count;
  }

  const heapPct = data?.memory
    ? Math.min(
        100,
        Math.round((data.memory.heapUsedMb / data.memory.heapThresholdMb) * 100),
      )
    : 0;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="RUNTIME & INFRASTRUCTURE"
        title="System Health"
        description={
          lastRefresh
            ? `Real-time API, PostgreSQL, Redis, and integration probes · Last updated ${lastRefresh.toLocaleTimeString()}`
            : 'Real-time API, PostgreSQL, Redis, and integration probes'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] rounded-lg shadow-sm">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    if (t.key === 'errors') setErrorsPage(1);
                    router.push(t.href);
                  }}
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
            <SuperAdminRefreshButton
              loading={activeTab === 'errors' ? errorsLoading : loading}
              onClick={activeTab === 'errors' ? fetchErrorEvents : fetchHealth}
              label="Refresh Now"
            />
          </div>
        }
      />

      {error && <SuperAdminErrorBanner message={error} onRetry={fetchHealth} />}

      {activeTab === 'errors' ? (
        <div className="space-y-4">
          {data?.errors && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <SuperAdminKpiCard
                icon={AlertTriangle}
                label="Audit Failures (1h)"
                value={data.errors.auditFailuresLastHour}
                sub="Failed integrations, payment reviews & abandoned grants"
                tone={data.errors.auditFailuresLastHour > 0 ? 'red' : 'green'}
              />
              <SuperAdminKpiCard
                icon={XCircle}
                label="Session Revoke Failed"
                value={data.errors.revokeFailedSessions}
                sub="Delegated sessions awaiting retry"
                tone={data.errors.revokeFailedSessions > 0 ? 'red' : 'green'}
              />
              <SuperAdminKpiCard
                icon={AlertTriangle}
                label="Failed Payments (24h)"
                value={data.errors.failedPayments24h}
                sub="Failed payment gateway transactions"
                tone={data.errors.failedPayments24h > 0 ? 'amber' : 'green'}
              />
              <SuperAdminKpiCard
                icon={Plug2}
                label="Connections in Error"
                value={data.errors.errorConnections}
                sub="Native integrations reporting an error"
                tone={data.errors.errorConnections > 0 ? 'red' : 'green'}
              />
            </div>
          )}

          {errorsError && (
            <SuperAdminErrorBanner
              message={errorsError}
              onRetry={fetchErrorEvents}
            />
          )}

          <SuperAdminCard className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center justify-between">
              <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                Security, Access-Denied & Failure Audit Events
              </h2>
              <span className="text-xs text-[#86868B] font-number">
                {errorsData?.total ?? 0} total events
              </span>
            </div>

            {errorsLoading && !errorsData ? (
              <SuperAdminLoadingBlock label="Loading error events..." />
            ) : !errorsData?.data?.length ? (
              <SuperAdminEmptyBlock
                title="No security or error audit events found"
                description="No failed integrations, payment reviews, or access revocations recorded."
                icon={CheckCircle2}
              />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                    <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                      <tr>
                        {[
                          'Action',
                          'Actor',
                          'Organization',
                          'Resource',
                          'Timestamp',
                        ].map((h, i) => (
                          <th
                            key={h}
                            className={`px-5 py-3 text-[11px] font-semibold text-[#86868B] uppercase tracking-wider ${
                              i === 4 ? 'text-right' : 'text-left'
                            }`}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                      {errorsData.data.map((e) => (
                        <tr
                          key={e.id}
                          className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                        >
                          <td className="px-5 py-3.5 whitespace-nowrap text-xs font-semibold text-[#D70015] dark:text-[#FF453A]">
                            {formatAuditAction(e.action)}
                          </td>
                          <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {e.actor?.email || 'System'}
                          </td>
                          <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B]">
                            {e.organization?.name || '—'}
                          </td>
                          <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B]">
                            {e.resourceType ? formatEnumLabel(e.resourceType) : '—'}
                          </td>
                          <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B] text-right font-number">
                            {formatDateTime(e.createdAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <SuperAdminPagination
                  page={errorsData.page}
                  totalPages={errorsData.totalPages}
                  totalItems={errorsData.total}
                  itemLabel="events"
                  onPageChange={setErrorsPage}
                />
              </>
            )}
          </SuperAdminCard>
        </div>
      ) : loading && !data ? (
        <SuperAdminLoadingBlock label="Checking runtime services..." />
      ) : !data ? null : (
        <div className="space-y-6">
          {/* Core Services / Server Runtime */}
          {(activeTab === 'overview' || activeTab === 'server') && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <SuperAdminCard className="p-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#86868B]">
                      API Process
                    </span>
                    <HeartPulse className="w-4 h-4 text-[#0071E3]" />
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <StatusIcon status={data.api?.status} />
                      <span className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] capitalize">
                        {data.api?.status}
                      </span>
                    </div>
                    <SuperAdminBadge tone="green">
                      Up {formatUptime(data.api?.uptimeSeconds ?? 0)}
                    </SuperAdminBadge>
                  </div>
                  <p className="text-[11px] font-mono text-[#86868B]">
                    Node {data.api?.nodeVersion}
                  </p>
                </SuperAdminCard>

                <SuperAdminCard className="p-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#86868B]">
                      PostgreSQL (Prisma)
                    </span>
                    <Database className="w-4 h-4 text-[#0071E3]" />
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <StatusIcon status={data.database?.status} />
                      <span className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {formatEnumLabel(data.database?.status)}
                      </span>
                    </div>
                    <SuperAdminBadge tone={statusTone(data.database?.status)}>
                      {data.database?.latencyMs ?? 0}ms
                    </SuperAdminBadge>
                  </div>
                  <p className="text-[11px] text-[#86868B]">
                    Live database connectivity probe
                  </p>
                </SuperAdminCard>

                <SuperAdminCard className="p-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#86868B]">
                      Redis Store
                    </span>
                    <Server className="w-4 h-4 text-[#0071E3]" />
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <StatusIcon status={data.redis?.status} />
                      <span className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {data.redis?.configured
                          ? data.redis?.status
                          : 'In-Memory'}
                      </span>
                    </div>
                    <SuperAdminBadge tone={statusTone(data.redis?.status)}>
                      {data.redis?.latencyMs !== null &&
                      data.redis?.latencyMs !== undefined
                        ? `${data.redis.latencyMs}ms`
                        : 'Optional'}
                    </SuperAdminBadge>
                  </div>
                  <p className="text-[11px] text-[#86868B]">
                    {data.redis?.configured
                      ? 'Shared rate limit & session store'
                      : 'Using local in-memory rate-limit store'}
                  </p>
                </SuperAdminCard>

                <SuperAdminCard className="p-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#86868B]">
                      Heap Memory Usage
                    </span>
                    <Cpu className="w-4 h-4 text-[#0071E3]" />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                      {data.memory?.heapUsedMb ?? 0} / {data.memory?.heapThresholdMb ?? 150} MB
                    </span>
                    <SuperAdminBadge tone={statusTone(data.memory?.status)}>
                      {data.memory?.status}
                    </SuperAdminBadge>
                  </div>
                  <div className="w-full h-1.5 bg-[#F5F5F7] dark:bg-[#2C2C2E] rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        heapPct > 90 ? 'bg-[#FF3B30]' : 'bg-[#34C759]'
                      }`}
                      style={{ width: `${heapPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[#86868B] font-number">
                    RSS: {data.memory?.rssMb ?? 0} MB · Heap Total:{' '}
                    {data.memory?.heapTotalMb ?? 0} MB
                  </p>
                </SuperAdminCard>
              </div>
            </div>
          )}

          {/* Integration Status */}
          {(activeTab === 'overview' || activeTab === 'integrations') && (
            <SuperAdminCard className="overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Native Integration Health (OAuth / API Providers)
                </h2>
                <div className="flex flex-wrap gap-3 text-[11px]">
                  {[
                    { name: 'GitHub', url: 'https://www.githubstatus.com' },
                    { name: 'Vercel', url: 'https://www.vercel-status.com' },
                    { name: 'Google', url: 'https://www.google.com/appsstatus' },
                  ].map((s) => (
                    <a
                      key={s.name}
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#0071E3] hover:underline font-medium"
                    >
                      {s.name} Status <ExternalLink className="w-3 h-3" />
                    </a>
                  ))}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                  <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                    <tr>
                      {[
                        'Provider',
                        'Active',
                        'Error',
                        'Disconnected',
                        'Overall Status',
                      ].map((h) => (
                        <th
                          key={h}
                          className="px-5 py-3 text-left text-[11px] font-semibold text-[#86868B] uppercase tracking-wider"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                    {['VERCEL', 'GITHUB', 'GODADDY', 'GMAIL'].map((provider) => {
                      const stats = integrationMap.get(provider) || {};
                      const active = stats['ACTIVE'] || 0;
                      const failed = stats['ERROR'] || 0;
                      const disconnected = stats['DISCONNECTED'] || 0;
                      const overall =
                        failed > 0 ? 'ERROR' : active > 0 ? 'ACTIVE' : 'DISCONNECTED';
                      return (
                        <tr
                          key={provider}
                          className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                        >
                          <td className="px-5 py-3.5 text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {formatPlatformLabel(provider)}
                          </td>
                          <td className="px-5 py-3.5 text-xs font-semibold text-[#34C759] font-number">
                            {active}
                          </td>
                          <td className="px-5 py-3.5 text-xs font-semibold text-[#FF3B30] font-number">
                            {failed}
                          </td>
                          <td className="px-5 py-3.5 text-xs text-[#86868B] font-number">
                            {disconnected}
                          </td>
                          <td className="px-5 py-3.5 text-xs">
                            <SuperAdminBadge tone={statusTone(overall)}>
                              {formatEnumLabel(overall)}
                            </SuperAdminBadge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </SuperAdminCard>
          )}
        </div>
      )}
    </div>
  );
}

export default function SystemHealthPage() {
  return (
    <Suspense fallback={<SuperAdminLoadingBlock label="Loading system health..." />}>
      <HealthContent />
    </Suspense>
  );
}
