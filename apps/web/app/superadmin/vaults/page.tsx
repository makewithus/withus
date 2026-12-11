'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { superAdminApi } from '../../../lib/api/superadmin';
import { formatDate, formatDateTime } from '../../../lib/formatters';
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
import { Vault, Eye, Shield, Activity, Lock } from 'lucide-react';

const SECRET_TYPE_LABELS: Record<string, string> = {
  PASSWORD: 'Password',
  API_KEY: 'API Key',
  TOKEN: 'Token',
  SSH_KEY: 'SSH Key',
  CERTIFICATE: 'Certificate',
  OAUTH: 'OAuth Token',
  COOKIE: 'Cookie',
  TEXT: 'Text',
  JSON: 'JSON',
  OTHER: 'Other',
};

function secretStatusTone(status: string): 'green' | 'amber' | 'red' | 'neutral' {
  if (status === 'ACTIVE') return 'green';
  if (status === 'PENDING_ROTATION') return 'amber';
  if (status === 'DELETED') return 'red';
  return 'neutral';
}

interface VaultAnalyticsResponse {
  summary: {
    totalVaults: number;
    memberIsolatedVaults: number;
    orgSharedVaults: number;
    totalSecrets: number;
    activeSessions: number;
    totalReveals: number;
  };
  secretsByType: { type: string; count: number }[];
  secretsByStatus: { status: string; count: number }[];
  vaultsByPlatform: { platformId: string; count: number }[];
  sessionsByScope: { scope: string; count: number }[];
  sessionsByPermission: { permission: string; count: number }[];
  topVaults: {
    id: string;
    name: string;
    platformId?: string | null;
    orgId: string;
    orgName: string;
    secretCount: number;
  }[];
  topRevealedSecrets: {
    id: string;
    name: string;
    type: string;
    vaultName: string;
    platformId?: string | null;
    orgName: string;
    revealCount: number;
    lastRevealedAt?: string | null;
  }[];
  recentActivity: {
    id: string;
    action: string;
    resourceType?: string | null;
    createdAt: string;
    actor?: { email?: string } | null;
    organization?: { name?: string } | null;
  }[];
}

