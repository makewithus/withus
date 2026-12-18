-- Add OTP_EXTRACTION approval workflow type and per-organization Owner approval toggle (default OFF = silent extraction)
ALTER TYPE "ApprovalType" ADD VALUE IF NOT EXISTS 'OTP_EXTRACTION';

ALTER TABLE "Organization"
ADD COLUMN IF NOT EXISTS "otpApprovalRequired" BOOLEAN NOT NULL DEFAULT false;

