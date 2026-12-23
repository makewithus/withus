import type {
  OrganizationSsoConfigView,
  UpsertOrganizationSsoDto,
} from '@repo/types';
import { apiClient } from './client';

export interface OrganizationMember {
  id: string;
  userId: string;
  role: string;
  joinedAt: string;
  user: {
    id: string;
    email: string;
    fullName: string;
  };
}

export interface UserOrganizationMembership {
  id: string;
  name: string;
  slug?: string;
  role: string;
  otpApprovalRequired?: boolean;
  settings?: any;
}

export const organizationsApi = {
  getMemberships: async (): Promise<UserOrganizationMembership[]> => {
    const response = await apiClient.get('/organizations/memberships');
    return response.data?.data || [];
  },

  getOrganization: async (orgId: string) => {
    const response = await apiClient.get(`/organizations/${orgId}`);
    return response.data?.data;
  },

  updateOrganization: async (
    orgId: string,
    data: { name?: string; settings?: any; otpApprovalRequired?: boolean },
  ) => {
    const response = await apiClient.patch(`/organizations/${orgId}`, data);
    return response.data?.data;
  },

  getMembers: async (orgId: string): Promise<OrganizationMember[]> => {
    const response = await apiClient.get(`/organizations/${orgId}/members`);
    return response.data?.data || [];
  },

  inviteMember: async (orgId: string, email: string) => {
    const response = await apiClient.post(`/organizations/${orgId}/invites`, { email });
    return response.data;
  },

  getInvitations: async (orgId: string) => {
    const response = await apiClient.get(`/organizations/${orgId}/invites`);
    return response.data?.data || [];
  },

  cancelInvitation: async (orgId: string, inviteId: string) => {
    const response = await apiClient.delete(`/organizations/${orgId}/invites/${inviteId}`);
    return response.data;
  },

  changeMemberRole: async (orgId: string, memberId: string, role: 'ADMIN' | 'MEMBER') => {
    const response = await apiClient.patch(`/organizations/${orgId}/members/${memberId}/role`, { role });
    return response.data;
  },

  removeMember: async (orgId: string, memberId: string) => {
    const response = await apiClient.delete(`/organizations/${orgId}/members/${memberId}`);
    return response.data;
  },

  offboardMember: async (orgId: string, memberId: string) => {
    const response = await apiClient.post(`/organizations/${orgId}/members/${memberId}/offboard`);
    return response.data as { success: boolean; sessionsRevoked: number; refreshTokensRevoked: number; approvalsCancelled: number };
  },

  acceptInvite: async (token: string) => {
    const response = await apiClient.post(`/organizations/invites/${token}/accept`);
    return response.data;
  },

  getInvitationDetails: async (token: string) => {
    const response = await apiClient.get(`/auth/invites/${token}`);
    return response.data?.data;
  },

  getSsoConfig: async (orgId: string): Promise<OrganizationSsoConfigView> => {
    const response = await apiClient.get(`/organizations/${orgId}/sso`);
    return (response.data?.data ?? response.data) as OrganizationSsoConfigView;
  },

  upsertSsoConfig: async (
    orgId: string,
    dto: UpsertOrganizationSsoDto,
  ): Promise<OrganizationSsoConfigView> => {
    const response = await apiClient.put(`/organizations/${orgId}/sso`, dto);
    return (response.data?.data ?? response.data) as OrganizationSsoConfigView;
  },

  deleteSsoConfig: async (orgId: string): Promise<{ success: true }> => {
    const response = await apiClient.delete(`/organizations/${orgId}/sso`);
    return (response.data?.data ?? response.data) as { success: true };
  },
};
