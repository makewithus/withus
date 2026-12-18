-- Additive Enterprise SSO & transient OAuth/SAML challenge tables.
-- Safe for existing production tables and rows.

CREATE TYPE "SsoProtocol" AS ENUM ('OIDC', 'SAML');

CREATE TABLE IF NOT EXISTS "OrganizationSsoConfig" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "protocol" "SsoProtocol" NOT NULL DEFAULT 'OIDC',
    "domain" TEXT NOT NULL,
    "displayName" TEXT NOT NULL DEFAULT 'Company SSO',
    "oidcIssuerUrl" TEXT,
    "oidcClientId" TEXT,
    "oidcClientSecretEncrypted" TEXT,
    "samlEntryPoint" TEXT,
    "samlIssuer" TEXT,
    "samlCertificatePem" TEXT,
    "jitAutoProvision" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,

    CONSTRAINT "OrganizationSsoConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SsoFlowChallenge" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SsoFlowChallenge_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationSsoConfig_organizationId_key" ON "OrganizationSsoConfig"("organizationId");
CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationSsoConfig_domain_key" ON "OrganizationSsoConfig"("domain");
CREATE INDEX IF NOT EXISTS "OrganizationSsoConfig_domain_enabled_idx" ON "OrganizationSsoConfig"("domain", "enabled");

CREATE UNIQUE INDEX IF NOT EXISTS "SsoFlowChallenge_tokenHash_key" ON "SsoFlowChallenge"("tokenHash");
CREATE INDEX IF NOT EXISTS "SsoFlowChallenge_kind_expiresAt_idx" ON "SsoFlowChallenge"("kind", "expiresAt");

DO $$ BEGIN
  ALTER TABLE "OrganizationSsoConfig"
    ADD CONSTRAINT "OrganizationSsoConfig_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

