-- Additive migration for Razorpay billing gateway + plan mode cache.
-- Preserves all existing HDFC columns/rows and all SSO, OTP, onboarding, and MCP tables.

ALTER TABLE "Subscription"
  ADD COLUMN IF NOT EXISTS "gatewayProvider" TEXT NOT NULL DEFAULT 'HDFC',
  ADD COLUMN IF NOT EXISTS "razorpaySubscriptionId" TEXT,
  ADD COLUMN IF NOT EXISTS "razorpayCustomerId" TEXT,
  ADD COLUMN IF NOT EXISTS "razorpayPlanId" TEXT,
  ADD COLUMN IF NOT EXISTS "razorpayPaymentMethod" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Subscription_razorpaySubscriptionId_key"
  ON "Subscription"("razorpaySubscriptionId");

CREATE INDEX IF NOT EXISTS "Subscription_razorpaySubscriptionId_idx"
  ON "Subscription"("razorpaySubscriptionId");

ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "gatewayProvider" TEXT NOT NULL DEFAULT 'HDFC',
  ADD COLUMN IF NOT EXISTS "razorpayOrderId" TEXT,
  ADD COLUMN IF NOT EXISTS "razorpayPaymentId" TEXT,
  ADD COLUMN IF NOT EXISTS "razorpaySubscriptionId" TEXT,
  ADD COLUMN IF NOT EXISTS "razorpayInvoiceId" TEXT,
  ADD COLUMN IF NOT EXISTS "razorpayPaymentLinkId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Payment_razorpayOrderId_key"
  ON "Payment"("razorpayOrderId");

CREATE UNIQUE INDEX IF NOT EXISTS "Payment_razorpayPaymentId_key"
  ON "Payment"("razorpayPaymentId");

CREATE INDEX IF NOT EXISTS "Payment_razorpaySubscriptionId_idx"
  ON "Payment"("razorpaySubscriptionId");

CREATE TABLE IF NOT EXISTS "BillingGatewayPlan" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'live',
  "plan" "PlanTier" NOT NULL,
  "billingCycle" "BillingCycle" NOT NULL,
  "amountInr" INTEGER NOT NULL,
  "externalPlanId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "BillingGatewayPlan_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "BillingGatewayPlan_externalPlanId_key"
  ON "BillingGatewayPlan"("externalPlanId");

CREATE UNIQUE INDEX IF NOT EXISTS "BillingGatewayPlan_provider_mode_plan_billingCycle_amountInr_key"
  ON "BillingGatewayPlan"("provider", "mode", "plan", "billingCycle", "amountInr");

