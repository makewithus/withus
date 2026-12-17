import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { SessionsModule } from '../sessions/sessions.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { BillingModule } from '../billing/billing.module';
import { McpOAuthService } from './mcp-oauth.service';
import { McpToolsService } from './mcp-tools.service';
import { McpAuthGuard } from './mcp-auth.guard';
import { McpController } from './mcp.controller';
import { McpWellKnownController } from './mcp-wellknown.controller';

/**
 * Security boundary: intentionally does NOT import VaultsModule / SecretLifecycleService /
 * EncryptionService so AI assistants connected via MCP can never access or decrypt secrets.
 */
@Module({
  imports: [
    PrismaModule,
    AuthorizationModule,
    OrganizationsModule,
    SessionsModule,
    ApprovalsModule,
    BillingModule,
  ],
  controllers: [McpWellKnownController, McpController],
  providers: [McpOAuthService, McpToolsService, McpAuthGuard],
  exports: [McpOAuthService, McpToolsService],
})
export class McpModule {}
