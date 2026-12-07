import {
  NotFoundException,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Request,
  Optional,
} from '@nestjs/common';
import { SecretLifecycleService } from '../secret-lifecycle.service';
import {
  CreateSecretSchema,
  UpdateSecretSchema,
  UpdateSecretMetadataSchema,
  Permission,
} from '@repo/types';
import {
  CreateSecretDto,
  UpdateSecretDto,
  UpdateSecretMetadataDto,
} from '../dto/vaults.dto';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../authorization/guards/permissions.guard';
import { RequirePermissions } from '../../authorization/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { RequestWithUser } from '../../common/interfaces/request-with-user.interface';
import { OrganizationContext } from '../../authorization/decorators/organization-context.decorator';
import { EntitlementService } from '../../billing/subscription/entitlement.service';
import { PrismaService } from '../../prisma/prisma.service';
import { VaultsService } from '../vaults.service';

@ApiTags('Secrets')
@ApiBearerAuth()
@Controller('organizations/:orgId/vaults/:vaultId/secrets')
@OrganizationContext('orgId')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SecretsController {
  constructor(
    private readonly secretService: SecretLifecycleService,
    private readonly prisma: PrismaService,
    @Optional() private readonly entitlementService: EntitlementService,
    @Optional() private readonly vaultsService?: VaultsService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a new secret in a vault' })
  @RequirePermissions(Permission.SECRET_READ)
  async createSecret(
    @Param('orgId') orgId: string,
    @Param('vaultId') vaultId: string,
    @Request() req: RequestWithUser,
    @Body(new ZodValidationPipe(CreateSecretSchema)) dto: CreateSecretDto,
  ) {
    await this.assertVaultInOrg(orgId, vaultId);
    if (this.vaultsService) {
      await this.vaultsService.assertCanManageVault(
        orgId,
        vaultId,
        req.user.id,
        'secret_write',
      );
    }
    return this.secretService.createSecret({
      vaultId,
      name: dto.name,
      description: dto.description,
      type: dto.type,
      plaintext: dto.plaintext,
      organizationId: orgId,
      userId: req.user.id,
    });
  }

  @Get()
  @ApiOperation({ summary: 'List secrets in a vault (metadata only)' })
  @RequirePermissions(Permission.SECRET_READ)
  async getSecrets(
    @Param('orgId') orgId: string,
    @Param('vaultId') vaultId: string,
  ) {
    await this.assertVaultInOrg(orgId, vaultId);
    return this.secretService.getSecretsByVaultId(vaultId);
  }

  @Get(':secretId')
  @ApiOperation({ summary: 'Get secret details (metadata only)' })
  @RequirePermissions(Permission.SECRET_READ)
  async getSecretById(
    @Param('orgId') orgId: string,
    @Param('vaultId') vaultId: string,
    @Param('secretId') secretId: string,
  ) {
    await this.assertVaultInOrg(orgId, vaultId);
    const secret = await this.secretService.getSecretMetadataById(secretId);
    if (secret.vaultId !== vaultId) {
      throw new NotFoundException('Secret not found');
    }
    return secret;
  }

  /**
   * Security (F-004): PermissionsGuard only proves membership of :orgId, so the
   * :vaultId in the URL must be checked to belong to that org (tenant isolation).
   */
  private async assertVaultInOrg(orgId: string, vaultId: string) {
    const vault = await this.prisma.vault.findFirst({
      where: { id: vaultId, organizationId: orgId },
      select: { id: true },
    });
    if (!vault) {
      throw new NotFoundException('Vault not found');
    }
  }

  private async assertSecretInVault(
    orgId: string,
    vaultId: string,
    secretId: string,
  ) {
    await this.assertVaultInOrg(orgId, vaultId);
    const secret = await this.secretService.getSecretMetadataById(secretId);
    if (secret.vaultId !== vaultId) {
      throw new NotFoundException('Secret not found');
    }
    return secret;
  }

  @Post(':secretId/reveal')
  @ApiOperation({ summary: 'Reveal the plaintext value of a secret' })
  @RequirePermissions(Permission.SECRET_READ)
  async revealSecret(
    @Param('orgId') orgId: string,
    @Param('vaultId') vaultId: string,
    @Param('secretId') secretId: string,
    @Request() req: RequestWithUser,
    @Body('reason') reason?: string,
  ) {
    await this.assertSecretInVault(orgId, vaultId, secretId);
    if (this.vaultsService) {
      await this.vaultsService.assertCanManageVault(
        orgId,
        vaultId,
        req.user.id,
        'secret_reveal',
      );
    }

    // ── Entitlement checks (before decryption) ────────────────────────────
    // Load Secret→Vault→platformId from trusted DB state only.
    // Existing RBAC/ownership check already ran above.
    if (this.entitlementService) {
      // Check 1: org must not be over the FREE user limit (downgrade cleanup).
      await this.entitlementService.assertNotOverUserLimit(orgId);

      // Check 2: vault platform must be allowed for this org's plan.
      const secret = await this.prisma.secret.findUnique({
        where: { id: secretId },
        include: {
          vault: { select: { platformId: true, organizationId: true } },
        },
      });
      // Org ownership already enforced by PermissionsGuard + OrganizationContext.
      // assertVaultPlatformAllowed handles PRO/BUSINESS bypass automatically.
      if (secret) {
        await this.entitlementService.assertVaultPlatformAllowed(
          orgId,
          secret.vault.platformId ?? null,
        );
      }
    }

    const plaintext = await this.secretService.revealSecret({
      secretId,
      organizationId: orgId,
      userId: req.user.id,
      reason,
    });
    return { plaintext };
  }

  @Patch(':secretId')
  @ApiOperation({ summary: 'Update the metadata of a secret' })
  @RequirePermissions(Permission.SECRET_READ)
  async updateSecret(
    @Param('orgId') orgId: string,
    @Param('vaultId') vaultId: string,
    @Param('secretId') secretId: string,
    @Request() req: RequestWithUser,
    @Body() body: Record<string, unknown>,
  ) {
    await this.assertSecretInVault(orgId, vaultId, secretId);
    if (this.vaultsService) {
      await this.vaultsService.assertCanManageVault(
        orgId,
        vaultId,
        req.user.id,
        'secret_write',
      );
    }
    // Determine if this is a plaintext update or a metadata update
    if ('plaintext' in body && body.plaintext !== undefined) {
      const dto = new ZodValidationPipe(UpdateSecretSchema).transform(body, {
        type: 'body',
      });
      return this.secretService.updateSecret({
        secretId,
        plaintext: dto.plaintext,
        organizationId: orgId,
        userId: req.user.id,
      });
    } else {
      const dto = new ZodValidationPipe(UpdateSecretMetadataSchema).transform(
        body,
        { type: 'body' },
      );
      return this.secretService.updateSecret({
        secretId,
        name: dto.name,
        description: dto.description,
        status: dto.status,
        organizationId: orgId,
        userId: req.user.id,
      });
    }
  }

  @Delete(':secretId')
  @ApiOperation({ summary: 'Delete a secret' })
  @RequirePermissions(Permission.SECRET_READ)
  async deleteSecret(
    @Param('orgId') orgId: string,
    @Param('vaultId') vaultId: string,
    @Param('secretId') secretId: string,
    @Request() req: RequestWithUser,
  ) {
    await this.assertSecretInVault(orgId, vaultId, secretId);
    if (this.vaultsService) {
      await this.vaultsService.assertCanManageVault(
        orgId,
        vaultId,
        req.user.id,
        'secret_write',
      );
    }
    return this.secretService.softDeleteSecret(secretId, req.user.id, orgId);
  }
}
