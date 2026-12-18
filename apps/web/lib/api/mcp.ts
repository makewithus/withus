import type {
  McpAuthorizeApproveDto,
  McpConnectionDto,
  McpSandboxInvokeDto,
  McpSetupInfoDto,
} from '@repo/types';
import { apiClient } from './client';

export interface McpAuthorizeContextOrganization {
  id: string;
  name: string;
  slug: string;
  role: string;
}

export interface McpAuthorizeContextResponse {
  client: {
    clientId: string;
    clientName: string;
    redirectUri: string;
  };
  scopes: string[];
  organizations: McpAuthorizeContextOrganization[];
}

export interface McpAuthorizeApproveResponse {
  redirectUrl: string;
  clientName: string;
}

export interface McpSandboxInvokeResponse {
  tool: McpSandboxInvokeDto['tool'];
  executedAs: {
    email: string;
    role: string;
    organization: string;
  };
  result: Record<string, unknown>;
}

export const mcpApi = {
  getAuthorizeContext: async (params: {
    client_id: string;
    redirect_uri: string;
    scope?: string;
  }): Promise<McpAuthorizeContextResponse> => {
    const res = await apiClient.get('/mcp/oauth/authorize/context', { params });
    return res.data;
  },

  approveAuthorization: async (
    dto: McpAuthorizeApproveDto,
  ): Promise<McpAuthorizeApproveResponse> => {
    const res = await apiClient.post('/mcp/oauth/authorize', dto);
    return res.data;
  },

  getSetup: async (orgId: string): Promise<McpSetupInfoDto> => {
    const res = await apiClient.get(`/organizations/${orgId}/mcp/setup`);
    return res.data;
  },

  listConnections: async (orgId: string): Promise<McpConnectionDto[]> => {
    const res = await apiClient.get(`/organizations/${orgId}/mcp/connections`);
    return res.data;
  },

  revokeConnection: async (
    orgId: string,
    connectionId: string,
  ): Promise<{ revoked: boolean; id: string }> => {
    const res = await apiClient.delete(
      `/organizations/${orgId}/mcp/connections/${connectionId}`,
    );
    return res.data;
  },

  invokeSandbox: async (
    orgId: string,
    dto: McpSandboxInvokeDto,
  ): Promise<McpSandboxInvokeResponse> => {
    const res = await apiClient.post(
      `/organizations/${orgId}/mcp/sandbox/invoke`,
      dto,
    );
    return res.data;
  },
};

