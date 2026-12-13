'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  RefreshCw,
  Inbox,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  TrendingUp,
  BarChart3,
  Activity,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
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
    <SuperAdminCard className="p-5 h-full flex flex-col justify-between">
      <div className="flex items-center justify-between mb-3 gap-2">
        <span className="text-xs font-medium text-[#86868B] dark:text-[#8E8E93] leading-snug">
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
      <div>
        <div className="font-number text-2xl sm:text-3xl font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] tracking-tight leading-tight">
          {typeof value === 'number' ? value.toLocaleString() : value}
        </div>
        {sub && (
          <p className="text-xs text-[#86868B] dark:text-[#8E8E93] mt-1 font-normal leading-relaxed">
            {sub}
          </p>
        )}
      </div>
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

export function formatCompactInr(amount: number): string {
  if (amount >= 100_000) {
    return `₹${(amount / 100_000).toFixed(1).replace(/\.0$/, '')}L`;
  }
  if (amount >= 1_000) {
    return `₹${(amount / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `₹${amount}`;
}

const GATEWAY_CODE_LABELS: Record<string, string> = {
  AUTHORIZATION_FAILED: 'Payment authorization failed',
  AUTHENTICATION_FAILED: 'Bank authentication failed',
  INSUFFICIENT_FUNDS: 'Insufficient funds',
  CARD_EXPIRED: 'Card expired',
  USER_DROPPED: 'Checkout cancelled before completion',
  MANDATE_REVOKED: 'Auto-debit mandate revoked',
  MISSING_MANDATORY_PARAMETER: 'Missing required payment gateway parameter',
  INVALID_REQUEST: 'Invalid payment request',
  GATEWAY_ERROR: 'Payment gateway error',
  TIMEOUT: 'Payment gateway request timed out',
};

export function formatGatewayReason(raw: string | null | undefined): string {
  if (!raw) return '—';
  const trimmed = raw.trim();
  if (!trimmed) return '—';

  const upperCode = trimmed.toUpperCase();
  if (GATEWAY_CODE_LABELS[upperCode]) {
    return GATEWAY_CODE_LABELS[upperCode];
  }

  const jsonStart = trimmed.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart)) as {
        error_info?: {
          code?: string;
          user_message?: string;
          developer_message?: string;
          message?: string;
          fields?: Array<{ field_name?: string }>;
        };
        message?: string;
        error?: string;
      };
      const info = parsed?.error_info;
      const fields = (info?.fields || [])
        .map((f) => f.field_name?.replace(/_/g, ' ').trim())
        .filter(Boolean);
      const code = info?.code?.toUpperCase();
      if (fields.length > 0 && code === 'MISSING_MANDATORY_PARAMETER') {
        return `Payment gateway configuration issue: missing ${fields.join(', ')}`;
      }
      if (info?.user_message) return info.user_message;
      if (code && GATEWAY_CODE_LABELS[code]) {
        return fields.length > 0
          ? `${GATEWAY_CODE_LABELS[code]} (${fields.join(', ')})`
          : GATEWAY_CODE_LABELS[code];
      }
      if (info?.developer_message || info?.message || parsed?.message || parsed?.error) {
        return String(
          info?.developer_message || info?.message || parsed?.message || parsed?.error,
        );
      }
      return 'Payment gateway rejected the transaction';
    } catch {
      const codeMatch = trimmed.match(/"code"\s*:\s*"([A-Z0-9_]+)"/i);
      const fieldMatch = trimmed.match(/"field_name"\s*:\s*"([^"]+)"/i);
      const code = codeMatch?.[1]?.toUpperCase();
      const field = fieldMatch?.[1]?.replace(/_/g, ' ').trim();
      if (code === 'MISSING_MANDATORY_PARAMETER' && field) {
        return `Payment gateway configuration issue: missing ${field}`;
      }
      if (code && GATEWAY_CODE_LABELS[code]) {
        return field
          ? `${GATEWAY_CODE_LABELS[code]} (${field})`
          : GATEWAY_CODE_LABELS[code];
      }
      const userMsgMatch = trimmed.match(/"user_message"\s*:\s*"([^"]+)"/i);
      if (userMsgMatch?.[1]) return userMsgMatch[1];
      return 'Payment gateway error during transaction processing';
    }
  }

  const cleaned = trimmed
    .replace(
      /\bHDFC API\s+(GET|POST|PUT|PATCH|DELETE)\s+\S+\s+returned\s+\d+:?\s*/gi,
      'Payment gateway error: ',
    )
    .replace(/\bhttps?:\/\/\S+/gi, '')
    .trim();

  return cleaned || 'Gateway request failed';
}

const ENUM_LABELS: Record<string, string> = {
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
  PENDING: 'Pending',
  PENDING_GRANT: 'Pending Grant',
  REVOKED: 'Revoked',
  REVOKE_FAILED: 'Revoke Failed',
  EXPIRED: 'Expired',
  FAILED: 'Failed',
  SUCCESS: 'Success',
  REFUNDED: 'Refunded',
  DISCONNECTED: 'Disconnected',
  ERROR: 'Error',
  PAST_DUE: 'Past Due',
  CANCELLED: 'Cancelled',
  COMPLIANT: 'Compliant',
  PLATFORM_SELECTION_REQUIRED: 'Platform Pick Required',
  TEAM_CLEANUP_REQUIRED: 'Team Cleanup Required',
  FREE: 'Free',
  PRO: 'Pro',
  BUSINESS: 'Business',
  MONTHLY: 'Monthly',
  ANNUAL: 'Annual',
  MANDATE_REGISTRATION: 'Mandate Setup',
  RECURRING_EXECUTION: 'Auto-Renewal',
  ONE_TIME: 'One-Time Payment',
  SEAT_UPGRADE: 'Seat Upgrade',
  PENDING_ROTATION: 'Pending Rotation',
  DELETED: 'Deleted',
  READ_ONLY: 'Read Only',
  READ_WRITE: 'Read & Write',
  CREDENTIAL_AUTOFILL: 'Credential Autofill',
  OAUTH_TOKEN: 'OAuth Token',
  COOKIE_SESSION: 'Cookie Session',
  OWNER: 'Owner',
  ADMIN: 'Admin',
  COLLABORATOR: 'Collaborator',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  DELEGATED_SESSION: 'Delegated Session',
  APPROVAL_REQUEST: 'Access Request',
  ORGANIZATION: 'Organization',
  USER: 'User',
  VAULT: 'Vault',
  SECRET: 'Credential',
  INTEGRATION: 'Integration',
  SUBSCRIPTION: 'Subscription',
  PLATFORM: 'Platform Config',
  HDFC: 'HDFC',
  RAZORPAY: 'Razorpay',
  SUBSCRIPTIONS: 'Subscriptions',
  ORDERS: 'Orders',
  OK: 'Healthy',
  UP: 'Healthy',
  DOWN: 'Down',
  DEGRADED: 'Degraded',
};

export function formatEnumLabel(value: string | null | undefined): string {
  if (!value) return '—';
  const trimmed = value.trim();
  if (!trimmed) return '—';
  const upper = trimmed.toUpperCase();
  if (ENUM_LABELS[upper]) return ENUM_LABELS[upper];
  return trimmed
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

const PLATFORM_LABELS: Record<string, string> = {
  GITHUB: 'GitHub',
  VERCEL: 'Vercel',
  GODADDY: 'GoDaddy',
  GMAIL: 'Gmail',
  GOOGLE: 'Google',
  RAZORPAY: 'Razorpay',
  STRIPE: 'Stripe',
  LINKEDIN: 'LinkedIn',
  MCA: 'MCA Portal',
  GST: 'GST Portal',
  INCOME_TAX: 'Income Tax Portal',
  TRACES: 'TRACES',
  AWS: 'AWS',
  CLOUDFLARE: 'Cloudflare',
  SHOPIFY: 'Shopify',
  FIGMA: 'Figma',
  NOTION: 'Notion',
  NETLIFY: 'Netlify',
  NAMECHEAP: 'Namecheap',
  META: 'Meta Business',
  ZOHO: 'Zoho',
};

export function formatPlatformLabel(platform: string | null | undefined): string {
  if (!platform) return '—';
  const upper = platform.trim().toUpperCase();
  if (PLATFORM_LABELS[upper]) return PLATFORM_LABELS[upper];
  return formatEnumLabel(platform);
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  'user.login': 'User Signed In',
  'user.login.google': 'Google Sign-In',
  'auth.login': 'Account Signed In',
  'auth.logout': 'Signed Out',
  'auth.token_refresh': 'Session Refreshed',
  'auth.login_failed': 'Failed Sign-In',
  'auth.password_reset': 'Password Reset',
  'auth.email_verified': 'Email Verified',
  'auth.register': 'Account Registered',
  'auth.unauthorized': 'Unauthorized Request',
  'auth.forbidden': 'Forbidden Request',
  'secret.created': 'Credential Added',
  'secret.updated': 'Credential Updated',
  'secret.revealed': 'Credential Revealed',
  'secret.deleted': 'Credential Deleted',
  'secret.reveal_denied': 'Credential Reveal Denied',
  'vault.access_denied': 'Vault Access Denied',
  'otp.fetched': 'OTP Code Fetched',
  'session.created': 'Session Granted',
  'session.revoked': 'Session Revoked',
  'session.expired': 'Session Expired',
  'session.revoke_failed': 'Session Revocation Failed',
  'session.grant_abandoned': 'Session Grant Abandoned',
  'approval.requested': 'Access Requested',
  'approval.approved': 'Access Approved',
  'approval.rejected': 'Access Rejected',
  'integration.connected': 'Integration Connected',
  'integration.disconnected': 'Integration Disconnected',
  'integration.access_failed': 'Integration Access Failed',
  'integration.error': 'Integration Error',
  'member.offboarded': 'Member Offboarded',
  'billing.subscription_activated': 'Subscription Activated',
  'billing.subscription_cancelled': 'Subscription Cancelled',
  'billing.subscription_expired': 'Subscription Expired',
  'billing.unpaid_checkout_released': 'Unpaid Checkout Released',
  'billing.renewal_success': 'Auto-Renewal Succeeded',
  'billing.payment_needs_review': 'Payment Needs Review',
  'billing.mandate_revoked': 'Mandate Revoked',
  'superadmin.viewed_overview': 'Viewed Dashboard',
  'superadmin.viewed_platform_ecosystem': 'Viewed Platforms',
  'superadmin.viewed_vault_analytics': 'Viewed Vault Analytics',
  'superadmin.promoted_super_admin': 'Promoted Super Admin',
  'superadmin.revoked_super_admin': 'Revoked Super Admin',
  'superadmin.user_status_changed': 'Updated User Status',
};

export function formatAuditAction(action: string | null | undefined): string {
  if (!action) return '—';
  const trimmed = action.trim();
  if (!trimmed) return '—';
  if (AUDIT_ACTION_LABELS[trimmed]) return AUDIT_ACTION_LABELS[trimmed];
  return trimmed
    .replace(/^superadmin\./, '')
    .split(/[._]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function getErrorMessage(err: unknown, fallback: string): string {
  let candidate: string | undefined;

  if (typeof err === 'object' && err !== null && 'response' in err) {
    const resp = (err as { response?: { data?: { message?: unknown } } }).response;
    const apiMsg = resp?.data?.message;
    if (Array.isArray(apiMsg) && apiMsg.length > 0) {
      candidate = apiMsg.map((m) => String(m)).join(', ');
    } else if (typeof apiMsg === 'string' && apiMsg.trim()) {
      candidate = apiMsg;
    }
  }

  if (!candidate && err instanceof Error && err.message) {
    candidate = err.message;
  } else if (
    !candidate &&
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message?: unknown }).message === 'string'
  ) {
    candidate = (err as { message: string }).message;
  }

  if (!candidate) return fallback;
  const trimmed = candidate.trim();
  if (
    /^Request failed with status code \d+/i.test(trimmed) ||
    /^Network Error$/i.test(trimmed)
  ) {
    return fallback;
  }
  if (/https?:\/\/|\/api\/v\d+|\{"error_info"/i.test(trimmed)) {
    return formatGatewayReason(trimmed);
  }
  return trimmed;
}

export interface ChartSeriesConfig {
  key: string;
  label: string;
  color: string;
  valueFormat?: 'number' | 'inr';
}

export type ChartDatum = Record<string, string | number> & {
  date: string;
  fullDate?: string;
};

type ChartMode = 'area' | 'line' | 'bar';

interface ChartTooltipPayloadItem {
  name?: string;
  value?: number | string;
  color?: string;
  dataKey?: string;
  payload?: ChartDatum;
}

function formatTooltipDate(raw?: string): string {
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = new Date(`${raw}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
    }
  }
  return raw;
}

