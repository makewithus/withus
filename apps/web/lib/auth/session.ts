/**
 * session.ts — Typed session read/write helpers.
 *
 * B-3 Phase 1: All localStorage keys now sourced from STORAGE_KEYS constants.
 * clearAuthStorage() replaces manual key removal in clear().
 * isStoredTokenExpired() is called by AuthContext on startup to detect
 * stale localStorage sessions.
 */
import { STORAGE_KEYS, clearAuthStorage } from './auth-storage';

export interface UserSession {
  id: string;
  email: string;
  fullName: string;
  /** Platform-level Super Admin flag. NOT an organization role. Default: false. */
  isSuperAdmin?: boolean;
}

export interface OrganizationSession {
  id: string;
  name: string;
  slug?: string;
  role?: string;
  otpApprovalRequired?: boolean;
  settings?: any;
}

const PREFERRED_ORG_PREFIX = 'withus_preferred_org:';

export class AuthSession {
  static getCurrentUser(): UserSession | null {
    if (typeof window === 'undefined') return null;
    const userStr = localStorage.getItem(STORAGE_KEYS.USER);
    return userStr ? JSON.parse(userStr) : null;
  }

  static getCurrentOrganization(): OrganizationSession | null {
    if (typeof window === 'undefined') return null;
    const orgStr = localStorage.getItem(STORAGE_KEYS.ORG);
    return orgStr ? JSON.parse(orgStr) : null;
  }

  static getPreferredOrganizationId(userId?: string | null): string | null {
    if (typeof window === 'undefined' || !userId) return null;
    try {
      return localStorage.getItem(`${PREFERRED_ORG_PREFIX}${userId}`);
    } catch {
      return null;
    }
  }

  static setPreferredOrganizationId(userId: string, organizationId: string) {
    if (typeof window === 'undefined' || !userId || !organizationId) return;
    try {
      localStorage.setItem(`${PREFERRED_ORG_PREFIX}${userId}`, organizationId);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  /**
   * Token expiry is now handled by httpOnly cookies and 401 interceptors.
   */
  static isExpired(): boolean {
    return false;
  }

  static setSession(
    user: UserSession,
    organization: OrganizationSession | null,
  ) {
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
      if (organization) {
        localStorage.setItem(STORAGE_KEYS.ORG, JSON.stringify(organization));
      } else {
        localStorage.removeItem(STORAGE_KEYS.ORG);
      }
    }
  }

  static clear() {
    clearAuthStorage();
  }
}

export async function applySessionWithPreferredOrg(
  user: UserSession,
  defaultOrg: OrganizationSession | null,
  fetchMemberships: () => Promise<OrganizationSession[]>,
  skipPreference = false,
): Promise<OrganizationSession | null> {
  if (!skipPreference && user?.id) {
    const preferredId = AuthSession.getPreferredOrganizationId(user.id);
    if (preferredId && preferredId !== defaultOrg?.id) {
      try {
        const memberships = await fetchMemberships();
        const matched = memberships.find((m) => m.id === preferredId);
        if (matched) {
          AuthSession.setSession(user, matched);
          return matched;
        }
      } catch {
        // Non-fatal — fall back to backend default organization
      }
    }
  }
  AuthSession.setSession(user, defaultOrg);
  if (user?.id && defaultOrg?.id) {
    AuthSession.setPreferredOrganizationId(user.id, defaultOrg.id);
  }
  return defaultOrg;
}
