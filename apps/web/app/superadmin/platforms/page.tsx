'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { superAdminApi } from '../../../lib/api/superadmin';
import { formatDateTime } from '../../../lib/formatters';
import {
  SuperAdminPageHeader,
  SuperAdminCard,
  SuperAdminKpiCard,
  SuperAdminBadge,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  SuperAdminEmptyBlock,
  SuperAdminPagination,
  formatAuditAction,
  formatPlatformLabel,
  getErrorMessage,
} from '../../../components/super-admin/SuperAdminUi';
import {
  Puzzle,
  Zap,
  Activity,
  CheckCircle2,
  Clock,
  Info,
  Globe,
  GitBranch,
  Triangle,
  Mail,
  ShoppingBag,
  CreditCard,
  Wallet,
  Share2,
  Landmark,
  ShieldCheck,
  FileText,
  Search,
  Key,
  Server,
  Shield,
  Layers,
} from 'lucide-react';

type AutofillSupport = 'full' | 'partial' | 'manual_step';

type VaultPlatform = {
  id: string;
  name: string;
  category: string;
  autofillSupport: AutofillSupport;
  nativeApiIntegration: boolean;
  otpSupport: boolean;
  otpType?: string;
  skipAutoSubmit?: boolean;
  limitations: string | null;
  vaultCount: number;
  orgAdoptionCount: number;
  freeSelectionCount: number;
  totalSessionCount: number;
  activeSessionCount: number;
  activePresenceCount: number;
  integrationConnections: {
    total: number;
    active: number;
    failed: number;
    disconnected: number;
  } | null;
};

type IntegrationStat = {
  provider: string;
  total: number;
  active: number;
  failed: number;
  disconnected: number;
  healthRate: number;
  orgs: number;
  sessions: number;
  sessions15d: number;
};

function PlatformBrandIcon({ platformId }: { platformId: string }) {
  switch (platformId) {
    case 'GITHUB':
      return (
        <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 flex items-center justify-center flex-shrink-0">
          <GitBranch className="w-5 h-5" />
        </div>
      );
    case 'VERCEL':
      return (
        <div className="w-10 h-10 rounded-xl bg-black text-white dark:bg-zinc-100 dark:text-black flex items-center justify-center flex-shrink-0">
          <Triangle className="w-4 h-4 fill-current" />
        </div>
      );
    case 'GODADDY':
      return (
        <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center flex-shrink-0">
          <Globe className="w-5 h-5" />
        </div>
      );
    case 'GMAIL':
      return (
        <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center flex-shrink-0">
          <Mail className="w-5 h-5" />
        </div>
      );
    case 'SHOPIFY':
      return (
        <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center flex-shrink-0">
          <ShoppingBag className="w-5 h-5" />
        </div>
      );
    case 'STRIPE':
      return (
        <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center flex-shrink-0">
          <CreditCard className="w-5 h-5" />
        </div>
      );
    case 'RAZORPAY':
      return (
        <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center flex-shrink-0">
          <Wallet className="w-5 h-5" />
        </div>
      );
    case 'LINKEDIN':
      return (
        <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center flex-shrink-0">
          <Share2 className="w-5 h-5" />
        </div>
      );
    case 'MCA':
      return (
        <div className="w-10 h-10 rounded-xl bg-amber-600 text-white flex items-center justify-center flex-shrink-0">
          <Landmark className="w-5 h-5" />
        </div>
      );
    case 'GST':
      return (
        <div className="w-10 h-10 rounded-xl bg-orange-600 text-white flex items-center justify-center flex-shrink-0">
          <ShieldCheck className="w-5 h-5" />
        </div>
      );
    case 'UDYAM':
      return (
        <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center flex-shrink-0">
          <FileText className="w-5 h-5" />
        </div>
      );
    case 'INCOMETAX':
      return (
        <div className="w-10 h-10 rounded-xl bg-[#0071E3] text-white flex items-center justify-center flex-shrink-0">
          <Landmark className="w-5 h-5" />
        </div>
      );
    default:
      return (
        <div className="w-10 h-10 rounded-xl bg-zinc-800 text-white flex items-center justify-center flex-shrink-0">
          <Server className="w-5 h-5" />
        </div>
      );
  }
}

function AutofillBadge({ level }: { level: AutofillSupport }) {
  if (level === 'full') {
    return (
      <SuperAdminBadge tone="green">
        <CheckCircle2 className="w-3 h-3" /> Full Autofill
      </SuperAdminBadge>
    );
  }
  if (level === 'partial') {
    return (
      <SuperAdminBadge tone="amber">
        <Clock className="w-3 h-3" /> Module / Multi-Step
      </SuperAdminBadge>
    );
  }
  return (
    <SuperAdminBadge tone="blue">
      <Info className="w-3 h-3" /> Fill + Manual Step
    </SuperAdminBadge>
  );
}

