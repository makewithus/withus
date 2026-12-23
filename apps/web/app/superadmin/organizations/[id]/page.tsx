'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { superAdminApi } from '../../../../lib/api/superadmin';
import { formatDate, formatDateTime } from '../../../../lib/formatters';
import {
  SuperAdminCard,
  SuperAdminBadge,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  SuperAdminEmptyBlock,
  SuperAdminRefreshButton,
  formatInr,
  formatGatewayReason,
  formatEnumLabel,
  formatPlatformLabel,
  formatAuditAction,
  getErrorMessage,
} from '../../../../components/super-admin/SuperAdminUi';
import {
  ArrowLeft,
  Building2,
  Users,
  Database,
  Zap,
  Plug2,
  Shield,
  CheckCircle,
  XCircle,
  CreditCard,
  Clock,
  Activity,
  CheckSquare,
  Lock,
} from 'lucide-react';

function statusTone(status?: string): 'green' | 'amber' | 'red' | 'blue' | 'neutral' {
  switch (status) {
    case 'ACTIVE':
    case 'SUCCESS':
    case 'APPROVED':
    case 'COMPLIANT':
      return 'green';
    case 'PENDING':
    case 'CANCELLED':
    case 'PLATFORM_SELECTION_REQUIRED':
    case 'UPGRADE_PROMPT':
      return 'amber';
    case 'ERROR':
    case 'PAST_DUE':
    case 'FAILED':
    case 'REJECTED':
    case 'TEAM_CLEANUP_REQUIRED':
      return 'red';
    case 'REFUNDED':
      return 'blue';
    default:
      return 'neutral';
  }
}

interface OrgDetailResponse {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  createdAt: string;
  lastActiveAt?: string | null;
  activePresenceCount?: number;
  activeSessionCount?: number;
  pendingApprovalCount?: number;
  secretCount?: number;
  _count?: {
    members?: number;
    vaults?: number;
    delegatedSessions?: number;
    apiKeys?: number;
    webhookSubscriptions?: number;
  };
  members?: {
    role: string;
    joinedAt?: string | null;
    user: {
      id: string;
      email: string;
      fullName?: string;
      isActive: boolean;
      lastLoginAt?: string | null;
    };
  }[];
  vaults?: {
    id: string;
    name: string;
    platformId?: string | null;
    isolation?: string;
    creatorEmail?: string | null;
    _count?: { secrets?: number };
  }[];
  recentAudit?: {
    id: string;
    action: string;
    resourceType?: string | null;
    createdAt: string;
    actor?: { email?: string } | null;
  }[];
  integrationConnections?: {
    provider: string;
    status: string;
    lastCheckedAt?: string | null;
    createdAt: string;
    lastError?: string | null;
  }[];
  recentApprovals?: {
    id: string;
    type: string;
    status: string;
    reason?: string | null;
    createdAt: string;
    requester?: { email?: string } | null;
  }[];
  subscription?: {
    plan: string;
    billingCycle: string;
    status: string;
    currency: string;
    totalAmount: number;
    failureCount: number;
    lastFailureReason?: string | null;
    complianceState: string;
    selectedPlatforms: string[];
    currentPeriodEnd?: string | null;
    cancelledAt?: string | null;
    payments?: {
      id: string;
      gatewayProvider?: string;
      hdfcOrderId: string;
      razorpayPaymentId?: string | null;
      hdfcTxnId?: string | null;
      type: string;
      amount: number;
      seatsAtCharge: number;
      status: string;
      refundedAmount?: number | null;
      failureReason?: string | null;
      processedAt?: string | null;
      createdAt: string;
    }[];
  } | null;
}

