'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  // ChevronDown,
  Clock,
  Copy,
  // Eye,
  // KeyRound,
  // Loader2,
  Lock,
  // Play,
  ShieldCheck,
  Sparkles,
  // Terminal,
  Trash2,
  // UserPlus,
  // XCircle,
} from 'lucide-react';
import { DashboardShell } from '../../../components/layout/DashboardShell';
import { ConfirmModal } from '../../../components/common/ConfirmModal';
import { useToast } from '../../../components/common/Toast';
import { useAuth } from '../../../lib/auth/AuthContext';
import { formatDateTime } from '../../../lib/formatters';
import {
  useMcpConnections,
  // useMcpSandboxInvoke,
  useMcpSetup,
  useRevokeMcpConnection,
} from '../../../hooks/useMcp';
// import type { McpSandboxInvokeDto } from '@repo/types';

/* Temporarily hidden: Developer & Local Test Tools config
type McpToolName = McpSandboxInvokeDto['tool'];

const TOOL_TABS: Array<{
  id: McpToolName;
  label: string;
  subtitle: string;
  icon: React.ReactNode;
}> = [
    {
      id: 'view_permissions',
      label: 'view_permissions',
      subtitle: 'Active sessions, approvals & vaults',
      icon: <Eye className="w-3.5 h-3.5" />,
    },
    {
      id: 'grant_access',
      label: 'grant_access',
      subtitle: 'Temporary delegated access',
      icon: <KeyRound className="w-3.5 h-3.5" />,
    },
    {
      id: 'revoke_access',
      label: 'revoke_access',
      subtitle: 'Immediately end access',
      icon: <XCircle className="w-3.5 h-3.5" />,
    },
    {
      id: 'invite_member',
      label: 'invite_member',
      subtitle: 'Invite teammate (Admin+)',
      icon: <UserPlus className="w-3.5 h-3.5" />,
    },
  ];
*/

