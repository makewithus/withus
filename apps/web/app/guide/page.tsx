'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useAuth } from '../../lib/auth/AuthContext';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { UserGuideContent } from '../../components/guide/UserGuideContent';
import { ArrowRight, LogIn } from 'lucide-react';

function PublicGuideShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#F5F5F7] dark:bg-[#000000] font-sans flex flex-col">
      <header className="h-14 bg-white/90 dark:bg-[#1C1C1E]/90 backdrop-blur-md border-b border-[#E5E5EA] dark:border-[#2C2C2E] px-4 sm:px-8 flex items-center justify-between sticky top-0 z-20">
        <Link href="/" className="flex items-center gap-2.5">
          <Image
            src="/withus_black_full.png"
            alt="WithUs"
            width={108}
            height={24}
            unoptimized
            className="h-6 w-auto object-contain dark:hidden"
          />
          <Image
            src="/withus_white_full.png"
            alt="WithUs"
            width={108}
            height={24}
            unoptimized
            className="h-6 w-auto object-contain hidden dark:block"
          />
        </Link>
        <div className="flex items-center gap-2">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E] transition-colors"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Sign In</span>
          </Link>
          <Link
            href="/register"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-medium transition-colors"
          >
            <span>Get Started</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </header>
      <main className="flex-1 p-4 sm:p-6 md:p-8">{children}</main>
    </div>
  );
}

function GuideInner() {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="h-[100dvh] flex items-center justify-center bg-[#F5F5F7] dark:bg-[#000000]">
        <div className="w-7 h-7 border-2 border-[#0071E3] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (user) {
    return (
      <DashboardShell>
        <UserGuideContent />
      </DashboardShell>
    );
  }

  return (
    <PublicGuideShell>
      <UserGuideContent />
    </PublicGuideShell>
  );
}

export default function GuidePage() {
  return (
    <Suspense
      fallback={
        <div className="h-[100dvh] flex items-center justify-center bg-[#F5F5F7] dark:bg-[#000000]" />
      }
    >
      <GuideInner />
    </Suspense>
  );
}

