'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { superAdminApi } from '../../../lib/api/superadmin';
import { formatDate, formatDateTime } from '../../../lib/formatters';
import { useAuth } from '../../../lib/auth/AuthContext';
import { useToast } from '../../../components/common/Toast';
import { ConfirmModal } from '../../../components/common/ConfirmModal';
import {
  SuperAdminPageHeader,
  SuperAdminCard,
  SuperAdminBadge,
  SuperAdminRefreshButton,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  SuperAdminEmptyBlock,
  formatAuditAction,
  formatEnumLabel,
  getErrorMessage,
} from '../../../components/super-admin/SuperAdminUi';
import {
  Crown,
  Shield,
  UserPlus,
  UserMinus,
} from 'lucide-react';

interface SuperAdminUserRow {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

interface PlatformAuditRow {
  id: string;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: { targetEmail?: string } | null;
  actor?: { email: string; fullName?: string } | null;
  createdAt: string;
}

interface AdminsResponse {
  admins: SuperAdminUserRow[];
  recentActivity: PlatformAuditRow[];
}

export default function AdminManagementPage() {
  const { user: currentUser } = useAuth();
  const { toast } = useToast();

  const [data, setData] = useState<AdminsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [promoteEmail, setPromoteEmail] = useState('');
  const [showPromoteConfirm, setShowPromoteConfirm] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<SuperAdminUserRow | null>(null);
  const [mutating, setMutating] = useState(false);

  const fetchAdmins = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getSuperAdmins();
      setData(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load Super Admin accounts.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAdmins();
  }, [fetchAdmins]);

  const admins = data?.admins || [];
  const recentActivity = data?.recentActivity || [];
  const activeCount = admins.filter((a) => a.isActive).length;

