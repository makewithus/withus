'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { superAdminApi } from '../../../../lib/api/superadmin';
import { formatDate, formatDateTime } from '../../../../lib/formatters';
import { useAuth } from '../../../../lib/auth/AuthContext';
import { useToast } from '../../../../components/common/Toast';
import { ConfirmModal } from '../../../../components/common/ConfirmModal';
import {
  SuperAdminCard,
  SuperAdminBadge,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  SuperAdminEmptyBlock,
  SuperAdminRefreshButton,
  formatAuditAction,
  getErrorMessage,
} from '../../../../components/super-admin/SuperAdminUi';
import {
  ArrowLeft,
  User,
  Building2,
  Shield,
  MonitorCheck,
  Activity,
  CheckCircle,
  XCircle,
} from 'lucide-react';

interface UserDetailResponse {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  isSuperAdmin: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
  activeSessionsCount?: number;
  organizationMemberships?: {
    role: string;
    joinedAt: string;
    organization: { id: string; name: string; slug: string };
  }[];
  _count?: {
    grantedSessions?: number;
    receivedSessions?: number;
    approvalRequests?: number;
  };
  activeClients?: { id: string; client: string; lastUsedAt: string }[];
  activeExtensionPresence?: { platform: string; lastSeenAt: string }[];
  recentAudit?: {
    id: string;
    action: string;
    createdAt: string;
    organization?: { id: string; name: string } | null;
  }[];
}

