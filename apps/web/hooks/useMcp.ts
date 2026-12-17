import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { McpSandboxInvokeDto } from '@repo/types';
import { mcpApi } from '../lib/api/mcp';

export function useMcpSetup(orgId: string | null) {
  return useQuery({
    queryKey: ['mcp', 'setup', orgId],
    queryFn: () => (orgId ? mcpApi.getSetup(orgId) : Promise.reject(new Error('Organization required'))),
    enabled: !!orgId,
    staleTime: 60_000,
  });
}

export function useMcpConnections(orgId: string | null) {
  return useQuery({
    queryKey: ['mcp', 'connections', orgId],
    queryFn: () => (orgId ? mcpApi.listConnections(orgId) : Promise.resolve([])),
    enabled: !!orgId,
    staleTime: 15_000,
  });
}

export function useRevokeMcpConnection(orgId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) => {
      if (!orgId) throw new Error('Organization required');
      return mcpApi.revokeConnection(orgId, connectionId);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mcp', 'connections', orgId] });
    },
  });
}

export function useMcpSandboxInvoke(orgId: string | null) {
  return useMutation({
    mutationFn: (dto: McpSandboxInvokeDto) => {
      if (!orgId) throw new Error('Organization required');
      return mcpApi.invokeSandbox(orgId, dto);
    },
  });
}

