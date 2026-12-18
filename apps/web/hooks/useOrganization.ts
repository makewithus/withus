import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { UpsertOrganizationSsoDto } from '@repo/types';
import { organizationsApi } from '../lib/api/organizations';
import { AuthSession } from '../lib/auth/session';

export const orgKeys = {
  detail: (orgId: string) => ['organization', orgId] as const,
  members: (orgId: string) => ['organization', orgId, 'members'] as const,
  sso: (orgId: string) => ['organization', orgId, 'sso'] as const,
};

export function useMyOrganizations(enabled = true) {
  return useQuery({
    queryKey: ['organizations', 'memberships'] as const,
    queryFn: () => organizationsApi.getMemberships(),
    enabled,
  });
}

export function useOrganization(orgId: string) {
  return useQuery({
    queryKey: orgKeys.detail(orgId),
    queryFn: () => organizationsApi.getOrganization(orgId),
    enabled: !!orgId,
  });
}

export function useOrgMembers(orgId: string) {
  return useQuery({
    queryKey: orgKeys.members(orgId),
    queryFn: () => organizationsApi.getMembers(orgId),
    enabled: !!orgId,
  });
}

export function useUpdateOrganization(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { name?: string; settings?: any; otpApprovalRequired?: boolean }) =>
      organizationsApi.updateOrganization(orgId, data),
    onSuccess: (updatedOrg) => {
      queryClient.invalidateQueries({ queryKey: orgKeys.detail(orgId) });
      queryClient.invalidateQueries({ queryKey: ['organizations', 'memberships'] });
      const currentUser = AuthSession.getCurrentUser();
      const currentOrg = AuthSession.getCurrentOrganization();
      if (currentUser && currentOrg && currentOrg.id === orgId && updatedOrg) {
        AuthSession.setSession(currentUser, {
          ...currentOrg,
          name: updatedOrg.name ?? currentOrg.name,
          otpApprovalRequired: updatedOrg.otpApprovalRequired ?? currentOrg.otpApprovalRequired,
          settings: updatedOrg.settings ?? currentOrg.settings,
        });
      }
    },
  });
}

export function useInviteMember(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (email: string) => organizationsApi.inviteMember(orgId, email),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: orgKeys.members(orgId) });
      queryClient.invalidateQueries({ queryKey: ['organization', orgId, 'invitations'] });
    },
  });
}

export function useAcceptInvite() {
  return useMutation({
    mutationFn: (token: string) => organizationsApi.acceptInvite(token),
  });
}

export function useInvitationDetails(token: string) {
  return useQuery({
    queryKey: ['invitation', token],
    queryFn: () => organizationsApi.getInvitationDetails(token),
    enabled: !!token,
  });
}

export function useOrgInvitations(orgId: string) {
  return useQuery({
    queryKey: ['organization', orgId, 'invitations'],
    queryFn: () => organizationsApi.getInvitations(orgId),
    enabled: !!orgId,
  });
}

export function useCancelInvitation(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (inviteId: string) => organizationsApi.cancelInvitation(orgId, inviteId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['organization', orgId, 'invitations'] });
    },
  });
}

export function useChangeMemberRole(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: 'ADMIN' | 'MEMBER' }) =>
      organizationsApi.changeMemberRole(orgId, memberId, role),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: orgKeys.members(orgId) });
    },
  });
}

export function useRemoveMember(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (memberId: string) => organizationsApi.removeMember(orgId, memberId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: orgKeys.members(orgId) });
    },
  });
}

export function useOffboardMember(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (memberId: string) => organizationsApi.offboardMember(orgId, memberId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: orgKeys.members(orgId) });
      queryClient.invalidateQueries({ queryKey: ['sessions'] });
    },
  });
}

export function useOrgSsoConfig(orgId: string, enabled = true) {
  return useQuery({
    queryKey: orgKeys.sso(orgId),
    queryFn: () => organizationsApi.getSsoConfig(orgId),
    enabled: Boolean(orgId) && enabled,
  });
}

export function useUpsertOrgSsoConfig(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: UpsertOrganizationSsoDto) =>
      organizationsApi.upsertSsoConfig(orgId, dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: orgKeys.sso(orgId) });
    },
  });
}

export function useDeleteOrgSsoConfig(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => organizationsApi.deleteSsoConfig(orgId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: orgKeys.sso(orgId) });
    },
  });
}