export default function SuperAdminUserDetailPage() {
  const params = useParams();
  const userId = params.id as string;
  const { user: currentUser } = useAuth();
  const { toast } = useToast();

  const [detail, setDetail] = useState<UserDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showToggleConfirm, setShowToggleConfirm] = useState(false);
  const [toggling, setToggling] = useState(false);

  const fetchUser = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getUserDetail(userId);
      setDetail(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load user details.'));
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    fetchUser();
  }, [fetchUser]);

  const handleToggleStatus = async () => {
    if (!detail) return;
    try {
      setToggling(true);
      const nextActive = !detail.isActive;
      await superAdminApi.setUserStatus(detail.id, nextActive);
      toast(
        'success',
        `${detail.email} ${nextActive ? 'enabled' : 'disabled'}.`,
      );
      setShowToggleConfirm(false);
      fetchUser();
    } catch (e: unknown) {
      toast('error', getErrorMessage(e, 'Failed to update status.'));
    } finally {
      setToggling(false);
    }
  };

  if (loading) {
    return <SuperAdminLoadingBlock label="Loading user profile..." />;
  }

  if (error || !detail) {
    return (
      <div className="max-w-5xl mx-auto space-y-4">
        <Link
          href="/superadmin/users"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] bg-white dark:bg-[#1C1C1E] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Users
        </Link>
        <SuperAdminErrorBanner
          message={error || 'User not found.'}
          onRetry={fetchUser}
        />
      </div>
    );
  }

  const isSelf = currentUser?.id === detail.id;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-2">
        <Link
          href="/superadmin/users"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] bg-white dark:bg-[#1C1C1E] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E] shadow-sm"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Users
        </Link>
        <div className="flex items-center gap-2">
          {!isSelf && (
            <button
              type="button"
              onClick={() => setShowToggleConfirm(true)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                detail.isActive
                  ? 'border-[#FF3B30]/30 bg-[#FF3B30]/10 text-[#FF3B30] hover:bg-[#FF3B30]/15'
                  : 'border-[#34C759]/30 bg-[#34C759]/10 text-[#248A3D] dark:text-[#30D158]'
              }`}
            >
              {detail.isActive ? 'Disable User' : 'Enable User'}
            </button>
          )}
          <SuperAdminRefreshButton loading={loading} onClick={fetchUser} />
        </div>
      </div>

      <SuperAdminCard className="p-6">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-[#0071E3]/10 text-[#0071E3] flex items-center justify-center flex-shrink-0">
            <User className="w-6 h-6" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {detail.fullName || detail.email}
                </h1>
                {detail.isSuperAdmin && (
                  <SuperAdminBadge tone="blue">
                    <Shield className="w-3 h-3" /> Super Admin
                  </SuperAdminBadge>
                )}
              </div>
              {detail.isActive ? (
                <SuperAdminBadge tone="green">
                  <CheckCircle className="w-3 h-3" /> Active
                </SuperAdminBadge>
              ) : (
                <SuperAdminBadge tone="red">
                  <XCircle className="w-3 h-3" /> Disabled
                </SuperAdminBadge>
              )}
            </div>
            <p className="text-xs font-mono text-[#86868B] mt-0.5">{detail.email}</p>
            <div className="flex flex-wrap gap-x-5 gap-y-1 mt-3 text-xs text-[#86868B]">
              <span>
                Registered:{' '}
                <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {formatDate(detail.createdAt)}
                </strong>
              </span>
              <span>
                Last Login:{' '}
                <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {detail.lastLoginAt ? formatDateTime(detail.lastLoginAt) : 'Never'}
                </strong>
              </span>
              <span>
                Active Client Tokens:{' '}
                <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {detail.activeSessionsCount ?? 0}
                </strong>
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5 mt-5 border-t border-[#E5E5EA] dark:border-[#2C2C2E]">
          <div>
            <div className="text-2xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
              {detail.organizationMemberships?.length ?? 0}
            </div>
            <div className="text-[11px] text-[#86868B]">Organizations</div>
          </div>
          <div>
            <div className="text-2xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
              {detail._count?.grantedSessions ?? 0}
            </div>
            <div className="text-[11px] text-[#86868B]">Sessions Granted</div>
          </div>
          <div>
            <div className="text-2xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
              {detail._count?.receivedSessions ?? 0}
            </div>
            <div className="text-[11px] text-[#86868B]">Sessions Received</div>
          </div>
          <div>
            <div className="text-2xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
              {detail._count?.approvalRequests ?? 0}
            </div>
            <div className="text-[11px] text-[#86868B]">Access Requests</div>
          </div>
        </div>
      </SuperAdminCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <SuperAdminCard className="p-5 space-y-4">
          <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] pb-2.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#0071E3]" /> Organization Memberships
          </h2>
          {!detail.organizationMemberships?.length ? (
            <SuperAdminEmptyBlock
              title="No organization memberships"
              description="This is a platform-level account without org membership."
            />
          ) : (
            <div className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
              {detail.organizationMemberships.map((m) => (
                <div
                  key={m.organization.id}
                  className="py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <Link
                      href={`/superadmin/organizations/${m.organization.id}`}
                      className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] hover:text-[#0071E3]"
                    >
                      {m.organization.name}
                    </Link>
                    <p className="text-[11px] font-mono text-[#86868B]">
                      Joined {formatDate(m.joinedAt)}
                    </p>
                  </div>
                  <SuperAdminBadge tone={m.role === 'OWNER' ? 'blue' : 'neutral'}>
                    {m.role}
                  </SuperAdminBadge>
                </div>
              ))}
            </div>
          )}
        </SuperAdminCard>

        <SuperAdminCard className="p-5 space-y-4">
          <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] pb-2.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center gap-2">
            <MonitorCheck className="w-4 h-4 text-[#0071E3]" /> Active Clients & Extension Presence
          </h2>
          <div className="space-y-2">
            {(detail.activeClients?.length ?? 0) > 0 ? (
              (detail.activeClients || []).map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between text-xs py-1.5"
                >
                  <SuperAdminBadge tone={c.client === 'extension' ? 'purple' : 'blue'}>
                    {c.client} client
                  </SuperAdminBadge>
                  <span className="text-[11px] text-[#86868B] font-number">
                    Last used {formatDateTime(c.lastUsedAt)}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-xs text-[#86868B]">No active refresh tokens.</p>
            )}

            {(detail.activeExtensionPresence?.length ?? 0) > 0 && (
              <div className="pt-3 border-t border-[#E5E5EA] dark:border-[#2C2C2E]">
                <p className="text-[11px] font-medium text-[#86868B] mb-2">
                  Live Extension Presence (&lt;90s):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(detail.activeExtensionPresence || []).map((p, i) => (
                    <SuperAdminBadge key={`${p.platform}-${i}`} tone="green">
                      {p.platform}
                    </SuperAdminBadge>
                  ))}
                </div>
              </div>
            )}
          </div>
        </SuperAdminCard>
      </div>

      <SuperAdminCard className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center gap-2">
          <Activity className="w-4 h-4 text-[#0071E3]" />
          <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
            Recent Audit Events by User
          </h2>
        </div>
        {!detail.recentAudit?.length ? (
          <SuperAdminEmptyBlock title="No recent audit actions recorded" />
        ) : (
          <div className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
            {detail.recentAudit.map((e) => (
              <div
                key={e.id}
                className="px-5 py-3 flex items-center justify-between text-xs"
              >
                <div>
                  <span className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {formatAuditAction(e.action)}
                  </span>
                  <span className="text-[#86868B] ml-2">
                    {e.organization?.name || 'Platform'}
                  </span>
                </div>
                <span className="text-[11px] text-[#86868B] font-number">
                  {formatDateTime(e.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </SuperAdminCard>

      <ConfirmModal
        isOpen={showToggleConfirm}
        title={detail.isActive ? 'Disable User Account' : 'Enable User Account'}
        message={
          detail.isActive
            ? `Disabling ${detail.email} revokes active refresh tokens and prevents new logins.`
            : `Re-enabling ${detail.email} restores account sign-in.`
        }
        confirmLabel={detail.isActive ? 'Disable User' : 'Enable User'}
        danger={detail.isActive}
        isPending={toggling}
        onConfirm={handleToggleStatus}
        onCancel={() => setShowToggleConfirm(false)}
      />
    </div>
  );
}

