import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { User } from '@repo/db';
import { HashService } from '@repo/security';
import type { UpdateOnboardingDto, UserOnboardingState } from '@repo/types';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email } });
  }

  async findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { id },
      include: { organizationMemberships: true },
    });
  }

  async create(data: { email: string; passwordHash: string }): Promise<User> {
    return this.prisma.user.create({ data });
  }

  /**
   * Update profile fields.
   * Currently supports: fullName only.
   * Email change is a separate flow (requires verification) — out of scope for B-2.
   */
  async updateProfile(
    userId: string,
    dto: { fullName?: string; githubUsername?: string },
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found.');

    const data: any = {};
    if (dto.fullName !== undefined) data.fullName = dto.fullName.trim();

    if (dto.githubUsername !== undefined) {
      const currentProfiles =
        (user.providerProfiles as Record<string, any>) || {};
      data.providerProfiles = {
        ...currentProfiles,
        githubUsername: dto.githubUsername.trim(),
      };
    }

    return this.prisma.user.update({
      where: { id: userId },
      data,
      select: {
        id: true,
        email: true,
        fullName: true,
        providerProfiles: true,
        createdAt: true,
      },
    });
  }

  /**
   * Change password: verify current password, hash new one,
   * revoke all active refresh tokens (forces re-login on all devices).
   */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found.');

    const isValid = await HashService.verify(
      user.passwordHash,
      currentPassword,
    );
    if (!isValid) {
      throw new BadRequestException('Current password is incorrect.');
    }

    const passwordHash = await HashService.hash(newPassword);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash },
      }),
      // Revoke all sessions — force re-login everywhere
      this.prisma.refreshToken.updateMany({
        where: { userId, isRevoked: false },
        data: { isRevoked: true, revokedAt: new Date() },
      }),
    ]);

    return { success: true };
  }

  /**
   * Persists interactive onboarding spotlight tour completion/skip across Web & Mobile.
   */
  async updateOnboardingState(
    userId: string,
    dto: UpdateOnboardingDto,
  ): Promise<{ onboardingState: UserOnboardingState }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, onboardingState: true },
    });
    if (!user) throw new NotFoundException('User not found.');

    const current = (user.onboardingState as UserOnboardingState | null) ?? {};
    const nowIso = new Date().toISOString();
    const isWeb = dto.surface === 'web';
    const nextState: UserOnboardingState = {
      ...current,
      version: dto.version ?? current.version ?? 1,
    };

    if (dto.status === 'completed') {
      if (isWeb) {
        nextState.webCompletedAt = nowIso;
        nextState.webSkippedAt = null;
      } else {
        nextState.mobileCompletedAt = nowIso;
        nextState.mobileSkippedAt = null;
      }
    } else if (dto.status === 'skipped') {
      if (isWeb) {
        nextState.webSkippedAt = nowIso;
      } else {
        nextState.mobileSkippedAt = nowIso;
      }
    } else {
      if (isWeb) {
        nextState.webCompletedAt = null;
        nextState.webSkippedAt = null;
      } else {
        nextState.mobileCompletedAt = null;
        nextState.mobileSkippedAt = null;
      }
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { onboardingState: nextState as any },
      select: { onboardingState: true },
    });

    return {
      onboardingState:
        (updated.onboardingState as UserOnboardingState | null) ?? nextState,
    };
  }
}