function PlatformEcosystemTab() {
  const [platforms, setPlatforms] = useState<VaultPlatform[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');

  const fetchEcosystem = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getPlatformEcosystem();
      setPlatforms(res.data?.platforms || []);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load platform ecosystem data.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEcosystem();
  }, [fetchEcosystem]);

  const categories = useMemo(() => {
    return ['all', ...Array.from(new Set(platforms.map((p) => p.category)))];
  }, [platforms]);

  const filteredPlatforms = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return platforms.filter((p) => {
      const hitSearch =
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q);
      const hitCategory =
        selectedCategory === 'all' || p.category === selectedCategory;
      return hitSearch && hitCategory;
    });
  }, [platforms, searchQuery, selectedCategory]);

  if (loading && !platforms.length) {
    return <SuperAdminLoadingBlock label="Loading WITHUS 12-platform ecosystem..." />;
  }

  return (
    <div className="space-y-6">
      {error && <SuperAdminErrorBanner message={error} onRetry={fetchEcosystem} />}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <SuperAdminKpiCard
          icon={Layers}
          label="Official Platforms"
          value={platforms.length}
          sub="WITHUS_VAULT_PLATFORMS catalog"
          tone="blue"
        />
        <SuperAdminKpiCard
          icon={Zap}
          label="Native API Providers"
          value={platforms.filter((p) => p.nativeApiIntegration).length}
          sub="OAuth + automated API revocation"
          tone="purple"
        />
        <SuperAdminKpiCard
          icon={CheckCircle2}
          label="Full Autofill"
          value={platforms.filter((p) => p.autofillSupport === 'full').length}
          sub="Extension auto-fill + submit"
          tone="green"
        />
        <SuperAdminKpiCard
          icon={Shield}
          label="Email OTP Supported"
          value={platforms.filter((p) => p.otpSupport).length}
          sub="Automated Gmail OTP relay"
          tone="amber"
        />
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#86868B]" />
          <input
            type="text"
            placeholder="Search platform name, ID, or category..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-9 pl-9 pr-3 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                selectedCategory === cat
                  ? 'bg-[#0071E3] text-white shadow-sm'
                  : 'bg-white dark:bg-[#1C1C1E] text-[#86868B] border border-[#E5E5EA] dark:border-[#2C2C2E] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7]'
              }`}
            >
              {cat === 'all' ? 'All Categories' : cat}
            </button>
          ))}
        </div>
      </div>

      {filteredPlatforms.length === 0 ? (
        <SuperAdminEmptyBlock
          title="No matching platforms"
          description="Adjust your search query or category filter."
          icon={Search}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredPlatforms.map((p) => (
            <SuperAdminCard key={p.id} className="p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <PlatformBrandIcon platformId={p.id} />
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] truncate">
                        {p.name}
                      </h3>
                      <p className="text-[11px] text-[#86868B]">{p.category}</p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <AutofillBadge level={p.autofillSupport} />
                  {p.nativeApiIntegration ? (
                    <SuperAdminBadge tone="purple">
                      <Zap className="w-3 h-3" /> Native API
                    </SuperAdminBadge>
                  ) : (
                    <SuperAdminBadge tone="neutral">
                      <Key className="w-3 h-3" /> Vault Autofill
                    </SuperAdminBadge>
                  )}
                  {p.otpSupport && (
                    <SuperAdminBadge tone="blue">{p.otpType || 'OTP'}</SuperAdminBadge>
                  )}
                </div>

                {p.limitations && (
                  <p className="text-[11px] text-[#86868B] leading-relaxed bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 p-2.5 rounded-lg">
                    {p.limitations}
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-[#E5E5EA] dark:border-[#2C2C2E] grid grid-cols-4 gap-2 text-center">
                <div>
                  <p className="text-[10px] text-[#86868B]">Vaults</p>
                  <p className="text-xs font-semibold font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {p.vaultCount}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-[#86868B]">Orgs</p>
                  <p className="text-xs font-semibold font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {p.orgAdoptionCount}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-[#86868B]">Sessions</p>
                  <p className="text-xs font-semibold font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {p.activeSessionCount}/{p.totalSessionCount}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-[#86868B]">Live</p>
                  <p className="text-xs font-semibold font-number text-[#34C759]">
                    {p.activePresenceCount}
                  </p>
                </div>
              </div>
            </SuperAdminCard>
          ))}
        </div>
      )}
    </div>
  );
}

interface IntegrationAuditRow {
  id: string;
  action: string;
  createdAt: string;
  organization?: { name?: string } | null;
  actor?: { email?: string } | null;
}

interface IntegrationConnectionsResponse {
  stats: IntegrationStat[];
  recentActivity: IntegrationAuditRow[];
}

function IntegrationConnectionsTab() {
  const [data, setData] = useState<IntegrationConnectionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const fetchStats = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getPlatformStats();
      setData(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load native integration stats.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  if (loading && !data) {
    return <SuperAdminLoadingBlock label="Loading native integration metrics..." />;
  }

  const stats = data?.stats || [];
  const recentActivity = data?.recentActivity || [];
  const mostPopular15d = [...stats].sort((a, b) => b.sessions15d - a.sessions15d)[0];
  const added15d = recentActivity.filter((e) => e.action === 'integration.connected').length;
  const removed15d = recentActivity.filter((e) => e.action === 'integration.disconnected').length;

  const LIMIT = 10;
  const totalPages = Math.max(1, Math.ceil(recentActivity.length / LIMIT));
  const paginatedActivity = recentActivity.slice((page - 1) * LIMIT, page * LIMIT);

  return (
    <div className="space-y-6">
      {error && <SuperAdminErrorBanner message={error} onRetry={fetchStats} />}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <SuperAdminKpiCard
          icon={Zap}
          label="Top Provider (15d)"
          value={
            mostPopular15d?.provider
              ? formatPlatformLabel(mostPopular15d.provider)
              : '—'
          }
          sub={`${mostPopular15d?.sessions15d ?? 0} sessions in last 15d`}
          tone="blue"
        />
        <SuperAdminKpiCard
          icon={CheckCircle2}
          label="Connected (15d)"
          value={added15d}
          sub="New integration connections"
          tone="green"
        />
        <SuperAdminKpiCard
          icon={Clock}
          label="Disconnected (15d)"
          value={removed15d}
          sub="Manual disconnects"
          tone="amber"
        />
        <SuperAdminKpiCard
          icon={Activity}
          label="Total Active Orgs"
          value={stats.reduce((s, x) => s + x.orgs, 0)}
          sub="Distinct orgs across 4 native providers"
          tone="purple"
        />
      </div>

      {/* Health Rates (excludes intentional disconnects) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((stat) => (
          <SuperAdminCard key={stat.provider} className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                {formatPlatformLabel(stat.provider)}
              </span>
              <span
                className={`text-xs font-semibold font-number ${
                  stat.healthRate >= 80 ? 'text-[#34C759]' : 'text-[#FF3B30]'
                }`}
              >
                {stat.healthRate}%
              </span>
            </div>
            <div className="w-full h-1.5 bg-[#F5F5F7] dark:bg-[#2C2C2E] rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  stat.healthRate >= 80 ? 'bg-[#34C759]' : 'bg-[#FF3B30]'
                }`}
                style={{ width: `${stat.healthRate}%` }}
              />
            </div>
            <div className="text-[11px] text-[#86868B] font-number flex justify-between">
              <span>{stat.active} active · {stat.failed} error</span>
              <span>{stat.orgs} orgs · {stat.sessions} total</span>
            </div>
          </SuperAdminCard>
        ))}
      </div>

      <SuperAdminCard className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center justify-between">
          <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
            Recent Integration Audit Activity (15 Days)
          </h2>
          <span className="text-xs text-[#86868B] font-number">
            {recentActivity.length} events
          </span>
        </div>
        {recentActivity.length === 0 ? (
          <SuperAdminEmptyBlock title="No integration connection activity in last 15 days" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                  <tr>
                    {['Action', 'Organization', 'Actor', 'Timestamp'].map((h, i) => (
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
                  {paginatedActivity.map((e) => (
                    <tr key={e.id}>
                      <td className="px-5 py-3 text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {formatAuditAction(e.action)}
                      </td>
                      <td className="px-5 py-3 text-xs text-[#86868B]">
                        {e.organization?.name || '—'}
                      </td>
                      <td className="px-5 py-3 text-xs text-[#86868B]">
                        {e.actor?.email || '—'}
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
              page={page}
              totalPages={totalPages}
              onPageChange={setPage}
            />
          </>
        )}
      </SuperAdminCard>
    </div>
  );
}

function PlatformsContent() {
  const searchParams = useSearchParams();
  const isConnectionsTab = searchParams?.get('tab') === 'connections';

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="WITHUS ECOSYSTEM"
        title="WITHUS Platforms"
        description={
          isConnectionsTab
            ? 'Native API/OAuth providers supporting automated delegated access revocation.'
            : 'All 12 official WITHUS Vault & Extension platforms enriched with live DB metrics.'
        }
        actions={
          <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] rounded-lg shadow-sm">
            <Link
              href="/superadmin/platforms"
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 ${
                !isConnectionsTab
                  ? 'bg-[#0071E3] text-white shadow-sm'
                  : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7]'
              }`}
            >
              <Puzzle className="w-3.5 h-3.5" />
              Ecosystem (12)
            </Link>
            <Link
              href="/superadmin/platforms?tab=connections"
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 ${
                isConnectionsTab
                  ? 'bg-[#0071E3] text-white shadow-sm'
                  : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7]'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              Native API (4)
            </Link>
          </div>
        }
      />

      {isConnectionsTab ? (
        <IntegrationConnectionsTab />
      ) : (
        <PlatformEcosystemTab />
      )}
    </div>
  );
}

export default function SuperAdminPlatformsPage() {
  return (
    <Suspense fallback={<SuperAdminLoadingBlock label="Loading platforms..." />}>
      <PlatformsContent />
    </Suspense>
  );
}
