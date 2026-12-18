import { z } from "zod";
import { CreateSessionSchema, CreateSessionDto } from "./sessions";

import { ApprovalRequestStatus, ApprovalType } from "@repo/db";
export { ApprovalRequestStatus, ApprovalType };

export const OtpApprovalPayloadSchema = z.object({
  sessionId: z.string().uuid(),
  platform: z.string().min(1),
  resourceId: z.string().optional(),
  scope: z.enum(["SECRET", "VAULT", "INTEGRATION"]).optional(),
  integrationProvider: z.string().optional(),
  loginStartTime: z.number().optional(),
  consumedAt: z.string().optional(),
});

export type OtpApprovalPayloadDto = z.infer<typeof OtpApprovalPayloadSchema>;

export const CreateApprovalRequestSchema = z.object({
  type: z.nativeEnum(ApprovalType),
  requestPayload: z.union([CreateSessionSchema, OtpApprovalPayloadSchema]),
});

export type CreateApprovalRequestDto = z.infer<
  typeof CreateApprovalRequestSchema
>;

export const ResolveApprovalRequestSchema = z.object({
  status: z.enum([
    ApprovalRequestStatus.APPROVED,
    ApprovalRequestStatus.REJECTED,
  ]),
  reason: z.string().optional(),
});

export type ResolveApprovalRequestDto = z.infer<
  typeof ResolveApprovalRequestSchema
>;

export interface ApprovalRequestDto {
  id: string;
  organizationId: string;
  requesterId: string;
  requester?: {
    email: string;
    fullName: string | null;
  };
  type: ApprovalType;
  requestPayload: CreateSessionDto & Partial<OtpApprovalPayloadDto>;
  resourceName?: string | null;
  platformId?: string | null;
  status: ApprovalRequestStatus;
  createdAt: Date | string;
  updatedAt: Date | string;
  resolvedAt: Date | string | null;
  resolvedBy: string | null;
  reason: string | null;
}
