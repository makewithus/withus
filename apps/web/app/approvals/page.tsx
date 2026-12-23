'use client';

import React, { useState } from 'react';
import { useMyRequests, usePendingApprovals, useResolveApproval } from '../../hooks/useApprovals';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { PromptModal } from '../../components/common/PromptModal';
import { Check, X, Clock, CheckCircle, XCircle, Shield, KeyRound } from 'lucide-react';
import { ApprovalRequestStatus } from '@repo/types';
import { useAuth } from '../../lib/auth/AuthContext';
import { useToast } from '../../components/common/Toast';
import { formatDate, formatDateTime } from '../../lib/formatters';
import { PLATFORM_LABELS } from '../../lib/api/billing';
import { hasPermission } from '../../lib/auth/permissions';
import { OtpApprovalToggle } from '../../components/settings/OtpApprovalToggle';

// Platform label (e.g. "GitHub") and the secret/vault name the user asked for.
function platformParts(request: { platformId?: string | null; resourceName?: string | null }) {
  const platform = request.platformId ? (PLATFORM_LABELS as Record<string, string>)[request.platformId] ?? request.platformId : null;
  const name = request.resourceName?.split('_deleted_')[0] || null;
  const secondary = platform && name && name.toLowerCase() !== platform.toLowerCase() ? name : null;
  return { primary: platform || name || 'Unknown', secondary };
}

