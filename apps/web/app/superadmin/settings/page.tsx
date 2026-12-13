'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { superAdminApi } from '../../../lib/api/superadmin';
import {
  SuperAdminPageHeader,
  SuperAdminCard,
  SuperAdminBadge,
  SuperAdminRefreshButton,
  SuperAdminErrorBanner,
  SuperAdminLoadingBlock,
  formatEnumLabel,
  getErrorMessage,
} from '../../../components/super-admin/SuperAdminUi';
import { Shield, Lock } from 'lucide-react';

function SettingRow({
  label,
  value,
  note,
}: {
  label: string;
  value: React.ReactNode;
  note?: string;
}) {
  return (
    <div className="flex items-start justify-between py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E] last:border-b-0 gap-4">
      <div>
        <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
          {label}
        </p>
        {note && <p className="text-[11px] text-[#86868B] mt-0.5">{note}</p>}
      </div>
      <div className="text-xs font-mono text-[#1D1D1F] dark:text-[#F5F5F7] text-right flex-shrink-0">
        {value}
      </div>
    </div>
  );
}

interface RuntimeSettingsResponse {
  environment: string;
  auth: {
    jwtAccessTtl: string;
    jwtRefreshTtl: string;
    algorithm: string;
    issuer: string;
    invitationTtl: string;
    maxOrgsPerUser: number;
  };
  rateLimiting: {
    limit: number;
    ttlSeconds: number;
    backingStore: string;
  };
  security: {
    encryptionAlgorithm: string;
    corsOriginsCount: number;
    corsConfigured: boolean;
    platformAuditEnabled: boolean;
  };
  services: {
    emailTransport: string;
    billingProvider?: 'razorpay' | 'hdfc';
    razorpayConfigured?: boolean;
    razorpayEnvironment?: string;
    razorpayMode?: string;
    hdfcConfigured: boolean;
    hdfcEnvironment: string;
    supportedPlatformsCount: number;
    memoryHeapThresholdMb: number;
  };
}

export default function SettingsPage() {
  const [data, setData] = useState<RuntimeSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchSettings = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await superAdminApi.getRuntimeSettings();
      setData(res.data);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Failed to load live server configuration.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="ENVIRONMENT & SECURITY CONFIG"
        title="Platform Settings"
        description="Live non-secret runtime parameters reported directly by the WITHUS API server."
        actions={<SuperAdminRefreshButton loading={loading} onClick={fetchSettings} />}
      />

      <SuperAdminCard className="p-4 flex items-start gap-3">
        <Lock className="w-4 h-4 text-[#0071E3] mt-0.5 flex-shrink-0" />
        <p className="text-xs text-[#86868B] leading-relaxed">
          Security-critical boot parameters (CORS origins, rate limits, JWT signing keys, encryption keys, and gateway secrets) are environment-managed on Render to prevent API lockouts or split-brain configuration across instances.
        </p>
      </SuperAdminCard>

      {error && (
        <SuperAdminErrorBanner message={error} onRetry={fetchSettings} />
      )}

      {loading && !data ? (
        <SuperAdminLoadingBlock label="Inspecting live server configuration..." />
      ) : !data ? null : (
        <div className="space-y-6">
          <SuperAdminCard className="p-5">
            <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] pb-2 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#0071E3]" /> Authentication & Session Policies
            </h2>
            <SettingRow
              label="Runtime Environment"
              value={
                <SuperAdminBadge tone="blue">
                  {formatEnumLabel(data.environment)}
                </SuperAdminBadge>
              }
              note="Active server deployment mode"
            />
            <SettingRow
              label="JWT Access Token TTL"
              value={data.auth?.jwtAccessTtl}
              note={`Signed via ${data.auth?.algorithm} (issuer: ${data.auth?.issuer})`}
            />
            <SettingRow
              label="JWT Refresh Token TTL"
              value={data.auth?.jwtRefreshTtl}
              note="Single-session rotation per client type (web vs extension)"
            />
            <SettingRow
              label="Organization Invitation TTL"
              value={data.auth?.invitationTtl}
              note={`Max ${data.auth?.maxOrgsPerUser} organizations per user`}
            />
          </SuperAdminCard>

          <SuperAdminCard className="p-5">
            <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] pb-2 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
              Rate Limiting, CORS & Cryptography
            </h2>
            <SettingRow
              label="Global Rate Limit"
              value={`${data.rateLimiting?.limit} req / ${data.rateLimiting?.ttlSeconds}s`}
              note={`Backing store: ${data.rateLimiting?.backingStore}`}
            />
            <SettingRow
              label="Credential Encryption"
              value={data.security?.encryptionAlgorithm}
              note="Envelope encryption with per-secret keys wrapped by the master vault key"
            />
            <SettingRow
              label="Allowed CORS Origins"
              value={`${data.security?.corsOriginsCount} configured`}
              note="Explicitly allowlisted web app and Chrome extension origins"
            />
            <SettingRow
              label="Platform Audit Trail"
              value={
                <SuperAdminBadge tone="green">
                  {data.security?.platformAuditEnabled ? 'Enabled' : 'Disabled'}
                </SuperAdminBadge>
              }
              note="All Global Admin views & actions are automatically audit-logged"
            />
          </SuperAdminCard>

          <SuperAdminCard className="p-5">
            <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] pb-2 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
              Connected Infrastructure & Catalogs
            </h2>
            <SettingRow
              label="Outbound Email Transport"
              value={data.services?.emailTransport}
              note="Used for password resets, invitations, and approval notifications"
            />
            <SettingRow
              label="Active Payment Gateway"
              value={
                <SuperAdminBadge tone="blue">
                  {data.services?.billingProvider === 'razorpay'
                    ? 'Razorpay'
                    : 'HDFC SmartGateway'}
                </SuperAdminBadge>
              }
              note="Configured billing provider routing new workspace checkouts"
            />
            <SettingRow
              label="Razorpay Billing Gateway"
              value={
                <SuperAdminBadge
                  tone={data.services?.razorpayConfigured ? 'green' : 'amber'}
                >
                  {formatEnumLabel(data.services?.razorpayEnvironment || 'Not Configured')}
                </SuperAdminBadge>
              }
              note={`Mode: ${formatEnumLabel(data.services?.razorpayMode || 'subscriptions')} · Webhook HMAC verification & reconciliation active`}
            />
            {/* [HDFC CODE PRESERVED FOR FUTURE USE] */}
            <SettingRow
              label="HDFC SmartGateway (Preserved)"
              value={
                <SuperAdminBadge
                  tone={data.services?.hdfcConfigured ? 'green' : 'neutral'}
                >
                  {formatEnumLabel(data.services?.hdfcEnvironment)}
                </SuperAdminBadge>
              }
              note="Dormant HDFC SmartGateway configuration preserved for future re-activation"
            />
            <SettingRow
              label="Official Vault Platform Catalog"
              value={`${data.services?.supportedPlatformsCount} platforms`}
              note="Authoritative WITHUS Vault platform catalog"
            />
            <SettingRow
              label="Memory Heap Limit"
              value={`${data.services?.memoryHeapThresholdMb} MB`}
              note="Live heap threshold monitored under System Health"
            />
          </SuperAdminCard>
        </div>
      )}
    </div>
  );
}
