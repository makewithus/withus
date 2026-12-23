import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { McpAuthContext, McpOAuthService } from './mcp-oauth.service';
import { resolveOriginHintFromRequest } from './mcp-wellknown.controller';

export type McpAuthorizedRequest = Request & {
  mcpAuth: McpAuthContext;
};

/**
 * Authenticates remote MCP calls strictly via `Authorization: Bearer wmcp_at_...`.
 * Rejects browser cookies to prevent CSRF; returns an RFC 9728 `WWW-Authenticate`
 * challenge when unauthenticated so ChatGPT & Claude trigger OAuth automatically.
 */
@Injectable()
export class McpAuthGuard implements CanActivate {
  constructor(private readonly mcpOAuthService: McpOAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();

    const authHeader = req.headers['authorization'];
    const rawHeader = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    const rawToken = rawHeader?.startsWith('Bearer ')
      ? rawHeader.slice(7).trim()
      : '';

    const setChallenge = () => {
      const originHint = resolveOriginHintFromRequest(req);
      const metaUrl =
        this.mcpOAuthService.resolveProtectedResourceMetadataUrl(originHint);
      res.setHeader(
        'WWW-Authenticate',
        `Bearer resource_metadata="${metaUrl}", scope="mcp:tools"`,
      );
    };

    if (!rawToken) {
      setChallenge();
      throw new UnauthorizedException('MCP OAuth Bearer token is required');
    }

    try {
      const authCtx = await this.mcpOAuthService.validateAccessToken(rawToken);
      (req as McpAuthorizedRequest).mcpAuth = authCtx;
      return true;
    } catch (err) {
      setChallenge();
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Invalid or expired MCP token');
    }
  }
}
