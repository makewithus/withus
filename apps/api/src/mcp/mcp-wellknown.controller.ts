import { Controller, Get, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { McpOAuthService } from './mcp-oauth.service';

export function resolveOriginHintFromRequest(req: Request): string | undefined {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const forwardedHost = req.headers['x-forwarded-host'];
  const proto = Array.isArray(forwardedProto)
    ? forwardedProto[0]
    : forwardedProto;
  const host = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
  if (proto && host) return `${proto}://${host}`;
  const directHost = req.headers['host'];
  if (directHost && req.protocol) return `${req.protocol}://${directHost}`;
  return undefined;
}

/**
 * Serves standard OAuth 2.1 Protected Resource Metadata (RFC 9728) and
 * Authorization Server Metadata (RFC 8414) at root `/.well-known/*`
 * (excluded from global `api/v1` prefix in main.ts) AND path-inserted suffixes.
 */
@ApiTags('MCP OAuth Discovery')
@Controller('.well-known')
export class McpWellKnownController {
  constructor(private readonly mcpOAuthService: McpOAuthService) {}

  @Get('oauth-protected-resource')
  @ApiOperation({ summary: 'OAuth 2.0 Protected Resource Metadata (RFC 9728)' })
  getProtectedResourceRoot(@Req() req: Request) {
    return this.mcpOAuthService.getProtectedResourceMetadata(
      resolveOriginHintFromRequest(req),
    );
  }

  @Get('oauth-protected-resource/api/v1/mcp')
  @ApiOperation({
    summary: 'OAuth 2.0 Protected Resource Metadata for /api/v1/mcp (RFC 9728)',
  })
  getProtectedResourceScoped(@Req() req: Request) {
    return this.mcpOAuthService.getProtectedResourceMetadata(
      resolveOriginHintFromRequest(req),
    );
  }

  @Get('oauth-authorization-server')
  @ApiOperation({
    summary: 'OAuth 2.0 Authorization Server Metadata (RFC 8414)',
  })
  getAuthorizationServerRoot(@Req() req: Request) {
    return this.mcpOAuthService.getAuthorizationServerMetadata(
      resolveOriginHintFromRequest(req),
    );
  }

  @Get('oauth-authorization-server/api/v1')
  @ApiOperation({
    summary: 'OAuth 2.0 Authorization Server Metadata suffix (RFC 8414)',
  })
  getAuthorizationServerScoped(@Req() req: Request) {
    return this.mcpOAuthService.getAuthorizationServerMetadata(
      resolveOriginHintFromRequest(req),
    );
  }
}
