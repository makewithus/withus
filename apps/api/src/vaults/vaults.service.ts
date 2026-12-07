import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateVaultDto, UpdateVaultDto } from '@repo/types';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  VaultCreatedEvent,
  VaultUpdatedEvent,
  VaultDeletedEvent,
} from './vaults.events';
import { EntitlementService } from '../billing/subscription/entitlement.service';
import { Prisma } from '@prisma/client';

@Injectable()
export class VaultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly entitlementService: EntitlementService,
  ) {}

  async createVault(orgId: string, userId: string, dto: CreateVaultDto) {
    if (this.entitlementService) {
      // ── Over-limit downgrade check (additive) ──────────────────────────
      // If this org has expired from PRO/BUSINESS and now has > 2 active
      // members, block all Vault operations until cleanup is complete.
      await this.entitlementService.assertNotOverUserLimit(orgId);

      // ── Vault platform entitlement check BEFORE DB creation ────────────
      // Uses trusted dto.platformId validated against the 11-catalog.
      // PRO/BUSINESS: returns immediately. FREE: checks selectedPlatforms.
      // If entitlement fails, the Vault is never written to the DB.
      await this.entitlementService.assertVaultPlatformAllowed(
        orgId,
        dto.platformId ?? null,
      );
    }

    const vault = await this.prisma.vault.create({
      data: {
        organizationId: orgId,
        name: dto.name,
        description: dto.description,
        platformId: dto.platformId ?? null,
        createdBy: userId,
      },
    });

    this.eventEmitter.emit(
      VaultCreatedEvent.EVENT_NAME,
      new VaultCreatedEvent(orgId, vault.id, userId),
    );

    const enriched = await this.enrichVaults(orgId, [vault]);
    return enriched[0] ?? vault;
  }

  /**
   * Attaches vault owner metadata (`createdBy`, `ownerRole`, `ownerName`, `ownerEmail`).
   * Legacy vaults with `createdBy === null` fall back to the organization's OWNER.
   */
  private async enrichVaults<T extends { createdBy: string | null }>(
    orgId: string,
    vaults: T[],
  ) {
    if (
      vaults.length === 0 ||
      typeof this.prisma.organizationMember?.findMany !== 'function'
    ) {
      return vaults;
    }

    const members = await this.prisma.organizationMember.findMany({
      where: { organizationId: orgId },
      include: {
        user: { select: { id: true, fullName: true, email: true } },
      },
      orderBy: { joinedAt: 'asc' },
    });

    const ownerMember =
      members.find((m) => m.role === 'OWNER' && m.removedAt === null) ??
      members.find((m) => m.role === 'OWNER') ??
      null;
    const memberByUserId = new Map(members.map((m) => [m.userId, m]));

    return vaults.map((vault) => {
      const effectiveCreatedBy = vault.createdBy ?? ownerMember?.userId ?? null;
      const member = effectiveCreatedBy
        ? (memberByUserId.get(effectiveCreatedBy) ?? null)
        : null;
      const fallbackRole = vault.createdBy === null ? 'OWNER' : null;
      return {
        ...vault,
        createdBy: effectiveCreatedBy,
        ownerRole: member?.role ?? fallbackRole,
        ownerName: member?.user?.fullName ?? null,
        ownerEmail: member?.user?.email ?? null,
      };
    });
  }

  /**
   * Enforces vault ownership rules inside an organization:
   *  - Creator (`vault.createdBy === userId`) can always update, delete, write secrets, and reveal secrets.
   *  - Vaults created by a MEMBER are isolated from other users — including OWNER and ADMIN — except
   *    an OWNER may delete an orphaned vault after its MEMBER creator has left the organization.
   *  - Vaults created by OWNER/ADMIN (or legacy `createdBy === null`) keep existing OWNER/ADMIN shared access.
   */
  async assertCanManageVault(
    orgId: string,
    vaultId: string,
    userId: string,
    action: 'update' | 'delete' | 'secret_write' | 'secret_reveal',
  ): Promise<void> {
    const vault = await this.prisma.vault.findFirst({
      where: { id: vaultId, organizationId: orgId, deletedAt: null },
      select: { id: true, createdBy: true },
    });
    if (!vault) {
      throw new NotFoundException('Vault not found');
    }

    const caller = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId } },
      select: { role: true, removedAt: true },
    });
    if (!caller || caller.removedAt !== null) {
      throw new ForbiddenException(
        'You are not an active member of this organization.',
      );
    }

    if (vault.createdBy === userId) {
      return;
    }

    const creator = vault.createdBy
      ? await this.prisma.organizationMember.findUnique({
          where: {
            organizationId_userId: {
              organizationId: orgId,
              userId: vault.createdBy,
            },
          },
          select: { role: true, removedAt: true },
        })
      : null;

    const isMemberOwnedVault =
      vault.createdBy !== null && creator?.role === 'MEMBER';

    if (isMemberOwnedVault) {
      if (
        action === 'delete' &&
        caller.role === 'OWNER' &&
        (!creator || creator.removedAt !== null)
      ) {
        return;
      }
      throw new ForbiddenException(
        'Only the vault owner can modify or directly reveal this vault. Request a delegated session instead.',
      );
    }

    if (caller.role === 'OWNER') {
      return;
    }
    if (caller.role === 'ADMIN') {
      if (action === 'delete') {
        throw new ForbiddenException(
          'Only the vault creator or workspace Owner can delete this vault.',
        );
      }
      return;
    }

    throw new ForbiddenException(
      'Only the vault owner can modify or directly reveal this vault. Request a delegated session instead.',
    );
  }

  async getVaults(orgId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const where = { organizationId: orgId, deletedAt: null };

    const [items, total] = await Promise.all([
      this.prisma.vault.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.vault.count({ where }),
    ]);

    const enrichedItems = await this.enrichVaults(orgId, items);
    return { items: enrichedItems, total, page, limit };
  }

  async getVaultById(orgId: string, vaultId: string) {
    const vault = await this.prisma.vault.findFirst({
      where: {
        id: vaultId,
        organizationId: orgId,
        deletedAt: null,
      },
    });

    if (!vault) {
      throw new NotFoundException('Vault not found');
    }

    const enriched = await this.enrichVaults(orgId, [vault]);
    return enriched[0] ?? vault;
  }

  async updateVault(
    orgId: string,
    vaultId: string,
    userId: string,
    dto: UpdateVaultDto,
  ) {
    await this.assertCanManageVault(orgId, vaultId, userId, 'update');

    const updatedVault = await this.prisma.vault.update({
      where: { id: vaultId },
      data: {
        name: dto.name,
        description: dto.description,
        updatedBy: userId,
      },
    });

    this.eventEmitter.emit(
      VaultUpdatedEvent.EVENT_NAME,
      new VaultUpdatedEvent(orgId, vaultId, userId),
    );

    const enriched = await this.enrichVaults(orgId, [updatedVault]);
    return enriched[0] ?? updatedVault;
  }

  async deleteVault(orgId: string, vaultId: string, userId: string) {
    await this.assertCanManageVault(orgId, vaultId, userId, 'delete');

    await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const now = new Date();
      // Soft delete the vault
      await tx.vault.update({
        where: { id: vaultId },
        data: { deletedAt: now, deletedBy: userId },
      });

      // Soft delete all active secrets in the vault
      // Note: In a massive enterprise deployment, if a vault has >100k secrets,
      // this might require batching, but updateMany is highly optimized in Postgres.
      await tx.secret.updateMany({
        where: {
          vaultId,
          deletedAt: null,
        },
        data: { deletedAt: now },
      });
    });

    // Emit event for vault deletion
    this.eventEmitter.emit(
      VaultDeletedEvent.EVENT_NAME,
      new VaultDeletedEvent(orgId, vaultId, userId),
    );

    // We do not emit SecretDeletedEvent for every secret to avoid event explosion,
    // The VaultDeletedEvent implies all child secrets are effectively inaccessible.
    // However, if strict individual audit is needed, it would be handled via a background job.
  }
}
