import { z } from "zod";
import { SecretType, SecretStatus } from "@repo/db";

// --- Vaults ---

export const CreateVaultSchema = z.object({
  name: z.string().min(1, "Vault name is required").max(100),
  description: z.string().max(500).optional(),
  // VaultPlatformId — optional. Server validates against the 11-platform catalog.
  // null/undefined = generic vault (always accessible on PRO/BUSINESS; blocked for FREE).
  platformId: z.string().optional(),
});

export type CreateVaultDto = z.infer<typeof CreateVaultSchema>;

export const UpdateVaultSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
});

export type UpdateVaultDto = z.infer<typeof UpdateVaultSchema>;

// --- Secrets ---

export const CreateSecretSchema = z.object({
  name: z.string().min(1, "Secret name is required").max(200),
  description: z.string().max(500).optional(),
  type: z.nativeEnum(SecretType).optional().default(SecretType.OTHER),
  plaintext: z
    .string()
    .min(1, "Secret value cannot be empty")
    .max(1024 * 64), // 64KB max payload
});

export type CreateSecretDto = z.infer<typeof CreateSecretSchema>;

export const UpdateSecretSchema = z.object({
  plaintext: z
    .string()
    .min(1, "Secret value cannot be empty")
    .max(1024 * 64), // A new version means a new plaintext
});

export type UpdateSecretDto = z.infer<typeof UpdateSecretSchema>;

export const UpdateSecretMetadataSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(500).optional(),
  status: z.nativeEnum(SecretStatus).optional(),
});

export type UpdateSecretMetadataDto = z.infer<
  typeof UpdateSecretMetadataSchema
>;

export interface VaultResponse {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  platformId: string | null; // null for generic vaults, e.g. 'GITHUB' for platform vaults
  createdBy?: string | null;
  ownerRole?: "OWNER" | "ADMIN" | "MEMBER" | string | null;
  ownerName?: string | null;
  ownerEmail?: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface SecretResponse {
  id: string;
  vaultId: string;
  name: string;
  description: string | null;
  type: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface RevealResponse {
  plaintext: string;
}
