'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '../../lib/auth/AuthContext';
import { apiClient } from '../../lib/api/client';
import { AuthSession } from '../../lib/auth/session';
import { SuperAdminShell } from '../../components/super-admin/SuperAdminShell';

/**
 * SuperAdmin Layout
 *
 * 3-layer protection:
 * 1. middleware.ts — checks sdap_token cookie presence
 * 2. Client guard (with /auth/session recovery if localStorage was cleared)
 * 3. Backend SuperAdminGuard — enforces User.isSuperAdmin === true on every request
 */
export default function SuperAdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, isLoading, refreshContext } = useAuth();
  const router = useRouter();
  const [hydrating, setHydrating] = useState(false);

  useEffect(() => {
    if (isLoading) return;

    if (user) {
      if (!user.isSuperAdmin) {
        router.replace('/dashboard');
      }
      return;
    }

    // localStorage auth_user missing even though middleware allowed cookie through:
    // recover once from /auth/session instead of hanging on "Redirecting...".
    let cancelled = false;
    setHydrating(true);
    apiClient
      .get('/auth/session')
      .then(({ data }) => {
        if (cancelled) return;
        if (!data?.user) {
          router.replace('/login');
          return;
        }
        const recoveredUser = {
          ...data.user,
          isSuperAdmin: data.user.isSuperAdmin ?? false,
        };
        AuthSession.setSession(recoveredUser, data.organization || null);
        refreshContext();
        if (!recoveredUser.isSuperAdmin) {
          router.replace('/dashboard');
        }
      })
      .catch(() => {
        if (!cancelled) {
          AuthSession.clear();
          router.replace('/login');
        }
      })
      .finally(() => {
        if (!cancelled) setHydrating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, isLoading, router, refreshContext]);

  if (isLoading || hydrating || !user || !user.isSuperAdmin) {
    return (
      <div className="h-[100dvh] flex items-center justify-center bg-[#F5F5F7] dark:bg-[#000000] font-sans">
        <div className="flex flex-col items-center gap-3">
          <div className="w-7 h-7 border-2 border-[#0071E3] border-t-transparent rounded-full animate-spin" />
          <p className="text-[11px] font-semibold text-[#86868B] dark:text-[#8E8E93] uppercase tracking-wider">
            {!isLoading && !hydrating && user && !user.isSuperAdmin
              ? 'Redirecting...'
              : 'Verifying Admin Session'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <Suspense
      fallback={
        <div className="h-[100dvh] flex items-center justify-center bg-[#F5F5F7] dark:bg-[#000000]" />
      }
    >
      <SuperAdminShell>{children}</SuperAdminShell>
    </Suspense>
  );
}
