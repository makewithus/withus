'use client';

import React from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../lib/auth/AuthContext';
import { useOrganization, useUpdateOrganization } from '../../hooks/useOrganization';
import { useToast } from '../common/Toast';

interface OtpApprovalToggleProps {
  orgId: string;
  variant?: 'card-row' | 'banner-control';
}

export function OtpApprovalToggle({
  orgId,
  variant = 'card-row',
}: OtpApprovalToggleProps) {
  const { organization, refreshContext } = useAuth();
  const { data: orgDetail, isLoading } = useOrganization(orgId);
  const { mutate: updateOrg, isPending } = useUpdateOrganization(orgId);
  const { toast } = useToast();

  const enabled = Boolean(
    orgDetail?.otpApprovalRequired ?? organization?.otpApprovalRequired ?? false,
  );

  const handleToggle = () => {
    const next = !enabled;
    updateOrg(
      { otpApprovalRequired: next },
      {
        onSuccess: () => {
          refreshContext();
          toast(
            'success',
            next
              ? 'Owner approval is now required before the extension extracts OTPs.'
              : 'Extension will now extract Gmail OTPs silently during active sessions.',
          );
        },
        onError: (err: unknown) => {
          const msg =
            err instanceof Error && err.message
              ? err.message
              : 'Could not update OTP approval setting.';
          toast('error', msg);
        },
      },
    );
  };

  const switchBtn = (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label="Require Owner approval before extracting OTP codes"
      disabled={isLoading || isPending}
      onClick={handleToggle}
      className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-[#0071E3] focus:ring-offset-2 dark:focus:ring-offset-[#1C1C1E] disabled:opacity-50 ${
        enabled ? 'bg-[#0071E3]' : 'bg-[#D1D1D6] dark:bg-[#3A3A3C]'
      }`}
    >
      <span
        className={`pointer-events-none inline-flex h-5 w-5 transform items-center justify-center rounded-full bg-white shadow-sm transition duration-200 ${
          enabled ? 'translate-x-5' : 'translate-x-0'
        }`}
      >
        {isPending && <Loader2 className="w-3 h-3 animate-spin text-[#86868B]" />}
      </span>
    </button>
  );

  if (variant === 'banner-control') {
    return (
      <div className="flex items-center justify-between gap-4 rounded-xl border border-[#E5E5EA] dark:border-[#38383A] bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/50 px-4 py-3 sm:min-w-[310px]">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-[#0071E3] flex-shrink-0" />
            <span className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
              OTP Extraction Approval
            </span>
          </div>
          <p className="text-[11px] text-[#86868B] dark:text-[#8E8E93] mt-0.5 leading-snug">
            {enabled
              ? 'On — Owner must approve each OTP read'
              : 'Off — extension extracts OTPs silently'}
          </p>
        </div>
        {switchBtn}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[#E5E5EA] dark:border-[#38383A] bg-[#F5F5F7]/60 dark:bg-[#2C2C2E]/40 p-4 flex items-start justify-between gap-4">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
            Require Owner Approval for OTP Extraction
          </span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
              enabled
                ? 'bg-[#0071E3]/10 text-[#0071E3]'
                : 'bg-[#E5E5EA]/70 dark:bg-[#38383A] text-[#86868B] dark:text-[#8E8E93]'
            }`}
          >
            {enabled ? 'Owner Approval Required' : 'Silent Extraction'}
          </span>
        </div>
        <p className="text-[11px] text-[#86868B] dark:text-[#8E8E93] leading-relaxed">
          {enabled
            ? 'When a teammate reaches an OTP screen, the extension pauses and waits for an Owner to approve the code request in Approvals.'
            : 'Default behavior: the extension automatically extracts and fills login OTPs from your connected Gmail inbox without asking each time.'}
        </p>
      </div>
      <div className="pt-0.5">{switchBtn}</div>
    </div>
  );
}

