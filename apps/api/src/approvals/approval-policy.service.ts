import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ApprovalType } from '@repo/types';

export interface TargetVaultOwnership {
  createdBy: string | null;
  isMemberOwned: boolean;
}

/**
 * Batch-resolves target vault ownership for DELEGATED_SESSION payloads.
 * Returns null for integration-scoped requests or missing targets.
 */
export async function resolveTargetVaultOwnersBatch(
  prisma: PrismaService,
  organizationId: string,
  payloads: Array<{ scope?: string; resourceId?: string } | null | undefined>,
): Promise<Array<TargetVaultOwnership | null>> {
  if (
    typeof prisma?.vault?.findMany !== 'function' ||
    typeof prisma?.secret?.findMany !== 'function' ||
    typeof prisma?.organizationMember?.findMany !== 'function'
  ) {
    return payloads.map(() => null);
  }

  const vaultIds = [
    ...new Set(
      payloads
        .filter((p) => p?.scope === 'VAULT' && p.resourceId)
        .map((p) => p!.resourceId!),
    ),
  ];
  const secretIds = [
    ...new Set(
      payloads
        .filter((p) => (!p?.scope || p.scope === 'SECRET') && p?.resourceId)
        .map((p) => p!.resourceId!),
    ),
  ];

  const [vaults, secrets] = await Promise.all([
    vaultIds.length > 0
      ? prisma.vault.findMany({
          where: { id: { in: vaultIds }, organizationId, deletedAt: null },
          select: { id: true, createdBy: true },
        })
      : [],
    secretIds.length > 0
      ? prisma.secret.findMany({
          where: { id: { in: secretIds } },
          select: {
            id: true,
            vault: {
              select: {
                organizationId: true,
                createdBy: true,
                deletedAt: true,
              },
            },
          },
        })
      : [],
  ]);

  const vaultCreatorMap = new Map(vaults.map((v) => [v.id, v.createdBy]));
  const secretCreatorMap = new Map<string, string | null>();
  for (const s of secrets) {
    if (
      s.vault?.organizationId === organizationId &&
      s.vault?.deletedAt === null
    ) {
      secretCreatorMap.set(s.id, s.vault.createdBy);
    }
  }

  const resolvedCreators = payloads.map((p) => {
    if (!p?.resourceId || p.scope === 'INTEGRATION') return undefined;
    if (p.scope === 'VAULT') return vaultCreatorMap.get(p.resourceId);
    return secretCreatorMap.get(p.resourceId);
  });

  const creatorIds = [
    ...new Set(
      resolvedCreators.filter((id): id is string => typeof id === 'string'),
    ),
  ];
  const creatorMembers =
    creatorIds.length > 0
      ? await prisma.organizationMember.findMany({
          where: { organizationId, userId: { in: creatorIds } },
          select: { userId: true, role: true },
        })
      : [];
  const roleByUserId = new Map(creatorMembers.map((m) => [m.userId, m.role]));

  return resolvedCreators.map((createdBy) => {
    if (createdBy === undefined) return null;
    const isMemberOwned =
      createdBy !== null && roleByUserId.get(createdBy) === 'MEMBER';
    return { createdBy, isMemberOwned };
  });
}

export async function resolveTargetVaultOwner(
  prisma: PrismaService,
  organizationId: string,
  payload: { scope?: string; resourceId?: string } | null | undefined,
): Promise<TargetVaultOwnership | null> {
  const [first] = await resolveTargetVaultOwnersBatch(prisma, organizationId, [
    payload,
  ]);
  return first ?? null;
}

@Injectable()
export class ApprovalPolicyService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Determines if a request requires formal approval.
   * - MEMBER-owned vaults: auto-approved only when the vault owner grants it;
   *   requests by any other member (including ADMIN/OWNER) require vault-owner approval.
   * - Admin/Owner vaults & integrations: OWNER/ADMIN auto-approve, MEMBER requires approval.
   */
  async requiresApproval(
    organizationId: string,
    requesterId: string,
    type: ApprovalType,
    payload: any,
  ): Promise<boolean> {
    const membership = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId,
          userId: requesterId,
        },
      },
    });

    if (!membership || membership.removedAt !== null) {
      throw new UnauthorizedException(
        'Requester is not a member of the organization.',
      );
    }

    if (type === ApprovalType.DELEGATED_SESSION) {
      const targetVault = await resolveTargetVaultOwner(
        this.prisma,
        organizationId,
        payload,
      );
      if (targetVault?.isMemberOwned) {
        return targetVault.createdBy !== requesterId;
      }
    }

    if (membership.role === 'ADMIN' || membership.role === 'OWNER') {
      return false; // Auto-approved
    }

    return true; // Requires formal approval
  }
}
