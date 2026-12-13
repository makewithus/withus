'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { superAdminApi } from '../../../lib/api/superadmin';
import { formatDateTime } from '../../../lib/formatters';
import {
  SuperAdminPageHeader,
  SuperAdminCard,
  SuperAdminKpiCard,
  SuperAdminBadge,
  SuperAdminRefreshButton,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  SuperAdminEmptyBlock,
  formatAuditAction,
  getErrorMessage,
} from '../../../components/super-admin/SuperAdminUi';
import {
  AlertCircle,
  Info,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';

type AlertLevel = 'critical' | 'warning' | 'info';

function AlertCard({
  level,
  category,
  title,
  message,
  time,
}: {
  level: AlertLevel;
  category?: string;
  title: string;
  message: string;
  time?: string | null;
}) {
  const styles: Record<
    AlertLevel,
    { icon: React.ElementType; wrap: string; iconCls: string; tone: 'red' | 'amber' | 'blue' }
  > = {
    critical: {
      icon: AlertCircle,
      wrap: 'border-[#FF3B30]/25 bg-[#FF3B30]/[0.04]',
      iconCls: 'text-[#FF3B30]',
      tone: 'red',
    },
    warning: {
      icon: AlertTriangle,
      wrap: 'border-[#FF9500]/25 bg-[#FF9500]/[0.04]',
      iconCls: 'text-[#FF9500]',
      tone: 'amber',
    },
    info: {
      icon: Info,
      wrap: 'border-[#0071E3]/25 bg-[#0071E3]/[0.04]',
      iconCls: 'text-[#0071E3]',
      tone: 'blue',
    },
  };

  const cfg = styles[level] || styles.info;
  const Icon = cfg.icon;

  return (
    <SuperAdminCard className={`p-4 border ${cfg.wrap} flex items-start gap-3`}>
      <Icon className={`w-4 h-4 mt-0.5 flex-shrink-0 ${cfg.iconCls}`} />
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2 mb-1">
          <SuperAdminBadge tone={cfg.tone}>{level.toUpperCase()}</SuperAdminBadge>
          {category && <SuperAdminBadge>{category}</SuperAdminBadge>}
          {time && (
            <span className="text-[11px] text-[#86868B] font-number">
              {formatDateTime(time)}
            </span>
          )}
        </div>
        <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
          {title}
        </p>
        <p className="text-xs text-[#86868B] mt-0.5 leading-relaxed">{message}</p>
      </div>
    </SuperAdminCard>
  );
}

interface NotificationAlertItem {
  level: AlertLevel;
  category?: string;
  title: string;
  message: string;
  time?: string | null;
}

interface NotificationsResponse {
  alerts: NotificationAlertItem[];
  recentAdminActions: {
    id: string;
    action: string;
    createdAt: string;
    actor?: { email?: string } | null;
  }[];
}

export default function NotificationsPage() {
  const [data, setData] = useState<NotificationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchNotifications = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getNotifications();
      setData(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load platform alerts.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications]);

  const alerts = data?.alerts || [];
  const recentAdminActions = data?.recentAdminActions || [];
  const criticals = alerts.filter((a) => a.level === 'critical');
  const warnings = alerts.filter((a) => a.level === 'warning');
  const infos = alerts.filter((a) => a.level === 'info');

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="OPERATIONAL FEED"
        title="Notifications & Alerts"
        description="Live operational alerts derived from integrations, failed sessions, gateway payments, compliance locks, approvals, and recent admin activity."
        actions={
          <SuperAdminRefreshButton loading={loading} onClick={fetchNotifications} />
        }
      />

      {error && (
        <SuperAdminErrorBanner message={error} onRetry={fetchNotifications} />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <SuperAdminKpiCard
          icon={AlertCircle}
          label="Critical Alerts"
          value={loading && !data ? '—' : criticals.length}
          sub="Integration errors, failed revocations & failed payments"
          tone={criticals.length > 0 ? 'red' : 'neutral'}
        />
        <SuperAdminKpiCard
          icon={AlertTriangle}
          label="Warnings"
          value={loading && !data ? '—' : warnings.length}
          sub="Past-due billing, downgrade cleanups & stale approvals"
          tone={warnings.length > 0 ? 'amber' : 'neutral'}
        />
        <SuperAdminKpiCard
          icon={Info}
          label="Informational"
          value={loading && !data ? '—' : infos.length}
          sub="Paid activations, cancellations & 24h signups"
          tone="blue"
        />
      </div>

      <div className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[#86868B]">
          Active Platform Alerts
        </h2>
        {loading && !data ? (
          <SuperAdminLoadingBlock label="Evaluating real-time alerts..." />
        ) : alerts.length === 0 ? (
          <SuperAdminCard>
            <SuperAdminEmptyBlock
              title="All Systems Normal"
              description="Zero integration errors, billing warnings, or stalled approvals detected."
              icon={CheckCircle2}
            />
          </SuperAdminCard>
        ) : (
          <div className="space-y-3">
            {criticals.map((a, i) => (
              <AlertCard key={`c-${i}`} {...a} level="critical" />
            ))}
            {warnings.map((a, i) => (
              <AlertCard key={`w-${i}`} {...a} level="warning" />
            ))}
            {infos.map((a, i) => (
              <AlertCard key={`i-${i}`} {...a} level="info" />
            ))}
          </div>
        )}
      </div>

      {recentAdminActions.length > 0 && (
        <SuperAdminCard className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
            <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
              Recent Super Admin Activity (Last 7 Days)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
              <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50">
                <tr>
                  {['Action', 'Admin Email', 'Timestamp'].map((h, i) => (
                    <th
                      key={h}
                      className={`px-5 py-3 text-[11px] font-semibold text-[#86868B] uppercase tracking-wider ${
                        i === 2 ? 'text-right' : 'text-left'
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                {recentAdminActions.map((evt) => (
                  <tr key={evt.id}>
                    <td className="px-5 py-3 text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                      {formatAuditAction(evt.action)}
                    </td>
                    <td className="px-5 py-3 text-xs text-[#86868B]">
                      {evt.actor?.email || '—'}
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
    </div>
  );
}
