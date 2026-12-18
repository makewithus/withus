import { useEffect } from 'react';
import { useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { approvalsApi } from '../lib/api/approvals';
import { ResolveApprovalRequestDto } from '@repo/types';

let activeFocusClient: QueryClient | null = null;
let focusSubscriberCount = 0;
const onWindowFocus = () => {
  activeFocusClient?.invalidateQueries({ queryKey: ['approvals'] });
};

// TanStack Query v5 listens to visibilitychange, not window.focus; bind focus once across callers
// so switching between two visible browser windows refreshes the badge immediately.
function useApprovalsWindowFocus(enabled: boolean) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    activeFocusClient = queryClient;
    if (focusSubscriberCount === 0) {
      window.addEventListener('focus', onWindowFocus);
    }
    focusSubscriberCount += 1;
    return () => {
      focusSubscriberCount = Math.max(0, focusSubscriberCount - 1);
      if (focusSubscriberCount === 0) {
        window.removeEventListener('focus', onWindowFocus);
        activeFocusClient = null;
      }
    };
  }, [enabled, queryClient]);
}

const LIVE_APPROVAL_QUERY_OPTIONS = {
  staleTime: 0,
  refetchInterval: 2000,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: 'always' as const,
  refetchOnReconnect: 'always' as const,
};

export function usePendingApprovals(orgId: string | null, enabled = true) {
  const active = !!orgId && enabled;
  useApprovalsWindowFocus(active);

  return useQuery({
    queryKey: ['approvals', 'pending', orgId],
    queryFn: () => (orgId ? approvalsApi.getPendingApprovals(orgId) : Promise.resolve([])),
    enabled: active,
    ...LIVE_APPROVAL_QUERY_OPTIONS,
  });
}

export function useMyRequests(orgId: string | null, enabled = true) {
  const active = !!orgId && enabled;
  useApprovalsWindowFocus(active);

  return useQuery({
    queryKey: ['approvals', 'requests', orgId],
    queryFn: () => (orgId ? approvalsApi.getMyRequests(orgId) : Promise.resolve([])),
    enabled: active,
    ...LIVE_APPROVAL_QUERY_OPTIONS,
  });
}

export function useResolveApproval(orgId: string | null) {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: ({ approvalId, data }: { approvalId: string; data: ResolveApprovalRequestDto }) => {
      if (!orgId) throw new Error('Organization ID is required');
      return approvalsApi.resolveApproval(orgId, approvalId, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['approvals', 'pending', orgId] });
      queryClient.invalidateQueries({ queryKey: ['approvals', 'requests', orgId] });
      queryClient.invalidateQueries({ queryKey: ['sessions'] }); // Because resolving might create a session
    },
  });
}
