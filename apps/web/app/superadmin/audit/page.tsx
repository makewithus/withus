'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { superAdminApi } from '../../../lib/api/superadmin';
import { formatDateTime } from '../../../lib/formatters';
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
  Shield,
  Search,
  Calendar,
  RotateCcw,
  LogIn,
  AlertTriangle,
  Crown,
} from 'lucide-react';

type AuditView = 'org' | 'login' | 'security' | 'platform';

const TABS: { key: AuditView; label: string; href: string }[] = [
  { key: 'org', label: 'Org Audit Logs', href: '/superadmin/audit' },
  {
    key: 'login',
    label: 'Login Activity',
    href: '/superadmin/audit?tab=login',
  },
  {
    key: 'security',
    label: 'Security Events',
    href: '/superadmin/audit?tab=security',
  },
  {
    key: 'platform',
    label: 'Super Admin Log',
    href: '/superadmin/audit?tab=platform',
  },
];

function viewDescription(view: AuditView): { title: string; desc: string; icon: React.ElementType } {
  switch (view) {
    case 'login':
      return {
        title: 'Login Activity',
        desc: 'User authentication events (email/password logins, Google sign-ins, resets, failures).',
        icon: LogIn,
      };
    case 'security':
      return {
        title: 'Security Events',
        desc: 'Revocations, rejections, payment failures, integration errors, and access denials.',
        icon: AlertTriangle,
      };
    case 'platform':
      return {
        title: 'Super Admin Audit Log',
        desc: 'Platform-level administrative views and actions recorded in PlatformAuditEvent.',
        icon: Crown,
      };
    default:
      return {
        title: 'Audit Logs',
        desc: 'Organization-level security audit trail across all WITHUS tenants.',
        icon: Shield,
      };
  }
}

interface AuditListRow {
  id: string;
  action: string;
  resourceType?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  ipAddress?: string | null;
  createdAt: string;
  actor?: { email?: string } | null;
  organization?: { name?: string } | null;
}

interface AuditResponse {
  data: AuditListRow[];
  total: number;
  page: number;
  totalPages: number;
}

function AuditContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const tabParam = searchParams?.get('tab');
  const activeView: AuditView =
    tabParam === 'login' ||
    tabParam === 'security' ||
    tabParam === 'platform'
      ? tabParam
      : 'org';

  const [data, setData] = useState<AuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [activeView]);

  const fetchAudit = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const startDate = fromDate
        ? new Date(`${fromDate}T00:00:00.000Z`).toISOString()
        : undefined;
      const endDate = toDate
        ? new Date(`${toDate}T23:59:59.999Z`).toISOString()
        : undefined;

      const res =
        activeView === 'platform'
          ? await superAdminApi.getPlatformAudit({
              page,
              limit: 20,
              search: debouncedSearch || undefined,
              startDate,
              endDate,
            })
          : await superAdminApi.getGlobalAudit({
              page,
              limit: 20,
              tab: activeView,
              search: debouncedSearch || undefined,
              startDate,
              endDate,
            });
      setData(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load audit events.'));
    } finally {
      setLoading(false);
    }
  }, [activeView, page, debouncedSearch, fromDate, toDate]);

  useEffect(() => {
    fetchAudit();
  }, [fetchAudit]);

  const meta = viewDescription(activeView);
  const isPlatform = activeView === 'platform';
  const events = data?.data || [];
  const isFiltered = Boolean(search) || Boolean(fromDate) || Boolean(toDate);

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="SECURITY & COMPLIANCE LOGS"
        title={meta.title}
        description={meta.desc}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] rounded-lg shadow-sm">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => router.push(t.href)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    activeView === t.key
                      ? 'bg-[#0071E3] text-white shadow-sm'
                      : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <SuperAdminRefreshButton loading={loading} onClick={fetchAudit} />
          </div>
        }
      />

      <SuperAdminCard className="p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="relative md:col-span-10">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#86868B]" />
            <input
              type="text"
              placeholder={
                isPlatform
                  ? 'Search superadmin action, target type, or admin email...'
                  : 'Search action, actor email, organization, or resource type...'
              }
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-9 pl-9 pr-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40 placeholder:text-[#86868B]"
            />
          </div>
          <div className="md:col-span-2 flex justify-end">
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
            <span>Date Range:</span>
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

      {error && <SuperAdminErrorBanner message={error} onRetry={fetchAudit} />}

      <SuperAdminCard className="overflow-hidden">
        {loading && !data ? (
          <SuperAdminLoadingBlock label="Loading audit log..." />
        ) : !data || events.length === 0 ? (
          <SuperAdminEmptyBlock
            title="No audit events found"
            description="No events match your current tab or date/search filters."
            icon={meta.icon}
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
                      isPlatform ? 'Target' : 'Organization',
                      isPlatform ? 'IP Address' : 'Resource',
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
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <SuperAdminBadge
                          tone={
                            activeView === 'security'
                              ? 'red'
                              : activeView === 'login'
                                ? 'blue'
                                : 'neutral'
                          }
                        >
                          <span>{formatAuditAction(e.action)}</span>
                        </SuperAdminBadge>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {e.actor?.email || 'System'}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {isPlatform
                          ? e.targetType
                            ? formatEnumLabel(e.targetType)
                            : 'Platform'
                          : e.organization?.name || '—'}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#86868B]">
                        {isPlatform
                          ? e.ipAddress || '—'
                          : e.resourceType
                            ? formatEnumLabel(e.resourceType)
                            : '—'}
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
              page={data.page}
              totalPages={data.totalPages}
              totalItems={data.total}
              itemLabel="events"
              onPageChange={setPage}
            />
          </>
        )}
      </SuperAdminCard>
    </div>
  );
}

export default function SuperAdminAuditPage() {
  return (
    <Suspense fallback={<SuperAdminLoadingBlock label="Loading audit log..." />}>
      <AuditContent />
    </Suspense>
  );
}