  const handlePromote = async () => {
    if (!promoteEmail.trim()) return;
    try {
      setMutating(true);
      await superAdminApi.promoteSuperAdmin(promoteEmail.trim());
      toast('success', `${promoteEmail.trim()} promoted to Super Admin.`);
      setPromoteEmail('');
      setShowPromoteConfirm(false);
      fetchAdmins();
    } catch (e: unknown) {
      toast('error', getErrorMessage(e, 'Failed to promote user.'));
    } finally {
      setMutating(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    try {
      setMutating(true);
      await superAdminApi.revokeSuperAdmin(revokeTarget.id);
      toast('success', `Revoked Super Admin access for ${revokeTarget.email}.`);
      setRevokeTarget(null);
      fetchAdmins();
    } catch (e: unknown) {
      toast('error', getErrorMessage(e, 'Failed to revoke Super Admin access.'));
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="PLATFORM PRIVILEGE GOVERNANCE"
        title="Admin Management"
        description="Manage platform-wide Super Administrators. All promotions and revocations are audited and require confirmation."
        actions={<SuperAdminRefreshButton loading={loading} onClick={fetchAdmins} />}
      />

      {error && <SuperAdminErrorBanner message={error} onRetry={fetchAdmins} />}

      {/* Promote Existing User Card */}
      <SuperAdminCard className="p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#0071E3]/10 text-[#0071E3] flex items-center justify-center flex-shrink-0">
              <UserPlus className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                Promote Existing User to Super Admin
              </h2>
              <p className="text-xs text-[#86868B] mt-0.5">
                Grants full Global Admin portal visibility without modifying organization roles.
              </p>
            </div>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (promoteEmail.trim()) setShowPromoteConfirm(true);
            }}
            className="flex items-center gap-2 w-full md:w-auto"
          >
            <input
              type="email"
              required
              placeholder="existing-user@company.com"
              value={promoteEmail}
              onChange={(e) => setPromoteEmail(e.target.value)}
              className="h-9 px-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40 w-full md:w-64"
            />
            <button
              type="submit"
              disabled={!promoteEmail.trim()}
              className="h-9 px-4 rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-medium shadow-sm transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              Promote
            </button>
          </form>
        </div>
      </SuperAdminCard>

      {/* Admins Table */}
      <SuperAdminCard className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center justify-between">
          <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] flex items-center gap-2">
            <Crown className="w-4 h-4 text-[#0071E3]" /> Platform Super Admins ({admins.length})
          </h2>
          <SuperAdminBadge tone="neutral">
            <Shield className="w-3 h-3" /> Self-revoke & last-admin protected
          </SuperAdminBadge>
        </div>

        {loading && !data ? (
          <SuperAdminLoadingBlock label="Loading Super Admin roster..." />
        ) : admins.length === 0 ? (
          <SuperAdminEmptyBlock title="No Super Admins found" icon={Crown} />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
              <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                <tr>
                  {[
                    'Name',
                    'Email',
                    'Status',
                    'Last Login',
                    'Created',
                    'Actions',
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
                {admins.map((admin) => {
                  const isSelf = currentUser?.id === admin.id;
                  const isLastActive = admin.isActive && activeCount <= 1;
                  const disabled = isSelf || isLastActive;

                  return (
                    <tr
                      key={admin.id}
                      className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                    >
                      <td className="px-5 py-3.5 text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {admin.fullName || '—'}
                        {isSelf && (
                          <span className="ml-2 text-[10px] text-[#0071E3] font-medium">
                            (You)
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-xs font-mono text-[#86868B]">
                        {admin.email}
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        <SuperAdminBadge tone={admin.isActive ? 'green' : 'neutral'}>
                          {admin.isActive ? 'Active' : 'Inactive'}
                        </SuperAdminBadge>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#86868B] font-number">
                        {admin.lastLoginAt ? formatDateTime(admin.lastLoginAt) : '—'}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#86868B] font-number">
                        {formatDate(admin.createdAt)}
                      </td>
                      <td className="px-5 py-3.5 text-right text-xs">
                        <button
                          type="button"
                          disabled={disabled}
                          title={
                            isSelf
                              ? 'Cannot revoke your own access'
                              : isLastActive
                                ? 'Cannot revoke the last active Super Admin'
                                : 'Revoke Super Admin privilege'
                          }
                          onClick={() => setRevokeTarget(admin)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-[#FF3B30]/30 text-[#FF3B30] hover:bg-[#FF3B30]/10 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          <UserMinus className="w-3 h-3" /> Revoke
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SuperAdminCard>

      {/* Platform Audit Activity */}
      {recentActivity.length > 0 && (
        <SuperAdminCard className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
            <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
              Recent Platform Admin Audit Trail
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
              <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                <tr>
                  {['Action', 'Actor', 'Target', 'Timestamp'].map((h, i) => (
                    <th
                      key={h}
                      className={`px-5 py-3 text-[11px] font-semibold text-[#86868B] uppercase tracking-wider ${
                        i === 3 ? 'text-right' : 'text-left'
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                {recentActivity.map((evt) => (
                  <tr key={evt.id}>
                    <td className="px-5 py-3 text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                      {formatAuditAction(evt.action)}
                    </td>
                    <td className="px-5 py-3 text-xs text-[#86868B]">
                      {evt.actor?.email || '—'}
                    </td>
                    <td className="px-5 py-3 text-xs text-[#86868B]">
                      {evt.metadata?.targetEmail ||
                        (evt.targetType ? formatEnumLabel(evt.targetType) : 'Platform')}
                    </td>
                    <td className="px-5 py-3 text-xs text-[#86868B] text-right font-number">
                      {formatDateTime(evt.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SuperAdminCard>
      )}

      <ConfirmModal
        isOpen={showPromoteConfirm}
        title="Confirm Super Admin Promotion"
        message={`Promote ${promoteEmail.trim()} to WITHUS Platform Super Admin? This grants platform-wide administrative visibility and is recorded in the platform audit trail.`}
        confirmLabel="Promote to Super Admin"
        isPending={mutating}
        onConfirm={handlePromote}
        onCancel={() => setShowPromoteConfirm(false)}
      />

      <ConfirmModal
        isOpen={Boolean(revokeTarget)}
        title="Revoke Super Admin Access"
        message={`Remove Super Admin privilege from ${revokeTarget?.email} and immediately revoke all of their active refresh tokens?`}
        confirmLabel="Revoke Access"
        danger
        isPending={mutating}
        onConfirm={handleRevoke}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
