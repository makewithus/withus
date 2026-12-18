-- Store per-user interactive onboarding spotlight tour completion across Web & Mobile
ALTER TABLE "User"
ADD COLUMN IF NOT EXISTS "onboardingState" JSONB;

