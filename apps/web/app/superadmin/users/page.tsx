'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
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
  SuperAdminPagination,
  formatAuditAction,
  formatEnumLabel,
  getErrorMessage,
} from '../../../components/super-admin/SuperAdminUi';
import {
  Search,
  Shield,
  Calendar,
  RotateCcw,
  Activity,
  ExternalLink,
  Users,
} from 'lucide-react';

interface UserListRow {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  isSuperAdmin: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
  organizationMemberships?: {
    role: string;
    organization: { id: string; name: string; slug: string };
  }[];
}

interface UsersListResponse {
  data: UserListRow[];
  total: number;
  page: number;
  totalPages: number;
}

interface ActivityAuditRow {
  id: string;
  action: string;
  resourceType?: string | null;
  createdAt: string;
  actor?: { email?: string } | null;
  organization?: { name?: string } | null;
}

interface ActivityResponse {
  data: ActivityAuditRow[];
  total: number;
  page: number;
  totalPages: number;
}

function UsersContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user: currentUser } = useAuth();
  const { toast } = useToast();

  const isActivityTab = searchParams?.get('tab') === 'activity';

  const [data, setData] = useState<UsersListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [activityData, setActivityData] = useState<ActivityResponse | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [activityPage, setActivityPage] = useState(1);

  const [toggleTarget, setToggleTarget] = useState<UserListRow | null>(null);
  const [togglePending, setTogglePending] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const fetchUsers = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getUsers({
        page,
        limit: 15,
        search: debouncedSearch || undefined,
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        role: roleFilter !== 'ALL' ? roleFilter : undefined,
        from: fromDate ? new Date(`${fromDate}T00:00:00.000Z`).toISOString() : undefined,
        to: toDate ? new Date(`${toDate}T23:59:59.999Z`).toISOString() : undefined,
      });
      setData(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load platform users.'));
    } finally {
      setLoading(false);
    }
  }, [page, debouncedSearch, statusFilter, roleFilter, fromDate, toDate]);

  const fetchActivity = useCallback(async () => {
    try {
      setActivityLoading(true);
      setActivityError(null);
      const res = await superAdminApi.getGlobalAudit({
        page: activityPage,
        limit: 20,
      });
      setActivityData(res.data);
    } catch (e: unknown) {
      setActivityError(getErrorMessage(e, 'Failed to load user activity.'));
    } finally {
      setActivityLoading(false);
    }
  }, [activityPage]);

  useEffect(() => {
    if (isActivityTab) fetchActivity();
    else fetchUsers();
  }, [isActivityTab, fetchUsers, fetchActivity]);

  const confirmToggleStatus = async () => {
    if (!toggleTarget) return;
    try {
      setTogglePending(true);
      const nextActive = !toggleTarget.isActive;
      await superAdminApi.setUserStatus(toggleTarget.id, nextActive);
      toast(
        'success',
        `${toggleTarget.email} ${nextActive ? 'activated' : 'deactivated'}.`,
      );
      setToggleTarget(null);
      fetchUsers();
    } catch (e: unknown) {
      toast('error', getErrorMessage(e, 'Failed to update user status.'));
    } finally {
      setTogglePending(false);
    }
  };

  if (isActivityTab) {
    const events = activityData?.data || [];
    return (
      <div className="max-w-7xl mx-auto space-y-6">
        <SuperAdminPageHeader
          eyebrow="USER TELEMETRY"
          title="User Activity"
          description="Recent actions performed across all WITHUS organizations."
          actions={
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] rounded-lg shadow-sm">
                <button
                  type="button"
                  onClick={() => router.push('/superadmin/users')}
                  className="px-3 py-1 text-xs font-medium text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7] rounded-md"
                >
                  All Users
                </button>
                <button
                  type="button"
                  onClick={() => router.push('/superadmin/users?tab=activity')}
                  className="px-3 py-1 text-xs font-medium bg-[#0071E3] text-white rounded-md shadow-sm"
                >
                  User Activity
                </button>
              </div>
              <SuperAdminRefreshButton
                loading={activityLoading}
                onClick={fetchActivity}
              />
            </div>
          }
        />

        {activityError && (
          <SuperAdminErrorBanner message={activityError} onRetry={fetchActivity} />
        )}

        <SuperAdminCard className="overflow-hidden">
          {activityLoading && !activityData ? (
            <SuperAdminLoadingBlock label="Loading user activity..." />
          ) : !activityData || events.length === 0 ? (
            <SuperAdminEmptyBlock
              title="No recent user activity"
              icon={Activity}
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                  <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                    <tr>
                      {[
                        'Action',
                        'Actor Email',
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
                    {events.map((e) => (
                      <tr
                        key={e.id}
                        className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                      >
                        <td className="px-5 py-3.5 text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {formatAuditAction(e.action)}
                        </td>
                        <td className="px-5 py-3.5 text-xs text-[#86868B]">
                          {e.actor?.email || 'System'}
                        </td>
                        <td className="px-5 py-3.5 text-xs text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {e.organization?.name || '—'}
                        </td>
                        <td className="px-5 py-3.5 text-xs text-[#86868B]">
                          {e.resourceType ? formatEnumLabel(e.resourceType) : '—'}
                        </td>
                        <td className="px-5 py-3.5 text-xs text-[#86868B] text-right font-number">
                          {formatDateTime(e.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <SuperAdminPagination
                page={activityData.page}
                totalPages={activityData.totalPages}
                totalItems={activityData.total}
                itemLabel="events"
                onPageChange={setActivityPage}
              />
            </>
          )}
        </SuperAdminCard>
      </div>
    );
  }

  const users = data?.data || [];
  const isFiltered =
    Boolean(search) ||
    statusFilter !== 'ALL' ||
    roleFilter !== 'ALL' ||
    Boolean(fromDate) ||
    Boolean(toDate);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="IDENTITY DIRECTORY"
        title="Platform Users"
        description="All registered accounts, organization memberships, last login timestamps, and account status controls."
        actions={
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] rounded-lg shadow-sm">
              <button
                type="button"
                onClick={() => router.push('/superadmin/users')}
                className="px-3 py-1 text-xs font-medium bg-[#0071E3] text-white rounded-md shadow-sm"
              >
                All Users
              </button>
              <button
                type="button"
                onClick={() => router.push('/superadmin/users?tab=activity')}
                className="px-3 py-1 text-xs font-medium text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7] rounded-md"
              >
                User Activity
              </button>
            </div>
            <SuperAdminRefreshButton loading={loading} onClick={fetchUsers} />
          </div>
        }
      />

      <SuperAdminCard className="p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="relative md:col-span-5">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#86868B]" />
            <input
              type="text"
              placeholder="Search by full name or email address..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-9 pl-9 pr-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40 placeholder:text-[#86868B]"
            />
          </div>
          <div className="md:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="w-full h-9 px-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
            >
              <option value="ALL">All Statuses</option>
              <option value="ACTIVE">Active Accounts</option>
              <option value="INACTIVE">Inactive Accounts</option>
            </select>
          </div>
          <div className="md:col-span-3">
            <select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              className="w-full h-9 px-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
            >
              <option value="ALL">All Org Roles</option>
              <option value="OWNER">Owner</option>
              <option value="ADMIN">Admin</option>
              <option value="MEMBER">Member</option>
              <option value="NONE">Platform Only / Unassigned</option>
            </select>
          </div>
          <div className="md:col-span-1 flex justify-end">
            {isFiltered && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setDebouncedSearch('');
                  setStatusFilter('ALL');
                  setRoleFilter('ALL');
                  setFromDate('');
                  setToDate('');
                  setPage(1);
                }}
                className="h-9 px-3 w-full text-xs font-medium text-[#FF3B30] bg-[#FF3B30]/10 rounded-lg hover:bg-[#FF3B30]/15 flex items-center justify-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-3 border-t border-[#E5E5EA] dark:border-[#2C2C2E]">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#86868B]">
            <Calendar className="w-3.5 h-3.5" />
            <span>Joined Date:</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
              className="h-8 px-2.5 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
            />
            <span className="text-xs text-[#86868B]">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
              className="h-8 px-2.5 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
            />
          </div>
        </div>
      </SuperAdminCard>

      {error && <SuperAdminErrorBanner message={error} onRetry={fetchUsers} />}

      <SuperAdminCard className="overflow-hidden">
        {loading && !data ? (
          <SuperAdminLoadingBlock label="Loading users..." />
        ) : !data || users.length === 0 ? (
          <SuperAdminEmptyBlock
            title="No matching users found"
            description="Adjust search terms or role/status filters."
            icon={Users}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                  <tr>
                    {[
                      'User',
                      'Email',
                      'Workspaces',
                      'Status',
                      'Last Login',
                      'Joined',
                      'Access',
                      'Actions',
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
                  {users.map((u) => {
                    const memberships = u.organizationMemberships || [];
                    const displayName = u.fullName || u.email.split('@')[0] || 'User';
                    const isSelf = currentUser?.id === u.id;

                    return (
                      <tr
                        key={u.id}
                        className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                      >
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-2.5">
                            <div className="w-7 h-7 rounded-full bg-[#0071E3]/10 text-[#0071E3] flex items-center justify-center text-xs font-semibold">
                              {displayName[0]?.toUpperCase() || 'U'}
                            </div>
                            <span className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                              {displayName}
                            </span>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs font-mono text-[#86868B]">
                          {u.email}
                        </td>
                        <td className="px-5 py-3.5 text-xs">
                          {memberships.length === 0 ? (
                            <SuperAdminBadge>Platform Only</SuperAdminBadge>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {memberships.slice(0, 2).map((m) => (
                                <SuperAdminBadge key={m.organization.id} tone="neutral">
                                  {m.organization.name} · {m.role}
                                </SuperAdminBadge>
                              ))}
                              {memberships.length > 2 && (
                                <SuperAdminBadge tone="blue">
                                  +{memberships.length - 2}
                                </SuperAdminBadge>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                          <SuperAdminBadge tone={u.isActive ? 'green' : 'red'}>
                            {u.isActive ? 'Active' : 'Inactive'}
                          </SuperAdminBadge>
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B] font-number">
                          {u.lastLoginAt ? formatDate(u.lastLoginAt) : 'Never'}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B] font-number">
                          {formatDate(u.createdAt)}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                          {u.isSuperAdmin ? (
                            <SuperAdminBadge tone="blue">
                              <Shield className="w-3 h-3" /> Super Admin
                            </SuperAdminBadge>
                          ) : (
                            <SuperAdminBadge>Standard</SuperAdminBadge>
                          )}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-right text-xs">
                          <div className="inline-flex items-center gap-1.5">
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => setToggleTarget(u)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                                  u.isActive
                                    ? 'border-[#FF3B30]/30 text-[#FF3B30] hover:bg-[#FF3B30]/10'
                                    : 'border-[#34C759]/30 text-[#248A3D] dark:text-[#30D158] hover:bg-[#34C759]/10'
                                }`}
                              >
                                {u.isActive ? 'Disable' : 'Enable'}
                              </button>
                            )}
                            <Link
                              href={`/superadmin/users/${u.id}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] bg-white dark:bg-[#2C2C2E] border border-[#D2D2D7] dark:border-[#38383A] rounded-lg hover:bg-[#F5F5F7] dark:hover:bg-[#38383A] shadow-sm"
                            >
                              <ExternalLink className="w-3 h-3" /> Profile
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <SuperAdminPagination
              page={data.page}
              totalPages={data.totalPages}
              totalItems={data.total}
              itemLabel="users"
              onPageChange={setPage}
            />
          </>
        )}
      </SuperAdminCard>

      <ConfirmModal
        isOpen={Boolean(toggleTarget)}
        title={toggleTarget?.isActive ? 'Disable User Account' : 'Enable User Account'}
        message={
          toggleTarget?.isActive
            ? `Disabling ${toggleTarget?.email} will revoke all active refresh tokens and prevent sign-in.`
            : `Re-enabling ${toggleTarget?.email} allows them to sign in again.`
        }
        confirmLabel={toggleTarget?.isActive ? 'Disable User' : 'Enable User'}
        danger={Boolean(toggleTarget?.isActive)}
        isPending={togglePending}
        onConfirm={confirmToggleStatus}
        onCancel={() => setToggleTarget(null)}
      />
    </div>
  );
}

export default function SuperAdminUsersPage() {
  return (
    <Suspense fallback={<SuperAdminLoadingBlock label="Loading users..." />}>
      <UsersContent />
    </Suspense>
  );
}
