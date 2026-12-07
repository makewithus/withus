'use client';

import React, { useMemo, useState } from 'react';
import { useVaults } from '../../hooks/useVaults';
import { VaultList } from './VaultList';
import { Loading } from '../common/Loading';
import { ErrorState } from '../common/ErrorState';
import { EmptyState } from '../common/EmptyState';
import { Modal } from '../common/Modal';
import { CreateVaultModal } from './CreateVaultModal';
import { Shield, Plus, ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import { useAuth } from '../../lib/auth/AuthContext';
import { hasPermission } from '../../lib/auth/permissions';
import { useComplianceStatus } from '../../hooks/useBilling';
import { billingApi } from '../../lib/api/billing';

const PAGE_SIZE = 20;
type VaultFilter = 'ALL' | 'MINE' | 'OWNER' | 'ADMIN' | 'MEMBER';

export function VaultListPage() {
  const { organization, user } = useAuth();
  const orgId = organization?.id || '';
  const role = (organization as any)?.role as string | undefined;
  const canCreateVault = hasPermission(role, 'VAULT_CREATE');
  const [page, setPage] = useState(1);
  const [ownerFilter, setOwnerFilter] = useState<VaultFilter>('ALL');
  const activeLimit = ownerFilter === 'ALL' ? PAGE_SIZE : 100;
  const activePage = ownerFilter === 'ALL' ? page : 1;
  const { data, isLoading, isError, refetch } = useVaults(orgId, activePage, activeLimit);
  const { status: compliance } = useComplianceStatus(orgId);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isAdminPromptOpen, setIsAdminPromptOpen] = useState(false);

  const vaults = useMemo(() => data?.items ?? [], [data?.items]);
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const filteredVaults = useMemo(() => {
    if (ownerFilter === 'ALL') return vaults;
    if (ownerFilter === 'MINE') {
      return vaults.filter((v) => v.createdBy && user?.id && v.createdBy === user.id);
    }
    return vaults.filter((v) => (v.ownerRole || 'OWNER') === ownerFilter);
  }, [vaults, ownerFilter, user?.id]);

  const handleOpenCreateVault = async () => {
    if (role === 'MEMBER' && orgId) {
      const currentCompliance =
        compliance ?? (await billingApi.getComplianceStatus(orgId).catch(() => null));
      if (
        currentCompliance?.plan === 'FREE' &&
        currentCompliance?.complianceState === 'PLATFORM_SELECTION_REQUIRED'
      ) {
        setIsAdminPromptOpen(true);
        return;
      }
    }
    setIsCreateOpen(true);
  };

  const adminPromptModal = (
    <Modal
      isOpen={isAdminPromptOpen}
      onClose={() => setIsAdminPromptOpen(false)}
      title="Platform Selection Required"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/40">
          <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
            Your workspace is on the <strong className="font-semibold">Free plan</strong> and only your workspace Admin can select or update the 2 allowed platforms. Please contact your Admin to complete platform selection before creating a vault.
          </p>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setIsAdminPromptOpen(false)}
            className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 rounded-lg transition-colors"
          >
            Got it
          </button>
        </div>
      </div>
    </Modal>
  );

  if (!organization) return <Loading message="Loading your workspace..." />;
  if (isLoading) return <Loading message="Loading your vaults..." />;
  if (isError) {
    return (
      <ErrorState
        title="Failed to load vaults"
        message="We encountered an error while communicating with the Vault service."
        onRetry={() => refetch()}
      />
    );
  }

  if (vaults.length === 0 && page === 1) {
    return (
      <>
        <div className="max-w-md mx-auto pt-10">
          <div className="rounded-[28px] p-8 bg-white/80 dark:bg-white/[0.06] backdrop-blur-xl border border-zinc-200/80 dark:border-white/15 shadow-sm text-center">
            <EmptyState
              title="No Vaults Found"
              description="Create your first secure vault to start storing encrypted secrets with scoped delegated access."
              icon={<Shield className="w-6 h-6 text-sky-500" />}
              actionLabel={canCreateVault ? 'Create Vault' : undefined}
              onAction={canCreateVault ? handleOpenCreateVault : undefined}
            />
          </div>
        </div>
        {canCreateVault && (
          <CreateVaultModal orgId={orgId} isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} />
        )}
        {adminPromptModal}
      </>
    );
  }

  return (
    <>
      <div className="space-y-6 w-full max-w-7xl mx-auto">
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-2">
          <div>
            <div className="text-[11px] font-semibold text-[#86868B] dark:text-[#8E8E93] uppercase tracking-wider mb-0.5">
              CREDENTIAL STORAGE
            </div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
              Secure Vaults
            </h2>
            <p className="text-xs sm:text-sm text-[#86868B] dark:text-[#8E8E93] mt-0.5 font-normal">
              Store and manage credentials for workspace services and delegated team access.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-shrink-0">
            <select
              aria-label="Filter vaults by owner"
              value={ownerFilter}
              onChange={(e) => {
                setOwnerFilter(e.target.value as VaultFilter);
                setPage(1);
              }}
              className="px-3 py-2 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] bg-white dark:bg-[#1C1C1E] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] outline-none focus:ring-2 focus:ring-[#0071E3]/25 transition-colors shadow-sm cursor-pointer"
            >
              <option value="ALL">All Vaults</option>
              <option value="MINE">My Vaults</option>
              <option value="OWNER">Owner Vaults</option>
              <option value="ADMIN">Admin Vaults</option>
              <option value="MEMBER">Member Vaults</option>
            </select>

            {canCreateVault && (
              <button
                onClick={handleOpenCreateVault}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-medium shadow-sm transition-colors flex-shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Vault</span>
              </button>
            )}
          </div>
        </div>

        {/* Vault Grid */}
        {filteredVaults.length === 0 ? (
          <div className="max-w-md mx-auto pt-6">
            <div className="rounded-[24px] p-8 bg-white/80 dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/15 shadow-sm text-center">
              <EmptyState
                title="No Matching Vaults"
                description="No vaults match the selected filter in this workspace."
                icon={<Shield className="w-6 h-6 text-sky-500" />}
                actionLabel="Show All Vaults"
                onAction={() => setOwnerFilter('ALL')}
              />
            </div>
          </div>
        ) : (
          <VaultList vaults={filteredVaults} />
        )}

        {/* Pagination */}
        {ownerFilter === 'ALL' && totalPages > 1 && (
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-zinc-200/80 dark:border-white/10">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-zinc-200 dark:border-white/15 bg-white/70 dark:bg-white/[0.06] text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-white dark:hover:bg-white/[0.12] transition-all disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Previous</span>
            </button>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 font-bold min-w-[60px] text-center">
              {page} / {totalPages}
            </span>
            <button
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-zinc-200 dark:border-white/15 bg-white/70 dark:bg-white/[0.06] text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-white dark:hover:bg-white/[0.12] transition-all disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {canCreateVault && (
        <CreateVaultModal orgId={orgId} isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} />
      )}
      {adminPromptModal}
    </>
  );
}
