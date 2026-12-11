'use client';

import React from 'react';
import { AlertCircle, RefreshCw, Inbox } from 'lucide-react';
import clsx from 'clsx';

/**
 * Shared Apple HIG UI primitives for all /superadmin/* pages.
 * Keeps cards, headers, badges, tables, pagination, loading, and error states
 * consistent with DashboardShell & DashboardSummary.
 */

export function SuperAdminPageHeader({
  eyebrow = 'WITHUS GLOBAL ADMIN',
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2">
      <div>
        <div className="text-[11px] font-semibold text-[#86868B] dark:text-[#8E8E93] uppercase tracking-wider mb-0.5">
          {eyebrow}
        </div>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
          {title}
        </h1>
        {description && (
          <p className="text-xs sm:text-sm text-[#86868B] dark:text-[#8E8E93] mt-0.5 font-normal">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          {actions}
        </div>
      )}
    </div>
  );
}

export function SuperAdminCard({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        'bg-white dark:bg-[#1C1C1E] rounded-xl border border-[#E5E5EA] dark:border-[#2C2C2E] shadow-[0_1px_3px_rgba(0,0,0,0.03)]',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SuperAdminKpiCard({
  icon: Icon,
  label,
  value,
  sub,
  tone = 'blue',
}: {
  icon: React.ElementType;
  label: string;
  value: React.ReactNode;
  sub?: string;
  tone?: 'blue' | 'green' | 'amber' | 'red' | 'purple' | 'neutral';
}) {
  const toneStyles: Record<string, string> = {
    blue: 'bg-[#0071E3]/10 text-[#0071E3] dark:bg-[#0071E3]/20 dark:text-[#3898FF]',
    green: 'bg-[#34C759]/10 text-[#34C759]',
    amber: 'bg-[#FF9500]/10 text-[#FF9500]',
    red: 'bg-[#FF3B30]/10 text-[#FF3B30]',
    purple: 'bg-[#AF52DE]/10 text-[#AF52DE]',
    neutral: 'bg-[#F5F5F7] dark:bg-[#2C2C2E] text-[#1D1D1F] dark:text-[#F5F5F7]',
  };

  return (
    <SuperAdminCard className="p-5">
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-medium text-[#86868B] dark:text-[#8E8E93]">
          {label}
        </span>
        <div
          className={clsx(
            'w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0',
            toneStyles[tone],
          )}
        >
          <Icon className="w-4 h-4" />
        </div>
      </div>
      <div className="font-number text-2xl sm:text-3xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] tracking-tight leading-tight">
        {typeof value === 'number' ? value.toLocaleString() : value}
      </div>
      {sub && (
        <p className="text-xs text-[#86868B] dark:text-[#8E8E93] mt-1 font-normal">
          {sub}
        </p>
      )}
    </SuperAdminCard>
  );
}

export function SuperAdminBadge({
  children,
  tone = 'neutral',
}: {
  children: React.ReactNode;
  tone?: 'green' | 'amber' | 'red' | 'blue' | 'purple' | 'neutral';
}) {
  const cls: Record<string, string> = {
    green:
      'bg-[#34C759]/10 text-[#248A3D] dark:text-[#30D158] border-[#34C759]/20',
    amber:
      'bg-[#FF9500]/10 text-[#C93400] dark:text-[#FF9F0A] border-[#FF9500]/20',
    red: 'bg-[#FF3B30]/10 text-[#D70015] dark:text-[#FF453A] border-[#FF3B30]/20',
    blue: 'bg-[#0071E3]/10 text-[#0071E3] dark:text-[#3898FF] border-[#0071E3]/20',
    purple:
      'bg-[#AF52DE]/10 text-[#8944AB] dark:text-[#BF5AF2] border-[#AF52DE]/20',
    neutral:
      'bg-[#F5F5F7] dark:bg-[#2C2C2E] text-[#6E6E73] dark:text-[#AEAEB2] border-[#E5E5EA] dark:border-[#38383A]',
  };
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border',
        cls[tone],
      )}
    >
      {children}
    </span>
  );
}