function InteractiveChartTooltip({
  active,
  payload,
  label,
  series,
}: {
  active?: boolean;
  payload?: ChartTooltipPayloadItem[];
  label?: string;
  series: ChartSeriesConfig[];
}) {
  if (!active || !payload?.length) return null;
  const datum = payload[0]?.payload;
  const displayDate = formatTooltipDate(datum?.fullDate || label);

  return (
    <div className="bg-white/95 dark:bg-[#1C1C1E]/95 backdrop-blur-md border border-[#E5E5EA] dark:border-[#38383A] rounded-xl px-3.5 py-2.5 shadow-xl text-xs min-w-[148px]">
      <p className="font-medium text-[#86868B] dark:text-[#8E8E93] text-[11px] pb-1.5 mb-1.5 border-b border-[#E5E5EA]/70 dark:border-[#2C2C2E]">
        {displayDate}
      </p>
      <div className="space-y-1">
        {payload.map((p, idx) => {
          const cfg = series.find((s) => s.key === p.dataKey);
          const numVal = Number(p.value ?? 0);
          const formatted =
            cfg?.valueFormat === 'inr'
              ? formatInr(numVal)
              : numVal.toLocaleString('en-IN');
          return (
            <div
              key={`${p.dataKey || p.name}-${idx}`}
              className="flex items-center justify-between gap-4"
            >
              <span className="flex items-center gap-1.5 text-[#1D1D1F] dark:text-[#F5F5F7]">
                <span
                  className="w-2 h-2 rounded-full flex-shrink-0"
                  style={{ backgroundColor: cfg?.color || p.color || '#0071E3' }}
                />
                {cfg?.label || p.name}
              </span>
              <span className="font-semibold font-number text-[#1D1D1F] dark:text-[#F5F5F7]">
                {formatted}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SuperAdminChartCard({
  title,
  subtitle,
  data,
  series,
  defaultType = 'area',
  loading = false,
  height = 220,
  emptyText = 'No activity recorded in this window.',
  yAxisFormatter,
}: {
  title: string;
  subtitle?: string;
  data: ChartDatum[];
  series: ChartSeriesConfig[];
  defaultType?: ChartMode;
  loading?: boolean;
  height?: number;
  emptyText?: string;
  yAxisFormatter?: (v: number) => string;
}) {
  const [chartType, setChartType] = useState<ChartMode>(defaultType);
  const [range, setRange] = useState<[number, number] | null>(null);

  useEffect(() => {
    setRange(null);
  }, [data.length]);

  const totalPoints = data.length;
  const startIdx = range ? Math.max(0, Math.min(range[0], totalPoints - 1)) : 0;
  const endIdx = range
    ? Math.min(totalPoints - 1, Math.max(startIdx, range[1]))
    : Math.max(0, totalPoints - 1);
  const visibleData = useMemo(
    () => (totalPoints > 0 ? data.slice(startIdx, endIdx + 1) : []),
    [data, startIdx, endIdx, totalPoints],
  );
  const isZoomed = Boolean(range && (startIdx > 0 || endIdx < totalPoints - 1));

  // Find active (non-zero) bounds for smart zoom-in & "Active Range" focus button
  const activeBounds = useMemo(() => {
    let first = -1;
    let last = -1;
    let peakIdx = totalPoints - 1;
    let peakVal = -1;
    data.forEach((row, idx) => {
      const rowSum = series.reduce((acc, s) => acc + Number(row[s.key] ?? 0), 0);
      if (rowSum > 0) {
        if (first === -1) first = idx;
        last = idx;
        if (rowSum >= peakVal) {
          peakVal = rowSum;
          peakIdx = idx;
        }
      }
    });
    return { first, last, peakIdx };
  }, [data, series, totalPoints]);

  const canFocusActive =
    totalPoints > 12 &&
    activeBounds.first !== -1 &&
    (activeBounds.first > 3 || activeBounds.last < totalPoints - 4);

  const visibleSummary = useMemo(() => {
    const firstSeries = series[0];
    if (!firstSeries || !visibleData.length) return null;
    let total = 0;
    let peak = 0;
    for (const row of visibleData) {
      const v = Number(row[firstSeries.key] ?? 0);
      total += v;
      if (v > peak) peak = v;
    }
    return { total, peak, format: firstSeries.valueFormat || 'number' };
  }, [visibleData, series]);

  const handleZoomIn = () => {
    if (totalPoints <= 5) return;
    const currentLen = endIdx - startIdx + 1;
    if (currentLen <= 5) return;
    const nextLen = Math.max(5, Math.floor(currentLen * 0.55));
    const anchor =
      !isZoomed && activeBounds.first !== -1
        ? activeBounds.peakIdx
        : Math.round((startIdx + endIdx) / 2);
    let nextStart = Math.max(0, anchor - Math.floor(nextLen / 2));
    let nextEnd = nextStart + nextLen - 1;
    if (nextEnd >= totalPoints) {
      nextEnd = totalPoints - 1;
      nextStart = Math.max(0, nextEnd - nextLen + 1);
    }
    setRange([nextStart, nextEnd]);
  };

  const handleZoomOut = () => {
    if (!isZoomed) return;
    const currentLen = endIdx - startIdx + 1;
    const nextLen = Math.min(totalPoints, Math.ceil(currentLen * 1.8));
    if (nextLen >= totalPoints - 1) {
      setRange(null);
      return;
    }
    const center = Math.round((startIdx + endIdx) / 2);
    let nextStart = Math.max(0, center - Math.floor(nextLen / 2));
    let nextEnd = nextStart + nextLen - 1;
    if (nextEnd >= totalPoints) {
      nextEnd = totalPoints - 1;
      nextStart = Math.max(0, nextEnd - nextLen + 1);
    }
    setRange([nextStart, nextEnd]);
  };

  const handlePan = (dir: -1 | 1) => {
    if (!isZoomed) return;
    const currentLen = endIdx - startIdx + 1;
    const step = Math.max(1, Math.floor(currentLen * 0.3)) * dir;
    let nextStart = startIdx + step;
    let nextEnd = endIdx + step;
    if (nextStart < 0) {
      nextStart = 0;
      nextEnd = Math.min(totalPoints - 1, currentLen - 1);
    }
    if (nextEnd >= totalPoints) {
      nextEnd = totalPoints - 1;
      nextStart = Math.max(0, nextEnd - currentLen + 1);
    }
    setRange([nextStart, nextEnd]);
  };

  const handleFocusActive = () => {
    if (activeBounds.first === -1) return;
    const pad = Math.max(2, Math.round((activeBounds.last - activeBounds.first) * 0.15));
    const nextStart = Math.max(0, activeBounds.first - pad);
    const nextEnd = Math.min(totalPoints - 1, activeBounds.last + pad);
    if (nextEnd - nextStart + 1 >= totalPoints - 1) {
      setRange(null);
      return;
    }
    setRange([nextStart, nextEnd]);
  };

  const primarySeries = series[0];
  const gradientPrefix = useMemo(
    () => `grad-${title.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
    [title],
  );
  const yTickFormat =
    yAxisFormatter ||
    (primarySeries?.valueFormat === 'inr'
      ? (v: number) => formatCompactInr(v)
      : (v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v)));

  return (
    <SuperAdminCard className="p-5 flex flex-col justify-between gap-3">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
              {title}
            </p>
            {visibleSummary && !loading && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#F5F5F7] dark:bg-[#2C2C2E] text-[10px] font-medium font-number text-[#6E6E73] dark:text-[#AEAEB2]">
                <span>
                  {series.length > 1
                    ? `${series[0]?.label || 'Series'}: `
                    : 'Total: '}
                  <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {visibleSummary.format === 'inr'
                      ? formatInr(visibleSummary.total)
                      : visibleSummary.total.toLocaleString('en-IN')}
                  </strong>
                </span>
                <span className="text-[#D2D2D7] dark:text-[#3A3A3C]">·</span>
                <span>
                  Peak:{' '}
                  <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {visibleSummary.format === 'inr'
                      ? formatInr(visibleSummary.peak)
                      : visibleSummary.peak.toLocaleString('en-IN')}
                  </strong>
                </span>
              </span>
            )}
          </div>
          {subtitle && (
            <p className="text-[11px] text-[#86868B] mt-0.5">{subtitle}</p>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap flex-shrink-0">
          {canFocusActive && (
            <button
              type="button"
              onClick={isZoomed ? () => setRange(null) : handleFocusActive}
              title={
                isZoomed
                  ? 'Show full time period'
                  : 'Zoom directly to active dates'
              }
              className={clsx(
                'inline-flex items-center gap-1 h-7 px-2 rounded-lg border text-[11px] font-medium transition-colors',
                isZoomed
                  ? 'bg-[#0071E3]/10 text-[#0071E3] border-[#0071E3]/25'
                  : 'bg-[#F5F5F7] dark:bg-[#2C2C2E] text-[#6E6E73] dark:text-[#AEAEB2] border-[#E5E5EA] dark:border-[#38383A] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7]',
              )}
            >
              <Crosshair className="w-3 h-3" />
              <span>{isZoomed ? 'Full Range' : 'Fit Active'}</span>
            </button>
          )}

          {/* Zoom & Pan */}
          <div className="inline-flex items-center rounded-lg border border-[#E5E5EA] dark:border-[#38383A] bg-[#F5F5F7] dark:bg-[#2C2C2E] p-0.5">
            {isZoomed && (
              <button
                type="button"
                onClick={() => handlePan(-1)}
                disabled={startIdx <= 0}
                title="Pan earlier"
                aria-label="Pan earlier"
                className="p-1 rounded-md text-[#6E6E73] dark:text-[#AEAEB2] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7] disabled:opacity-35 transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={visibleData.length <= 5}
              title="Zoom in"
              aria-label="Zoom in"
              className="p-1 rounded-md text-[#6E6E73] dark:text-[#AEAEB2] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7] disabled:opacity-35 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={!isZoomed}
              title="Zoom out"
              aria-label="Zoom out"
              className="p-1 rounded-md text-[#6E6E73] dark:text-[#AEAEB2] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7] disabled:opacity-35 transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            {isZoomed && (
              <>
                <button
                  type="button"
                  onClick={() => handlePan(1)}
                  disabled={endIdx >= totalPoints - 1}
                  title="Pan later"
                  aria-label="Pan later"
                  className="p-1 rounded-md text-[#6E6E73] dark:text-[#AEAEB2] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7] disabled:opacity-35 transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setRange(null)}
                  title="Reset zoom"
                  aria-label="Reset zoom"
                  className="p-1 rounded-md text-[#0071E3] hover:bg-[#0071E3]/10 transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </>
            )}
          </div>

          {/* Chart Mode Switcher */}
          <div className="inline-flex items-center rounded-lg border border-[#E5E5EA] dark:border-[#38383A] bg-[#F5F5F7] dark:bg-[#2C2C2E] p-0.5">
            {(
              [
                { mode: 'area', label: 'Area', Icon: Activity },
                { mode: 'line', label: 'Line', Icon: TrendingUp },
                { mode: 'bar', label: 'Bar', Icon: BarChart3 },
              ] as const
            ).map(({ mode, label, Icon }) => (
              <button
                key={mode}
                type="button"
                onClick={() => setChartType(mode)}
                title={`${label} view`}
                aria-label={`${label} view`}
                className={clsx(
                  'inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium transition-colors',
                  chartType === mode
                    ? 'bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-[#F5F5F7] shadow-sm'
                    : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7]',
                )}
              >
                <Icon className="w-3 h-3" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {isZoomed && visibleData.length > 0 && (
        <div className="flex items-center justify-between text-[10px] text-[#86868B] -mt-1">
          <span>
            Viewing{' '}
            <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">
              {formatTooltipDate(visibleData[0]?.fullDate || visibleData[0]?.date)}
            </strong>{' '}
            –{' '}
            <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">
              {formatTooltipDate(
                visibleData[visibleData.length - 1]?.fullDate ||
                  visibleData[visibleData.length - 1]?.date,
              )}
            </strong>
          </span>
          <span className="font-number">
            {visibleData.length} / {totalPoints} days
          </span>
        </div>
      )}

      {loading || !data.length ? (
        <div
          className="animate-pulse bg-[#F5F5F7] dark:bg-[#2C2C2E] rounded-lg"
          style={{ height }}
        />
      ) : visibleData.length === 0 ? (
        <div
          className="flex items-center justify-center text-xs text-[#86868B]"
          style={{ height }}
        >
          {emptyText}
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={height}>
          {chartType === 'bar' ? (
            <BarChart
              data={visibleData}
              margin={{ top: 8, right: 8, left: -6, bottom: 0 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="rgba(128,128,128,0.14)"
              />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 10, fill: '#86868B' }}
                tickLine={false}
                axisLine={false}
                minTickGap={18}
              />
              <YAxis
                tick={{ fontSize: 10, fill: '#86868B' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={yTickFormat}
                width={44}
                allowDecimals={false}
              />
              <Tooltip
                cursor={{ fill: 'rgba(0, 113, 227, 0.08)' }}
                content={<InteractiveChartTooltip series={series} />}
              />
              {series.map((s) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  fill={s.color}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={32}
                />
              ))}
            </BarChart>
          ) : chartType === 'line' ? (
            <LineChart
              data={visibleData}
              margin={{ top: 8, right: 8, left: -6, bottom: 0 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="rgba(128,128,128,0.14)"
              />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 10, fill: '#86868B' }}
                tickLine={false}
                axisLine={false}
                minTickGap={18}
              />
              <YAxis
                tick={{ fontSize: 10, fill: '#86868B' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={yTickFormat}
                width={44}
                allowDecimals={false}
              />
              <Tooltip
                cursor={{
                  stroke: '#8E8E93',
                  strokeWidth: 1,
                  strokeDasharray: '4 4',
                }}
                content={<InteractiveChartTooltip series={series} />}
              />
              {series.map((s) => (
                <Line
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={s.color}
                  strokeWidth={2}
                  dot={visibleData.length <= 35 ? { r: 2.5, fill: s.color } : false}
                  activeDot={{ r: 5, strokeWidth: 2, stroke: '#FFFFFF' }}
                />
              ))}
            </LineChart>
          ) : (
            <AreaChart
              data={visibleData}
              margin={{ top: 8, right: 8, left: -6, bottom: 0 }}
            >
              <defs>
                {series.map((s) => (
                  <linearGradient
                    key={s.key}
                    id={`${gradientPrefix}-${s.key}`}
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="5%" stopColor={s.color} stopOpacity={0.28} />
                    <stop offset="95%" stopColor={s.color} stopOpacity={0.02} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="rgba(128,128,128,0.14)"
              />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 10, fill: '#86868B' }}
                tickLine={false}
                axisLine={false}
                minTickGap={18}
              />
              <YAxis
                tick={{ fontSize: 10, fill: '#86868B' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={yTickFormat}
                width={44}
                allowDecimals={false}
              />
              <Tooltip
                cursor={{
                  stroke: '#8E8E93',
                  strokeWidth: 1,
                  strokeDasharray: '4 4',
                }}
                content={<InteractiveChartTooltip series={series} />}
              />
              {series.map((s) => (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={s.color}
                  strokeWidth={2}
                  fill={`url(#${gradientPrefix}-${s.key})`}
                  dot={visibleData.length <= 35 ? { r: 2, fill: s.color } : false}
                  activeDot={{ r: 5, strokeWidth: 2, stroke: '#FFFFFF' }}
                />
              ))}
            </AreaChart>
          )}
        </ResponsiveContainer>
      )}
    </SuperAdminCard>
  );
}

