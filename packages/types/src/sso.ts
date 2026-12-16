import { z } from "zod";

export const SsoProtocolEnum = z.enum(["OIDC", "SAML"]);
export type SsoProtocolType = z.infer<typeof SsoProtocolEnum>;

/**
 * Common consumer webmail domains blocked from Enterprise SSO domain claims
 * so one workspace cannot register a shared public domain.
 */
export const BLOCKED_PUBLIC_SSO_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.in",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "aol.com",
  "zoho.com",
  "gmx.com",
  "mail.com",
]);

const DOMAIN_REGEX =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export const UpsertOrganizationSsoSchema = z
  .object({
    enabled: z.boolean(),
    protocol: SsoProtocolEnum,
    domain: z
      .string()
      .trim()
      .min(3, "Company email domain is required")
      .max(253)
      .transform((v) => v.toLowerCase().replace(/^@+/, ""))
      .refine(
        (v) => DOMAIN_REGEX.test(v),
        "Enter a valid company domain (e.g. acme.com)",
      ),
    displayName: z
      .string()
      .trim()
      .min(2, "Display name must be at least 2 characters")
      .max(80)
      .default("Company SSO"),
    oidcIssuerUrl: z.string().trim().max(500).optional().nullable(),
    oidcClientId: z.string().trim().max(255).optional().nullable(),
    oidcClientSecret: z.string().trim().max(2048).optional().nullable(),
    samlEntryPoint: z.string().trim().max(500).optional().nullable(),
    samlIssuer: z.string().trim().max(500).optional().nullable(),
    samlCertificatePem: z.string().trim().max(16384).optional().nullable(),
    jitAutoProvision: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (BLOCKED_PUBLIC_SSO_DOMAINS.has(data.domain)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["domain"],
        message:
          "Personal/public email domains cannot be registered for Enterprise SSO.",
      });
    }
    if (data.enabled && data.protocol === "OIDC") {
      if (!data.oidcIssuerUrl) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["oidcIssuerUrl"],
          message: "OIDC Issuer URL is required when OIDC SSO is enabled.",
        });
      }
      if (!data.oidcClientId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["oidcClientId"],
          message: "OIDC Client ID is required when OIDC SSO is enabled.",
        });
      }
    }
    if (data.enabled && data.protocol === "SAML") {
      if (!data.samlEntryPoint) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["samlEntryPoint"],
          message:
            "SAML Single Sign-On URL is required when SAML SSO is enabled.",
        });
      }
      if (!data.samlIssuer) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["samlIssuer"],
          message:
            "IdP Entity ID / Issuer is required when SAML SSO is enabled.",
        });
      }
      if (!data.samlCertificatePem) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["samlCertificatePem"],
          message:
            "IdP X.509 Certificate PEM is required when SAML SSO is enabled.",
        });
      }
    }
  });

export type UpsertOrganizationSsoDto = z.infer<
  typeof UpsertOrganizationSsoSchema
>;

export const DiscoverSsoSchema = z.object({
  email: z.string().trim().email("Enter a valid work email address"),
});

export type DiscoverSsoDto = z.infer<typeof DiscoverSsoSchema>;

export interface OrganizationSsoConfigView {
  configured: boolean;
  organizationId: string;
  enabled: boolean;
  protocol: SsoProtocolType;
  domain: string;
  displayName: string;
  oidcIssuerUrl: string | null;
  oidcClientId: string | null;
  hasOidcClientSecret: boolean;
  samlEntryPoint: string | null;
  samlIssuer: string | null;
  samlCertificatePem: string | null;
  samlCertValidTo: string | null;
  jitAutoProvision: boolean;
  spInfo: {
    oidcRedirectUri: string;
    samlAcsUrl: string;
    samlEntityId: string;
    samlMetadataUrl: string;
  };
  updatedAt?: string | null;
}

export interface SsoDiscoverResponse {
  enabled: boolean;
  protocol?: SsoProtocolType;
  displayName?: string;
  loginUrl?: string;
}

export interface AuthProvidersAvailability {
  google: boolean;
  microsoft: boolean;
  github: boolean;
  enterpriseSso: boolean;
}