export default function McpSettingsPage() {
  const { organization, user } = useAuth();
  const orgId = organization?.id || null;
  const userRole = organization?.role || 'MEMBER';
  const { toast } = useToast();

  const { data: setup, isLoading: loadingSetup } = useMcpSetup(orgId);
  const { data: connections = [], isLoading: loadingConnections } =
    useMcpConnections(orgId);
  const { mutate: revokeConnection, isPending: isRevoking } =
    useRevokeMcpConnection(orgId);
  /* Temporarily hidden: Developer & Local Test Tools state & handlers
  const {
    mutate: runSandbox,
    isPending: isRunningTool,
    data: sandboxOutput,
  } = useMcpSandboxInvoke(orgId);
  */

  const [copiedId, setCopiedId] = useState<string | null>(null);
  // const [showAdvanced, setShowAdvanced] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);

  /* Temporarily hidden: Interactive Sandbox state
  const [selectedTool, setSelectedTool] = useState<McpToolName>('view_permissions');
  const [sandboxError, setSandboxError] = useState<string | null>(null);

  // Tool arguments
  const [viewPlatform, setViewPlatform] = useState('');
  const [viewVault, setViewVault] = useState('');
  const [viewMember, setViewMember] = useState('');
  const [includePending, setIncludePending] = useState(true);
  const [includeVaults, setIncludeVaults] = useState(true);

  const [grantGrantee, setGrantGrantee] = useState('');
  const [grantVault, setGrantVault] = useState('');
  const [grantPlatform, setGrantPlatform] = useState('');
  const [grantHours, setGrantHours] = useState('2');
  const [grantReason, setGrantReason] = useState('');

  const [revokeGrantee, setRevokeGrantee] = useState('');
  const [revokeSessionId, setRevokeSessionId] = useState('');
  const [revokePlatform, setRevokePlatform] = useState('');
  const [revokeReason, setRevokeReason] = useState('');

  const [inviteEmail, setInviteEmail] = useState('');
  */

  const handleCopy = async (id: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      toast('success', `${label} copied to clipboard.`);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      toast('error', 'Failed to copy to clipboard.');
    }
  };

  const handleConfirmRevoke = () => {
    if (!revokeTarget) return;
    revokeConnection(revokeTarget.id, {
      onSuccess: () => {
        toast('success', `Disconnected ${revokeTarget.name}.`);
        setRevokeTarget(null);
      },
      onError: (err: any) => {
        toast(
          'error',
          err?.response?.data?.message || 'Failed to revoke assistant access.',
        );
      },
    });
  };

  /* Temporarily hidden: Interactive Sandbox execution handlers
  const buildSandboxArgs = (): Record<string, unknown> => {
    switch (selectedTool) {
      case 'view_permissions':
        return {
          ...(viewPlatform.trim() ? { platform: viewPlatform.trim() } : {}),
          ...(viewVault.trim() ? { vault: viewVault.trim() } : {}),
          ...(viewMember.trim() ? { member: viewMember.trim() } : {}),
          includePendingApprovals: includePending,
          includeVaults,
        };
      case 'grant_access': {
        const hrs = Number(grantHours);
        const isEmail = grantGrantee.includes('@');
        return {
          ...(isEmail
            ? { granteeEmail: grantGrantee.trim() }
            : grantGrantee.trim()
              ? { grantee: grantGrantee.trim() }
              : {}),
          ...(grantVault.trim() ? { vault: grantVault.trim() } : {}),
          ...(grantPlatform.trim() ? { platform: grantPlatform.trim() } : {}),
          durationHours: Number.isFinite(hrs) && hrs > 0 ? hrs : 2,
          ...(grantReason.trim() ? { reason: grantReason.trim() } : {}),
        };
      }
      case 'revoke_access': {
        const isEmail = revokeGrantee.includes('@');
        return {
          ...(revokeSessionId.trim()
            ? { sessionId: revokeSessionId.trim() }
            : {}),
          ...(isEmail
            ? { granteeEmail: revokeGrantee.trim() }
            : revokeGrantee.trim()
              ? { grantee: revokeGrantee.trim() }
              : {}),
          ...(revokePlatform.trim()
            ? { platform: revokePlatform.trim() }
            : {}),
          ...(revokeReason.trim() ? { reason: revokeReason.trim() } : {}),
        };
      }
      case 'invite_member':
        return { email: inviteEmail.trim() };
    }
  };

  const handleExecuteSandbox = (e: React.FormEvent) => {
    e.preventDefault();
    setSandboxError(null);
    const args = buildSandboxArgs();

    runSandbox(
      { tool: selectedTool, arguments: args },
      {
        onError: (err: any) => {
          const raw =
            err?.response?.data?.message ||
            err?.message ||
            'Sandbox tool execution failed.';
          setSandboxError(Array.isArray(raw) ? raw.join(', ') : String(raw));
        },
      },
    );
  };
  */

  const mcpUrl = setup?.mcpEndpointUrl || '';
  /* Temporarily hidden: Desktop JSON snippet & inputClass (only used inside Developer & Local Test Tools)
  const desktopConfigSnippet = mcpUrl
    ? JSON.stringify(
      {
        mcpServers: {
          withus: {
            url: mcpUrl,
          },
        },
      },
      null,
      2,
    )
    : '';

  const inputClass =
    'w-full px-3.5 py-2 rounded-lg text-xs bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] text-[#1D1D1F] dark:text-[#F5F5F7] placeholder-[#86868B] focus:outline-none focus:ring-1 focus:ring-[#0071E3] transition-all';
  */
  const labelClass =
    'block text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] mb-1.5';

  return (
    <DashboardShell>
      <div className="max-w-4xl mx-auto space-y-6 pb-10">
        {/* Back link + Header */}
        <div className="border-b border-[#E5E5EA] dark:border-[#2C2C2E] pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <Link
              href="/settings"
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white mb-2 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Settings</span>
            </Link>
            <h1 className="text-2xl font-bold tracking-tight text-[#1D1D1F] dark:text-white">
              AI Assistants
            </h1>
            <p className="text-xs text-[#636366] dark:text-[#AEAEB2] mt-0.5">
              Connect ChatGPT or Claude to manage team access and invites in plain English.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-[11px] font-semibold self-start sm:self-auto">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Passwords Stay Hidden</span>
          </div>
        </div>

        {/* ── 1. Connect ChatGPT or Claude ── */}
        <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] shadow-[0_1px_3px_rgba(0,0,0,0.02)] overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#1D1D1F] dark:text-white uppercase tracking-wider">
              <Sparkles className="w-4 h-4 text-[#0071E3]" />
              <span>Connect ChatGPT or Claude</span>
            </div>
            <span className="text-[11px] text-[#86868B] font-medium">
              Setup link
            </span>
          </div>

          <div className="p-6 space-y-5">
            {loadingSetup ? (
              <div className="h-14 rounded-lg bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 animate-pulse" />
            ) : (
              <>
                <div className="space-y-2">
                  <label className={labelClass}>Your Personal WITHUS Link</label>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 px-3.5 py-2.5 rounded-lg text-xs font-mono bg-[#F5F5F7] dark:bg-[#2C2C2E]/80 border border-[#E5E5EA] dark:border-[#38383A] text-[#1D1D1F] dark:text-white truncate select-all">
                      {mcpUrl || 'Loading link…'}
                    </code>
                    <button
                      type="button"
                      disabled={!mcpUrl}
                      onClick={() => handleCopy('endpoint', mcpUrl, 'WITHUS AI link')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-medium transition-colors shadow-sm disabled:opacity-50 whitespace-nowrap"
                    >
                      {copiedId === 'endpoint' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedId === 'endpoint' ? 'Copied' : 'Copy Link'}</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2] flex items-center gap-1.5 pt-0.5">
                    <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                    <span>
                      Follows your <strong className="text-[#1D1D1F] dark:text-white">{userRole}</strong> permissions ({user?.email}) — passwords, OTPs, and secret keys are never shared.
                    </span>
                  </p>
                </div>

                {/* Client Quick-Start Steps */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <div className="rounded-lg border border-[#E5E5EA] dark:border-[#2C2C2E] bg-[#F5F5F7]/60 dark:bg-[#2C2C2E]/40 p-4 space-y-1.5">
                    <p className="text-xs font-semibold text-[#1D1D1F] dark:text-white">
                      ChatGPT
                    </p>
                    <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                      Go to your ChatGPT dashboard → click <strong>Plugins</strong> in the left sidebar → click <strong>Add → Add custom MCP server</strong> <em>(if hidden, turn Developer mode on in Settings)</em> → paste your link above → keep <strong>Server URL</strong> &amp; <strong>OAuth</strong>, tick confirm, click <strong>Create</strong>, then click <strong>Allow Access</strong>.
                    </p>
                  </div>

                  <div className="rounded-lg border border-[#E5E5EA] dark:border-[#2C2C2E] bg-[#F5F5F7]/60 dark:bg-[#2C2C2E]/40 p-4 space-y-1.5">
                    <p className="text-xs font-semibold text-[#1D1D1F] dark:text-white">
                      Claude
                    </p>
                    <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                      Go to your Claude dashboard → click <strong>Plugins</strong> in the left sidebar → click <strong>Add → Add custom connector</strong> → paste your link above <em>(OAuth + DCR auto-detect)</em> → click <strong>Add → Connect</strong>, then click <strong>Allow Access</strong>.
                    </p>
                  </div>
                </div>

                {/* What you can ask */}
                {setup?.mvpCapabilities && setup.mvpCapabilities.length > 0 && (
                  <div className="pt-2 border-t border-[#E5E5EA] dark:border-[#2C2C2E]">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#86868B] mb-3">
                      What you can ask in plain English
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {setup.mvpCapabilities.map((cap) => (
                        <div
                          key={cap.tool}
                          className="rounded-lg border border-[#E5E5EA] dark:border-[#2C2C2E] p-3.5 space-y-1"
                        >
                          <p className="text-xs font-semibold text-[#1D1D1F] dark:text-white">
                            {cap.name}
                          </p>
                          <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                            {cap.description}
                          </p>
                          <p className="text-[11px] text-[#0071E3] pt-0.5">
                            “{cap.examplePrompt}”
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* ── 2. Connected AI Clients ── */}
        <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] shadow-[0_1px_3px_rgba(0,0,0,0.02)] overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#1D1D1F] dark:text-white uppercase tracking-wider">
              <Bot className="w-4 h-4 text-[#86868B]" />
              <span>Connected AI Assistants</span>
            </div>
            <span className="text-[11px] text-[#86868B]">
              {connections.length} active
            </span>
          </div>

          <div className="p-6">
            {loadingConnections ? (
              <div className="py-8 text-center text-xs text-[#86868B]">
                Loading active connections…
              </div>
            ) : connections.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <Bot className="w-7 h-7 text-[#86868B]/60 mx-auto" />
                <p className="text-xs font-medium text-[#1D1D1F] dark:text-white">
                  No AI assistants connected yet
                </p>
                <p className="text-xs text-[#86868B] max-w-md mx-auto">
                  When you or your teammates connect ChatGPT or Claude to this workspace, active connections appear here and can be disconnected in one click.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                {connections.map((conn) => (
                  <div
                    key={conn.id}
                    className="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-[#1D1D1F] dark:text-white truncate">
                          {conn.clientName}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          Connected
                        </span>
                      </div>
                      <p className="text-xs text-[#636366] dark:text-[#AEAEB2] truncate">
                        {conn.userFullName || conn.userEmail} ({conn.userEmail})
                      </p>
                      <div className="flex items-center gap-3 text-[11px] text-[#86868B] flex-wrap">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {conn.lastUsedAt
                            ? `Last used ${formatDateTime(conn.lastUsedAt)}`
                            : `Connected ${formatDateTime(conn.createdAt)}`}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setRevokeTarget({ id: conn.id, name: conn.clientName })
                      }
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/20 text-xs font-medium transition-colors self-start sm:self-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── 3. Developer & Local Test Tools (Temporarily hidden for live prod testing) ──
        <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] shadow-[0_1px_3px_rgba(0,0,0,0.02)] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="w-full px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#F5F5F7]/60 dark:hover:bg-[#2C2C2E]/40 transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Terminal className="w-4 h-4 text-[#86868B] flex-shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#1D1D1F] dark:text-white">
                  Developer &amp; Local Test Tools
                </p>
                <p className="text-[11px] text-[#86868B] truncate">
                  Test workspace actions locally or copy Cursor / Windsurf JSON setup
                </p>
              </div>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-[#86868B] flex-shrink-0 transition-transform ${showAdvanced ? 'rotate-180' : ''
                }`}
            />
          </button>

          {showAdvanced && (
            <div className="border-t border-[#E5E5EA] dark:border-[#2C2C2E] p-6 space-y-6">
              {!loadingSetup && desktopConfigSnippet && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-[#86868B]">
                      Cursor / Windsurf JSON Config
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy('json', desktopConfigSnippet, 'MCP JSON config')
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0071E3] hover:underline"
                    >
                      {copiedId === 'json' ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedId === 'json' ? 'Copied' : 'Copy JSON'}</span>
                    </button>
                  </div>
                  <pre className="p-3.5 rounded-lg text-[11px] font-mono bg-[#F5F5F7] dark:bg-[#141416] border border-[#E5E5EA] dark:border-[#2C2C2E] text-[#1D1D1F] dark:text-[#E5E5EA] whitespace-pre-wrap break-all sm:whitespace-pre sm:break-normal sm:overflow-x-auto">
                    {desktopConfigSnippet}
                  </pre>
                </div>
              )}

              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <p className="text-xs font-semibold text-[#1D1D1F] dark:text-white">
                    Test Workspace Actions
                  </p>
                  <span className="text-[11px] text-[#86868B]">
                    Runs under your <strong>{userRole}</strong> role
                  </span>
                </div>
                -- Tool Picker --
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                  {TOOL_TABS.map((t) => {
                    const active = selectedTool === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setSelectedTool(t.id);
                          setSandboxError(null);
                        }}
                        className={`text-left p-3 rounded-xl border transition-all ${active
                            ? 'bg-[#0071E3]/10 border-[#0071E3] text-[#1D1D1F] dark:text-white'
                            : 'bg-[#F5F5F7]/60 dark:bg-[#2C2C2E]/40 border-[#E5E5EA] dark:border-[#38383A] text-[#636366] dark:text-[#AEAEB2] hover:border-[#D1D1D6]'
                          }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <span className={active ? 'text-[#0071E3]' : 'text-[#86868B]'}>
                            {t.icon}
                          </span>
                          <span className="font-mono text-[11px] truncate">{t.label}</span>
                        </div>
                        <p className="text-[10px] text-[#86868B] mt-1 truncate">
                          {t.subtitle}
                        </p>
                      </button>
                    );
                  })}
                </div>

                -- Tool Parameter Form --
                <form onSubmit={handleExecuteSandbox} className="space-y-4">
                  {selectedTool === 'view_permissions' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                      <div>
                        <label htmlFor="mcp-view-platform" className={labelClass}>Platform Filter (optional)</label>
                        <input
                          id="mcp-view-platform"
                          name="viewPlatform"
                          type="text"
                          value={viewPlatform}
                          onChange={(e) => setViewPlatform(e.target.value)}
                          placeholder="e.g. RAZORPAY, GITHUB, GST"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="mcp-view-vault" className={labelClass}>Vault Filter (optional)</label>
                        <input
                          id="mcp-view-vault"
                          name="viewVault"
                          type="text"
                          value={viewVault}
                          onChange={(e) => setViewVault(e.target.value)}
                          placeholder="e.g. Razorpay, GST"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="mcp-view-member" className={labelClass}>Member Filter (optional)</label>
                        <input
                          id="mcp-view-member"
                          name="viewMember"
                          type="text"
                          value={viewMember}
                          onChange={(e) => setViewMember(e.target.value)}
                          placeholder="e.g. member@withus-test.local"
                          className={inputClass}
                        />
                      </div>
                      <div className="sm:col-span-3 flex items-center gap-5 pt-1 text-xs text-[#1D1D1F] dark:text-[#F5F5F7]">
                        <label htmlFor="mcp-view-include-pending" className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            id="mcp-view-include-pending"
                            name="includePending"
                            type="checkbox"
                            checked={includePending}
                            onChange={(e) => setIncludePending(e.target.checked)}
                            className="rounded border-[#D1D1D6] text-[#0071E3] focus:ring-[#0071E3]"
                          />
                          <span>Include pending approvals</span>
                        </label>
                        <label htmlFor="mcp-view-include-vaults" className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            id="mcp-view-include-vaults"
                            name="includeVaults"
                            type="checkbox"
                            checked={includeVaults}
                            onChange={(e) => setIncludeVaults(e.target.checked)}
                            className="rounded border-[#D1D1D6] text-[#0071E3] focus:ring-[#0071E3]"
                          />
                          <span>Include vault metadata</span>
                        </label>
                      </div>
                    </div>
                  )}

                  {selectedTool === 'grant_access' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label htmlFor="mcp-grant-grantee" className={labelClass}>Teammate Name or Email</label>
                        <input
                          id="mcp-grant-grantee"
                          name="grantGrantee"
                          type="text"
                          value={grantGrantee}
                          onChange={(e) => setGrantGrantee(e.target.value)}
                          placeholder="e.g. Rahul or member@withus-test.local"
                          className={inputClass}
                          required
                        />
                      </div>
                      <div>
                        <label htmlFor="mcp-grant-vault" className={labelClass}>Vault Name (optional if platform set)</label>
                        <input
                          id="mcp-grant-vault"
                          name="grantVault"
                          type="text"
                          value={grantVault}
                          onChange={(e) => setGrantVault(e.target.value)}
                          placeholder="e.g. GST portal"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="mcp-grant-platform" className={labelClass}>Platform (optional if vault set)</label>
                        <input
                          id="mcp-grant-platform"
                          name="grantPlatform"
                          type="text"
                          value={grantPlatform}
                          onChange={(e) => setGrantPlatform(e.target.value)}
                          placeholder="e.g. GITHUB, VERCEL, RAZORPAY"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="mcp-grant-hours" className={labelClass}>Duration (Hours, 0.25 - 168)</label>
                        <input
                          id="mcp-grant-hours"
                          name="grantHours"
                          type="number"
                          min="0.25"
                          max="168"
                          step="0.25"
                          value={grantHours}
                          onChange={(e) => setGrantHours(e.target.value)}
                          className={inputClass}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor="mcp-grant-reason" className={labelClass}>Reason (optional)</label>
                        <input
                          id="mcp-grant-reason"
                          name="grantReason"
                          type="text"
                          value={grantReason}
                          onChange={(e) => setGrantReason(e.target.value)}
                          placeholder="e.g. Monthly GST filing review"
                          className={inputClass}
                        />
                      </div>
                    </div>
                  )}

                  {selectedTool === 'revoke_access' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label htmlFor="mcp-revoke-grantee" className={labelClass}>Teammate Name or Email</label>
                        <input
                          id="mcp-revoke-grantee"
                          name="revokeGrantee"
                          type="text"
                          value={revokeGrantee}
                          onChange={(e) => setRevokeGrantee(e.target.value)}
                          placeholder="e.g. Sudarshan or member@withus-test.local"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="mcp-revoke-session" className={labelClass}>Session ID (optional UUID)</label>
                        <input
                          id="mcp-revoke-session"
                          name="revokeSessionId"
                          type="text"
                          value={revokeSessionId}
                          onChange={(e) => setRevokeSessionId(e.target.value)}
                          placeholder="Exact session UUID if disambiguating"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="mcp-revoke-platform" className={labelClass}>Platform Filter (optional)</label>
                        <input
                          id="mcp-revoke-platform"
                          name="revokePlatform"
                          type="text"
                          value={revokePlatform}
                          onChange={(e) => setRevokePlatform(e.target.value)}
                          placeholder="e.g. RAZORPAY, GITHUB"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="mcp-revoke-reason" className={labelClass}>Reason (optional)</label>
                        <input
                          id="mcp-revoke-reason"
                          name="revokeReason"
                          type="text"
                          value={revokeReason}
                          onChange={(e) => setRevokeReason(e.target.value)}
                          placeholder="e.g. Task completed"
                          className={inputClass}
                        />
                      </div>
                    </div>
                  )}

                  {selectedTool === 'invite_member' && (
                    <div className="max-w-md">
                      <label htmlFor="mcp-invite-email" className={labelClass}>Teammate Work Email</label>
                      <input
                        id="mcp-invite-email"
                        name="inviteEmail"
                        type="email"
                        required
                        value={inviteEmail}
                        onChange={(e) => setInviteEmail(e.target.value)}
                        placeholder="colleague@company.com"
                        className={inputClass}
                      />
                    </div>
                  )}

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={isRunningTool}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-medium transition-colors shadow-sm disabled:opacity-50"
                    >
                      {isRunningTool ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      <span>Run {selectedTool}</span>
                    </button>
                  </div>
                </form>

                -- Error Output (e.g. RBAC Forbidden when Member tests invite_member) --
                {sandboxError && (
                  <div className="rounded-lg bg-rose-500/10 border border-rose-500/20 px-4 py-3 text-xs text-rose-600 dark:text-rose-400">
                    <strong>Blocked / Error:</strong> {sandboxError}
                  </div>
                )}

                -- Live JSON Result --
                {sandboxOutput && (
                  <div className="space-y-2 pt-2 border-t border-[#E5E5EA] dark:border-[#2C2C2E]">
                    <div className="flex items-center justify-between text-[11px] text-[#86868B] flex-wrap gap-2">
                      <span>
                        Response from <strong className="font-mono text-[#1D1D1F] dark:text-white">{sandboxOutput.tool}</strong>
                      </span>
                      <span>
                        Executed as {sandboxOutput.executedAs.email} ({sandboxOutput.executedAs.role})
                      </span>
                    </div>
                    <pre className="p-4 rounded-xl text-[11px] font-mono bg-[#F5F5F7] dark:bg-[#141416] border border-[#E5E5EA] dark:border-[#2C2C2E] text-[#1D1D1F] dark:text-[#E5E5EA] overflow-x-auto max-h-96">
                      {JSON.stringify(sandboxOutput.result, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        */}
      </div>

      {/* Disconnect AI Assistant Confirm Modal */}
      <ConfirmModal
        isOpen={!!revokeTarget}
        title="Disconnect AI Assistant?"
        message={`Disconnect ${revokeTarget?.name || 'this AI assistant'}? It will stop working immediately until you reconnect it.`}
        confirmLabel="Disconnect"
        danger
        isPending={isRevoking}
        onConfirm={handleConfirmRevoke}
        onCancel={() => setRevokeTarget(null)}
      />
    </DashboardShell>
  );
}