export default function OrgDetailPage() {
  const params = useParams();
  const orgId = params.id as string;

  const [org, setOrg] = useState<OrgDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    'overview' | 'users' | 'connections' | 'usage' | 'subscription'
  >('overview');

  const fetchOrg = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getOrganizationDetail(orgId);
      setOrg(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load organization details.'));
      setOrg(null);
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    fetchOrg();
  }, [fetchOrg]);

  if (loading) {
    return <SuperAdminLoadingBlock label="Loading organization details..." />;
  }

  if (error || !org) {
    return (
      <div className="max-w-5xl mx-auto space-y-4">
        <Link
          href="/superadmin/organizations"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] bg-white dark:bg-[#1C1C1E] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E]"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Organizations
        </Link>
        <SuperAdminErrorBanner
          message={error || 'Organization not found.'}
          onRetry={fetchOrg}
        />
      </div>
    );
  }

  const owner = org.members?.find((m) => m.role === 'OWNER');
  const sub = org.subscription;

  const TABS = [
    { id: 'overview', label: 'Overview', icon: Building2 },
    { id: 'users', label: `Users (${org.members?.length ?? 0})`, icon: Users },
    {
      id: 'connections',
      label: `Integrations (${org.integrationConnections?.length ?? 0})`,
      icon: Plug2,
    },
    { id: 'usage', label: 'Usage & Approvals', icon: Activity },
    { id: 'subscription', label: 'Subscription & Billing', icon: CreditCard },
  ] as const;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <Link
          href="/superadmin/organizations"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] bg-white dark:bg-[#1C1C1E] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E] shadow-sm transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Organizations
        </Link>
        <SuperAdminRefreshButton loading={loading} onClick={fetchOrg} />
      </div>

      {/* Header Card */}
      <SuperAdminCard className="p-6">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-[#0071E3]/10 text-[#0071E3] flex items-center justify-center flex-shrink-0">
            <Building2 className="w-6 h-6" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] tracking-tight">
                  {org.name}
                </h1>
                <SuperAdminBadge tone={sub?.plan && sub.plan !== 'FREE' ? 'blue' : 'neutral'}>
                  {formatEnumLabel(sub?.plan || 'FREE')}
                </SuperAdminBadge>
              </div>
              {org.isActive ? (
                <SuperAdminBadge tone="green">
                  <CheckCircle className="w-3 h-3" /> Active
                </SuperAdminBadge>
              ) : (
                <SuperAdminBadge tone="red">
                  <XCircle className="w-3 h-3" /> Inactive
                </SuperAdminBadge>
              )}
            </div>
            <p className="text-xs text-[#86868B] mt-0.5">
              Workspace Handle: <span className="font-medium">{org.slug}</span>
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-1 mt-3 text-xs text-[#86868B]">
              <span>
                Created:{' '}
                <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {formatDate(org.createdAt)}
                </strong>
              </span>
              <span>
                Owner:{' '}
                <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {owner?.user?.email || '—'}
                </strong>
              </span>
              <span>
                Last Audit:{' '}
                <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {org.lastActiveAt ? formatDateTime(org.lastActiveAt) : '—'}
                </strong>
              </span>
              <span>
                Live Extension Users:{' '}
                <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {org.activePresenceCount ?? 0}
                </strong>
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-5 mt-5 border-t border-[#E5E5EA] dark:border-[#2C2C2E]">
          {[
            { label: 'Active Members', value: org._count?.members ?? 0 },
            { label: 'Active Vaults', value: org._count?.vaults ?? 0 },
            { label: 'Active Secrets', value: org.secretCount ?? 0 },
            { label: 'Active Sessions', value: org.activeSessionCount ?? 0 },
            { label: 'Pending Approvals', value: org.pendingApprovalCount ?? 0 },
          ].map((s) => (
            <div key={s.label}>
              <div className="text-2xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                {s.value}
              </div>
              <div className="text-[11px] font-medium text-[#86868B] mt-0.5">
                {s.label}
              </div>
            </div>
          ))}
        </div>
      </SuperAdminCard>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors ${active
                ? 'border-[#0071E3] text-[#0071E3]'
                : 'border-transparent text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7]'
                }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <SuperAdminCard className="p-5 space-y-4">
            <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] pb-2.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center gap-2">
              <Database className="w-4 h-4 text-[#0071E3]" /> Vaults & Isolation
            </h2>
            {!org.vaults?.length ? (
              <p className="text-xs text-[#86868B] py-2">No vaults created yet.</p>
            ) : (
              <div className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                {org.vaults.map((v) => (
                  <div
                    key={v.id}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {v.name}
                        </span>
                        {v.platformId && (
                          <SuperAdminBadge tone="blue">
                            {formatPlatformLabel(v.platformId)}
                          </SuperAdminBadge>
                        )}
                        {v.isolation === 'MEMBER_ISOLATED' && (
                          <SuperAdminBadge tone="purple">
                            <Lock className="w-2.5 h-2.5" /> Member Vault
                          </SuperAdminBadge>
                        )}
                      </div>
                      {v.creatorEmail && (
                        <p className="text-[11px] text-[#86868B] font-mono mt-0.5">
                          by {v.creatorEmail}
                        </p>
                      )}
                    </div>
                    <span className="text-xs font-semibold text-[#86868B] font-number flex-shrink-0">
                      {v._count?.secrets ?? 0} secrets
                    </span>
                  </div>
                ))}
              </div>
            )}
          </SuperAdminCard>

          <SuperAdminCard className="p-5 space-y-4">
            <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] pb-2.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#0071E3]" /> Recent Audit Events
            </h2>
            {!org.recentAudit?.length ? (
              <p className="text-xs text-[#86868B] py-2">No audit activity yet.</p>
            ) : (
              <div className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                {org.recentAudit.slice(0, 8).map((e) => (
                  <div
                    key={e.id}
                    className="py-2.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {formatAuditAction(e.action)}
                      </p>
                      <p className="text-[11px] text-[#86868B]">
                        {e.actor?.email || 'System'}
                        {e.resourceType ? ` · ${formatEnumLabel(e.resourceType)}` : ''}
                      </p>
                    </div>
                    <span className="text-[11px] text-[#86868B] font-number whitespace-nowrap">
                      {formatDateTime(e.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </SuperAdminCard>
        </div>
      )}

      {activeTab === 'users' && (
        <SuperAdminCard className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
            <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
              Active Organization Members ({org.members?.length ?? 0})
            </h2>
          </div>
          {!org.members?.length ? (
            <SuperAdminEmptyBlock title="No active members found" />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                  <tr>
                    {[
                      'Name',
                      'Email',
                      'Role',
                      'Status',
                      'Last Login',
                      'Joined',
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
                  {org.members.map((m) => (
                    <tr
                      key={m.user.id}
                      className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                    >
                      <td className="px-5 py-3.5 text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        <Link
                          href={`/superadmin/users/${m.user.id}`}
                          className="hover:text-[#0071E3] transition-colors"
                        >
                          {m.user.fullName || '—'}
                        </Link>
                      </td>
                      <td className="px-5 py-3.5 text-xs font-mono text-[#86868B]">
                        {m.user.email}
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        <SuperAdminBadge tone={m.role === 'OWNER' ? 'blue' : 'neutral'}>
                          {formatEnumLabel(m.role)}
                        </SuperAdminBadge>
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        <SuperAdminBadge tone={m.user.isActive ? 'green' : 'red'}>
                          {m.user.isActive ? 'Active' : 'Inactive'}
                        </SuperAdminBadge>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#86868B] font-number">
                        {m.user.lastLoginAt ? formatDateTime(m.user.lastLoginAt) : 'Never'}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#86868B] font-number">
                        {m.joinedAt ? formatDate(m.joinedAt) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SuperAdminCard>
      )}

      {activeTab === 'connections' && (
        <SuperAdminCard className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
            <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
              Native Platform Connections ({org.integrationConnections?.length ?? 0})
            </h2>
          </div>
          {!org.integrationConnections?.length ? (
            <SuperAdminEmptyBlock
              title="No native OAuth integrations connected"
              description="Extensions and vault credentials still work independently."
              icon={Plug2}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                  <tr>
                    {[
                      'Provider',
                      'Status',
                      'Last Checked',
                      'Connected Since',
                      'Last Error',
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
                  {org.integrationConnections.map((ic) => (
                    <tr
                      key={ic.provider}
                      className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                    >
                      <td className="px-5 py-3.5 text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {formatPlatformLabel(ic.provider)}
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        <SuperAdminBadge tone={statusTone(ic.status)}>
                          {formatEnumLabel(ic.status)}
                        </SuperAdminBadge>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#86868B] font-number">
                        {ic.lastCheckedAt ? formatDateTime(ic.lastCheckedAt) : '—'}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#86868B] font-number">
                        {formatDate(ic.createdAt)}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#D70015] dark:text-[#FF453A]">
                        {ic.lastError ? formatGatewayReason(ic.lastError) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SuperAdminCard>
      )}

      {activeTab === 'usage' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: 'Total Sessions', value: org._count?.delegatedSessions ?? 0, icon: Zap },
              { label: 'Pending Approvals', value: org.pendingApprovalCount ?? 0, icon: CheckSquare },
              { label: 'Active API Keys', value: org._count?.apiKeys ?? 0, icon: Shield },
              { label: 'Active Webhooks', value: org._count?.webhookSubscriptions ?? 0, icon: Activity },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <SuperAdminCard key={item.label} className="p-4 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs text-[#86868B]">
                    <Icon className="w-3.5 h-3.5 text-[#0071E3]" />
                    <span>{item.label}</span>
                  </div>
                  <div className="text-2xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                    {item.value}
                  </div>
                </SuperAdminCard>
              );
            })}
          </div>

          <SuperAdminCard className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
              <h3 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                Recent Access Approval Requests ({org.recentApprovals?.length ?? 0})
              </h3>
            </div>
            {!org.recentApprovals?.length ? (
              <SuperAdminEmptyBlock
                title="No approval requests"
                description="Organization has zero recorded access requests."
                icon={CheckSquare}
              />
            ) : (
              <div className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                {org.recentApprovals.map((a) => (
                  <div
                    key={a.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {a.requester?.email || 'Unknown user'}
                      </p>
                      <p className="text-[11px] text-[#86868B] mt-0.5 truncate">
                        {a.reason || formatEnumLabel(a.type)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 flex-shrink-0">
                      <SuperAdminBadge tone={statusTone(a.status)}>
                        {formatEnumLabel(a.status)}
                      </SuperAdminBadge>
                      <span className="text-[11px] text-[#86868B] font-number">
                        {formatDateTime(a.createdAt)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SuperAdminCard>
        </div>
      )}

      {activeTab === 'subscription' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <SuperAdminCard className="p-4 space-y-1.5">
              <span className="text-[11px] text-[#86868B]">Current Plan</span>
              <div className="flex items-center gap-2">
                <span className="text-xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {formatEnumLabel(sub?.plan || 'FREE')}
                </span>
                {sub?.billingCycle && sub.plan !== 'FREE' && (
                  <SuperAdminBadge tone="blue">
                    {formatEnumLabel(sub.billingCycle)}
                  </SuperAdminBadge>
                )}
              </div>
              <p className="text-[11px] text-[#86868B]">
                {sub
                  ? `${formatInr(sub.totalAmount)} / cycle (${sub.currency})`
                  : 'Free plan (no active billing subscription)'}
              </p>
            </SuperAdminCard>

            <SuperAdminCard className="p-4 space-y-1.5">
              <span className="text-[11px] text-[#86868B]">Billing Status</span>
              <div>
                <SuperAdminBadge tone={statusTone(sub?.status || 'FREE')}>
                  {formatEnumLabel(sub?.status || 'FREE')}
                </SuperAdminBadge>
              </div>
              <p className="text-[11px] text-[#D70015] dark:text-[#FF453A] leading-relaxed">
                {sub?.failureCount ? (
                  <>
                    <span className="font-semibold">
                      {sub.failureCount}{' '}
                      {sub.failureCount === 1 ? 'renewal failure' : 'renewal failures'}:
                    </span>{' '}
                    {formatGatewayReason(sub.lastFailureReason)}
                  </>
                ) : (
                  <span className="text-[#86868B]">Zero renewal failures</span>
                )}
              </p>
            </SuperAdminCard>

            <SuperAdminCard className="p-4 space-y-1.5">
              <span className="text-[11px] text-[#86868B]">Compliance State</span>
              <div>
                <SuperAdminBadge tone={statusTone(sub?.complianceState || 'COMPLIANT')}>
                  {formatEnumLabel(sub?.complianceState || 'COMPLIANT')}
                </SuperAdminBadge>
              </div>
              <p className="text-[11px] text-[#86868B] truncate">
                {sub?.selectedPlatforms?.length
                  ? `Platforms: ${sub.selectedPlatforms
                      .map((p) => formatPlatformLabel(p))
                      .join(', ')}`
                  : 'All eligible platforms'}
              </p>
            </SuperAdminCard>

            <SuperAdminCard className="p-4 space-y-1.5">
              <span className="text-[11px] text-[#86868B] flex items-center gap-1">
                <Clock className="w-3 h-3" /> Period End / Renewal
              </span>
              <div className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                {sub?.currentPeriodEnd ? formatDateTime(sub.currentPeriodEnd) : '—'}
              </div>
              {sub?.cancelledAt && (
                <p className="text-[11px] text-[#FF9500]">
                  Cancelled {formatDate(sub.cancelledAt)}
                </p>
              )}
            </SuperAdminCard>
          </div>

          <SuperAdminCard className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
              <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                Payment History ({sub?.payments?.length ?? 0})
              </h2>
            </div>
            {!sub?.payments?.length ? (
              <SuperAdminEmptyBlock
                title="No payments recorded for this organization"
                description="Organization has not initiated any gateway checkout transactions."
                icon={CreditCard}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                  <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                    <tr>
                      {[
                        'Order ID',
                        'Type',
                        'Amount',
                        'Seats',
                        'Status',
                        'Failure / Refund',
                        'Processed',
                      ].map((h, i) => (
                        <th
                          key={h}
                          className={`px-5 py-3 text-[11px] font-semibold text-[#86868B] uppercase tracking-wider ${i === 6 ? 'text-right' : 'text-left'
                            }`}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                    {sub.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="px-5 py-3.5 text-xs font-mono text-[#1D1D1F] dark:text-[#F5F5F7]">
                          <div>{p.hdfcOrderId}</div>
                          {(p.razorpayPaymentId || p.hdfcTxnId || p.gatewayProvider) && (
                            <div className="text-[10px] text-[#86868B] mt-0.5">
                              {p.gatewayProvider ? `${formatEnumLabel(p.gatewayProvider)} · ` : ''}
                              {p.razorpayPaymentId || p.hdfcTxnId || ''}
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-xs text-[#86868B]">
                          {formatEnumLabel(p.type)}
                        </td>
                        <td className="px-5 py-3.5 text-xs font-semibold font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {formatInr(p.amount)}
                        </td>
                        <td className="px-5 py-3.5 text-xs font-number text-[#86868B]">
                          {p.seatsAtCharge}
                        </td>
                        <td className="px-5 py-3.5 text-xs">
                          <SuperAdminBadge tone={statusTone(p.status)}>
                            {formatEnumLabel(p.status)}
                          </SuperAdminBadge>
                        </td>
                        <td className="px-5 py-3.5 text-xs text-[#86868B] max-w-xs">
                          {p.refundedAmount
                            ? `Refunded ${formatInr(p.refundedAmount)}`
                            : p.failureReason
                              ? formatGatewayReason(p.failureReason)
                              : '—'}
                        </td>
                        <td className="px-5 py-3.5 text-xs text-[#86868B] text-right font-number">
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
    </div>
  );
}
