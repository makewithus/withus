import {
  WITHUS_VAULT_PLATFORMS,
  VaultPlatformId,
} from '../billing/subscription/platform-catalog';

export type AutofillSupportLevel = 'full' | 'partial' | 'manual_step';

export interface PlatformCatalogMeta {
  name: string;
  category: string;
  autofillSupport: AutofillSupportLevel;
  nativeApiIntegration: boolean;
  otpSupport: boolean;
  otpType?: string;
  skipAutoSubmit?: boolean;
  limitations: string | null;
}

/**
 * Exhaustive metadata table keyed by WITHUS_VAULT_PLATFORMS (Single Source of Truth).
 * TypeScript enforces that every platform added to platform-catalog.ts has a matching entry here.
 * Metadata aligns directly with apps/extension/src/providers/platform-registry.ts
 * and apps/api/src/integrations/gmail/otp-patterns.ts.
 */
export const PLATFORM_ECOSYSTEM_META: Record<
  VaultPlatformId,
  PlatformCatalogMeta
> = {
  GITHUB: {
    name: 'GitHub',
    category: 'Development',
    autofillSupport: 'full',
    nativeApiIntegration: true,
    otpSupport: true,
    otpType: 'Email OTP',
    limitations: null,
  },
  VERCEL: {
    name: 'Vercel',
    category: 'Development',
    autofillSupport: 'full',
    nativeApiIntegration: true,
    otpSupport: true,
    otpType: 'Email OTP',
    limitations: null,
  },
  GODADDY: {
    name: 'GoDaddy',
    category: 'Domain & Hosting',
    autofillSupport: 'full',
    nativeApiIntegration: true,
    otpSupport: true,
    otpType: 'Email OTP',
    limitations: null,
  },
  GMAIL: {
    name: 'Gmail',
    category: 'Email',
    autofillSupport: 'full',
    nativeApiIntegration: true,
    otpSupport: false,
    limitations:
      'Google 2-Step Verification must be completed manually on first login from a new device.',
  },
  SHOPIFY: {
    name: 'Shopify',
    category: 'E-commerce',
    autofillSupport: 'full',
    nativeApiIntegration: false,
    otpSupport: true,
    otpType: 'Email OTP',
    limitations: null,
  },
  STRIPE: {
    name: 'Stripe',
    category: 'Payments',
    autofillSupport: 'full',
    nativeApiIntegration: false,
    otpSupport: true,
    otpType: 'Email OTP',
    limitations: null,
  },
  RAZORPAY: {
    name: 'Razorpay',
    category: 'Payments',
    autofillSupport: 'full',
    nativeApiIntegration: false,
    otpSupport: true,
    otpType: 'Email OTP',
    limitations: null,
  },
  LINKEDIN: {
    name: 'LinkedIn',
    category: 'Social & Business',
    autofillSupport: 'full',
    nativeApiIntegration: false,
    otpSupport: true,
    otpType: 'Email OTP',
    limitations:
      'Supports delegated autofill, Email OTP capture, and granular capability restrictions.',
  },
  MCA: {
    name: 'MCA Portal',
    category: 'Government (India)',
    autofillSupport: 'manual_step',
    nativeApiIntegration: false,
    otpSupport: false,
    limitations:
      'CAPTCHA-protected. Credentials are filled, user completes CAPTCHA manually.',
  },
  GST: {
    name: 'GST Portal',
    category: 'Government (India)',
    autofillSupport: 'manual_step',
    nativeApiIntegration: false,
    otpSupport: false,
    limitations:
      'CAPTCHA + mandatory mobile OTP since April 2023. Credentials are filled, user completes CAPTCHA and OTP manually.',
  },
  UDYAM: {
    name: 'Udyam Portal',
    category: 'Government (India)',
    autofillSupport: 'manual_step',
    nativeApiIntegration: false,
    otpSupport: false,
    limitations:
      'OTP-based login — no password field. Udyam Registration Number is filled; mobile number and OTP are completed manually by the user.',
  },
  INCOMETAX: {
    name: 'Income Tax Portal',
    category: 'Government (India)',
    autofillSupport: 'partial',
    nativeApiIntegration: false,
    otpSupport: false,
    skipAutoSubmit: true,
    limitations:
      'Two-step identifier + anti-phishing confirmation + password flow with 7 dashboard capability modules. Aadhaar/Mobile OTP completed manually if enabled.',
  },
};

export const NATIVE_INTEGRATION_PROVIDERS = [
  'VERCEL',
  'GITHUB',
  'GODADDY',
  'GMAIL',
] as const;

/**
 * Normalizes stored UserPresence.platform values (e.g. "MCA Portal", "incometax")
 * back to canonical WITHUS_VAULT_PLATFORMS IDs.
 */
export function normalizeToVaultPlatformId(
  raw: string | null | undefined,
): VaultPlatformId | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase();
  if ((WITHUS_VAULT_PLATFORMS as readonly string[]).includes(trimmed)) {
    return trimmed as VaultPlatformId;
  }
  for (const id of WITHUS_VAULT_PLATFORMS) {
    if (PLATFORM_ECOSYSTEM_META[id].name.toUpperCase() === trimmed) {
      return id;
    }
  }
  return null;
}