function PlatformCell({ request }: { request: { platformId?: string | null; resourceName?: string | null } }) {
  const { primary, secondary } = platformParts(request);
  return (
    <td className="px-6 py-4 whitespace-nowrap">
      <p className="text-sm font-medium text-zinc-900 dark:text-white">{primary}</p>
      {secondary && <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">{secondary}</p>}
    </td>
  );
}

export default function ApprovalsPage() {
  const { organization, user } = useAuth();
  const orgId = organization?.id || '';
  const { toast } = useToast();
  const { data: myRequests, isLoading: isLoadingRequests } = useMyRequests(orgId);
  const { data: pendingApprovals, isLoading: isLoadingPending } = usePendingApprovals(orgId);
  const pendingApprovalsToReview = pendingApprovals?.filter((r: any) => r.requesterId !== user?.id);
  const { mutate: resolveApproval, isPending: isResolving } = useResolveApproval(orgId);

  // State for the rejection reason prompt modal
  const [rejectState, setRejectState] = useState<string | null>(null); // holds approvalId when open
  const canToggleOtpPolicy = hasPermission(
    (organization as { role?: string } | null)?.role,
    'ORGANIZATION_UPDATE',
  );

  const handleApprove = (approvalId: string, requestType?: string) => {
    resolveApproval(
      { approvalId, data: { status: 'APPROVED' } },
      {
        onSuccess: () =>
          toast(
            'success',
            requestType === 'OTP_EXTRACTION'
              ? 'OTP extraction approved. Your teammate will receive their code shortly.'
              : 'Access Granted. A delegated session has been created automatically.',
          ),
        onError: (err: any) => toast('error', err.message || 'Failed to approve request.'),
      }
    );
  };

  const handleRejectWithReason = (reason: string) => {
    if (!rejectState) return;
    const id = rejectState;
    setRejectState(null);
    resolveApproval(
      { approvalId: id, data: { status: 'REJECTED', reason: reason || undefined } },
      {
        onError: (err: any) => toast('error', err.message || 'Failed to reject request.'),
      },
    );
  };

  const handleResolve = (approvalId: string, status: 'APPROVED' | 'REJECTED', requestType?: string) => {
    if (status === 'APPROVED') {
      handleApprove(approvalId, requestType);
    } else {
      setRejectState(approvalId);
    }
  };

  const getStatusBadge = (status: ApprovalRequestStatus) => {
    switch (status) {
      case ApprovalRequestStatus.PENDING:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
            Pending Review
          </span>
        );
      case ApprovalRequestStatus.APPROVED:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
            <CheckCircle className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
            Approved
          </span>
        );
      case ApprovalRequestStatus.REJECTED:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-red-500/10 text-red-700 dark:text-red-400 border border-red-500/20">
            <XCircle className="w-3 h-3 text-red-600 dark:text-red-400" />
            Rejected
          </span>
        );
      default:
        return null;
    }
  };

  // Pagination state
  const [reviewPage, setReviewPage] = useState(1);
  const [myReqPage, setMyReqPage] = useState(1);
  const ITEMS_PER_PAGE = 5;

  const paginatedReview = pendingApprovalsToReview?.slice((reviewPage - 1) * ITEMS_PER_PAGE, reviewPage * ITEMS_PER_PAGE);
  const totalReviewPages = pendingApprovalsToReview ? Math.ceil(pendingApprovalsToReview.length / ITEMS_PER_PAGE) : 0;

  const paginatedMyRequests = myRequests?.slice((myReqPage - 1) * ITEMS_PER_PAGE, myReqPage * ITEMS_PER_PAGE);
  const totalMyReqPages = myRequests ? Math.ceil(myRequests.length / ITEMS_PER_PAGE) : 0;

  return (
    <>
    <DashboardShell>
      <div className="w-full max-w-7xl mx-auto space-y-6 pb-12">
        {/* Header Section */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-2">
          <div>
            <div className="text-[11px] font-semibold text-[#86868B] dark:text-[#8E8E93] uppercase tracking-wider mb-0.5">
              ACCESS GOVERNANCE
            </div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
              Approval Workflows
            </h1>
            <p className="text-xs sm:text-sm text-[#86868B] dark:text-[#8E8E93] mt-0.5 font-normal">
              Review and manage privileged access authorization requests.
            </p>
          </div>
        </div>

        {/* Info Banner & Quick OTP Policy Control */}
        <div className="rounded-xl border border-[#E5E5EA] dark:border-[#2C2C2E] bg-white dark:bg-[#1C1C1E] p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex gap-3.5 items-start">
            <div className="flex-shrink-0 w-9 h-9 rounded-lg bg-[#0071E3]/10 text-[#0071E3] flex items-center justify-center">
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] mb-0.5">
                Privileged Delegated Access Control
              </h3>
              <p className="text-xs text-[#86868B] dark:text-[#8E8E93] leading-relaxed max-w-2xl">
                Review requests for <span className="font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">Delegated Sessions</span> and real-time <span className="font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">OTP Extractions</span>. Approved OTP requests grant single-use permission for that login attempt.
              </p>
            </div>
          </div>
          {canToggleOtpPolicy && orgId && (
            <OtpApprovalToggle orgId={orgId} variant="banner-control" />
          )}
        </div>

        {/* Pending Approvals (Admin view or Vault Owner review view) */}
        {(organization?.role !== 'MEMBER' ||
          (pendingApprovalsToReview && pendingApprovalsToReview.length > 0)) && (
          <section className="space-y-2.5">
            <div className="flex justify-between items-center px-0.5">
              <div className="flex items-center gap-2">
                <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Access Requests To Review
                </h2>
                {pendingApprovalsToReview && pendingApprovalsToReview.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#FF9500]/10 text-[#FF9500] border border-[#FF9500]/20">
                    {pendingApprovalsToReview.length} pending
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E5EA] dark:border-[#2C2C2E] bg-white dark:bg-[#1C1C1E] shadow-[0_1px_3px_rgba(0,0,0,0.02)] overflow-hidden">
              {isLoadingPending ? (
                <div className="p-8 text-center text-xs text-zinc-500">Loading pending requests...</div>
              ) : pendingApprovalsToReview?.length === 0 ? (
                <div className="p-12 text-center">
                  <div className="mx-auto w-12 h-12 bg-zinc-100 dark:bg-white/5 border border-zinc-200/60 dark:border-white/10 rounded-2xl flex items-center justify-center mb-3 text-zinc-400 dark:text-zinc-500">
                    <Check className="w-5 h-5 text-emerald-500" />
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-white mb-1">
                    All clear — nothing to review
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-sm mx-auto leading-relaxed">
                    Pending requests will appear here when team members request access to protected vaults or platforms.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-zinc-200/60 dark:divide-white/10">
                    <thead className="bg-zinc-50/60 dark:bg-white/[0.02]">
                      <tr>
                        <th scope="col" className="px-6 py-3.5 text-left text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                          Requester & Scope
                        </th>
                        <th scope="col" className="px-6 py-3.5 text-left text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                          Platform
                        </th>
                        <th scope="col" className="px-6 py-3.5 text-left text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                          Request Details
                        </th>
                        <th scope="col" className="px-6 py-3.5 text-left text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                          Requested On
                        </th>
                        <th scope="col" className="px-6 py-3.5 text-right text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                          Decision
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200/60 dark:divide-white/10">
                      {paginatedReview?.map((request: any) => {
                        const isOtp = request.type === 'OTP_EXTRACTION';
                        return (
                        <tr key={request.id} className="hover:bg-zinc-50/50 dark:hover:bg-white/[0.02] transition-colors">
                          <td className="px-6 py-4 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-semibold text-zinc-900 dark:text-white">
                                {request.requester?.fullName || request.requester?.email || 'Unknown User'}
                              </p>
                              {isOtp && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#0071E3]/10 text-[#0071E3] border border-[#0071E3]/20">
                                  <KeyRound className="w-2.5 h-2.5" />
                                  OTP Code
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                              {isOtp
                                ? 'Live browser extension OTP read'
                                : <>Scope: <span className="font-medium text-zinc-800 dark:text-zinc-200">{String(request.requestPayload?.scope || 'SECRET').replace('_', ' ')}</span></>}
                            </p>
                          </td>
                          <PlatformCell request={request} />
                          <td className="px-6 py-4">
                            {isOtp ? (
                              <div className="text-xs text-zinc-500 dark:text-zinc-400 space-y-1">
                                <div>
                                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Action:</span>{' '}
                                  Single-use Gmail OTP fill
                                </div>
                                <div>
                                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Requested at:</span>{' '}
                                  {formatDateTime(request.createdAt)}
                                </div>
                              </div>
                            ) : (
                              <div className="text-xs text-zinc-500 dark:text-zinc-400 space-y-1">
                                {request.requestPayload?.expiresAt && (
                                  <div>
                                    <span className="font-medium text-zinc-700 dark:text-zinc-300">Expires:</span>{' '}
                                    {formatDateTime(request.requestPayload.expiresAt)}
                                  </div>
                                )}
                                <div>
                                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Max reveals:</span>{' '}
                                  {request.requestPayload?.maxReveals ? request.requestPayload.maxReveals : 'Unlimited'}
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-xs text-zinc-500 dark:text-zinc-400">
                            {formatDate(request.createdAt)}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-right">
                            <div className="flex justify-end items-center gap-2">
                              <button
                                onClick={() => handleResolve(request.id, 'APPROVED', request.type)}
                                disabled={isResolving}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 hover:opacity-90 transition-all shadow-sm disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" /> Approve
                              </button>
                              <button
                                onClick={() => handleResolve(request.id, 'REJECTED', request.type)}
                                disabled={isResolving}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20 hover:bg-red-500/20 transition-all disabled:opacity-50"
                              >
                                <X className="w-3.5 h-3.5" /> Reject
                              </button>
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {totalReviewPages > 1 && (
                    <div className="px-6 py-4 border-t border-zinc-200/60 dark:border-white/10 flex items-center justify-between bg-zinc-50/40 dark:bg-white/[0.01]">
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        Page <span className="font-semibold text-zinc-900 dark:text-white">{reviewPage}</span> of <span className="font-semibold text-zinc-900 dark:text-white">{totalReviewPages}</span>
                      </p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setReviewPage(p => Math.max(1, p - 1))}
                          disabled={reviewPage === 1}
                          className="px-3 py-1 rounded-full text-xs font-medium bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 hover:bg-zinc-200/70 dark:hover:bg-white/10 disabled:opacity-40 transition-all"
                        >
                          Previous
                        </button>
                        <button
                          onClick={() => setReviewPage(p => Math.min(totalReviewPages, p + 1))}
                          disabled={reviewPage === totalReviewPages}
                          className="px-3 py-1 rounded-full text-xs font-medium bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 hover:bg-zinc-200/70 dark:hover:bg-white/10 disabled:opacity-40 transition-all"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {/* My Requests (Member view) */}
        <section className="space-y-2.5">
          <div className="flex justify-between items-center px-0.5">
            <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
              My Request History
            </h2>
          </div>
          <div className="rounded-xl border border-[#E5E5EA] dark:border-[#2C2C2E] bg-white dark:bg-[#1C1C1E] shadow-[0_1px_3px_rgba(0,0,0,0.02)] overflow-hidden">
            {isLoadingRequests ? (
              <div className="p-8 text-center text-xs text-zinc-500">Loading your requests...</div>
            ) : myRequests?.length === 0 ? (
              <div className="p-12 text-center">
                <div className="mx-auto w-12 h-12 bg-zinc-100 dark:bg-white/5 border border-zinc-200/60 dark:border-white/10 rounded-2xl flex items-center justify-center mb-3 text-zinc-400 dark:text-zinc-500">
                  <Clock className="w-5 h-5 text-zinc-400" />
                </div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-white mb-1">
                  No access requests submitted yet
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-sm mx-auto leading-relaxed">
                  When you request a <span className="font-medium text-zinc-900 dark:text-white">Delegated Session</span> that requires approval, the real-time status will appear here.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-zinc-200/60 dark:divide-white/10">
                  <thead className="bg-zinc-50/60 dark:bg-white/[0.02]">
                    <tr>
                      <th scope="col" className="px-6 py-3.5 text-left text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                        Request Type
                      </th>
                      <th scope="col" className="px-6 py-3.5 text-left text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                        Platform
                      </th>
                      <th scope="col" className="px-6 py-3.5 text-left text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                        Scope & Expiry
                      </th>
                      <th scope="col" className="px-6 py-3.5 text-left text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                        Requested On
                      </th>
                      <th scope="col" className="px-6 py-3.5 text-right text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 dark:divide-white/10">
                    {paginatedMyRequests?.map((request) => {
                      const isOtp = request.type === 'OTP_EXTRACTION';
                      return (
                      <tr key={request.id} className="hover:bg-zinc-50/50 dark:hover:bg-white/[0.02] transition-colors">
                        <td className="px-6 py-4 whitespace-nowrap">
                          <p className="text-sm font-semibold text-zinc-900 dark:text-white">
                            {isOtp ? 'OTP Extraction Request' : 'Session Access Request'}
                          </p>
                          {request.reason && (
                            <p className="mt-1 text-xs text-red-500 font-medium">
                              Note: {request.reason}
                            </p>
                          )}
                        </td>
                        <PlatformCell request={request} />
                        <td className="px-6 py-4 text-xs text-zinc-500 dark:text-zinc-400">
                          {isOtp ? (
                            <div>Single-use Gmail OTP read</div>
                          ) : (
                            <>
                              {request.requestPayload?.scope && (
                                <div>Scope: <span className="font-medium text-zinc-800 dark:text-zinc-200">{String(request.requestPayload.scope).replace('_', ' ')}</span></div>
                              )}
                              {request.requestPayload?.expiresAt && (
                                <div className="mt-0.5">Expires: <span className="font-medium text-zinc-800 dark:text-zinc-200">{formatDateTime(request.requestPayload.expiresAt)}</span></div>
                              )}
                            </>
                          )}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-xs text-zinc-500 dark:text-zinc-400">
                          {formatDate(request.createdAt)}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-right">
                          {getStatusBadge(request.status)}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
                {totalMyReqPages > 1 && (
                  <div className="px-6 py-4 border-t border-zinc-200/60 dark:border-white/10 flex items-center justify-between bg-zinc-50/40 dark:bg-white/[0.01]">
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Page <span className="font-semibold text-zinc-900 dark:text-white">{myReqPage}</span> of <span className="font-semibold text-zinc-900 dark:text-white">{totalMyReqPages}</span>
                    </p>
                    <div className="flex gap-2">
                      <button
                        onClick={() => setMyReqPage(p => Math.max(1, p - 1))}
                        disabled={myReqPage === 1}
                        className="px-3 py-1 rounded-full text-xs font-medium bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 hover:bg-zinc-200/70 dark:hover:bg-white/10 disabled:opacity-40 transition-all"
                      >
                        Previous
                      </button>
                      <button
                        onClick={() => setMyReqPage(p => Math.min(totalMyReqPages, p + 1))}
                        disabled={myReqPage === totalMyReqPages}
                        className="px-3 py-1 rounded-full text-xs font-medium bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 hover:bg-zinc-200/70 dark:hover:bg-white/10 disabled:opacity-40 transition-all"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </DashboardShell>

      {/* Rejection Reason Prompt Modal */}
      <PromptModal
        isOpen={!!rejectState}
        title="Reject Request"
        message="Provide an optional reason for the rejection. The requester will be able to see this."
        label="Reason (optional)"
        placeholder="e.g. Access not justified for this resource…"
        confirmLabel="Reject"
        isPending={isResolving}
        onConfirm={handleRejectWithReason}
        onCancel={() => setRejectState(null)}
      />
    </>
  );
}