export default function VaultAnalyticsPage() {
  const [data, setData] = useState<VaultAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [topVaultsPage, setTopVaultsPage] = useState(1);
  const [topSecretsPage, setTopSecretsPage] = useState(1);
  const [recentActivityPage, setRecentActivityPage] = useState(1);

  const fetchVaults = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getVaultAnalytics();
      setData(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load vault analytics.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchVaults();
  }, [fetchVaults]);

  if (loading && !data) {
    return <SuperAdminLoadingBlock label="Loading vault & credential telemetry..." />;
  }

  const summary = data?.summary;
  const secretsByType = data?.secretsByType || [];
  const secretsByStatus = data?.secretsByStatus || [];
  const vaultsByPlatform = data?.vaultsByPlatform || [];
  const sessionsByScope = data?.sessionsByScope || [];
  const sessionsByPermission = data?.sessionsByPermission || [];
  const topVaults = data?.topVaults || [];
  const topRevealedSecrets = data?.topRevealedSecrets || [];
  const recentActivity = data?.recentActivity || [];

  const totalTypeSecrets = secretsByType.reduce((s, t) => s + t.count, 0);

  const VAULTS_LIMIT = 5;
  const totalVaultPages = Math.max(1, Math.ceil(topVaults.length / VAULTS_LIMIT));
  const paginatedTopVaults = topVaults.slice(
    (topVaultsPage - 1) * VAULTS_LIMIT,
    topVaultsPage * VAULTS_LIMIT,
  );

  const SECRETS_LIMIT = 5;
  const totalSecretsPages = Math.max(
    1,
    Math.ceil(topRevealedSecrets.length / SECRETS_LIMIT),
  );
  const paginatedTopSecrets = topRevealedSecrets.slice(
    (topSecretsPage - 1) * SECRETS_LIMIT,
    topSecretsPage * SECRETS_LIMIT,
  );

  const ACTIVITY_LIMIT = 10;
  const totalActivityPages = Math.max(
    1,
    Math.ceil(recentActivity.length / ACTIVITY_LIMIT),
  );
  const paginatedActivity = recentActivity.slice(
    (recentActivityPage - 1) * ACTIVITY_LIMIT,
    recentActivityPage * ACTIVITY_LIMIT,
  );

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="CREDENTIAL & ENCRYPTION GOVERNANCE"
        title="Vault Analytics"
        description="Platform-tagged vaults, member isolation distribution, credential types, access permissions, and reveal telemetry."
        actions={<SuperAdminRefreshButton loading={loading} onClick={fetchVaults} />}
      />

      {error && <SuperAdminErrorBanner message={error} onRetry={fetchVaults} />}

      {summary && (
        <>
          {/* KPI Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <SuperAdminKpiCard
              icon={Vault}
              label="Total Active Vaults"
              value={summary.totalVaults}
              sub={`${summary.orgSharedVaults} org-shared · ${summary.memberIsolatedVaults} member-isolated`}
              tone="blue"
            />
            <SuperAdminKpiCard
              icon={Shield}
              label="Active Secrets"
              value={summary.totalSecrets}
              sub="AES-256-GCM envelope encrypted"
              tone="purple"
            />
            <SuperAdminKpiCard
              icon={Activity}
              label="Active Sessions"
              value={summary.activeSessions}
              sub="Currently delegated access sessions"
              tone="green"
            />
            <SuperAdminKpiCard
              icon={Eye}
              label="Total Secret Reveals"
              value={summary.totalReveals}
              sub="Cumulative portal reveal counter"
              tone="amber"
            />
          </div>

          {/* Breakdown Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Secrets by Type */}
            <SuperAdminCard className="overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
                <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Secrets by Type
                </h2>
              </div>
              {secretsByType.length === 0 ? (
                <SuperAdminEmptyBlock title="No active secrets" />
              ) : (
                <div className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                  {secretsByType.map(({ type, count }) => {
                    const pct =
                      totalTypeSecrets > 0
                        ? Math.round((count / totalTypeSecrets) * 100)
                        : 0;
                    return (
                      <div key={type} className="px-5 py-3 space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {SECRET_TYPE_LABELS[type] || type}
                          </span>
                          <span className="font-semibold font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {count} ({pct}%)
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-[#F5F5F7] dark:bg-[#2C2C2E] rounded-full overflow-hidden">
                          <div
                            className="bg-[#0071E3] h-full rounded-full"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SuperAdminCard>

            {/* Vaults by Platform */}
            <SuperAdminCard className="overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
                <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Vaults by Platform Tag
                </h2>
              </div>
              {vaultsByPlatform.length === 0 ? (
                <SuperAdminEmptyBlock title="No vaults found" />
              ) : (
                <div className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                  {vaultsByPlatform.map(({ platformId, count }) => (
                    <div
                      key={platformId}
                      className="px-5 py-3 flex items-center justify-between text-xs"
                    >
                      <SuperAdminBadge
                        tone={platformId === 'GENERIC' ? 'neutral' : 'blue'}
                      >
                        {platformId}
                      </SuperAdminBadge>
                      <span className="font-semibold font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {count}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </SuperAdminCard>

            {/* Secret Status + Session Permission / Scope */}
            <div className="space-y-4">
              <SuperAdminCard className="overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
                  <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Secrets by Status
                  </h2>
                </div>
                <div className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                  {secretsByStatus.map(({ status, count }) => (
                    <div
                      key={status}
                      className="px-5 py-3 flex items-center justify-between text-xs"
                    >
                      <SuperAdminBadge tone={secretStatusTone(status)}>
                        {formatEnumLabel(status)}
                      </SuperAdminBadge>
                      <span className="font-semibold font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {count}
                      </span>
                    </div>
                  ))}
                </div>
              </SuperAdminCard>

              <SuperAdminCard className="overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
                  <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Sessions by Access Mode & Scope
                  </h2>
                </div>
                <div className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                  {sessionsByPermission.map(({ permission, count }) => (
                    <div
                      key={permission}
                      className="px-5 py-2.5 flex items-center justify-between text-xs"
                    >
                      <SuperAdminBadge
                        tone={permission === 'EXTENSION' ? 'purple' : 'blue'}
                      >
                        {permission === 'EXTENSION'
                          ? 'Extension Autofill'
                          : 'Password Reveal'}
                      </SuperAdminBadge>
                      <span className="font-semibold font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {count}
                      </span>
                    </div>
                  ))}
                  {sessionsByScope.map(({ scope, count }) => (
                    <div
                      key={scope}
                      className="px-5 py-2.5 flex items-center justify-between text-xs text-[#86868B]"
                    >
                      <span>Scope: {formatEnumLabel(scope)}</span>
                      <span className="font-semibold font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {count}
                      </span>
                    </div>
                  ))}
                </div>
              </SuperAdminCard>
            </div>
          </div>

          {/* Top Vaults */}
          <SuperAdminCard className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center justify-between">
              <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                Top Vaults by Active Secret Count
              </h2>
              <span className="text-xs text-[#86868B] font-number">
                {topVaults.length} vaults
              </span>
            </div>
            {topVaults.length === 0 ? (
              <SuperAdminEmptyBlock title="No vaults found" />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                    <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                      <tr>
                        {[
                          '#',
                          'Vault Name',
                          'Platform',
                          'Organization',
                          'Active Secrets',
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
                      {paginatedTopVaults.map((v, idx) => (
                        <tr key={v.id}>
                          <td className="px-5 py-3 text-xs font-number text-[#86868B]">
                            {(topVaultsPage - 1) * VAULTS_LIMIT + idx + 1}
                          </td>
                          <td className="px-5 py-3 text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {v.name}
                          </td>
                          <td className="px-5 py-3 text-xs">
                            <SuperAdminBadge tone={v.platformId ? 'blue' : 'neutral'}>
                              {v.platformId || 'GENERIC'}
                            </SuperAdminBadge>
                          </td>
                          <td className="px-5 py-3 text-xs">
                            <Link
                              href={`/superadmin/organizations/${v.orgId}`}
                              className="text-[#0071E3] hover:underline font-medium"
                            >
                              {v.orgName}
                            </Link>
                          </td>
                          <td className="px-5 py-3 text-xs font-semibold font-number text-right text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {v.secretCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <SuperAdminPagination
                  page={topVaultsPage}
                  totalPages={totalVaultPages}
                  onPageChange={setTopVaultsPage}
                />
              </>
            )}
          </SuperAdminCard>

          {/* Top Revealed Secrets */}
          <SuperAdminCard className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center justify-between">
              <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                Top Revealed Secrets
              </h2>
              <span className="text-xs text-[#86868B] font-number">
                {topRevealedSecrets.length} secrets
              </span>
            </div>
            {topRevealedSecrets.length === 0 ? (
              <SuperAdminEmptyBlock title="No secrets have been revealed yet" icon={Lock} />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                    <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                      <tr>
                        {[
                          'Secret',
                          'Type',
                          'Vault',
                          'Organization',
                          'Reveals',
                          'Last Revealed',
                        ].map((h, i) => (
                          <th
                            key={h}
                            className={`px-5 py-3 text-[11px] font-semibold text-[#86868B] uppercase tracking-wider ${
                              i >= 4 ? 'text-right' : 'text-left'
                            }`}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                      {paginatedTopSecrets.map((s) => (
                        <tr key={s.id}>
                          <td className="px-5 py-3 text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {s.name}
                          </td>
                          <td className="px-5 py-3 text-xs text-[#86868B]">
                            {SECRET_TYPE_LABELS[s.type] || s.type}
                          </td>
                          <td className="px-5 py-3 text-xs text-[#86868B]">
                            {s.vaultName}
                            {s.platformId
                              ? ` (${formatPlatformLabel(s.platformId)})`
                              : ''}
                          </td>
                          <td className="px-5 py-3 text-xs text-[#86868B]">
                            {s.orgName}
                          </td>
                          <td className="px-5 py-3 text-xs font-semibold font-number text-right text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {s.revealCount}
                          </td>
                          <td className="px-5 py-3 text-xs text-[#86868B] text-right font-number">
                            {s.lastRevealedAt ? formatDate(s.lastRevealedAt) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <SuperAdminPagination
                  page={topSecretsPage}
                  totalPages={totalSecretsPages}
                  onPageChange={setTopSecretsPage}
                />
              </>
            )}
          </SuperAdminCard>

          {/* Recent Activity */}
          <SuperAdminCard className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center justify-between">
              <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                Recent Credential, Session & Approval Events
              </h2>
              <span className="text-xs text-[#86868B] font-number">
                {recentActivity.length} events
              </span>
            </div>
            {recentActivity.length === 0 ? (
              <SuperAdminEmptyBlock title="No credential or session activity recorded" />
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
                      {paginatedActivity.map((e) => (
                        <tr key={e.id}>
                          <td className="px-5 py-3 text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {formatAuditAction(e.action)}
                          </td>
                          <td className="px-5 py-3 text-xs text-[#86868B]">
                            {e.actor?.email || 'System'}
                          </td>
                          <td className="px-5 py-3 text-xs text-[#86868B]">
                            {e.organization?.name || '—'}
                          </td>
                          <td className="px-5 py-3 text-xs text-[#86868B]">
                            {e.resourceType ? formatEnumLabel(e.resourceType) : '—'}
                          </td>
                          <td className="px-5 py-3 text-xs text-[#86868B] text-right font-number">
                            {formatDateTime(e.createdAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <SuperAdminPagination
                  page={recentActivityPage}
                  totalPages={totalActivityPages}
                  onPageChange={setRecentActivityPage}
                />
              </>
            )}
          </SuperAdminCard>
        </>
      )}
    </div>
  );
}
