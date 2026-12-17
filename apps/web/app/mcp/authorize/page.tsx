'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Eye,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../../lib/auth/AuthContext';
import { mcpApi, type McpAuthorizeContextResponse } from '../../../lib/api/mcp';
import { useToast } from '../../../components/common/Toast';

const MCP_QUERY_STORAGE_KEY = 'withus_mcp_authorize_query';

const SCOPE_META: Record<
  string,
  { title: string; description: string; icon: React.ReactNode }
> = {
  'mcp:tools': {
    title: 'Use WITHUS Workspace Tools',
    description:
      'Run workspace access tools strictly bounded by your WITHUS role (Owner, Admin, or Member).',
    icon: <Sparkles className="w-4 h-4 text-sky-300" />,
  },
  'permissions:read': {
    title: 'View Permissions (Metadata Only)',
    description:
      'Read active delegated sessions, pending approval requests, and vault names — never passwords or secrets.',
    icon: <Eye className="w-4 h-4 text-emerald-300" />,
  },
  'member:invite': {
    title: 'Invite Team Members',
    description:
      'Send workspace email invitations (enforced for Owners and Admins only).',
    icon: <UserPlus className="w-4 h-4 text-sky-300" />,
  },
  'session:grant': {
    title: 'Grant Temporary Access',
    description:
      'Create time-bound delegated sessions via WITHUS Extension mode and workspace approval policies.',
    icon: <KeyRound className="w-4 h-4 text-amber-300" />,
  },
  'session:revoke': {
    title: 'Revoke Delegated Access',
    description:
      'Immediately end active delegated sessions you own or administer.',
    icon: <XCircle className="w-4 h-4 text-rose-300" />,
  },
};

function safeExtractHost(uri: string): string {
  try {
    return new URL(uri).host;
  } catch {
    return uri;
  }
}

function buildDenyRedirect(redirectUri: string, state?: string): string | null {
  try {
    const parsed = new URL(redirectUri);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    parsed.searchParams.set('error', 'access_denied');
    parsed.searchParams.set('error_description', 'User denied workspace access.');
    if (state) parsed.searchParams.set('state', state);
    return parsed.toString();
  } catch {
    return null;
  }
}

function McpAuthorizeContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, organization, isLoading: authLoading } = useAuth();
  const { toast } = useToast();

  const [storedQuery, setStoredQuery] = useState<string>('');
  const [storageChecked, setStorageChecked] = useState(false);

  // Restore OAuth query params only if redirected back from /login without query string
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const raw = window.location.search;
    if (raw && new URLSearchParams(raw).get('client_id')) {
      setStoredQuery('');
    } else {
      setStoredQuery(sessionStorage.getItem(MCP_QUERY_STORAGE_KEY) || '');
    }
    setStorageChecked(true);
  }, [searchParams]);

  const effectiveParams = useMemo(() => {
    const fromUrl = searchParams.toString();
    if (searchParams.get('client_id')) {
      return new URLSearchParams(fromUrl);
    }
    return new URLSearchParams(storedQuery.replace(/^\?/, ''));
  }, [searchParams, storedQuery]);

  const clientId = effectiveParams.get('client_id')?.trim() || '';
  const redirectUri = effectiveParams.get('redirect_uri')?.trim() || '';
  const codeChallenge = effectiveParams.get('code_challenge')?.trim() || '';
  const codeChallengeMethod = (
    effectiveParams.get('code_challenge_method') || 'S256'
  ).toUpperCase();
  const responseType = effectiveParams.get('response_type') || 'code';
  const state = effectiveParams.get('state') || undefined;
  const scope = effectiveParams.get('scope') || 'mcp:tools';
  const resource = effectiveParams.get('resource') || undefined;

  const hasValidOAuthParams = Boolean(
    clientId &&
      redirectUri &&
      codeChallenge &&
      codeChallengeMethod === 'S256' &&
      responseType === 'code',
  );

  // Redirect unauthenticated users cleanly through /login and return to /mcp/authorize
  useEffect(() => {
    if (!storageChecked || authLoading) return;
    if (!user && hasValidOAuthParams) {
      if (typeof window !== 'undefined' && window.location.search) {
        sessionStorage.setItem(MCP_QUERY_STORAGE_KEY, window.location.search);
      }
      router.replace(`/login?redirect=${encodeURIComponent('/mcp/authorize')}`);
    } else if (user && searchParams.get('client_id') && typeof window !== 'undefined') {
      sessionStorage.removeItem(MCP_QUERY_STORAGE_KEY);
    }
  }, [storageChecked, authLoading, user, hasValidOAuthParams, searchParams, router]);

  const [context, setContext] = useState<McpAuthorizeContextResponse | null>(null);
  const [selectedOrgId, setSelectedOrgId] = useState<string>('');
  const [loadingCtx, setLoadingCtx] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!storageChecked || authLoading || !user || !hasValidOAuthParams) return;
    let cancelled = false;
    setLoadingCtx(true);
    setLoadError(null);

    mcpApi
      .getAuthorizeContext({
        client_id: clientId,
        redirect_uri: redirectUri,
        scope,
      })
      .then((res) => {
        if (cancelled) return;
        setContext(res);
        const preferred =
          res.organizations.find((o) => o.id === organization?.id)?.id ||
          res.organizations[0]?.id ||
          '';
        setSelectedOrgId(preferred);
      })
      .catch((err: any) => {
        if (cancelled) return;
        const msg =
          err?.response?.data?.message ||
          err?.message ||
          'Could not verify this AI assistant connection request.';
        setLoadError(Array.isArray(msg) ? msg.join(', ') : String(msg));
      })
      .finally(() => {
        if (!cancelled) setLoadingCtx(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    storageChecked,
    authLoading,
    user,
    hasValidOAuthParams,
    clientId,
    redirectUri,
    scope,
    organization?.id,
  ]);

  const handleApprove = async () => {
    if (!selectedOrgId) {
      toast('warning', 'Select a workspace to authorize.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await mcpApi.approveAuthorization({
        clientId,
        redirectUri,
        organizationId: selectedOrgId,
        codeChallenge,
        codeChallengeMethod: 'S256',
        state,
        scope,
        resource,
      });
      if (typeof window !== 'undefined') {
        sessionStorage.removeItem(MCP_QUERY_STORAGE_KEY);
        window.location.href = res.redirectUrl;
      }
    } catch (err: any) {
      setSubmitting(false);
      const msg =
        err?.response?.data?.message ||
        'Authorization failed. Please try connecting again.';
      toast('error', Array.isArray(msg) ? msg.join(', ') : String(msg));
    }
  };

  const handleDeny = () => {
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem(MCP_QUERY_STORAGE_KEY);
      const denyUrl = buildDenyRedirect(redirectUri, state);
      if (denyUrl) {
        window.location.href = denyUrl;
        return;
      }
    }
    router.push('/settings/mcp');
  };

  return (
    <div className="min-h-screen w-full relative flex flex-col justify-between overflow-x-hidden text-white font-geist antialiased selection:bg-white selection:text-zinc-950">
      {/* WithUs Hero Rainbow Blue Atmosphere */}
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden bg-gradient-to-b from-[#2b416c] to-[#5879b0]">
        <picture>
          <source srcSet="/shadow-bg.webp" type="image/webp" />
          <img
            src="/shadow-bg.png"
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover mix-blend-color-burn opacity-70"
          />
        </picture>
        <picture>
          <source srcSet="/sun-halo.webp" type="image/webp" />
          <img
            src="/sun-halo.png"
            alt=""
            className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover object-center opacity-90 mix-blend-screen"
          />
        </picture>
        <div
          className="pointer-events-none absolute h-screen w-[16rem] rounded-full right-[24rem] top-0 rotate-45 opacity-40"
          style={{
            background: '#ffffff',
            boxShadow: '0 6.719px 50.393px 0 #ffffff inset',
            filter: 'blur(200px)',
          }}
        />
      </div>

      {/* Header */}
      <header className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 flex items-center justify-between relative z-20">
        <Link
          href={user ? '/dashboard' : '/login'}
          prefetch={false}
          className="flex items-center hover:opacity-90 transition-opacity"
        >
          <img
            src="/withus_white_full.png"
            alt="WithUs"
            className="h-8 sm:h-9 w-auto object-contain select-none"
          />
        </Link>

        {user && (
          <Link
            href="/settings/mcp"
            prefetch={false}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-white/30 hover:border-white/70 hover:bg-white/10 text-white text-xs font-medium transition-all backdrop-blur-md"
          >
            <span>MCP Settings</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        )}
      </header>

      {/* Consent Card */}
      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 flex items-center justify-center">
        <div className="w-full max-w-[520px] rounded-[32px] p-7 sm:p-9 bg-white/[0.10] backdrop-blur-2xl border border-white/25 shadow-[0_28px_60px_-12px_rgba(0,0,0,0.45),inset_0_1px_1px_rgba(255,255,255,0.35)] text-white">
          {!storageChecked || authLoading || (!user && hasValidOAuthParams) ? (
            <div className="py-12 flex flex-col items-center text-center gap-3">
              <Loader2 className="w-7 h-7 animate-spin text-white/90" />
              <p className="text-sm font-medium">
                {user
                  ? 'Verifying authorization request…'
                  : 'Redirecting to WITHUS Sign-In…'}
              </p>
              <p className="text-xs text-white/70 max-w-xs">
                Sign in with your WITHUS account to review permissions for this AI assistant.
              </p>
            </div>
          ) : !hasValidOAuthParams ? (
            <div className="space-y-5 text-center py-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-300/30 flex items-center justify-center mx-auto">
                <AlertCircle className="w-6 h-6 text-amber-200" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-xl font-bold tracking-tight">
                  Missing OAuth Request Parameters
                </h1>
                <p className="text-xs text-white/80 leading-relaxed">
                  This page handles OAuth 2.1 authorization initiated from ChatGPT, Claude, or another compatible MCP client. Start from your AI assistant’s connector setup or test locally in MCP Settings.
                </p>
              </div>
              <div className="flex items-center justify-center gap-3 pt-2">
                <Link
                  href="/settings/mcp"
                  className="px-5 py-2.5 rounded-full bg-white text-zinc-950 hover:bg-zinc-100 text-xs font-semibold transition-all shadow-sm"
                >
                  Open MCP Settings
                </Link>
              </div>
            </div>
          ) : loadingCtx ? (
            <div className="py-12 flex flex-col items-center text-center gap-3">
              <Loader2 className="w-7 h-7 animate-spin text-white/90" />
              <p className="text-sm font-medium">Loading client details…</p>
            </div>
          ) : loadError || !context ? (
            <div className="space-y-5 text-center py-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-300/30 flex items-center justify-center mx-auto">
                <AlertCircle className="w-6 h-6 text-rose-200" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-xl font-bold tracking-tight">
                  Unable to Authorize Request
                </h1>
                <p className="text-xs text-white/80 leading-relaxed">
                  {loadError || 'Invalid client or redirect URI.'}
                </p>
              </div>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleDeny}
                  className="px-5 py-2.5 rounded-full border border-white/30 hover:bg-white/10 text-xs font-semibold transition-all"
                >
                  Cancel
                </button>
                <Link
                  href="/settings/mcp"
                  className="px-5 py-2.5 rounded-full bg-white text-zinc-950 hover:bg-zinc-100 text-xs font-semibold transition-all"
                >
                  Go to MCP Settings
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Top Trust Badge & Title */}
              <div className="space-y-3 text-center">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 border border-white/25 text-[11px] font-semibold tracking-wide uppercase">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                  <span>OAuth 2.1 + PKCE Request</span>
                </div>
                <h1 className="text-2xl font-bold tracking-tight">
                  Authorize {context.client.clientName}
                </h1>
                <p className="text-xs text-white/80 leading-relaxed">
                  Signed in as <span className="font-semibold text-white">{user?.email}</span>. Callback host:{' '}
                  <span className="font-mono text-white/95">
                    {safeExtractHost(context.client.redirectUri)}
                  </span>
                </p>
              </div>

              {/* Workspace Selector */}
              <div className="space-y-2">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-white/80 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Select Workspace to Connect</span>
                </label>
                {context.organizations.length === 0 ? (
                  <div className="rounded-2xl p-4 bg-rose-500/20 border border-rose-300/30 text-xs text-rose-100">
                    You do not belong to any active WITHUS workspace yet.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                    {context.organizations.map((org) => {
                      const active = selectedOrgId === org.id;
                      return (
                        <button
                          key={org.id}
                          type="button"
                          onClick={() => setSelectedOrgId(org.id)}
                          className={`w-full text-left px-4 py-3 rounded-2xl border transition-all flex items-center justify-between gap-3 ${
                            active
                              ? 'bg-white/20 border-white shadow-sm'
                              : 'bg-white/[0.06] border-white/15 hover:bg-white/[0.12]'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {org.name}
                            </p>
                            <p className="text-[11px] text-white/70 truncate">
                              Role: {org.role}
                            </p>
                          </div>
                          <div
                            className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 border ${
                              active
                                ? 'bg-white text-zinc-950 border-white'
                                : 'border-white/40'
                            }`}
                          >
                            {active && <Check className="w-3 h-3" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Permissions Requested */}
              <div className="space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-white/80">
                  Capabilities Granted Under Your Role
                </p>
                <div className="rounded-2xl bg-black/20 border border-white/15 divide-y divide-white/10">
                  {(context.scopes.length > 0 ? context.scopes : ['mcp:tools']).map(
                    (sc) => {
                      const info = SCOPE_META[sc] || {
                        title: sc,
                        description: 'Scoped MCP tool access bound to your workspace role.',
                        icon: <CheckCircle2 className="w-4 h-4 text-sky-300" />,
                      };
                      return (
                        <div key={sc} className="p-3.5 flex items-start gap-3">
                          <div className="mt-0.5 flex-shrink-0">{info.icon}</div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white">
                              {info.title}
                            </p>
                            <p className="text-[11px] text-white/75 leading-relaxed mt-0.5">
                              {info.description}
                            </p>
                          </div>
                        </div>
                      );
                    },
                  )}
                </div>
              </div>

              {/* Zero-Secret Guarantee */}
              <div className="rounded-2xl bg-emerald-500/15 border border-emerald-300/30 p-3.5 flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-emerald-200 flex-shrink-0 mt-0.5" />
                <p className="text-[11px] text-emerald-50/95 leading-relaxed">
                  <strong>Zero Secret Exposure:</strong> AI assistants never receive raw passwords, API secrets, OTP codes, or vault encryption keys. Access can be revoked anytime from Settings.
                </p>
              </div>

              {/* Actions */}
              <div className="flex flex-col-reverse sm:flex-row gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleDeny}
                  disabled={submitting}
                  className="flex-1 px-5 py-3 rounded-full border border-white/30 hover:bg-white/10 text-xs font-semibold transition-all disabled:opacity-50"
                >
                  Deny
                </button>
                <button
                  type="button"
                  onClick={handleApprove}
                  disabled={submitting || !selectedOrgId}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-white text-zinc-950 hover:bg-zinc-100 text-xs font-semibold transition-all shadow-lg disabled:opacity-50"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Authorize Workspace</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      <footer className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 text-center text-[11px] text-white/65">
        WITHUS Remote MCP · Scoped OAuth 2.1 · Encrypted Audit Trail
      </footer>
    </div>
  );
}

export default function McpAuthorizePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-b from-[#2b416c] to-[#5879b0] text-white">
          <Loader2 className="w-7 h-7 animate-spin" />
        </div>
      }
    >
      <McpAuthorizeContent />
    </Suspense>
  );
}

