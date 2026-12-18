import {
  All,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { StreamableHTTPServerTransport } =
  require('@modelcontextprotocol/sdk/server/streamableHttp.js') as {
    StreamableHTTPServerTransport: new (options?: {
      sessionIdGenerator?: undefined | (() => string);
      enableJsonResponse?: boolean;
    }) => {
      handleRequest: (
        req: Request,
        res: Response,
        parsedBody?: unknown,
      ) => Promise<void>;
      close: () => Promise<void>;
    };
  };
import {
  McpAuthorizeApproveSchema,
  McpSandboxInvokeSchema,
  Permission,
  type McpAuthorizeApproveDto,
  type McpSandboxInvokeDto,
} from '@repo/types';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../authorization/guards/permissions.guard';
import { RequirePermissions } from '../authorization/decorators/require-permissions.decorator';
import { OrganizationContext } from '../authorization/decorators/organization-context.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { RequestWithUser } from '../common/interfaces/request-with-user.interface';
import { PrismaService } from '../prisma/prisma.service';
import { McpAuthGuard, type McpAuthorizedRequest } from './mcp-auth.guard';
import { McpOAuthService } from './mcp-oauth.service';
import { McpToolsService } from './mcp-tools.service';
import { resolveOriginHintFromRequest } from './mcp-wellknown.controller';

@ApiTags('MCP')
@Controller()
export class McpController {
  private readonly logger = new Logger(McpController.name);

  constructor(
    private readonly mcpOAuthService: McpOAuthService,
    private readonly mcpToolsService: McpToolsService,
    private readonly prisma: PrismaService,
  ) {}

  // ─── Proxied /api/v1 Well-Known Mirrors (for Next.js rewrites on web origin) ─

  @Get('mcp/well-known/oauth-protected-resource')
  @ApiOperation({ summary: 'RFC 9728 Protected Resource Metadata mirror' })
  getProtectedResourceMirror(@Req() req: Request) {
    return this.mcpOAuthService.getProtectedResourceMetadata(
      resolveOriginHintFromRequest(req),
    );
  }

  @Get('mcp/well-known/oauth-authorization-server')
  @ApiOperation({ summary: 'RFC 8414 Authorization Server Metadata mirror' })
  getAuthorizationServerMirror(@Req() req: Request) {
    return this.mcpOAuthService.getAuthorizationServerMetadata(
      resolveOriginHintFromRequest(req),
    );
  }

  // ─── Public OAuth 2.1 Dynamic Registration & Token Exchange ──────────────────

  @Post('mcp/oauth/register')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'RFC 7591 OAuth 2.0 Dynamic Client Registration' })
  registerClient(@Body() body: Record<string, unknown>) {
    return this.mcpOAuthService.registerClient(body ?? {});
  }

  @Post('mcp/oauth/token')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  @ApiOperation({ summary: 'OAuth 2.1 Token Endpoint (PKCE & Refresh)' })
  exchangeToken(@Body() body: Record<string, unknown>, @Req() req: Request) {
    const authHeader = req.headers['authorization'];
    const rawHeader = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    return this.mcpOAuthService.exchangeToken(body ?? {}, rawHeader);
  }

  // ─── Browser Consent Routes (JWT + CSRF protected) ───────────────────────────

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Get('mcp/oauth/authorize/context')
  @ApiOperation({ summary: 'Get consent metadata for /mcp/authorize page' })
  getAuthorizeContext(
    @Req() req: RequestWithUser,
    @Query('client_id') clientId: string,
    @Query('redirect_uri') redirectUri: string,
    @Query('scope') scope?: string,
  ) {
    return this.mcpOAuthService.getAuthorizeContext(
      req.user.id,
      clientId,
      redirectUri,
      scope,
    );
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('mcp/oauth/authorize')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Approve MCP OAuth consent & issue PKCE auth code' })
  approveAuthorization(
    @Req() req: RequestWithUser,
    @Body(new ZodValidationPipe(McpAuthorizeApproveSchema))
    dto: McpAuthorizeApproveDto,
  ) {
    return this.mcpOAuthService.approveAuthorization(req.user.id, dto);
  }

  // ─── Remote MCP Streamable HTTP Endpoint (ChatGPT / Claude / CLI) ───────────

  @UseGuards(McpAuthGuard)
  @All('mcp')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  @ApiOperation({
    summary: 'WITHUS Remote MCP Streamable HTTP Endpoint (OAuth Bearer)',
  })
  async handleMcpStreamableHttp(
    @Req() req: McpAuthorizedRequest,
    @Res() res: Response,
  ) {
    const method = (req.method || 'GET').toUpperCase();
    if (method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(HttpStatus.METHOD_NOT_ALLOWED).json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Method not allowed. Send MCP JSON-RPC requests via POST.',
        },
        id: null,
      });
    }

    const server = this.mcpToolsService.createMcpServer(req.mcpAuth);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      void transport.close().catch(() => undefined);
      void server.close().catch(() => undefined);
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      this.logger.error(
        `MCP request failed for client ${req.mcpAuth.clientId}: ${(err as Error).message}`,
      );
      if (!res.headersSent) {
        res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: 'Internal MCP server error',
          },
          id: null,
        });
      }
    }
  }

  // ─── Org-Scoped Web Management & Interactive Sandbox Routes ─────────────────

  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @ApiBearerAuth()
  @OrganizationContext('orgId')
  @RequirePermissions(Permission.ORGANIZATION_READ)
  @Get('organizations/:orgId/mcp/setup')
  @ApiOperation({ summary: 'Get MCP endpoint URLs and MVP setup details' })
  getMcpSetupInfo(@Req() req: Request) {
    return this.mcpOAuthService.getSetupInfo(resolveOriginHintFromRequest(req));
  }

  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @ApiBearerAuth()
  @OrganizationContext('orgId')
  @RequirePermissions(Permission.ORGANIZATION_READ)
  @Get('organizations/:orgId/mcp/connections')
  @ApiOperation({ summary: 'List active MCP AI assistant connections' })
  listConnections(@Param('orgId') orgId: string, @Req() req: RequestWithUser) {
    return this.mcpOAuthService.listConnections(orgId, req.user.id);
  }

  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @ApiBearerAuth()
  @OrganizationContext('orgId')
  @RequirePermissions(Permission.ORGANIZATION_READ)
  @Delete('organizations/:orgId/mcp/connections/:connectionId')
  @ApiOperation({ summary: 'Revoke an active MCP AI assistant connection' })
  revokeConnection(
    @Param('orgId') orgId: string,
    @Param('connectionId') connectionId: string,
    @Req() req: RequestWithUser,
  ) {
    return this.mcpOAuthService.revokeConnection(
      orgId,
      connectionId,
      req.user.id,
    );
  }

  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @ApiBearerAuth()
  @OrganizationContext('orgId')
  @RequirePermissions(Permission.ORGANIZATION_READ)
  @Post('organizations/:orgId/mcp/sandbox/invoke')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({
    summary:
      'Execute an MCP tool inside the authenticated Web Sandbox under the user’s live RBAC role',
  })
  async sandboxInvoke(
    @Param('orgId') orgId: string,
    @Req() req: RequestWithUser,
    @Body(new ZodValidationPipe(McpSandboxInvokeSchema))
    dto: McpSandboxInvokeDto,
  ) {
    const membership = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId: orgId, userId: req.user.id },
      },
      include: {
        user: { select: { email: true, fullName: true } },
        organization: { select: { name: true } },
      },
    });
    if (!membership || membership.removedAt !== null) {
      throw new ForbiddenException('Active workspace membership required');
    }

    const result = await this.mcpToolsService.invokeTool(
      {
        tokenId: 'web-sandbox',
        userId: req.user.id,
        userEmail: membership.user.email,
        userFullName: membership.user.fullName,
        organizationId: orgId,
        organizationName: membership.organization.name,
        role: membership.role,
        clientId: 'withus-web-sandbox',
        clientName: 'WITHUS Web MCP Sandbox',
        scopes: ['mcp:tools'],
      },
      dto.tool,
      dto.arguments ?? {},
    );

    return {
      tool: dto.tool,
      executedAs: {
        email: membership.user.email,
        role: membership.role,
        organization: membership.organization.name,
      },
      result,
    };
  }
}
