'use client';

import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { SsoProtocolType } from '@repo/types';
import {
  useDeleteOrgSsoConfig,
  useOrgSsoConfig,
  useUpsertOrgSsoConfig,
} from '../../hooks/useOrganization';
import { useToast } from '../common/Toast';

interface EnterpriseSsoCardProps {
  orgId: string;
}

export function EnterpriseSsoCard({ orgId }: EnterpriseSsoCardProps) {
  const { toast } = useToast();
  const { data: ssoConfig, isLoading } = useOrgSsoConfig(orgId);
  const { mutate: saveSso, isPending: saving } = useUpsertOrgSsoConfig(orgId);
  const { mutate: deleteSso, isPending: deleting } = useDeleteOrgSsoConfig(orgId);

  const [enabled, setEnabled] = useState(false);
  const [protocol, setProtocol] = useState<SsoProtocolType>('OIDC');
  const [domain, setDomain] = useState('');
  const [displayName, setDisplayName] = useState('Company SSO');
  const [jitAutoProvision, setJitAutoProvision] = useState(true);

  const [oidcIssuerUrl, setOidcIssuerUrl] = useState('');
  const [oidcClientId, setOidcClientId] = useState('');
  const [oidcClientSecret, setOidcClientSecret] = useState('');
  const [showOidcSecret, setShowOidcSecret] = useState(false);

  const [samlEntryPoint, setSamlEntryPoint] = useState('');
  const [samlIssuer, setSamlIssuer] = useState('');
  const [samlCertificatePem, setSamlCertificatePem] = useState('');

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    if (!ssoConfig) return;
    setEnabled(ssoConfig.enabled);
    setProtocol(ssoConfig.protocol);
    setDomain(ssoConfig.domain || '');
    setDisplayName(ssoConfig.displayName || 'Company SSO');
    setJitAutoProvision(ssoConfig.jitAutoProvision);
    setOidcIssuerUrl(ssoConfig.oidcIssuerUrl || '');
    setOidcClientId(ssoConfig.oidcClientId || '');
    setOidcClientSecret('');
    setSamlEntryPoint(ssoConfig.samlEntryPoint || '');
    setSamlIssuer(ssoConfig.samlIssuer || '');
    setSamlCertificatePem(ssoConfig.samlCertificatePem || '');
  }, [ssoConfig]);

  const handleCopy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(label);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      toast('error', `Could not copy ${label}.`);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanDomain = domain.toLowerCase().trim().replace(/^@+/, '');
    if (!cleanDomain) {
      toast('error', 'Enter your company email domain (e.g. acme.com).');
      return;
    }

    saveSso(
      {
        enabled,
        protocol,
        domain: cleanDomain,
        displayName: displayName.trim() || 'Company SSO',
        jitAutoProvision,
        ...(protocol === 'OIDC'
          ? {
              oidcIssuerUrl: oidcIssuerUrl.trim() || undefined,
              oidcClientId: oidcClientId.trim() || undefined,
              ...(oidcClientSecret.trim()
                ? { oidcClientSecret: oidcClientSecret.trim() }
                : {}),
            }
          : {
              samlEntryPoint: samlEntryPoint.trim() || undefined,
              samlIssuer: samlIssuer.trim() || undefined,
              samlCertificatePem: samlCertificatePem.trim() || undefined,
            }),
      },
      {
        onSuccess: () => {
          setOidcClientSecret('');
          setConfirmRemove(false);
          toast('success', 'Enterprise SSO configuration saved.');
        },
        onError: (err: unknown) => {
          const msg =
            err instanceof Error && err.message
              ? err.message
              : 'Could not save SSO settings.';
          toast('error', msg);
        },
      },
    );
  };

  const handleDelete = () => {
    deleteSso(undefined, {
      onSuccess: () => {
        setConfirmRemove(false);
        setEnabled(false);
        setDomain('');
        setOidcIssuerUrl('');
        setOidcClientId('');
        setOidcClientSecret('');
        setSamlEntryPoint('');
        setSamlIssuer('');
        setSamlCertificatePem('');
        toast('success', 'Enterprise SSO configuration removed.');
      },
      onError: (err: unknown) => {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Failed to remove SSO configuration.';
        toast('error', msg);
      },
    });
  };

  const inputClass =
    'w-full px-3.5 py-2 rounded-lg text-xs bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] text-[#1D1D1F] dark:text-[#F5F5F7] placeholder-[#86868B] dark:placeholder-[#8E8E93] focus:outline-none focus:ring-1 focus:ring-[#0071E3] transition-all';
  const labelClass =
    'block text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] mb-1.5';

  const spInfo = ssoConfig?.spInfo;

  return (
    <div className="rounded-xl border border-[#E5E5EA] dark:border-[#2C2C2E] bg-white dark:bg-[#1C1C1E] shadow-[0_1px_3px_rgba(0,0,0,0.02)] overflow-hidden">
      <div className="px-6 py-4 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#0071E3]/10 flex items-center justify-center">
            <KeyRound className="w-4 h-4 text-[#0071E3]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                Enterprise Single Sign-On (SSO)
              </h2>
              {ssoConfig?.configured ? (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                    ssoConfig.enabled
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'bg-[#F5F5F7] dark:bg-[#2C2C2E] text-[#86868B]'
                  }`}
                >
                  <ShieldCheck className="w-3 h-3" />
                  {ssoConfig.enabled
                    ? `Active · ${ssoConfig.protocol}`
                    : `Saved · Disabled`}
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#F5F5F7] dark:bg-[#2C2C2E] text-[#86868B]">
                  Not Configured
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#86868B] dark:text-[#8E8E93] mt-0.5">
              Connect Okta, Microsoft Entra ID, Google Workspace, or any SAML 2.0 / OIDC identity provider for your team.
            </p>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="p-8 flex items-center justify-center gap-2 text-xs text-[#86868B]">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading SSO configuration...
        </div>
      ) : (
        <form onSubmit={handleSave} className="p-6 space-y-6">
          {/* Enable + Protocol Row */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
            <div>
              <label className={labelClass}>SSO Protocol</label>
              <div className="inline-flex p-1 rounded-lg bg-[#F5F5F7] dark:bg-[#2C2C2E]/80 border border-[#E5E5EA] dark:border-[#38383A]">
                {(['OIDC', 'SAML'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setProtocol(mode)}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-all ${
                      protocol === mode
                        ? 'bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-[#F5F5F7] shadow-sm'
                        : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7]'
                    }`}
                  >
                    {mode === 'OIDC' ? 'OIDC (Okta / Entra)' : 'SAML 2.0'}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-[#86868B] dark:text-[#8E8E93] mt-1.5">
                {protocol === 'OIDC'
                  ? 'Fastest setup with Okta, Microsoft Entra ID, Auth0, or JumpCloud.'
                  : 'Standard XML federation for Okta, Entra ID Enterprise Apps, Ping, or OneLogin.'}
              </p>
            </div>

            <div className="flex flex-col gap-3 pt-1">
              <label className="flex items-start gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-[#E5E5EA] dark:border-[#38383A] text-[#0071E3] focus:ring-[#0071E3]"
                />
                <div>
                  <span className="text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Enable Company SSO on Login Page
                  </span>
                  <p className="text-[11px] text-[#86868B] dark:text-[#8E8E93]">
                    Allows employees with your domain email to sign in through your identity provider.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={jitAutoProvision}
                  onChange={(e) => setJitAutoProvision(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-[#E5E5EA] dark:border-[#38383A] text-[#0071E3] focus:ring-[#0071E3]"
                />
                <div>
                  <span className="text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Auto-join new team members on first SSO sign-in
                  </span>
                  <p className="text-[11px] text-[#86868B] dark:text-[#8E8E93]">
                    When off, only members who already have a workspace invitation can enter via SSO.
                  </p>
                </div>
              </label>
            </div>
          </div>

          {/* Domain & Display Name */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className={labelClass}>Company Email Domain</label>
              <input
                type="text"
                required
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="acme.com"
                className={inputClass}
              />
              <p className="text-[11px] text-[#86868B] dark:text-[#8E8E93] mt-1">
                Only verified emails ending in @{domain || 'yourdomain.com'} are permitted.
              </p>
            </div>

            <div>
              <label className={labelClass}>Provider Display Name</label>
              <input
                type="text"
                maxLength={60}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Acme Okta SSO"
                className={inputClass}
              />
              <p className="text-[11px] text-[#86868B] dark:text-[#8E8E93] mt-1">
                Shown while redirecting team members to sign in.
              </p>
            </div>
          </div>

          {/* Copyable SP Details for Identity Provider */}
          {spInfo && (
            <div className="rounded-lg border border-[#E5E5EA] dark:border-[#38383A] bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/40 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#8E8E93]">
                  Step 1 · Copy these WITHUS details into your Identity Provider
                </p>
                {protocol === 'SAML' && (
                  <a
                    href={spInfo.samlMetadataUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0071E3] hover:underline"
                  >
                    <Download className="w-3 h-3" />
                    Metadata XML
                  </a>
                )}
              </div>

              {protocol === 'OIDC' ? (
                <CopyRow
                  label="Redirect URI / Callback URL"
                  value={spInfo.oidcRedirectUri}
                  copied={copiedKey === 'oidc'}
                  onCopy={() => handleCopy('oidc', spInfo.oidcRedirectUri)}
                />
              ) : (
                <div className="space-y-2">
                  <CopyRow
                    label="ACS (Reply) URL"
                    value={spInfo.samlAcsUrl}
                    copied={copiedKey === 'acs'}
                    onCopy={() => handleCopy('acs', spInfo.samlAcsUrl)}
                  />
                  <CopyRow
                    label="SP Entity ID (Audience)"
                    value={spInfo.samlEntityId}
                    copied={copiedKey === 'entity'}
                    onCopy={() => handleCopy('entity', spInfo.samlEntityId)}
                  />
                </div>
              )}
            </div>
          )}

          {/* Protocol-specific IdP fields */}
          {protocol === 'OIDC' ? (
            <div className="space-y-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#8E8E93]">
                Step 2 · Paste your Identity Provider OIDC credentials
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <label className={labelClass}>OIDC Issuer URL</label>
                  <input
                    type="url"
                    value={oidcIssuerUrl}
                    onChange={(e) => setOidcIssuerUrl(e.target.value)}
                    placeholder="https://acme.okta.com/oauth2/default"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Client ID</label>
                  <input
                    type="text"
                    value={oidcClientId}
                    onChange={(e) => setOidcClientId(e.target.value)}
                    placeholder="0oa1bc2def3ghi4jkl"
                    className={`${inputClass} font-mono`}
                  />
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Client Secret
                  </label>
                  {ssoConfig?.hasOidcClientSecret && (
                    <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      Stored encrypted (leave blank to keep current secret)
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showOidcSecret ? 'text' : 'password'}
                    value={oidcClientSecret}
                    onChange={(e) => setOidcClientSecret(e.target.value)}
                    placeholder={
                      ssoConfig?.hasOidcClientSecret
                        ? '••••••••••••••••••••••••'
                        : 'Paste your OIDC client secret'
                    }
                    className={`${inputClass} pr-10 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowOidcSecret((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white transition-colors"
                  >
                    {showOidcSecret ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#8E8E93]">
                Step 2 · Paste your Identity Provider SAML 2.0 details
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <label className={labelClass}>IdP Single Sign-On URL</label>
                  <input
                    type="url"
                    value={samlEntryPoint}
                    onChange={(e) => setSamlEntryPoint(e.target.value)}
                    placeholder="https://login.microsoftonline.com/<tenant>/saml2"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>IdP Issuer / Entity ID</label>
                  <input
                    type="text"
                    value={samlIssuer}
                    onChange={(e) => setSamlIssuer(e.target.value)}
                    placeholder="https://sts.windows.net/<tenant>/"
                    className={inputClass}
                  />
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                    IdP Signing Certificate (X.509 PEM)
                  </label>
                  {ssoConfig?.samlCertValidTo && (
                    <span className="text-[11px] text-[#86868B]">
                      Valid until {new Date(ssoConfig.samlCertValidTo).toLocaleDateString()}
                    </span>
                  )}
                </div>
                <textarea
                  rows={4}
                  value={samlCertificatePem}
                  onChange={(e) => setSamlCertificatePem(e.target.value)}
                  placeholder="-----BEGIN CERTIFICATE-----&#10;MIID...&#10;-----END CERTIFICATE-----"
                  className={`${inputClass} font-mono text-[11px] resize-y`}
                />
              </div>
            </div>
          )}

          {/* Action Row */}
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E5EA] dark:border-[#2C2C2E]">
            <button
              type="submit"
              disabled={saving || deleting}
              className="inline-flex items-center px-4 py-2 rounded-lg text-xs font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white disabled:opacity-40 transition-colors shadow-sm"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              Save SSO Configuration
            </button>

            {ssoConfig?.configured && (
              confirmRemove ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[#FF3B30] font-medium">
                    Disable & delete SSO?
                  </span>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={handleDelete}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#FF3B30] hover:bg-[#FF3B30]/90 text-white transition-colors"
                  >
                    {deleting ? 'Removing...' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(false)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[#E5E5EA] dark:border-[#38383A] text-[#86868B]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRemove(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#FF3B30] hover:bg-[#FF3B30]/10 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove SSO
                </button>
              )
            )}
          </div>
        </form>
      )}
    </div>
  );
}

function CopyRow({
  label,
  value,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg px-3 py-2">
      <div className="min-w-0">
        <p className="text-[10px] font-medium text-[#86868B]">{label}</p>
        <p className="text-[11px] font-mono text-[#1D1D1F] dark:text-[#F5F5F7] truncate">
          {value}
        </p>
      </div>
      <button
        type="button"
        onClick={onCopy}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border border-[#E5E5EA] dark:border-[#38383A] hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E] text-[#1D1D1F] dark:text-[#F5F5F7] shrink-0 transition-colors"
      >
        {copied ? (
          <>
            <Check className="w-3 h-3 text-emerald-500" />
            Copied
          </>
        ) : (
          <>
            <Copy className="w-3 h-3" />
            Copy
          </>
        )}
      </button>
    </div>
  );
}

