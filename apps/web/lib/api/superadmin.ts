import { apiClient } from './client';

const BASE = '/superadmin';

export const superAdminApi = {
  // ─── Overview ──────────────────────────────────────────────────────────────
  getOverview: (params?: { from?: string; to?: string }) =>
    apiClient.get(`${BASE}/overview`, { params }),

  // ─── Growth / Charts ───────────────────────────────────────────────────────
  getGrowthData: (
    daysOrParams: number | { days?: number; from?: string; to?: string } = 30,
  ) => {
    const params =
      typeof daysOrParams === 'number' ? { days: daysOrParams } : daysOrParams;
    return apiClient.get(`${BASE}/growth`, { params });
  },

  // ─── Subscriptions & Billing ───────────────────────────────────────────────
  getSubscriptions: (params?: {
    page?: number;
    limit?: number;
    search?: string;
    status?: string;
    plan?: string;
  }) => apiClient.get(`${BASE}/subscriptions`, { params }),

  // ─── Platform Analytics ────────────────────────────────────────────────────
  getPlatformStats: () => apiClient.get(`${BASE}/platforms`),

  getPlatformEcosystem: () => apiClient.get(`${BASE}/platform-ecosystem`),

  // ─── Vault Analytics ───────────────────────────────────────────────────────
  getVaultAnalytics: () => apiClient.get(`${BASE}/vault-analytics`),

  // ─── System Health ──────────────────────────────────────────────────────────
  getSystemHealth: () => apiClient.get(`${BASE}/health`),

  // ─── Runtime Settings (Read-Only) ──────────────────────────────────────────
  getRuntimeSettings: () => apiClient.get(`${BASE}/settings`),

  // ─── Admin Management ──────────────────────────────────────────────────────
  getSuperAdmins: () => apiClient.get(`${BASE}/admins`),

  promoteSuperAdmin: (email: string) =>
    apiClient.post(`${BASE}/admins/promote`, { email }),

  revokeSuperAdmin: (id: string) =>
    apiClient.patch(`${BASE}/admins/${id}/revoke`),

  // ─── Product Analytics ─────────────────────────────────────────────────────
  getProductAnalytics: (days: number = 30) =>
    apiClient.get(`${BASE}/analytics`, { params: { days } }),

  // ─── Notifications ─────────────────────────────────────────────────────────
  getNotifications: () => apiClient.get(`${BASE}/notifications`),

  // ─── Users ─────────────────────────────────────────────────────────────────
  getUsers: (params?: {
    page?: number;
    limit?: number;
    search?: string;
    status?: string;
    role?: string;
    from?: string;
    to?: string;
  }) => apiClient.get(`${BASE}/users`, { params }),

  getUserDetail: (id: string) => apiClient.get(`${BASE}/users/${id}`),

  setUserStatus: (id: string, isActive: boolean) =>
    apiClient.patch(`${BASE}/users/${id}/status`, { isActive }),

  // ─── Organizations ─────────────────────────────────────────────────────────
  getOrganizations: (params?: {
    page?: number;
    limit?: number;
    search?: string;
    status?: string;
    plan?: string;
    from?: string;
    to?: string;
  }) => apiClient.get(`${BASE}/organizations`, { params }),

  getOrganizationDetail: (id: string) =>
    apiClient.get(`${BASE}/organizations/${id}`),

  // ─── Sessions ──────────────────────────────────────────────────────────────
  getSessions: (params?: {
    page?: number;
    limit?: number;
    status?: string;
    permission?: string;
    search?: string;
    from?: string;
    to?: string;
  }) => apiClient.get(`${BASE}/sessions`, { params }),

  // ─── Security / Audit ──────────────────────────────────────────────────────
  getGlobalAudit: (params?: {
    page?: number;
    limit?: number;
    organizationId?: string;
    action?: string;
    search?: string;
    tab?: 'org' | 'login' | 'security';
    startDate?: string;
    endDate?: string;
  }) => apiClient.get(`${BASE}/audit`, { params }),

  getPlatformAudit: (params?: {
    page?: number;
    limit?: number;
    search?: string;
    startDate?: string;
    endDate?: string;
  }) => apiClient.get(`${BASE}/platform-audit`, { params }),
};
