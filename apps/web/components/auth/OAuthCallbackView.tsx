'use client';

import { useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { applySessionWithPreferredOrg } from '../../lib/auth/session';
import { organizationsApi } from '../../lib/api/organizations';
import { useAuth } from '../../lib/auth/AuthContext';
import { useToast } from '../common/Toast';
import { apiClient } from '../../lib/api/client';

/** Same-origin relative paths only; mirrors AuthService.sanitizeRedirect on the API. */
function safeRedirect(redirect: string | null): string {
  if (
    !redirect ||
    !redirect.startsWith('/') ||
    redirect.startsWith('//') ||
    /[\\\s]/.test(redirect)
  ) {
    return '/dashboard';
  }
  return redirect;
}

const PROVIDER_LABELS: Record<string, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
  github: 'GitHub',
  oidc: 'Company SSO',
  saml: 'Company SSO',
};

interface OAuthCallbackViewProps {
  defaultProvider?: string;
}

/**
 * Shared callback landing component for Google, Microsoft, GitHub, OIDC, and SAML 2.0.
 * The API has already set httpOnly session cookies; this hydrates client session context
 * from /auth/session and lands the user in the proper workspace and route.
 */
export function OAuthCallbackView({
  defaultProvider = 'sso',
}: OAuthCallbackViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refreshContext } = useAuth();
  const { toast } = useToast();
  const handled = useRef(false);

  const providerKey = (
    searchParams.get('provider') ||
    defaultProvider ||
    'sso'
  ).toLowerCase();
  const providerLabel = PROVIDER_LABELS[providerKey] || 'Single Sign-On';

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;

    const redirect = safeRedirect(searchParams.get('redirect'));
    const isNewUser = searchParams.get('new') === '1';
    const preferredOrgId = searchParams.get('orgId')?.trim() || '';
    const sessionUrl = preferredOrgId
      ? `/auth/session?orgId=${encodeURIComponent(preferredOrgId)}`
      : '/auth/session';

    apiClient
      .get(sessionUrl)
      .then(async ({ data }) => {
        if (!data?.user) throw new Error('Missing session');
        const sessionUser = {
          ...data.user,
          isSuperAdmin: data.user.isSuperAdmin ?? false,
        };
        await applySessionWithPreferredOrg(
          sessionUser,
          data.organization || null,
          () => organizationsApi.getMemberships(),
          redirect.includes('/invite/') || Boolean(preferredOrgId),
        );
        refreshContext();
        const firstName = data.user.fullName?.split(' ')[0] || 'there';
        toast(
          'success',
          isNewUser
            ? `Welcome to WithUs, ${firstName}!`
            : `Welcome back, ${firstName}!`,
        );
        const rawRedirect = searchParams.get('redirect');
        const target =
          sessionUser.isSuperAdmin && (!rawRedirect || redirect === '/dashboard')
            ? '/superadmin'
            : redirect;
        router.replace(target);
      })
      .catch(() => {
        toast('error', `${providerLabel} sign-in could not be completed. Please try again.`);
        router.replace('/login');
      });
  }, [searchParams, router, refreshContext, toast, providerLabel]);

  return (
    <div className="min-h-screen min-h-[100dvh] w-full relative flex flex-col items-center justify-center overflow-hidden text-white font-geist antialiased bg-gradient-to-b from-[#2b416c] to-[#5879b0]">
      {/* WithUs Hero Rainbow Blue Atmosphere */}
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

      <div className="relative z-10 p-8 sm:p-10 rounded-[28px] bg-white/[0.12] backdrop-blur-2xl border border-white/25 shadow-2xl flex flex-col items-center gap-4 text-center max-w-sm mx-4">
        <div className="w-12 h-12 rounded-2xl bg-white/[0.15] border border-white/20 flex items-center justify-center shadow-inner">
          <Loader2 className="w-6 h-6 animate-spin text-white" />
        </div>
        <div>
          <h3 className="text-base font-semibold text-white">
            Authenticating with {providerLabel}
          </h3>
          <p className="text-xs text-white/80 mt-1">
            Securing your session and redirecting...
          </p>
        </div>
      </div>
    </div>
  );
}

