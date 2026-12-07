-- Backfill legacy Vault.createdBy (NULL) to the organization's active OWNER.
-- Safe and idempotent: only updates rows where createdBy IS NULL.
UPDATE "Vault" AS v
SET "createdBy" = om."userId"
FROM (
  SELECT DISTINCT ON ("organizationId")
    "organizationId",
    "userId"
  FROM "OrganizationMember"
  WHERE "role" = 'OWNER' AND "removedAt" IS NULL
  ORDER BY "organizationId", "joinedAt" ASC
) AS om
WHERE v."organizationId" = om."organizationId"
  AND v."createdBy" IS NULL;