export function SuperAdminRefreshButton({
  loading,
  onClick,
  label = 'Refresh',
}: {
  loading?: boolean;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] bg-white dark:bg-[#1C1C1E] hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] shadow-sm transition-colors disabled:opacity-50"
    >
      <RefreshCw className={clsx('w-3.5 h-3.5', loading && 'animate-spin')} />
      <span>{label}</span>
    </button>
  );
}

export function SuperAdminErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="rounded-xl border border-[#FF3B30]/25 bg-[#FF3B30]/10 p-4 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 text-xs font-medium text-[#D70015] dark:text-[#FF453A]">
        <AlertCircle className="w-4 h-4 flex-shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3 py-1 rounded-lg bg-white dark:bg-[#2C2C2E] border border-[#FF3B30]/25 text-xs font-medium text-[#D70015] dark:text-[#FF453A] hover:opacity-90 transition-opacity flex-shrink-0"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function SuperAdminLoadingBlock({
  label = 'Loading...',
}: {
  label?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-16 gap-3">
      <div className="w-6 h-6 border-2 border-[#0071E3] border-t-transparent rounded-full animate-spin" />
      <p className="text-xs font-medium text-[#86868B] dark:text-[#8E8E93]">
        {label}
      </p>
    </div>
  );
}

export function SuperAdminEmptyBlock({
  title,
  description,
  icon: Icon = Inbox,
}: {
  title: string;
  description?: string;
  icon?: React.ElementType;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
      <div className="w-10 h-10 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E] text-[#86868B] flex items-center justify-center mb-3">
        <Icon className="w-5 h-5" />
      </div>
      <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
        {title}
      </p>
      {description && (
        <p className="text-xs text-[#86868B] dark:text-[#8E8E93] mt-1 max-w-sm">
          {description}
        </p>
      )}
    </div>
  );
}

export function SuperAdminPagination({
  page,
  totalPages,
  totalItems,
  itemLabel = 'records',
  onPageChange,
}: {
  page: number;
  totalPages: number;
  totalItems?: number;
  itemLabel?: string;
  onPageChange: (nextPage: number) => void;
}) {
  const safeTotalPages = Math.max(1, totalPages);
  return (
    <div className="px-5 py-3 border-t border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center justify-between bg-[#F5F5F7]/50 dark:bg-[#2C2C2E]/30">
      <p className="text-xs font-normal text-[#86868B] dark:text-[#8E8E93]">
        Page{' '}
        <span className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
          {page}
        </span>{' '}
        of{' '}
        <span className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
          {safeTotalPages}
        </span>
        {typeof totalItems === 'number' && (
          <>
            {' '}
            ·{' '}
            <span className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] font-number">
              {totalItems.toLocaleString()}
            </span>{' '}
            {itemLabel}
          </>
        )}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
          className="px-3 py-1.5 text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] bg-white dark:bg-[#2C2C2E] border border-[#D2D2D7] dark:border-[#38383A] rounded-lg hover:bg-[#F5F5F7] dark:hover:bg-[#38383A] disabled:opacity-40 transition-colors"
        >
          Previous
        </button>
        <button
          type="button"
          disabled={page >= safeTotalPages}
          onClick={() => onPageChange(Math.min(safeTotalPages, page + 1))}
          className="px-3 py-1.5 text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] bg-white dark:bg-[#2C2C2E] border border-[#D2D2D7] dark:border-[#38383A] rounded-lg hover:bg-[#F5F5F7] dark:hover:bg-[#38383A] disabled:opacity-40 transition-colors"
        >
          Next
        </button>
      </div>
    </div>
  );
}

export function formatInr(amount: number | null | undefined): string {
  if (amount === null || amount === undefined) return '—';
  return `₹${amount.toLocaleString('en-IN')}`;
}

export function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message?: unknown }).message === 'string'
  ) {
    return (err as { message: string }).message;
  }
  return fallback;
}

