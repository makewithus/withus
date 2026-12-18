import { z } from "zod";

export const MCP_SCOPES = [
  "mcp:tools",
  "member:invite",
  "session:grant",
  "session:revoke",
  "permissions:read",
] as const;

export type McpScope = (typeof MCP_SCOPES)[number];

export interface McpConnectionDto {
  id: string;
  clientId: string;
  clientName: string;
  organizationId: string;
  organizationName?: string;
  userId: string;
  userEmail?: string;
  userFullName?: string;
  scopes: string[];
  lastUsedAt: string | null;
  expiresAt: string;
  createdAt: string;
  isMine?: boolean;
}

export interface McpSetupInfoDto {
  mcpEndpointUrl: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
  protectedResourceMetadataUrl: string;
  authorizationServerMetadataUrl: string;
  scopesSupported: string[];
  mvpCapabilities: Array<{
    name: string;
    tool: string;
    description: string;
    examplePrompt: string;
  }>;
}

export const McpAuthorizeApproveSchema = z.object({
  clientId: z.string().min(1),
  redirectUri: z.string().url(),
  organizationId: z.string().uuid(),
  codeChallenge: z.string().min(43).max(128),
  codeChallengeMethod: z.enum(["S256"]).default("S256"),
  state: z.string().max(1024).optional(),
  scope: z.string().max(512).optional(),
  resource: z.string().max(512).optional(),
});

export type McpAuthorizeApproveDto = z.infer<typeof McpAuthorizeApproveSchema>;

export const McpSandboxInvokeSchema = z.object({
  tool: z.enum([
    "invite_member",
    "grant_access",
    "revoke_access",
    "view_permissions",
  ]),
  arguments: z.record(z.unknown()).default({}),
});

export type McpSandboxInvokeDto = z.infer<typeof McpSandboxInvokeSchema>;
