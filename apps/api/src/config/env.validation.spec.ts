import { validate } from './env.validation';

describe('Environment Validation', () => {
  const baseValidConfig = {
    DATABASE_URL: 'postgres://localhost/db',
    VAULT_ENCRYPTION_KEY: '12345678901234567890123456789012',
  };

  const validHdfcConfig = {
    HDFC_BASE_URL: 'https://api.hdfc.com',
    HDFC_MERCHANT_ID: 'MERCH1',
    HDFC_CLIENT_ID: 'CLIENT1',
    HDFC_RESELLER_ID: 'RESELL1',
    HDFC_API_KEY: 'API_KEY_SEC',
    HDFC_RESPONSE_KEY: 'RESP_KEY_SEC',
    HDFC_WEBHOOK_USERNAME: 'WH_USER',
    HDFC_WEBHOOK_PASSWORD: 'WH_PASSWORD',
    HDFC_PAYMENT_PAGE_CLIENT_ID: 'PPC_ID',
    HDFC_RETURN_URL: 'https://return.url',
    HDFC_MAX_AMOUNT_PRO: '5000',
    HDFC_MAX_AMOUNT_BUSINESS: '25000',
  };

  describe('Production Environment', () => {
    it('succeeds when all required HDFC variables are present', () => {
      const config = {
        ...baseValidConfig,
        ...validHdfcConfig,
        NODE_ENV: 'production',
      };
      expect(() => validate(config)).not.toThrow();
    });

    it('throws clear error when a required HDFC variable is missing', () => {
      const config = {
        ...baseValidConfig,
        ...validHdfcConfig,
        NODE_ENV: 'production',
      };
      delete (config as any).HDFC_MERCHANT_ID;

      expect(() => validate(config)).toThrow(
        'HDFC_MERCHANT_ID is required in production',
      );
    });

    it('throws clear error when a required HDFC variable is empty', () => {
      const config = {
        ...baseValidConfig,
        ...validHdfcConfig,
        NODE_ENV: 'production',
        HDFC_API_KEY: '   ', // whitespace only
      };

      expect(() => validate(config)).toThrow(
        'HDFC_API_KEY is required in production',
      );
    });

    it('succeeds in production with BILLING_PROVIDER=razorpay and no HDFC variables', () => {
      const config = {
        ...baseValidConfig,
        NODE_ENV: 'production',
        BILLING_PROVIDER: 'razorpay',
        RAZORPAY_KEY_ID: 'rzp_live_123',
        RAZORPAY_KEY_SECRET: 'secret_123',
        RAZORPAY_WEBHOOK_SECRET: 'whsec_123',
        APP_URL: 'https://app.withus.example',
        API_PUBLIC_URL: 'https://api.withus.example',
      };
      expect(() => validate(config)).not.toThrow();
    });

    describe('Razorpay public URLs in production', () => {
      const rzpProd = {
        ...baseValidConfig,
        NODE_ENV: 'production',
        BILLING_PROVIDER: 'razorpay',
        RAZORPAY_KEY_ID: 'rzp_live_123',
        RAZORPAY_KEY_SECRET: 'secret_123',
        RAZORPAY_WEBHOOK_SECRET: 'whsec_123',
      };

      it('throws when APP_URL is missing', () => {
        expect(() =>
          validate({
            ...rzpProd,
            API_PUBLIC_URL: 'https://api.withus.example',
          }),
        ).toThrow('APP_URL is required in production');
      });

      it('throws when no API callback base URL is set', () => {
        expect(() =>
          validate({ ...rzpProd, APP_URL: 'https://app.withus.example' }),
        ).toThrow('API_PUBLIC_URL (or RAZORPAY_RETURN_URL) is required');
      });

      it('accepts RAZORPAY_RETURN_URL or API_URL instead of API_PUBLIC_URL', () => {
        const withApp = { ...rzpProd, APP_URL: 'https://app.withus.example' };
        expect(() =>
          validate({
            ...withApp,
            RAZORPAY_RETURN_URL:
              'https://api.withus.example/api/v1/billing/razorpay/return',
          }),
        ).not.toThrow();
        expect(() =>
          validate({ ...withApp, API_URL: 'https://api.withus.example' }),
        ).not.toThrow();
      });
    });

    it('throws when BILLING_PROVIDER=razorpay in production is missing RAZORPAY_WEBHOOK_SECRET', () => {
      const config = {
        ...baseValidConfig,
        NODE_ENV: 'production',
        BILLING_PROVIDER: 'razorpay',
        RAZORPAY_KEY_ID: 'rzp_live_123',
        RAZORPAY_KEY_SECRET: 'secret_123',
      };
      expect(() => validate(config)).toThrow(
        'RAZORPAY_WEBHOOK_SECRET is required in production',
      );
    });
  });

  describe('Non-Production Environments (Development/Test/UAT)', () => {
    it('succeeds in development without HDFC variables', () => {
      const config = {
        ...baseValidConfig,
        NODE_ENV: 'development',
      };
      expect(() => validate(config)).not.toThrow();
    });

    it('succeeds in development with partial or complete HDFC variables', () => {
      const config = {
        ...baseValidConfig,
        ...validHdfcConfig,
        NODE_ENV: 'development',
      };
      expect(() => validate(config)).not.toThrow();
    });

    it('succeeds in test without HDFC variables', () => {
      const config = {
        ...baseValidConfig,
        NODE_ENV: 'test',
      };
      expect(() => validate(config)).not.toThrow();
    });
  });
});
