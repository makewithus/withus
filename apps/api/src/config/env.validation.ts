import { z } from 'zod';

export const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  JWT_PRIVATE_KEY: z.string().min(1).optional(), // Optional locally, but should exist in prod. We will enforce via runtime checks.
  JWT_PUBLIC_KEY: z.string().min(1).optional(),
  VAULT_ENCRYPTION_KEY: z
    .string()
    .min(32, 'Vault encryption key must be at least 32 characters'),
  PORT: z.coerce.number().default(4000),
  REDIS_URL: z.string().url().optional(),
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  // SMTP Config
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  // Google, Microsoft, GitHub & Enterprise SSO Config
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().optional(),
  GOOGLE_AUTH_REDIRECT_URI: z.string().optional(),
  MICROSOFT_CLIENT_ID: z.string().optional(),
  MICROSOFT_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_TENANT_ID: z.string().optional(),
  MICROSOFT_AUTH_REDIRECT_URI: z.string().optional(),
  GITHUB_OAUTH_CLIENT_ID: z.string().optional(),
  GITHUB_OAUTH_CLIENT_SECRET: z.string().optional(),
  GITHUB_AUTH_REDIRECT_URI: z.string().optional(),
  SSO_CALLBACK_BASE_URL: z.string().optional(),
  MCP_PUBLIC_URL: z.string().url().optional(),
  MCP_ISSUER_URL: z.string().url().optional(),
  APP_URL: z.string().optional(),
  // ── HDFC Payment Gateway ────────────────────────────────────────────────────
  // All optional — billing module will throw ConfigService.getOrThrow() at runtime
  // if a billing operation is attempted without credentials set.
  HDFC_BASE_URL: z.string().url().optional(),
  HDFC_MERCHANT_ID: z.string().optional(),
  HDFC_CLIENT_ID: z.string().optional(),
  HDFC_RESELLER_ID: z.string().optional(),
  HDFC_API_KEY: z.string().optional(),
  HDFC_RESPONSE_KEY: z.string().optional(),
  HDFC_WEBHOOK_USERNAME: z.string().optional(),
  HDFC_WEBHOOK_PASSWORD: z.string().optional(),
  HDFC_PAYMENT_PAGE_CLIENT_ID: z.string().optional(),
  HDFC_RETURN_URL: z.string().url().optional(),
  HDFC_MAX_AMOUNT_PRO: z.string().optional(),
  HDFC_MAX_AMOUNT_BUSINESS: z.string().optional(),
  // Free-form on purpose: an unexpected value must never stop the app booting.
  // Parsed by BillingReconciliationScheduler (off | dry-run | live; default dry-run).
  HDFC_RECONCILE_MODE: z.string().optional(),
  // "false" pauses the daily renewal sweep (BillingRenewalScheduler); default on.
  BILLING_RENEWAL_SWEEP_ENABLED: z.string().optional(),
});

export function validate(config: Record<string, unknown>) {
  const result = envSchema.safeParse(config);

  if (!result.success) {
    throw new Error(`Environment validation error: ${result.error.message}`);
  }

  const data = result.data;

  // Production overrides: ensure critical variables are strictly present
  if (data.NODE_ENV === 'production') {
    // if (!data.SMTP_HOST) throw new Error('SMTP_HOST is required in production');
    // if (!data.SMTP_PORT) throw new Error('SMTP_PORT is required in production');
    // if (!data.SMTP_USER) throw new Error('SMTP_USER is required in production');
    // if (!data.SMTP_PASS) throw new Error('SMTP_PASS is required in production');
    // For JWT, we need either keys mounted from file or from env
    // TokenService falls back to keys/private.pem, which is fine, but we can't easily validate the file's presence here.

    const requiredHdfcVariables = [
      'HDFC_BASE_URL',
      'HDFC_MERCHANT_ID',
      'HDFC_CLIENT_ID',
      'HDFC_RESELLER_ID',
      'HDFC_API_KEY',
      'HDFC_RESPONSE_KEY',
      'HDFC_WEBHOOK_USERNAME',
      'HDFC_WEBHOOK_PASSWORD',
      'HDFC_PAYMENT_PAGE_CLIENT_ID',
      'HDFC_RETURN_URL',
      'HDFC_MAX_AMOUNT_PRO',
      'HDFC_MAX_AMOUNT_BUSINESS',
    ] as const;

    for (const key of requiredHdfcVariables) {
      const val = data[key];
      if (typeof val !== 'string' || !val.trim()) {
        throw new Error(`${key} is required in production`);
      }
    }
  }

  return data;
}
