'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { superAdminApi } from '../../../lib/api/superadmin';
import { formatDate } from '../../../lib/formatters';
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
  getErrorMessage,
} from '../../../components/super-admin/SuperAdminUi';
import {
  Search,
  ExternalLink,
  CheckCircle,
  XCircle,
  Building2,
  Calendar,
  RotateCcw,
} from 'lucide-react';

function planBadgeTone(plan?: string): 'blue' | 'purple' | 'neutral' {
  if (plan === 'BUSINESS') return 'purple';
  if (plan === 'PRO') return 'blue';
  return 'neutral';
}

interface OrgListRow {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  createdAt: string;
  subscription?: { plan?: string; status?: string } | null;
  owner?: { id: string; email: string; fullName?: string } | null;
  _count?: {
    members?: number;
    vaults?: number;
    delegatedSessions?: number;
  };
}

interface OrgsListResponse {
  data: OrgListRow[];
  total: number;
  page: number;
  totalPages: number;
}

export default function SuperAdminOrgsPage() {
  const [data, setData] = useState<OrgsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [planFilter, setPlanFilter] = useState('ALL');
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

  const fetchOrgs = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getOrganizations({
        page,
        limit: 15,
        search: debouncedSearch || undefined,
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        plan: planFilter !== 'ALL' ? planFilter : undefined,
        from: fromDate ? new Date(`${fromDate}T00:00:00.000Z`).toISOString() : undefined,
        to: toDate ? new Date(`${toDate}T23:59:59.999Z`).toISOString() : undefined,
      });
      setData(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load organizations.'));
    } finally {
      setLoading(false);
    }
  }, [page, debouncedSearch, statusFilter, planFilter, fromDate, toDate]);

  useEffect(() => {
    fetchOrgs();
  }, [fetchOrgs]);

  const orgs = data?.data || [];
  const isFiltered =
    Boolean(search) ||
    statusFilter !== 'ALL' ||
    planFilter !== 'ALL' ||
    Boolean(fromDate) ||
    Boolean(toDate);

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setStatusFilter('ALL');
    setPlanFilter('ALL');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="WORKSPACES & TENANTS"
        title="Organizations"
        description="All registered organizations, subscription tiers, member counts, and delegated access usage."
        actions={
          <div className="flex items-center gap-2">
            {data && (
              <SuperAdminBadge tone="neutral">
                {data.total?.toLocaleString() ?? 0} total
              </SuperAdminBadge>
            )}
            <SuperAdminRefreshButton loading={loading} onClick={fetchOrgs} />
          </div>
        }
      />

      <SuperAdminCard className="p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="relative md:col-span-5">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#86868B]" />
            <input
              type="text"
              placeholder="Search organization name or owner email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-9 pl-9 pr-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40 placeholder:text-[#86868B]"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={planFilter}
              onChange={(e) => {
                setPlanFilter(e.target.value);
                setPage(1);
              }}
              className="w-full h-9 px-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
            >
              <option value="ALL">All Plans</option>
              <option value="FREE">Free Plan</option>
              <option value="PRO">Pro Plan</option>
              <option value="BUSINESS">Business Plan</option>
            </select>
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
              <option value="ACTIVE">Active Only</option>
              <option value="INACTIVE">Inactive Only</option>
              <option value="NEW">New (Last 30 Days)</option>
              <option value="HIGH_USAGE">High Usage (5+ Sessions)</option>
              <option value="LOW_USAGE">Zero Sessions</option>
            </select>
          </div>

          <div className="md:col-span-1 flex justify-end">
            {isFiltered && (
              <button
                type="button"
                onClick={clearFilters}
                className="h-9 px-3 w-full text-xs font-medium text-[#FF3B30] bg-[#FF3B30]/10 rounded-lg hover:bg-[#FF3B30]/15 transition-colors flex items-center justify-center gap-1"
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

      {error && <SuperAdminErrorBanner message={error} onRetry={fetchOrgs} />}

      <SuperAdminCard className="overflow-hidden">
        {loading && !data ? (
          <SuperAdminLoadingBlock label="Loading organizations..." />
        ) : !data || orgs.length === 0 ? (
          <SuperAdminEmptyBlock
            title="No matching organizations found"
            description="Try adjusting your search or filter selections."
            icon={Building2}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                  <tr>
                    {[
                      'Organization',
                      'Primary Owner',
                      'Plan',
                      'Members',
                      'Vaults',
                      'Sessions',
                      'Status',
                      'Created',
                      'Action',
                    ].map((h, i) => (
                      <th
                        key={h}
                        className={`px-5 py-3 text-[11px] font-semibold text-[#86868B] uppercase tracking-wider ${
                          i === 8
                            ? 'text-right'
                            : i >= 3 && i <= 5
                              ? 'text-center'
                              : 'text-left'
                        }`}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                  {orgs.map((org) => {
                    const effectivePlan = org.subscription?.plan || 'FREE';
                    return (
                      <tr
                        key={org.id}
                        className="hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
                      >
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-[#0071E3]/10 text-[#0071E3] flex items-center justify-center flex-shrink-0">
                              <Building2 className="w-4 h-4" />
                            </div>
                            <div>
                              <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                                {org.name}
                              </p>
                              <p className="text-[10px] text-[#86868B]">
                                {org.slug}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs font-mono text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {org.owner?.email || (
                            <span className="text-[#86868B]">No Owner</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                          <SuperAdminBadge tone={planBadgeTone(effectivePlan)}>
                            {formatEnumLabel(effectivePlan)}
                          </SuperAdminBadge>
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs font-semibold text-center text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                          {org._count?.members ?? 0}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs font-semibold text-center text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                          {org._count?.vaults ?? 0}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs font-semibold text-center text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
                          {org._count?.delegatedSessions ?? 0}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs">
                          {org.isActive ? (
                            <SuperAdminBadge tone="green">
                              <CheckCircle className="w-3 h-3" /> Active
                            </SuperAdminBadge>
                          ) : (
                            <SuperAdminBadge tone="red">
                              <XCircle className="w-3 h-3" /> Inactive
                            </SuperAdminBadge>
                          )}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B] font-number">
                          {formatDate(org.createdAt)}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-right text-xs">
                          <Link
                            href={`/superadmin/organizations/${org.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] bg-white dark:bg-[#2C2C2E] border border-[#D2D2D7] dark:border-[#38383A] rounded-lg hover:bg-[#F5F5F7] dark:hover:bg-[#38383A] transition-colors shadow-sm"
                          >
                            <ExternalLink className="w-3 h-3" /> View Details
                          </Link>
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
              itemLabel="organizations"
              onPageChange={setPage}
            />
          </>
        )}
      </SuperAdminCard>
    </div>
  );
}
