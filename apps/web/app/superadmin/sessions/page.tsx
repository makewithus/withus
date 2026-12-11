'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { superAdminApi } from '../../../lib/api/superadmin';
import { formatDate, formatDateTime } from '../../../lib/formatters';
import {
  SuperAdminPageHeader,
  SuperAdminCard,
  SuperAdminBadge,
  SuperAdminRefreshButton,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  SuperAdminEmptyBlock,
  SuperAdminPagination,
  formatEnumLabel,
  formatPlatformLabel,
  getErrorMessage,
} from '../../../components/super-admin/SuperAdminUi';
import {
  Search,
  Calendar,
  RotateCcw,
  MonitorCheck,
  Eye,
  Puzzle,
  Layers,
} from 'lucide-react';

const STATUS_OPTIONS = [
  { value: 'ALL', label: 'All Statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'PENDING_GRANT', label: 'Pending Grant' },
  { value: 'REVOKED', label: 'Revoked' },
  { value: 'REVOKE_FAILED', label: 'Revoke Failed' },
  { value: 'EXPIRED', label: 'Expired' },
];

const PERMISSION_OPTIONS = [
  { value: 'ALL', label: 'All Access Modes' },
  { value: 'EXTENSION', label: 'Extension Autofill' },
  { value: 'REVEAL', label: 'Portal Reveal' },
];

function statusTone(status: string): 'green' | 'amber' | 'red' | 'neutral' {
  switch (status) {
    case 'ACTIVE':
      return 'green';
    case 'PENDING_GRANT':
      return 'amber';
    case 'REVOKED':
    case 'REVOKE_FAILED':
      return 'red';
    default:
      return 'neutral';
  }
}

interface SessionListRow {
  id: string;
  status: string;
  scope: string;
  permission: string;
  capabilities?: unknown;
  maxReveals?: number | null;
  revealCount?: number;
  resolvedPlatform?: string | null;
  vaultName?: string | null;
  expiresAt: string;
  createdAt: string;
  organization?: { id: string; name: string } | null;
  grantor?: { email?: string } | null;
  grantee?: { email?: string } | null;
}

interface SessionsResponse {
  data: SessionListRow[];
  total: number;
  page: number;
  totalPages: number;
}

export default function SuperAdminSessionsPage() {
  const [data, setData] = useState<SessionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [permissionFilter, setPermissionFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const fetchSessions = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getSessions({
        page,
        limit: 15,
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        permission: permissionFilter !== 'ALL' ? permissionFilter : undefined,
        search: debouncedSearch || undefined,
        from: fromDate ? new Date(`${fromDate}T00:00:00.000Z`).toISOString() : undefined,
        to: toDate ? new Date(`${toDate}T23:59:59.999Z`).toISOString() : undefined,
      });
      setData(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load delegated sessions.'));
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, permissionFilter, debouncedSearch, fromDate, toDate]);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  const sessions = data?.data || [];
  const isFiltered =
    Boolean(search) ||
    statusFilter !== 'ALL' ||
    permissionFilter !== 'ALL' ||
    Boolean(fromDate) ||
    Boolean(toDate);

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setStatusFilter('ALL');
    setPermissionFilter('ALL');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="DELEGATED ACCESS CONTROL"
        title="Delegated Sessions"
        description="All delegated access grants across organizations, including extension-only sessions, capability modules, and revocation states."
        actions={
          <div className="flex items-center gap-2">
            {data && (
              <SuperAdminBadge tone="neutral">
                {data.total?.toLocaleString() ?? 0} total
              </SuperAdminBadge>
            )}
            <SuperAdminRefreshButton loading={loading} onClick={fetchSessions} />
          </div>
        }
      />

      <SuperAdminCard className="p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="relative md:col-span-5">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#86868B]" />
            <input
              type="text"
              placeholder="Search grantor, grantee, organization, or provider..."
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
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3">
            <select
              value={permissionFilter}
              onChange={(e) => {
                setPermissionFilter(e.target.value);
                setPage(1);
              }}
              className="w-full h-9 px-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
            >
              {PERMISSION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-1 flex justify-end">
            {isFiltered && (
              <button
                type="button"
                onClick={clearFilters}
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
            <span>Created Date:</span>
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

      {error && (
        <SuperAdminErrorBanner message={error} onRetry={fetchSessions} />
      )}

      <SuperAdminCard className="overflow-hidden">
        {loading && !data ? (
          <SuperAdminLoadingBlock label="Loading delegated sessions..." />
        ) : !data || sessions.length === 0 ? (
          <SuperAdminEmptyBlock
            title="No delegated sessions found"
            description="Adjust search keywords or filter selections."
            icon={MonitorCheck}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                  <tr>
                    {[
                      'Organization',
                      'Grantor → Grantee',
                      'Target / Platform',
                      'Mode & Modules',
                      'Reveals',
                      'Status',
                      'Expires',
                      'Created',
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
                  {sessions.map((s) => {
                    const caps = Array.isArray(s.capabilities)
                      ? s.capabilities
                      : null;
                    return (
                      <tr
                        key={s.id}
                        className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                      >
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {s.organization?.id ? (
                            <Link
                              href={`/superadmin/organizations/${s.organization.id}`}
                              className="hover:text-[#0071E3] transition-colors"
                            >
                              {s.organization.name}
                            </Link>
                          ) : (
                            'Global'
                          )}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs font-mono">
                          <span className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {s.grantor?.email || 'System'}
                          </span>
                          <span className="block text-[10px] text-[#86868B]">
                            → {s.grantee?.email || '—'}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <SuperAdminBadge
                              tone={s.resolvedPlatform ? 'blue' : 'neutral'}
                            >
                              {s.resolvedPlatform
                                ? formatPlatformLabel(s.resolvedPlatform)
                                : formatEnumLabel(s.scope)}
                            </SuperAdminBadge>
                            {s.vaultName && (
                              <span className="text-[11px] text-[#86868B]">
                                ({s.vaultName})
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {s.permission === 'EXTENSION' ? (
                              <SuperAdminBadge tone="purple">
                                <Puzzle className="w-3 h-3" /> Extension
                              </SuperAdminBadge>
                            ) : (
                              <SuperAdminBadge tone="blue">
                                <Eye className="w-3 h-3" /> Password Reveal
                              </SuperAdminBadge>
                            )}
                            {caps && caps.length > 0 && (
                              <SuperAdminBadge tone="neutral">
                                <Layers className="w-3 h-3" /> {caps.length} modules
                              </SuperAdminBadge>
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {s.revealCount ?? 0}
                          {s.maxReveals ? ` / ${s.maxReveals}` : ''}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                          <SuperAdminBadge tone={statusTone(s.status)}>
                            {formatEnumLabel(s.status)}
                          </SuperAdminBadge>
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B] font-number">
                          {formatDateTime(s.expiresAt)}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B] text-right font-number">
                          {formatDate(s.createdAt)}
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
              itemLabel="sessions"
              onPageChange={setPage}
            />
          </>
        )}
      </SuperAdminCard>
    </div>
  );
}
