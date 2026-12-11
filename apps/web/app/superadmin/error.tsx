'use client';

import Link from 'next/link';
import { AlertTriangle, RefreshCw, ArrowLeft } from 'lucide-react';
import { getErrorMessage } from '../../components/super-admin/SuperAdminUi';

export default function SuperAdminRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const friendlyMessage = getErrorMessage(
    error,
    'An unexpected error occurred while loading this view. Database state is unaffected.',
  );

  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] px-6 text-center">
      <div className="w-12 h-12 rounded-2xl bg-[#FF3B30]/10 text-[#FF3B30] flex items-center justify-center mb-4">
        <AlertTriangle className="w-6 h-6" />
      </div>
      <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] mb-1">
        Unable to load view
      </h2>
      <p className="text-xs text-[#86868B] dark:text-[#8E8E93] max-w-md mb-5 leading-relaxed">
        {friendlyMessage}
      </p>
      <div className="flex gap-2.5">
        <button
          onClick={reset}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-medium transition-colors shadow-sm"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Try Again
        </button>
        <Link
          href="/superadmin"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#38383A] bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-[#F5F5F7] text-xs font-medium hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Overview
        </Link>
      </div>
    </div>
  );
}
