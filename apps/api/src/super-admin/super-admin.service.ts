import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AUTH_CONFIG, ORG_CONFIG } from '@repo/config';
import Redis from 'ioredis';
import { WITHUS_VAULT_PLATFORMS } from '../billing/subscription/platform-catalog';
import { PrismaService } from '../prisma/prisma.service';
import {
  NATIVE_INTEGRATION_PROVIDERS,
  PLATFORM_ECOSYSTEM_META,
  normalizeToVaultPlatformId,
} from './platform-ecosystem.catalog';

// Prisma's insensitive `equals` compiles to ILIKE, where `_` and `%` in an email are wildcards.
const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');

export const AUDIT_LOGIN_ACTIONS = [
  'user.login',
  'user.login.google',
  'auth.login',
  'auth.logout',
  'auth.token_refresh',
  'auth.login_failed',
  'auth.password_reset',
  'auth.email_verified',
  'auth.register',
] as const;

export const AUDIT_SECURITY_ACTIONS = [
  'billing.payment_needs_review',
  'billing.mandate_revoked',
  'billing.subscription_expired',
  'integration.access_failed',
  'integration.error',
  'session.grant_abandoned',
  'session.revoked',
  'session.expired',
  'approval.rejected',
  'auth.login_failed',
  'auth.unauthorized',
  'auth.forbidden',
  'secret.reveal_denied',
  'vault.access_denied',
] as const;

export const HEALTH_ERROR_AUDIT_ACTIONS = [
  'integration.access_failed',
  'billing.payment_needs_review',
  'session.grant_abandoned',
  'auth.failed',
  'session.revoke_failed',
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const PRESENCE_ACTIVE_WINDOW_MS = 90_000;
const HEAP_THRESHOLD_MB = 150;

const GATEWAY_CODE_LABELS: Record<string, string> = {
  AUTHORIZATION_FAILED: 'Payment authorization failed',
  AUTHENTICATION_FAILED: 'Bank authentication failed',
  INSUFFICIENT_FUNDS: 'Insufficient funds',
  CARD_EXPIRED: 'Card expired',
  USER_DROPPED: 'Checkout cancelled before completion',
  MANDATE_REVOKED: 'Auto-debit mandate revoked',
  MISSING_MANDATORY_PARAMETER: 'Missing required payment gateway parameter',
  INVALID_REQUEST: 'Invalid payment request',
  GATEWAY_ERROR: 'Payment gateway error',
  TIMEOUT: 'Payment gateway request timed out',
};

export function formatGatewayErrorSummary(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const upperCode = trimmed.toUpperCase();
  if (GATEWAY_CODE_LABELS[upperCode]) {
    return GATEWAY_CODE_LABELS[upperCode];
  }

  const jsonStart = trimmed.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart)) as {
        error_info?: {
          code?: string;
          user_message?: string;
          developer_message?: string;
          message?: string;
          fields?: Array<{ field_name?: string; reason?: string }>;
        };
        message?: string;
        error?: string;
      };
      const info = parsed?.error_info;
      const fields = (info?.fields || [])
        .map((f) => f.field_name?.replace(/_/g, ' ').trim())
        .filter(Boolean);
      const code = info?.code?.toUpperCase();
      if (fields.length > 0 && code === 'MISSING_MANDATORY_PARAMETER') {
        return `Payment gateway configuration issue: missing ${fields.join(', ')}`;
      }
      if (info?.user_message) return info.user_message;
      if (code && GATEWAY_CODE_LABELS[code]) {
        return fields.length > 0
          ? `${GATEWAY_CODE_LABELS[code]} (${fields.join(', ')})`
          : GATEWAY_CODE_LABELS[code];
      }
      if (
        info?.developer_message ||
        info?.message ||
        parsed?.message ||
        parsed?.error
      ) {
        return String(
          info?.developer_message ||
            info?.message ||
            parsed?.message ||
            parsed?.error,
        );
      }
      return 'Payment gateway rejected the transaction';
    } catch {
      const codeMatch = trimmed.match(/"code"\s*:\s*"([A-Z0-9_]+)"/i);
      const fieldMatch = trimmed.match(/"field_name"\s*:\s*"([^"]+)"/i);
      const code = codeMatch?.[1]?.toUpperCase();
      const field = fieldMatch?.[1]?.replace(/_/g, ' ').trim();
      if (code === 'MISSING_MANDATORY_PARAMETER' && field) {
        return `Payment gateway configuration issue: missing ${field}`;
      }
      if (code && GATEWAY_CODE_LABELS[code]) {
        return field
          ? `${GATEWAY_CODE_LABELS[code]} (${field})`
          : GATEWAY_CODE_LABELS[code];
      }
      const userMsgMatch = trimmed.match(/"user_message"\s*:\s*"([^"]+)"/i);
      if (userMsgMatch?.[1]) return userMsgMatch[1];
      return 'Payment gateway error during transaction processing';
    }
  }

  const cleaned = trimmed
    .replace(
      /\bHDFC API\s+(GET|POST|PUT|PATCH|DELETE)\s+\S+\s+returned\s+\d+:?\s*/gi,
      'Payment gateway error: ',
    )
    .replace(/\bhttps?:\/\/\S+/gi, '')
    .trim();

  return cleaned || 'Gateway request failed';
}

@Injectable()
export class SuperAdminService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  // ─── Internal Helpers ──────────────────────────────────────────────────────

  private getConfigString(key: string): string | undefined {
    return this.config?.get<string>(key) ?? process.env[key];
  }

  private normalizeMrr(
    plan: string,
    billingCycle: string,
    status: string,
    totalAmount: number,
  ): number {
    if (plan !== 'PRO' && plan !== 'BUSINESS') return 0;
    if (!['ACTIVE', 'CANCELLED', 'PAST_DUE'].includes(status)) return 0;
    return billingCycle === 'ANNUAL'
      ? Math.round(totalAmount / 12)
      : totalAmount;
  }

  private computeMedianHours(deltasMs: number[]): number | null {
    const valid = deltasMs.filter((d) => d >= 0).sort((a, b) => a - b);
    if (valid.length === 0) return null;
    const mid = Math.floor(valid.length / 2);
    const medianMs =
      valid.length % 2 === 1
        ? valid[mid]!
        : (valid[mid - 1]! + valid[mid]!) / 2;
    return Math.round((medianMs / 3_600_000) * 10) / 10;
  }

  private buildUtcDayBuckets(fromDate: Date, toDate: Date): string[] {
    const startUtc = Date.UTC(
      fromDate.getUTCFullYear(),
      fromDate.getUTCMonth(),
      fromDate.getUTCDate(),
    );
    const endUtc = Date.UTC(
      toDate.getUTCFullYear(),
      toDate.getUTCMonth(),
      toDate.getUTCDate(),
    );
    const buckets: string[] = [];
    for (let ts = startUtc; ts <= endUtc; ts += DAY_MS) {
      buckets.push(new Date(ts).toISOString().slice(0, 10));
    }
    return buckets;
  }

  /**
   * Resolves a canonical VaultPlatformId or readable target label for DelegatedSessions
   * without leaking raw Secret IDs or sensitive vault internals.
   */
  private async resolveSessionPlatformLabels(
    sessions: {
      id: string;
      scope: string;
      resourceId: string;
      integrationProvider: string | null;
    }[],
  ): Promise<
    Map<string, { platform: string | null; targetName: string | null }>
  > {
    const result = new Map<
      string,
      { platform: string | null; targetName: string | null }
    >();
    const vaultIds = new Set<string>();
    const secretIds = new Set<string>();

    for (const s of sessions) {
      if (s.scope === 'VAULT' && s.resourceId) vaultIds.add(s.resourceId);
      if (s.scope === 'SECRET' && s.resourceId) secretIds.add(s.resourceId);
    }

    const [vaults, secrets] = await Promise.all([
      vaultIds.size > 0
        ? this.prisma.vault.findMany({
            where: { id: { in: Array.from(vaultIds) } },
            select: { id: true, name: true, platformId: true },
          })
        : Promise.resolve([]),
      secretIds.size > 0
        ? this.prisma.secret.findMany({
            where: { id: { in: Array.from(secretIds) } },
            select: {
              id: true,
              vault: { select: { name: true, platformId: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const vaultMap = new Map(vaults.map((v) => [v.id, v]));
    const secretMap = new Map(secrets.map((sec) => [sec.id, sec]));

    for (const s of sessions) {
      const normalizedDirect = normalizeToVaultPlatformId(
        s.integrationProvider,
      );
      if (s.scope === 'VAULT') {
        const vault = vaultMap.get(s.resourceId);
        result.set(s.id, {
          platform:
            normalizedDirect ??
            vault?.platformId ??
            s.integrationProvider ??
            null,
          targetName: vault?.name ?? null,
        });
      } else if (s.scope === 'SECRET') {
        const sec = secretMap.get(s.resourceId);
        result.set(s.id, {
          platform:
            normalizedDirect ??
            sec?.vault?.platformId ??
            s.integrationProvider ??
            null,
          targetName: sec?.vault?.name ?? null,
        });
      } else {
        result.set(s.id, {
          platform: normalizedDirect ?? s.integrationProvider ?? null,
          targetName: null,
        });
      }
    }

    return result;
  }

  private async countVaultIsolation(): Promise<{
    total: number;
    memberIsolated: number;
    orgShared: number;
  }> {
    const [vaults, adminMembers] = await Promise.all([
      this.prisma.vault.findMany({
        where: { deletedAt: null, organization: { deletedAt: null } },
        select: { id: true, organizationId: true, createdBy: true },
      }),
      this.prisma.organizationMember.findMany({
        where: { removedAt: null, role: { in: ['OWNER', 'ADMIN'] } },
        select: { organizationId: true, userId: true },
      }),
    ]);

    const adminKeySet = new Set(
      adminMembers.map((m) => `${m.organizationId}:${m.userId}`),
    );
    let memberIsolated = 0;
    for (const v of vaults) {
      if (
        v.createdBy &&
        !adminKeySet.has(`${v.organizationId}:${v.createdBy}`)
      ) {
        memberIsolated += 1;
      }
    }

    return {
      total: vaults.length,
      memberIsolated,
      orgShared: vaults.length - memberIsolated,
    };
  }

  // ─── KPI Overview ──────────────────────────────────────────────────────────

  async getOverview(dateFrom?: Date, dateTo?: Date) {
    const now = dateTo || new Date();
    const fromDate = dateFrom || new Date(now.getTime() - 30 * DAY_MS);
    const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS);

    const [
      totalUsers,
      activeUsers,
      newUsers,
      totalOrgs,
      activeOrgs,
      newOrgs,
      vaultSummary,
      totalSecrets,
      activeSessions,
      pendingSessions,
      revokedSessions,
      revokeFailedSessions,
      expiredSessions,
      pendingApprovals,
      approvedApprovalsInPeriod,
      rejectedApprovalsInPeriod,
      recentAuditEvents,
      totalConnections,
      failedConnections,
      disconnectedConnections,
      activeSessionRows,
      subscriptions,
      allPayments,
      periodPayments,
      activationsInPeriod,
      renewalsInPeriod,
      cancellationsInPeriod,
      expirationsInPeriod,
      failedPaymentsInPeriod,
    ] = await Promise.all([
      this.prisma.user.count({ where: { deletedAt: null } }),
      this.prisma.user.count({ where: { deletedAt: null, isActive: true } }),
      this.prisma.user.count({
        where: { deletedAt: null, createdAt: { gte: fromDate, lte: now } },
      }),
      this.prisma.organization.count({ where: { deletedAt: null } }),
      this.prisma.organization.count({
        where: { deletedAt: null, isActive: true },
      }),
      this.prisma.organization.count({
        where: { deletedAt: null, createdAt: { gte: fromDate, lte: now } },
      }),
      this.countVaultIsolation(),
      this.prisma.secret.count({
        where: {
          deletedAt: null,
          vault: { deletedAt: null, organization: { deletedAt: null } },
        },
      }),
      this.prisma.delegatedSession.count({ where: { status: 'ACTIVE' } }),
      this.prisma.delegatedSession.count({
        where: { status: 'PENDING_GRANT' },
      }),
      this.prisma.delegatedSession.count({ where: { status: 'REVOKED' } }),
      this.prisma.delegatedSession.count({
        where: { status: 'REVOKE_FAILED' },
      }),
      this.prisma.delegatedSession.count({ where: { status: 'EXPIRED' } }),
      this.prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
      this.prisma.approvalRequest.count({
        where: {
          status: 'APPROVED',
          resolvedAt: { gte: fromDate, lte: now },
        },
      }),
      this.prisma.approvalRequest.count({
        where: {
          status: 'REJECTED',
          resolvedAt: { gte: fromDate, lte: now },
        },
      }),
      this.prisma.auditEvent.count({
        where: { createdAt: { gte: sevenDaysAgo } },
      }),
      this.prisma.integrationConnection.count({ where: { deletedAt: null } }),
      this.prisma.integrationConnection.count({
        where: { deletedAt: null, status: 'ERROR' },
      }),
      this.prisma.integrationConnection.count({
        where: { deletedAt: null, status: 'DISCONNECTED' },
      }),
      this.prisma.delegatedSession.findMany({
        where: { status: 'ACTIVE' },
        select: {
          id: true,
          scope: true,
          resourceId: true,
          integrationProvider: true,
        },
      }),
      this.prisma.subscription.findMany({
        where: { organization: { deletedAt: null } },
        select: {
          organizationId: true,
          plan: true,
          billingCycle: true,
          status: true,
          totalAmount: true,
          complianceState: true,
          cancelledAt: true,
        },
      }),
      this.prisma.payment.findMany({
        where: {
          status: { in: ['SUCCESS', 'REFUNDED'] },
          type: { in: ['MANDATE_REGISTRATION', 'RECURRING_EXECUTION'] },
        },
        select: {
          amount: true,
          refundedAmount: true,
          subscription: { select: { organizationId: true } },
        },
      }),
      this.prisma.payment.findMany({
        where: {
          status: { in: ['SUCCESS', 'REFUNDED'] },
          type: { in: ['MANDATE_REGISTRATION', 'RECURRING_EXECUTION'] },
          createdAt: { gte: fromDate, lte: now },
        },
        select: { amount: true, refundedAmount: true },
      }),
      this.prisma.auditEvent.count({
        where: {
          action: 'billing.subscription_activated',
          createdAt: { gte: fromDate, lte: now },
        },
      }),
      this.prisma.auditEvent.count({
        where: {
          action: 'billing.renewal_success',
          createdAt: { gte: fromDate, lte: now },
        },
      }),
      this.prisma.subscription.count({
        where: {
          organization: { deletedAt: null },
          cancelledAt: { gte: fromDate, lte: now },
        },
      }),
      this.prisma.auditEvent.count({
        where: {
          action: 'billing.subscription_expired',
          createdAt: { gte: fromDate, lte: now },
        },
      }),
      this.prisma.payment.count({
        where: {
          status: 'FAILED',
          createdAt: { gte: fromDate, lte: now },
        },
      }),
    ]);

    // Top platforms resolved across both integrationProvider and Vault.platformId
    const resolvedSessions =
      await this.resolveSessionPlatformLabels(activeSessionRows);
    const platformCountMap = new Map<string, number>();
    for (const s of activeSessionRows) {
      const label = resolvedSessions.get(s.id)?.platform;
      if (label) {
        platformCountMap.set(label, (platformCountMap.get(label) ?? 0) + 1);
      }
    }
    const topPlatforms = Array.from(platformCountMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([provider, count]) => ({ provider, activeSessions: count }));

    // Subscription & Revenue aggregation
    let proOrgs = 0;
    let businessOrgs = 0;
    let pendingOrgs = 0;
    let pastDueOrgs = 0;
    let cancelledOrgs = 0;
    let expiredOrgs = 0;
    let compliancePendingCount = 0;
    let activeMrr = 0;

    for (const sub of subscriptions) {
      const isPaidStatus = ['ACTIVE', 'CANCELLED', 'PAST_DUE'].includes(
        sub.status,
      );
      if (sub.plan === 'PRO' && isPaidStatus) proOrgs += 1;
      if (sub.plan === 'BUSINESS' && isPaidStatus) businessOrgs += 1;
      if (sub.status === 'PENDING') pendingOrgs += 1;
      if (sub.status === 'PAST_DUE') pastDueOrgs += 1;
      if (sub.status === 'CANCELLED') cancelledOrgs += 1;
      if (sub.status === 'EXPIRED') expiredOrgs += 1;
      if (sub.complianceState !== 'COMPLIANT') compliancePendingCount += 1;
      activeMrr += this.normalizeMrr(
        sub.plan,
        sub.billingCycle,
        sub.status,
        sub.totalAmount,
      );
    }

    const paidOrgs = proOrgs + businessOrgs;
    const freeOrgs = Math.max(0, totalOrgs - paidOrgs);

    const payingOrgIds = new Set<string>();
    let collectedAllTime = 0;
    for (const p of allPayments) {
      const net = p.amount - (p.refundedAmount ?? 0);
      collectedAllTime += Math.max(0, net);
      if (net > 0 && p.subscription?.organizationId) {
        payingOrgIds.add(p.subscription.organizationId);
      }
    }

    let collectedInPeriod = 0;
    let refundedInPeriod = 0;
    for (const p of periodPayments) {
      const ref = p.refundedAmount ?? 0;
      refundedInPeriod += ref;
      collectedInPeriod += Math.max(0, p.amount - ref);
    }

    return {
      users: {
        total: totalUsers,
        active: activeUsers,
        newInPeriod: newUsers,
        inactive: totalUsers - activeUsers,
      },
      organizations: {
        total: totalOrgs,
        active: activeOrgs,
        newInPeriod: newOrgs,
        inactive: totalOrgs - activeOrgs,
      },
      vaults: vaultSummary,
      secrets: { total: totalSecrets },
      sessions: {
        active: activeSessions,
        pending: pendingSessions,
        revoked: revokedSessions,
        revokeFailed: revokeFailedSessions,
        expired: expiredSessions,
        total:
          activeSessions +
          pendingSessions +
          revokedSessions +
          revokeFailedSessions +
          expiredSessions,
      },
      approvals: {
        pending: pendingApprovals,
        approvedInPeriod: approvedApprovalsInPeriod,
        rejectedInPeriod: rejectedApprovalsInPeriod,
      },
      connections: {
        total: totalConnections,
        failed: failedConnections,
        disconnected: disconnectedConnections,
        healthy: Math.max(
          0,
          totalConnections - failedConnections - disconnectedConnections,
        ),
      },
      audit: { eventsLast7Days: recentAuditEvents },
      topPlatforms,
      billing: {
        plans: {
          freeOrgs,
          proOrgs,
          businessOrgs,
          paidOrgs,
          pendingOrgs,
          pastDueOrgs,
          cancelledOrgs,
          expiredOrgs,
        },
        revenue: {
          currency: 'INR',
          activeMrr,
          activeArr: activeMrr * 12,
          collectedAllTime,
          collectedInPeriod,
          refundedInPeriod,
          payingOrgsCount: payingOrgIds.size,
          avgRevenuePerPayingOrg:
            payingOrgIds.size > 0
              ? Math.round(collectedAllTime / payingOrgIds.size)
              : null,
        },
        lifecycle: {
          activationsInPeriod,
          renewalsInPeriod,
          cancellationsInPeriod,
          expirationsInPeriod,
          failedPaymentsInPeriod,
          compliancePendingCount,
        },
      },
    };
  }

  // ─── Growth Data (for charts) ──────────────────────────────────────────────

  async getGrowthData(days: number = 30, dateFrom?: Date, dateTo?: Date) {
    const safeDays = Math.min(366, Math.max(1, days));
    const endDate = dateTo ?? new Date();
    const startDate =
      dateFrom ??
      new Date(
        Date.UTC(
          endDate.getUTCFullYear(),
          endDate.getUTCMonth(),
          endDate.getUTCDate() - (safeDays - 1),
        ),
      );
    const rangeStart = new Date(
      Date.UTC(
        startDate.getUTCFullYear(),
        startDate.getUTCMonth(),
        startDate.getUTCDate(),
      ),
    );
    const rangeEnd = new Date(
      Date.UTC(
        endDate.getUTCFullYear(),
        endDate.getUTCMonth(),
        endDate.getUTCDate(),
        23,
        59,
        59,
        999,
      ),
    );

    const buckets = this.buildUtcDayBuckets(rangeStart, rangeEnd);

    const [orgs, users, sessions, auditEvents, payments, activations] =
      await Promise.all([
        this.prisma.organization.findMany({
          where: {
            deletedAt: null,
            createdAt: { gte: rangeStart, lte: rangeEnd },
          },
          select: { createdAt: true },
        }),
        this.prisma.user.findMany({
          where: {
            deletedAt: null,
            createdAt: { gte: rangeStart, lte: rangeEnd },
          },
          select: { createdAt: true },
        }),
        this.prisma.delegatedSession.findMany({
          where: { createdAt: { gte: rangeStart, lte: rangeEnd } },
          select: { createdAt: true },
        }),
        this.prisma.auditEvent.findMany({
          where: { createdAt: { gte: rangeStart, lte: rangeEnd } },
          select: { createdAt: true },
        }),
        this.prisma.payment.findMany({
          where: {
            status: { in: ['SUCCESS', 'REFUNDED'] },
            type: { in: ['MANDATE_REGISTRATION', 'RECURRING_EXECUTION'] },
            createdAt: { gte: rangeStart, lte: rangeEnd },
          },
          select: {
            amount: true,
            refundedAmount: true,
            processedAt: true,
            createdAt: true,
          },
        }),
        this.prisma.auditEvent.findMany({
          where: {
            action: 'billing.subscription_activated',
            createdAt: { gte: rangeStart, lte: rangeEnd },
          },
          select: { createdAt: true },
        }),
      ]);

    const orgMap = new Map<string, number>();
    const userMap = new Map<string, number>();
    const sessionMap = new Map<string, number>();
    const auditMap = new Map<string, number>();
    const revenueMap = new Map<string, number>();
    const activationMap = new Map<string, number>();

    for (const o of orgs) {
      const k = o.createdAt.toISOString().slice(0, 10);
      orgMap.set(k, (orgMap.get(k) ?? 0) + 1);
    }
    for (const u of users) {
      const k = u.createdAt.toISOString().slice(0, 10);
      userMap.set(k, (userMap.get(k) ?? 0) + 1);
    }
    for (const s of sessions) {
      const k = s.createdAt.toISOString().slice(0, 10);
      sessionMap.set(k, (sessionMap.get(k) ?? 0) + 1);
    }
    for (const a of auditEvents) {
      const k = a.createdAt.toISOString().slice(0, 10);
      auditMap.set(k, (auditMap.get(k) ?? 0) + 1);
    }
    for (const p of payments) {
      const dt = p.processedAt ?? p.createdAt;
      const k = dt.toISOString().slice(0, 10);
      const net = Math.max(0, p.amount - (p.refundedAmount ?? 0));
      revenueMap.set(k, (revenueMap.get(k) ?? 0) + net);
    }
    for (const a of activations) {
      const k = a.createdAt.toISOString().slice(0, 10);
      activationMap.set(k, (activationMap.get(k) ?? 0) + 1);
    }

    return {
      labels: buckets,
      orgs: buckets.map((d) => orgMap.get(d) ?? 0),
      users: buckets.map((d) => userMap.get(d) ?? 0),
      sessions: buckets.map((d) => sessionMap.get(d) ?? 0),
      auditEvents: buckets.map((d) => auditMap.get(d) ?? 0),
      revenue: buckets.map((d) => revenueMap.get(d) ?? 0),
      activations: buckets.map((d) => activationMap.get(d) ?? 0),
    };
  }

  // ─── Platform / Integration Analytics ──────────────────────────────────────

  async getPlatformStats() {
    const fifteenDaysAgo = new Date(Date.now() - 15 * DAY_MS);

    const [
      connectionsByProvider,
      distinctOrgsByProvider,
      sessionsAllTime,
      sessionsLast15d,
      recentActivity,
    ] = await Promise.all([
      this.prisma.integrationConnection.groupBy({
        by: ['provider', 'status'],
        where: { deletedAt: null },
        _count: { id: true },
      }),
      this.prisma.integrationConnection.groupBy({
        by: ['provider', 'organizationId'],
        where: { deletedAt: null },
      }),
      this.prisma.delegatedSession.groupBy({
        by: ['integrationProvider'],
        where: { integrationProvider: { not: null } },
        _count: { id: true },
      }),
      this.prisma.delegatedSession.groupBy({
        by: ['integrationProvider'],
        where: {
          integrationProvider: { not: null },
          createdAt: { gte: fifteenDaysAgo },
        },
        _count: { id: true },
      }),
      this.prisma.auditEvent.findMany({
        where: {
          createdAt: { gte: fifteenDaysAgo },
          action: {
            in: [
              'integration.connected',
              'integration.disconnected',
              'integration.access_failed',
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          action: true,
          createdAt: true,
          metadata: true,
          organization: { select: { id: true, name: true } },
          actor: { select: { email: true, fullName: true } },
        },
      }),
    ]);

    const distinctOrgCounts = new Map<string, number>();
    for (const row of distinctOrgsByProvider) {
      distinctOrgCounts.set(
        row.provider,
        (distinctOrgCounts.get(row.provider) ?? 0) + 1,
      );
    }

    const stats = NATIVE_INTEGRATION_PROVIDERS.map((provider) => {
      const connections = connectionsByProvider.filter(
        (c) => c.provider === provider,
      );
      const total = connections.reduce((sum, c) => sum + c._count.id, 0);
      const active =
        connections.find((c) => c.status === 'ACTIVE')?._count.id ?? 0;
      const failed =
        connections.find((c) => c.status === 'ERROR')?._count.id ?? 0;
      const disconnected =
        connections.find((c) => c.status === 'DISCONNECTED')?._count.id ?? 0;
      const activePlusFailed = active + failed;
      const healthRate =
        activePlusFailed > 0
          ? Math.round((active / activePlusFailed) * 100)
          : 100;

      const orgs = distinctOrgCounts.get(provider) ?? 0;
      const sessions =
        sessionsAllTime.find((s) => s.integrationProvider === provider)?._count
          .id ?? 0;
      const sessions15d =
        sessionsLast15d.find((s) => s.integrationProvider === provider)?._count
          .id ?? 0;

      return {
        provider,
        total,
        active,
        failed,
        disconnected,
        healthRate,
        orgs,
        sessions,
        sessions15d,
      };
    });

    return { stats, recentActivity };
  }

  // ─── System Health ──────────────────────────────────────────────────────────

  async getSystemHealth() {
    let dbStatus: 'operational' | 'degraded' | 'down' = 'operational';
    let dbLatencyMs = 0;
    try {
      const start = Date.now();
      await this.prisma.$queryRaw`SELECT 1`;
      dbLatencyMs = Date.now() - start;
    } catch {
      dbStatus = 'down';
    }

    // Optional Redis check (safe timeout + cleanup)
    const redisUrl = this.getConfigString('REDIS_URL');
    let redis: {
      configured: boolean;
      status: 'operational' | 'down' | 'not_configured';
      latencyMs: number | null;
    } = {
      configured: Boolean(redisUrl),
      status: 'not_configured',
      latencyMs: null,
    };

    if (redisUrl) {
      let client: Redis | null = null;
      try {
        const start = Date.now();
        client = new Redis(redisUrl, {
          connectTimeout: 2000,
          maxRetriesPerRequest: 1,
          enableReadyCheck: false,
          lazyConnect: true,
        });
        client.on('error', () => {
          // Handled via catch below
        });
        await client.connect();
        await client.ping();
        redis = {
          configured: true,
          status: 'operational',
          latencyMs: Date.now() - start,
        };
      } catch {
        redis = {
          configured: true,
          status: 'down',
          latencyMs: null,
        };
      } finally {
        if (client) {
          client.disconnect();
        }
      }
    }

    const mem = process.memoryUsage();
    const heapUsedMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;
    const heapTotalMb = Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10;
    const rssMb = Math.round((mem.rss / (1024 * 1024)) * 10) / 10;
    const memoryStatus: 'operational' | 'degraded' =
      heapUsedMb > HEAP_THRESHOLD_MB ? 'degraded' : 'operational';

    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const twentyFourHoursAgo = new Date(Date.now() - DAY_MS);

    let integrationHealth: {
      provider: string;
      status: string;
      _count: { id: number };
    }[] = [];
    let recentAuditErrors = 0;
    let revokeFailedSessions = 0;
    let failedPayments24h = 0;
    let errorConnections = 0;

    if (dbStatus !== 'down') {
      try {
        [
          integrationHealth,
          recentAuditErrors,
          revokeFailedSessions,
          failedPayments24h,
          errorConnections,
        ] = await Promise.all([
          this.prisma.integrationConnection.groupBy({
            by: ['provider', 'status'],
            where: { deletedAt: null },
            _count: { id: true },
          }),
          this.prisma.auditEvent.count({
            where: {
              createdAt: { gte: oneHourAgo },
              action: { in: [...HEALTH_ERROR_AUDIT_ACTIONS] },
            },
          }),
          this.prisma.delegatedSession.count({
            where: { status: 'REVOKE_FAILED' },
          }),
          this.prisma.payment.count({
            where: { status: 'FAILED', createdAt: { gte: twentyFourHoursAgo } },
          }),
          this.prisma.integrationConnection.count({
            where: { deletedAt: null, status: 'ERROR' },
          }),
        ]);
      } catch {
        dbStatus = 'down';
      }
    }

    return {
      api: {
        status: 'operational' as const,
        uptimeSeconds: Math.floor(process.uptime()),
        nodeVersion: process.version,
      },
      database: { status: dbStatus, latencyMs: dbLatencyMs },
      redis,
      memory: {
        heapUsedMb,
        heapTotalMb,
        rssMb,
        heapThresholdMb: HEAP_THRESHOLD_MB,
        status: memoryStatus,
      },
      integrations: integrationHealth.map((h) => ({
        provider: h.provider,
        status: h.status,
        count: h._count.id,
      })),
      errorEventsLastHour: recentAuditErrors,
      errors: {
        auditFailuresLastHour: recentAuditErrors,
        revokeFailedSessions,
        failedPayments24h,
        errorConnections,
      },
    };
  }

  // ─── Admin Management ──────────────────────────────────────────────────────

  async getSuperAdmins() {
    const [admins, recentActivity] = await Promise.all([
      this.prisma.user.findMany({
        where: { isSuperAdmin: true, deletedAt: null },
        select: {
          id: true,
          email: true,
          fullName: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.platformAuditEvent.findMany({
        take: 25,
        orderBy: { createdAt: 'desc' },
        include: { actor: { select: { email: true, fullName: true } } },
      }),
    ]);

    return { admins, recentActivity };
  }

  async promoteSuperAdmin(
    actorId: string,
    email: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const normalizedEmail = email?.trim().toLowerCase();
    if (!normalizedEmail) {
      throw new BadRequestException('Email is required.');
    }

    const user = await this.prisma.user.findFirst({
      where: {
        email: { equals: escapeLike(normalizedEmail), mode: 'insensitive' },
        deletedAt: null,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        isActive: true,
        isSuperAdmin: true,
      },
    });

    if (!user) {
      throw new NotFoundException(
        `No active user account found with email ${normalizedEmail}.`,
      );
    }
    if (!user.isActive) {
      throw new BadRequestException(
        'Cannot promote an inactive user. Re-activate the user first.',
      );
    }
    if (user.isSuperAdmin) {
      throw new ConflictException(
        `${user.email} already has Super Admin access.`,
      );
    }

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { isSuperAdmin: true },
      select: {
        id: true,
        email: true,
        fullName: true,
        isActive: true,
        isSuperAdmin: true,
      },
    });

    await this.logPlatformAction(
      actorId,
      'superadmin.promoted_admin',
      'USER',
      user.id,
      { targetEmail: user.email },
      ipAddress,
      userAgent,
    );

    return updated;
  }

  async revokeSuperAdmin(
    actorId: string,
    targetUserId: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    if (actorId === targetUserId) {
      throw new ForbiddenException(
        'You cannot revoke your own Super Admin access.',
      );
    }

    const target = await this.prisma.user.findFirst({
      where: { id: targetUserId, deletedAt: null },
      select: { id: true, email: true, isSuperAdmin: true, isActive: true },
    });

    if (!target || !target.isSuperAdmin) {
      throw new NotFoundException('Super Admin user not found.');
    }

    const activeSuperAdmins = await this.prisma.user.count({
      where: { isSuperAdmin: true, isActive: true, deletedAt: null },
    });

    if (target.isActive && activeSuperAdmins <= 1) {
      throw new ConflictException(
        'Cannot revoke the last remaining active Super Admin.',
      );
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: target.id },
        data: { isSuperAdmin: false },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: target.id, isRevoked: false },
        data: { isRevoked: true, revokedAt: new Date() },
      }),
    ]);

    await this.logPlatformAction(
      actorId,
      'superadmin.revoked_admin',
      'USER',
      target.id,
      { targetEmail: target.email },
      ipAddress,
      userAgent,
    );

    return { id: target.id, email: target.email, isSuperAdmin: false };
  }

  // ─── Subscriptions & Revenue (Single Source of Truth) ──────────────────────

  async getSubscriptions(
    page: number = 1,
    limit: number = 25,
    filters: {
      search?: string;
      status?: string;
      plan?: string;
    } = {},
  ) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const thirtyDaysAgo = new Date(Date.now() - 30 * DAY_MS);

    const [
      allOrgs,
      allSubs,
      allPayments,
      recentLifecycleEvents,
      paymentTotalCount,
    ] = await Promise.all([
      this.prisma.organization.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
          createdAt: true,
          members: {
            where: { role: 'OWNER', removedAt: null },
            take: 1,
            select: { user: { select: { email: true, fullName: true } } },
          },
          _count: {
            select: {
              members: { where: { removedAt: null } },
            },
          },
          subscription: {
            select: {
              id: true,
              plan: true,
              billingCycle: true,
              status: true,
              currency: true,
              baseAmount: true,
              extraUsers: true,
              extraUserRate: true,
              totalAmount: true,
              currentPeriodStart: true,
              currentPeriodEnd: true,
              cancelledAt: true,
              cancelReason: true,
              failureCount: true,
              lastFailureReason: true,
              graceUntil: true,
              complianceState: true,
              selectedPlatforms: true,
              selectionLockedUntil: true,
              updatedAt: true,
              _count: { select: { payments: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.subscription.findMany({
        where: { organization: { deletedAt: null } },
        select: {
          id: true,
          organizationId: true,
          plan: true,
          billingCycle: true,
          status: true,
          totalAmount: true,
          cancelledAt: true,
          cancelReason: true,
          lastFailureReason: true,
          failureCount: true,
          graceUntil: true,
          complianceState: true,
          updatedAt: true,
        },
      }),
      this.prisma.payment.findMany({
        take: 100,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          type: true,
          status: true,
          gatewayProvider: true,
          hdfcOrderId: true,
          hdfcTxnId: true,
          razorpayPaymentId: true,
          razorpayOrderId: true,
          razorpaySubscriptionId: true,
          amount: true,
          currency: true,
          seatsAtCharge: true,
          failureCode: true,
          failureReason: true,
          refundedAmount: true,
          processedAt: true,
          createdAt: true,
          subscription: {
            select: {
              plan: true,
              billingCycle: true,
              organization: { select: { id: true, name: true, slug: true } },
            },
          },
        },
      }),
      this.prisma.auditEvent.findMany({
        where: {
          createdAt: { gte: thirtyDaysAgo },
          action: {
            in: [
              'billing.subscription_activated',
              'billing.renewal_success',
              'billing.subscription_cancelled',
              'billing.subscription_expired',
              'billing.mandate_revoked',
              'billing.payment_needs_review',
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          action: true,
          createdAt: true,
          metadata: true,
          organization: { select: { id: true, name: true } },
        },
      }),
      this.prisma.payment.count(),
    ]);

    // Aggregate revenue across ALL payments in DB (not capped to 100)
    const ledgerPayments = await this.prisma.payment.findMany({
      select: {
        type: true,
        status: true,
        amount: true,
        refundedAmount: true,
        processedAt: true,
        createdAt: true,
        subscription: { select: { organizationId: true } },
      },
    });

    let collectedTotal = 0;
    let collectedLast30d = 0;
    let refundedTotal = 0;
    let failedPayments30d = 0;
    const everPaidOrgIds = new Set<string>();
    const dayBuckets = this.buildUtcDayBuckets(thirtyDaysAgo, new Date());
    const revByDay = new Map<string, number>();

    for (const p of ledgerPayments) {
      if (p.status === 'FAILED' && p.createdAt >= thirtyDaysAgo) {
        failedPayments30d += 1;
      }
      if (
        (p.status === 'SUCCESS' || p.status === 'REFUNDED') &&
        (p.type === 'MANDATE_REGISTRATION' || p.type === 'RECURRING_EXECUTION')
      ) {
        const ref = p.refundedAmount ?? 0;
        const net = Math.max(0, p.amount - ref);
        collectedTotal += net;
        refundedTotal += ref;
        const dt = p.processedAt ?? p.createdAt;
        if (dt >= thirtyDaysAgo) {
          collectedLast30d += net;
          const k = dt.toISOString().slice(0, 10);
          revByDay.set(k, (revByDay.get(k) ?? 0) + net);
        }
        if (net > 0 && p.subscription?.organizationId) {
          everPaidOrgIds.add(p.subscription.organizationId);
        }
      }
    }

    let proOrgs = 0;
    let businessOrgs = 0;
    let activePaidOrgs = 0;
    let pastDueOrgs = 0;
    let cancelledOrgs = 0;
    let expiredOrgs = 0;
    let pendingOrgs = 0;
    let complianceIssuesCount = 0;
    let activeMrr = 0;

    for (const s of allSubs) {
      const isPaid = ['ACTIVE', 'CANCELLED', 'PAST_DUE'].includes(s.status);
      if (isPaid && (s.plan === 'PRO' || s.plan === 'BUSINESS')) {
        activePaidOrgs += 1;
        if (s.plan === 'PRO') proOrgs += 1;
        if (s.plan === 'BUSINESS') businessOrgs += 1;
      }
      if (s.status === 'PAST_DUE') pastDueOrgs += 1;
      if (s.status === 'CANCELLED') cancelledOrgs += 1;
      if (s.status === 'EXPIRED') expiredOrgs += 1;
      if (s.status === 'PENDING') pendingOrgs += 1;
      if (s.complianceState !== 'COMPLIANT') complianceIssuesCount += 1;
      activeMrr += this.normalizeMrr(
        s.plan,
        s.billingCycle,
        s.status,
        s.totalAmount,
      );
    }

    const totalOrgs = allOrgs.length;
    const freeOrgs = Math.max(0, totalOrgs - activePaidOrgs);

    // Filter customer rows
    const query = filters.search?.trim().toLowerCase() ?? '';
    const filteredCustomers = allOrgs
      .map((org) => {
        const sub = org.subscription;
        const effectivePlan = sub?.plan ?? 'FREE';
        const effectiveStatus = sub?.status ?? 'FREE';
        return {
          id: org.id,
          name: org.name,
          slug: org.slug,
          isActive: org.isActive,
          createdAt: org.createdAt,
          ownerEmail: org.members[0]?.user?.email ?? null,
          memberCount: org._count.members,
          plan: effectivePlan,
          billingCycle: sub?.billingCycle ?? 'MONTHLY',
          status: effectiveStatus,
          totalAmount: sub?.totalAmount ?? 0,
          mrrContribution: sub
            ? this.normalizeMrr(
                sub.plan,
                sub.billingCycle,
                sub.status,
                sub.totalAmount,
              )
            : 0,
          complianceState: sub?.complianceState ?? 'COMPLIANT',
          selectedPlatforms: sub?.selectedPlatforms ?? [],
          currentPeriodEnd: sub?.currentPeriodEnd ?? null,
          cancelledAt: sub?.cancelledAt ?? null,
          cancelReason: formatGatewayErrorSummary(sub?.cancelReason) ?? null,
          failureCount: sub?.failureCount ?? 0,
          lastFailureReason:
            formatGatewayErrorSummary(sub?.lastFailureReason) ?? null,
          graceUntil: sub?.graceUntil ?? null,
          paymentsCount: sub?._count?.payments ?? 0,
        };
      })
      .filter((c) => {
        if (filters.plan && filters.plan !== 'ALL' && c.plan !== filters.plan) {
          return false;
        }
        if (
          filters.status &&
          filters.status !== 'ALL' &&
          c.status !== filters.status
        ) {
          return false;
        }
        if (query) {
          const hit =
            c.name.toLowerCase().includes(query) ||
            c.slug.toLowerCase().includes(query) ||
            (c.ownerEmail?.toLowerCase().includes(query) ?? false);
          if (!hit) return false;
        }
        return true;
      });

    const skip = (safePage - 1) * safeLimit;
    const paginatedCustomers = filteredCustomers.slice(skip, skip + safeLimit);

    const churnList = filteredCustomers.filter(
      (c) =>
        ['CANCELLED', 'EXPIRED', 'PAST_DUE'].includes(c.status) ||
        c.failureCount > 0 ||
        c.complianceState !== 'COMPLIANT',
    );

    const lifecycleDayMap = new Map<
      string,
      {
        activations: number;
        renewals: number;
        cancellations: number;
        expirations: number;
      }
    >();
    for (const evt of recentLifecycleEvents) {
      const k = evt.createdAt.toISOString().slice(0, 10);
      const entry = lifecycleDayMap.get(k) ?? {
        activations: 0,
        renewals: 0,
        cancellations: 0,
        expirations: 0,
      };
      if (evt.action === 'billing.subscription_activated')
        entry.activations += 1;
      if (evt.action === 'billing.renewal_success') entry.renewals += 1;
      if (evt.action === 'billing.subscription_cancelled')
        entry.cancellations += 1;
      if (evt.action === 'billing.subscription_expired') entry.expirations += 1;
      lifecycleDayMap.set(k, entry);
    }

    return {
      summary: {
        currency: 'INR',
        totalOrgs,
        freeOrgs,
        proOrgs,
        businessOrgs,
        activePaidOrgs,
        pendingOrgs,
        pastDueOrgs,
        cancelledOrgs,
        expiredOrgs,
        complianceIssuesCount,
        activeMrr,
        activeArr: activeMrr * 12,
        collectedTotal,
        collectedLast30d,
        refundedTotal,
        failedPayments30d,
        everPaidOrgsCount: everPaidOrgIds.size,
        conversionRate:
          totalOrgs > 0
            ? Math.round((everPaidOrgIds.size / totalOrgs) * 1000) / 10
            : 0,
        avgRevenuePerPayingOrg:
          everPaidOrgIds.size > 0
            ? Math.round(collectedTotal / everPaidOrgIds.size)
            : null,
      },
      revenueSeries: dayBuckets.map((date) => ({
        date,
        revenue: revByDay.get(date) ?? 0,
        ...(lifecycleDayMap.get(date) ?? {
          activations: 0,
          renewals: 0,
          cancellations: 0,
          expirations: 0,
        }),
      })),
      customers: {
        data: paginatedCustomers,
        total: filteredCustomers.length,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.max(
          1,
          Math.ceil(filteredCustomers.length / safeLimit),
        ),
      },
      payments: {
        data: allPayments.map((p) => ({
          ...p,
          failureReason: formatGatewayErrorSummary(p.failureReason),
        })),
        total: paymentTotalCount,
      },
      churnList,
      recentLifecycleEvents,
    };
  }

  // ─── Product Analytics ─────────────────────────────────────────────────────

  async getProductAnalytics(days: number = 30) {
    const safeDays = Math.min(365, Math.max(1, days));
    const now = new Date();
    const from = new Date(now.getTime() - safeDays * DAY_MS);
    const day7ago = new Date(now.getTime() - 7 * DAY_MS);
    const day30ago = new Date(now.getTime() - 30 * DAY_MS);
    const day90ago = new Date(now.getTime() - 90 * DAY_MS);

    const [
      orgs,
      firstVaultPerOrg,
      firstSessionPerOrg,
      totalAuditEvents,
      activeUsersLast7d,
      activeUsersLast30d,
      credentialEvents,
      approvalEvents,
      sessionEvents,
      newOrgsInPeriod,
      newUsersInPeriod,
      usersForRetention,
      userLatestAuditRows,
      subs,
      paidPayments,
    ] = await Promise.all([
      this.prisma.organization.findMany({
        where: { deletedAt: null },
        select: { id: true, createdAt: true },
      }),
      this.prisma.vault.groupBy({
        by: ['organizationId'],
        where: { deletedAt: null, organization: { deletedAt: null } },
        _min: { createdAt: true },
      }),
      this.prisma.delegatedSession.groupBy({
        by: ['organizationId'],
        where: { organization: { deletedAt: null } },
        _min: { createdAt: true },
      }),
      this.prisma.auditEvent.count({ where: { createdAt: { gte: from } } }),
      this.prisma.auditEvent
        .groupBy({
          by: ['actorId'],
          where: { createdAt: { gte: day7ago }, actorId: { not: null } },
        })
        .then((r) => r.length),
      this.prisma.auditEvent
        .groupBy({
          by: ['actorId'],
          where: { createdAt: { gte: day30ago }, actorId: { not: null } },
        })
        .then((r) => r.length),
      this.prisma.auditEvent.count({
        where: {
          createdAt: { gte: from },
          action: {
            in: [
              'secret.created',
              'secret.updated',
              'secret.deleted',
              'secret.revealed',
            ],
          },
        },
      }),
      this.prisma.auditEvent.count({
        where: {
          createdAt: { gte: from },
          action: {
            in: [
              'approval.requested',
              'approval.approved',
              'approval.rejected',
            ],
          },
        },
      }),
      this.prisma.auditEvent.count({
        where: {
          createdAt: { gte: from },
          action: {
            in: ['session.created', 'session.revoked', 'session.expired'],
          },
        },
      }),
      this.prisma.organization.count({
        where: { deletedAt: null, createdAt: { gte: from } },
      }),
      this.prisma.user.count({
        where: { deletedAt: null, createdAt: { gte: from } },
      }),
      this.prisma.user.findMany({
        where: { deletedAt: null, createdAt: { lte: day7ago } },
        select: { id: true, createdAt: true },
      }),
      this.prisma.auditEvent.groupBy({
        by: ['actorId'],
        where: { actorId: { not: null } },
        _max: { createdAt: true },
      }),
      this.prisma.subscription.findMany({
        where: { organization: { deletedAt: null } },
        select: {
          organizationId: true,
          organization: { select: { name: true } },
          plan: true,
          status: true,
          cancelReason: true,
          lastFailureReason: true,
          cancelledAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.payment.findMany({
        where: {
          status: { in: ['SUCCESS', 'REFUNDED'] },
          type: { in: ['MANDATE_REGISTRATION', 'RECURRING_EXECUTION'] },
        },
        select: {
          amount: true,
          refundedAmount: true,
          subscription: { select: { organizationId: true } },
        },
      }),
    ]);

    const orgCreatedMap = new Map(orgs.map((o) => [o.id, o.createdAt]));
    const vaultDeltasMs: number[] = [];
    for (const v of firstVaultPerOrg) {
      const orgCreated = orgCreatedMap.get(v.organizationId);
      if (orgCreated && v._min.createdAt) {
        vaultDeltasMs.push(v._min.createdAt.getTime() - orgCreated.getTime());
      }
    }
    const sessionDeltasMs: number[] = [];
    for (const s of firstSessionPerOrg) {
      const orgCreated = orgCreatedMap.get(s.organizationId);
      if (orgCreated && s._min.createdAt) {
        sessionDeltasMs.push(s._min.createdAt.getTime() - orgCreated.getTime());
      }
    }

    // Cohort retention strictly measured via persisted AuditEvent timestamps >= N days after user registration
    const latestAuditByUser = new Map<string, Date>();
    for (const row of userLatestAuditRows) {
      if (row.actorId && row._max.createdAt) {
        latestAuditByUser.set(row.actorId, row._max.createdAt);
      }
    }

    const calcRetentionCohort = (cutoffDate: Date, horizonMs: number) => {
      let eligible = 0;
      let retained = 0;
      for (const u of usersForRetention) {
        if (u.createdAt > cutoffDate) continue;
        eligible += 1;
        const lastAudit = latestAuditByUser.get(u.id);
        if (
          lastAudit &&
          lastAudit.getTime() - u.createdAt.getTime() >= horizonMs
        ) {
          retained += 1;
        }
      }
      return {
        eligibleUsers: eligible,
        retainedUsers: retained,
        rate:
          eligible > 0 ? Math.round((retained / eligible) * 1000) / 10 : null,
      };
    };

    const totalOrgs = orgs.length;
    const orgsWithSession = firstSessionPerOrg.filter((s) =>
      orgCreatedMap.has(s.organizationId),
    ).length;
    const orgsWithVault = firstVaultPerOrg.filter((v) =>
      orgCreatedMap.has(v.organizationId),
    ).length;

    const everPaidOrgIds = new Set<string>();
    for (const p of paidPayments) {
      if (
        p.amount - (p.refundedAmount ?? 0) > 0 &&
        p.subscription?.organizationId &&
        orgCreatedMap.has(p.subscription.organizationId)
      ) {
        everPaidOrgIds.add(p.subscription.organizationId);
      }
    }

    let activeProOrgs = 0;
    let activeBusinessOrgs = 0;
    let cancelledOrgs = 0;
    let expiredOrgs = 0;
    let pastDueOrgs = 0;
    const reasons: {
      orgId: string;
      orgName: string;
      status: string;
      reason: string;
      at: Date;
    }[] = [];

    for (const s of subs) {
      const isPaid = ['ACTIVE', 'CANCELLED', 'PAST_DUE'].includes(s.status);
      if (isPaid && s.plan === 'PRO') activeProOrgs += 1;
      if (isPaid && s.plan === 'BUSINESS') activeBusinessOrgs += 1;
      if (s.status === 'CANCELLED') cancelledOrgs += 1;
      if (s.status === 'EXPIRED') expiredOrgs += 1;
      if (s.status === 'PAST_DUE') pastDueOrgs += 1;
      if (s.cancelReason || s.lastFailureReason) {
        reasons.push({
          orgId: s.organizationId,
          orgName: s.organization?.name || 'Organization',
          status: s.status,
          reason:
            formatGatewayErrorSummary(s.cancelReason || s.lastFailureReason) ||
            'No reason recorded',
          at: s.cancelledAt || s.updatedAt,
        });
      }
    }

    const activePaidOrgs = activeProOrgs + activeBusinessOrgs;
    const freeOrgs = Math.max(0, totalOrgs - activePaidOrgs);
    const paidBase = activePaidOrgs + expiredOrgs;

    return {
      acquisition: {
        newOrgs: newOrgsInPeriod,
        newUsers: newUsersInPeriod,
      },
      activation: {
        totalOrgs,
        orgsWithSession,
        orgsWithVault,
        activationRate:
          totalOrgs > 0 ? Math.round((orgsWithSession / totalOrgs) * 100) : 0,
        medianHoursToFirstVault: this.computeMedianHours(vaultDeltasMs),
        medianHoursToFirstSession: this.computeMedianHours(sessionDeltasMs),
      },
      engagement: {
        activeUsersLast7d,
        activeUsersLast30d,
        auditEventsInPeriod: totalAuditEvents,
        credentialEvents,
        approvalEvents,
        sessionEvents,
        note: 'Derived strictly from recorded portal and API audit activity.',
      },
      retention: {
        d7: calcRetentionCohort(day7ago, 7 * DAY_MS),
        d30: calcRetentionCohort(day30ago, 30 * DAY_MS),
        d90: calcRetentionCohort(day90ago, 90 * DAY_MS),
        note: 'Measured from recorded portal activity >= N days after registration (excludes extension autofills).',
      },
      conversion: {
        totalOrgs,
        freeOrgs,
        activePaidOrgs,
        everPaidOrgs: everPaidOrgIds.size,
        proOrgs: activeProOrgs,
        businessOrgs: activeBusinessOrgs,
        conversionRate:
          totalOrgs > 0
            ? Math.round((everPaidOrgIds.size / totalOrgs) * 1000) / 10
            : 0,
      },
      churn: {
        cancelledOrgs,
        expiredOrgs,
        pastDueOrgs,
        churnedOrgsTotal: cancelledOrgs + expiredOrgs,
        paidChurnRate:
          paidBase > 0
            ? Math.round(((cancelledOrgs + expiredOrgs) / paidBase) * 1000) / 10
            : null,
        recentReasons: reasons
          .sort((a, b) => b.at.getTime() - a.at.getTime())
          .slice(0, 10),
      },
    };
  }

  // ─── Notifications ─────────────────────────────────────────────────────────

  async getNotifications() {
    const now = new Date();
    const last24h = new Date(now.getTime() - DAY_MS);
    const last7d = new Date(now.getTime() - 7 * DAY_MS);

    const [
      newOrgsToday,
      newUsersToday,
      failedConnections,
      revokeFailedSessions,
      failedPayments,
      pastDueSubs,
      cleanupRequiredSubs,
      stalePendingApprovals,
      recentPaidActivations,
      recentCancellations,
      recentMandateRevocations,
      recentSuperAdminActions,
    ] = await Promise.all([
      this.prisma.organization.count({
        where: { deletedAt: null, createdAt: { gte: last24h } },
      }),
      this.prisma.user.count({
        where: { deletedAt: null, createdAt: { gte: last24h } },
      }),
      this.prisma.integrationConnection.findMany({
        where: { deletedAt: null, status: 'ERROR' },
        select: {
          provider: true,
          lastError: true,
          lastCheckedAt: true,
          organization: { select: { name: true } },
        },
        take: 10,
      }),
      this.prisma.delegatedSession.findMany({
        where: { status: 'REVOKE_FAILED' },
        select: {
          id: true,
          integrationProvider: true,
          updatedAt: true,
          organization: { select: { name: true } },
        },
        take: 10,
      }),
      this.prisma.payment.findMany({
        where: { status: 'FAILED', createdAt: { gte: last7d } },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          amount: true,
          failureReason: true,
          hdfcOrderId: true,
          createdAt: true,
          subscription: {
            select: { organization: { select: { name: true } } },
          },
        },
      }),
      this.prisma.subscription.findMany({
        where: { status: 'PAST_DUE', organization: { deletedAt: null } },
        select: {
          plan: true,
          lastFailureReason: true,
          graceUntil: true,
          updatedAt: true,
          organization: { select: { name: true } },
        },
        take: 10,
      }),
      this.prisma.subscription.findMany({
        where: {
          complianceState: 'TEAM_CLEANUP_REQUIRED',
          organization: { deletedAt: null },
        },
        select: {
          updatedAt: true,
          organization: { select: { name: true } },
        },
        take: 10,
      }),
      this.prisma.approvalRequest.findMany({
        where: { status: 'PENDING', createdAt: { lte: last24h } },
        select: {
          id: true,
          createdAt: true,
          organization: { select: { name: true } },
        },
        take: 10,
      }),
      this.prisma.auditEvent.findMany({
        where: {
          action: 'billing.subscription_activated',
          createdAt: { gte: last7d },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          createdAt: true,
          metadata: true,
          organization: { select: { name: true } },
        },
      }),
      this.prisma.subscription.findMany({
        where: {
          cancelledAt: { gte: last7d },
          organization: { deletedAt: null },
        },
        orderBy: { cancelledAt: 'desc' },
        take: 10,
        select: {
          plan: true,
          cancelReason: true,
          cancelledAt: true,
          organization: { select: { name: true } },
        },
      }),
      this.prisma.auditEvent.findMany({
        where: {
          action: 'billing.mandate_revoked',
          createdAt: { gte: last7d },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: {
          createdAt: true,
          organization: { select: { name: true } },
        },
      }),
      this.prisma.platformAuditEvent.findMany({
        where: { createdAt: { gte: last7d } },
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: { actor: { select: { email: true } } },
      }),
    ]);

    const alerts: {
      level: 'critical' | 'warning' | 'info';
      category: string;
      title: string;
      message: string;
      time: Date | null;
    }[] = [];

    for (const fc of failedConnections) {
      alerts.push({
        level: 'critical',
        category: 'Integration',
        title: `Integration Failure — ${fc.provider}`,
        message: `${fc.organization.name}: ${formatGatewayErrorSummary(fc.lastError) || 'Connection error'}`,
        time: fc.lastCheckedAt,
      });
    }

    for (const s of revokeFailedSessions) {
      alerts.push({
        level: 'critical',
        category: 'Session',
        title: `Session Revocation Failed (${s.integrationProvider || 'Vault'})`,
        message: `${s.organization.name}: External access revocation failed and requires scheduler retry or manual verification.`,
        time: s.updatedAt,
      });
    }

    for (const fp of failedPayments) {
      alerts.push({
        level: 'critical',
        category: 'Billing',
        title: `Failed Payment — ₹${fp.amount}`,
        message: `${fp.subscription?.organization?.name || 'Organization'} (Ref ${fp.hdfcOrderId}): ${formatGatewayErrorSummary(fp.failureReason) || 'Payment failed'}`,
        time: fp.createdAt,
      });
    }

    for (const pd of pastDueSubs) {
      alerts.push({
        level: 'warning',
        category: 'Billing',
        title: `Past-Due Subscription (${pd.plan})`,
        message: `${pd.organization.name}: ${formatGatewayErrorSummary(pd.lastFailureReason) || 'Renewal payment failed'}${pd.graceUntil ? ` (grace until ${pd.graceUntil.toLocaleDateString()})` : ''}`,
        time: pd.updatedAt,
      });
    }

    for (const mr of recentMandateRevocations) {
      alerts.push({
        level: 'warning',
        category: 'Billing',
        title: 'Mandate Revoked by Bank',
        message: `${mr.organization.name}: Auto-debit mandate was revoked.`,
        time: mr.createdAt,
      });
    }

    for (const tc of cleanupRequiredSubs) {
      alerts.push({
        level: 'warning',
        category: 'Compliance',
        title: 'Downgrade Cleanup Required',
        message: `${tc.organization.name}: Exceeds Free-plan member limit after downgrade.`,
        time: tc.updatedAt,
      });
    }

    if (stalePendingApprovals.length > 0) {
      alerts.push({
        level: 'warning',
        category: 'Approvals',
        title: `${stalePendingApprovals.length} Stale Approval Request${stalePendingApprovals.length > 1 ? 's' : ''} (>24h)`,
        message: `Pending delegated-access requests across: ${Array.from(new Set(stalePendingApprovals.map((a) => a.organization.name))).join(', ')}`,
        time: stalePendingApprovals[0]!.createdAt,
      });
    }

    for (const act of recentPaidActivations) {
      const meta = (act.metadata ?? {}) as Record<string, any>;
      alerts.push({
        level: 'info',
        category: 'Billing',
        title: `New Paid Subscription (${meta.plan || 'PAID'})`,
        message: `${act.organization.name} activated ${meta.plan || 'paid'} (${meta.billingCycle || 'recurring'})${meta.amount ? ` — ₹${meta.amount}` : ''}.`,
        time: act.createdAt,
      });
    }

    for (const c of recentCancellations) {
      alerts.push({
        level: 'info',
        category: 'Billing',
        title: `Subscription Cancelled (${c.plan})`,
        message: `${c.organization.name}${c.cancelReason ? `: ${c.cancelReason}` : ''}`,
        time: c.cancelledAt,
      });
    }

    if (newOrgsToday > 0) {
      alerts.push({
        level: 'info',
        category: 'Growth',
        title: `${newOrgsToday} New Organisation${newOrgsToday > 1 ? 's' : ''} Today`,
        message: 'Registered in the last 24 hours.',
        time: now,
      });
    }

    if (newUsersToday > 0) {
      alerts.push({
        level: 'info',
        category: 'Growth',
        title: `${newUsersToday} New User${newUsersToday > 1 ? 's' : ''} Today`,
        message: 'Registered in the last 24 hours.',
        time: now,
      });
    }

    return {
      alerts,
      recentAdminActions: recentSuperAdminActions,
    };
  }

  // ─── Platform Settings (Read-Only Runtime Inspection) ──────────────────────

  async getRuntimeSettings() {
    const corsOrigins = (this.getConfigString('CORS_ORIGIN') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const smtpHost = this.getConfigString('SMTP_HOST') || '';
    const billingProvider =
      (this.getConfigString('BILLING_PROVIDER') || 'hdfc')
        .trim()
        .toLowerCase() === 'razorpay'
        ? 'razorpay'
        : 'hdfc';
    const rzpKeyId = this.getConfigString('RAZORPAY_KEY_ID') || '';
    const rzpSecret = this.getConfigString('RAZORPAY_KEY_SECRET') || '';
    const isRazorpayConfigured = Boolean(rzpKeyId && rzpSecret);
    const razorpayMode =
      (this.getConfigString('RAZORPAY_BILLING_MODE') || 'subscriptions')
        .trim()
        .toLowerCase() === 'orders'
        ? 'orders'
        : 'subscriptions';

    // [HDFC CODE PRESERVED FOR FUTURE USE]
    const hdfcBaseUrl = this.getConfigString('HDFC_BASE_URL') || '';
    const isHdfcConfigured = Boolean(
      hdfcBaseUrl &&
      this.getConfigString('HDFC_MERCHANT_ID') &&
      this.getConfigString('HDFC_API_KEY'),
    );

    return {
      environment: this.getConfigString('NODE_ENV') || 'development',
      auth: {
        jwtAccessTtl: AUTH_CONFIG.accessTTL,
        jwtRefreshTtl: AUTH_CONFIG.refreshTTL,
        algorithm: AUTH_CONFIG.algorithm,
        issuer: AUTH_CONFIG.issuer,
        invitationTtl: ORG_CONFIG.INVITATION_TTL,
        maxOrgsPerUser: ORG_CONFIG.MAX_ORGS_PER_USER,
      },
      rateLimiting: {
        limit: parseInt(this.getConfigString('RATE_LIMIT_LIMIT') || '100', 10),
        ttlSeconds: parseInt(
          this.getConfigString('RATE_LIMIT_TTL') || '60',
          10,
        ),
        backingStore: this.getConfigString('REDIS_URL')
          ? 'Redis (Shared)'
          : 'In-Memory',
      },
      security: {
        encryptionAlgorithm: 'AES-256-GCM (MEK + DEK Envelope)',
        corsOriginsCount: corsOrigins.length > 0 ? corsOrigins.length : 1,
        corsConfigured: corsOrigins.length > 0,
        platformAuditEnabled: true,
      },
      services: {
        emailTransport:
          smtpHost === 'smtp.resend.com'
            ? 'Resend HTTPS API'
            : smtpHost
              ? 'Custom SMTP'
              : 'Development Ethereal / Unconfigured',
        billingProvider,
        razorpayConfigured: isRazorpayConfigured,
        razorpayEnvironment: rzpKeyId.startsWith('rzp_live_')
          ? 'Production'
          : isRazorpayConfigured
            ? 'Test Mode'
            : 'Not Configured',
        razorpayMode,
        hdfcConfigured: isHdfcConfigured,
        hdfcEnvironment: hdfcBaseUrl.includes('sandbox')
          ? 'Sandbox'
          : isHdfcConfigured
            ? 'Production'
            : 'Not Configured',
        supportedPlatformsCount: WITHUS_VAULT_PLATFORMS.length,
        memoryHeapThresholdMb: HEAP_THRESHOLD_MB,
      },
    };
  }

  // ─── Users ─────────────────────────────────────────────────────────────────

  async getAllUsers(
    page: number = 1,
    limit: number = 25,
    filters: {
      search?: string;
      status?: string;
      role?: string;
      from?: Date;
      to?: Date;
    } = {},
  ) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (safePage - 1) * safeLimit;
    const where: any = { deletedAt: null };

    if (filters.search) {
      where.OR = [
        { email: { contains: filters.search, mode: 'insensitive' } },
        { fullName: { contains: filters.search, mode: 'insensitive' } },
      ];
    }
    if (filters.status === 'ACTIVE') where.isActive = true;
    if (filters.status === 'INACTIVE') where.isActive = false;

    if (filters.role === 'NONE') {
      where.organizationMemberships = { none: { removedAt: null } };
    } else if (
      filters.role &&
      ['OWNER', 'ADMIN', 'MEMBER'].includes(filters.role)
    ) {
      where.organizationMemberships = {
        some: { removedAt: null, role: filters.role },
      };
    }

    if (filters.from || filters.to) {
      where.createdAt = {};
      if (filters.from) where.createdAt.gte = filters.from;
      if (filters.to) where.createdAt.lte = filters.to;
    }

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          email: true,
          fullName: true,
          isActive: true,
          isSuperAdmin: true,
          lastLoginAt: true,
          createdAt: true,
          emailVerifiedAt: true,
          organizationMemberships: {
            where: { removedAt: null },
            select: {
              role: true,
              organization: { select: { id: true, name: true, slug: true } },
            },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      data: users,
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    };
  }

  async getUserDetail(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: {
        id: true,
        email: true,
        fullName: true,
        isActive: true,
        isSuperAdmin: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        emailVerifiedAt: true,
        organizationMemberships: {
          where: { removedAt: null },
          select: {
            role: true,
            joinedAt: true,
            lastActiveAt: true,
            organization: {
              select: { id: true, name: true, slug: true, isActive: true },
            },
          },
        },
        _count: {
          select: {
            grantedSessions: true,
            receivedSessions: true,
            approvalRequests: true,
          },
        },
      },
    });

    if (!user) return null;

    const [activeTokens, recentAudit, activePresences] = await Promise.all([
      this.prisma.refreshToken.findMany({
        where: {
          userId: user.id,
          isRevoked: false,
          expiresAt: { gt: new Date() },
        },
        select: {
          id: true,
          deviceInfo: true,
          lastUsedAt: true,
          createdAt: true,
        },
      }),
      this.prisma.auditEvent.findMany({
        where: { actorId: user.id },
        orderBy: { createdAt: 'desc' },
        take: 15,
        select: {
          id: true,
          action: true,
          resourceType: true,
          createdAt: true,
          organization: { select: { id: true, name: true } },
        },
      }),
      this.prisma.userPresence.findMany({
        where: {
          userId: user.id,
          lastSeenAt: {
            gte: new Date(Date.now() - PRESENCE_ACTIVE_WINDOW_MS),
          },
        },
        select: { platform: true, lastSeenAt: true },
      }),
    ]);

    return {
      ...user,
      activeSessionsCount: activeTokens.length,
      activeClients: activeTokens.map((t) => ({
        id: t.id,
        client: (t.deviceInfo as any)?.client ?? 'web',
        lastUsedAt: t.lastUsedAt ?? t.createdAt,
      })),
      activeExtensionPresence: activePresences,
      recentAudit,
    };
  }

  async setUserActiveStatus(
    actorId: string,
    targetUserId: string,
    isActive: boolean,
    ipAddress?: string,
    userAgent?: string,
  ) {
    if (actorId === targetUserId && !isActive) {
      throw new ForbiddenException('You cannot deactivate your own account.');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: targetUserId, deletedAt: null },
      select: { id: true, email: true, isSuperAdmin: true, isActive: true },
    });

    if (!user) {
      throw new NotFoundException('User not found.');
    }

    if (!isActive && user.isSuperAdmin) {
      const activeAdmins = await this.prisma.user.count({
        where: { isSuperAdmin: true, isActive: true, deletedAt: null },
      });
      if (activeAdmins <= 1) {
        throw new ConflictException(
          'Cannot deactivate the last active Super Admin.',
        );
      }
    }

    const ops: any[] = [
      this.prisma.user.update({
        where: { id: user.id },
        data: { isActive },
      }),
    ];

    if (!isActive) {
      ops.push(
        this.prisma.refreshToken.updateMany({
          where: { userId: user.id, isRevoked: false },
          data: { isRevoked: true, revokedAt: new Date() },
        }),
      );
    }

    await this.prisma.$transaction(ops);

    await this.logPlatformAction(
      actorId,
      isActive ? 'superadmin.user_activated' : 'superadmin.user_deactivated',
      'USER',
      user.id,
      { email: user.email, previousActive: user.isActive, isActive },
      ipAddress,
      userAgent,
    );

    return { id: user.id, email: user.email, isActive };
  }

  // ─── Organizations ─────────────────────────────────────────────────────────

  async getAllOrganizations(
    page: number = 1,
    limit: number = 25,
    filters: {
      search?: string;
      status?: string;
      plan?: string;
      from?: Date;
      to?: Date;
    } = {},
  ) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));

    const finalWhere: any = { deletedAt: null };
    const andClauses: any[] = [];
    if (filters.search) {
      andClauses.push({
        OR: [
          { name: { contains: filters.search, mode: 'insensitive' } },
          { slug: { contains: filters.search, mode: 'insensitive' } },
          {
            members: {
              some: {
                role: 'OWNER',
                removedAt: null,
                user: {
                  email: { contains: filters.search, mode: 'insensitive' },
                },
              },
            },
          },
        ],
      });
    }
    if (filters.status === 'ACTIVE') andClauses.push({ isActive: true });
    if (filters.status === 'INACTIVE') andClauses.push({ isActive: false });
    if (filters.status === 'NEW') {
      andClauses.push({
        createdAt: { gte: new Date(Date.now() - 30 * DAY_MS) },
      });
    }
    if (filters.status === 'HIGH_USAGE') {
      andClauses.push({ delegatedSessions: { some: {} } });
    }
    if (filters.status === 'LOW_USAGE') {
      andClauses.push({ delegatedSessions: { none: {} } });
    }
    if (filters.plan && ['FREE', 'PRO', 'BUSINESS'].includes(filters.plan)) {
      if (filters.plan === 'FREE') {
        andClauses.push({
          OR: [
            { subscription: { is: null } },
            {
              subscription: {
                is: {
                  OR: [
                    { plan: 'FREE' },
                    { status: { in: ['FREE', 'EXPIRED', 'PENDING'] } },
                  ],
                },
              },
            },
          ],
        });
      } else {
        andClauses.push({
          subscription: {
            is: {
              plan: filters.plan,
              status: { in: ['ACTIVE', 'CANCELLED', 'PAST_DUE'] },
            },
          },
        });
      }
    }
    if (filters.from || filters.to) {
      const createdAt: any = {};
      if (filters.from) createdAt.gte = filters.from;
      if (filters.to) createdAt.lte = filters.to;
      andClauses.push({ createdAt });
    }
    if (andClauses.length > 0) {
      finalWhere.AND = andClauses;
    }

    const skip = (safePage - 1) * safeLimit;
    const allMatchingOrgs = await this.prisma.organization.findMany({
      where: finalWhere,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        slug: true,
        isActive: true,
        createdAt: true,
        subscription: {
          select: {
            plan: true,
            billingCycle: true,
            status: true,
            totalAmount: true,
            complianceState: true,
          },
        },
        _count: {
          select: {
            members: { where: { removedAt: null } },
            vaults: { where: { deletedAt: null } },
            delegatedSessions: true,
            integrationConnections: { where: { deletedAt: null } },
          },
        },
        members: {
          where: { role: 'OWNER', removedAt: null },
          take: 1,
          select: {
            user: { select: { id: true, email: true, fullName: true } },
          },
        },
      },
    });

    // Apply >= 5 sessions exact check if HIGH_USAGE was selected
    const filtered =
      filters.status === 'HIGH_USAGE'
        ? allMatchingOrgs.filter((o) => o._count.delegatedSessions >= 5)
        : allMatchingOrgs;

    const total = filtered.length;
    const orgs = filtered.slice(skip, skip + safeLimit);
    const orgIds = orgs.map((o) => o.id);
    const latestAuditPerOrg =
      orgIds.length > 0
        ? await this.prisma.auditEvent.findMany({
            where: { organizationId: { in: orgIds } },
            orderBy: { createdAt: 'desc' },
            distinct: ['organizationId'],
            select: { organizationId: true, createdAt: true },
          })
        : [];
    const lastActiveMap = new Map(
      latestAuditPerOrg.map((a) => [a.organizationId, a.createdAt]),
    );

    return {
      data: orgs.map((org) => ({
        ...org,
        owner: org.members[0]?.user ?? null,
        members: undefined,
        lastActiveAt: lastActiveMap.get(org.id) ?? null,
      })),
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    };
  }

  async getOrganizationDetail(orgId: string) {
    const org = await this.prisma.organization.findFirst({
      where: { id: orgId, deletedAt: null },
      select: {
        id: true,
        name: true,
        slug: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        subscription: {
          select: {
            id: true,
            gatewayProvider: true,
            plan: true,
            billingCycle: true,
            status: true,
            currency: true,
            razorpaySubscriptionId: true,
            razorpayPaymentMethod: true,
            baseAmount: true,
            extraUsers: true,
            extraUserRate: true,
            totalAmount: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
            cancelledAt: true,
            cancelReason: true,
            failureCount: true,
            lastFailureReason: true,
            graceUntil: true,
            complianceState: true,
            selectedPlatforms: true,
            selectionLockedUntil: true,
            payments: {
              orderBy: { createdAt: 'desc' },
              take: 15,
              select: {
                id: true,
                type: true,
                status: true,
                gatewayProvider: true,
                hdfcOrderId: true,
                hdfcTxnId: true,
                razorpayPaymentId: true,
                razorpayOrderId: true,
                amount: true,
                currency: true,
                seatsAtCharge: true,
                failureReason: true,
                refundedAmount: true,
                processedAt: true,
                createdAt: true,
              },
            },
          },
        },
        members: {
          where: { removedAt: null },
          select: {
            role: true,
            joinedAt: true,
            lastActiveAt: true,
            user: {
              select: {
                id: true,
                email: true,
                fullName: true,
                isActive: true,
                lastLoginAt: true,
              },
            },
          },
        },
        vaults: {
          where: { deletedAt: null },
          select: {
            id: true,
            name: true,
            platformId: true,
            createdBy: true,
            createdAt: true,
            _count: { select: { secrets: { where: { deletedAt: null } } } },
          },
        },
        integrationConnections: {
          where: { deletedAt: null },
          select: {
            provider: true,
            status: true,
            createdAt: true,
            lastCheckedAt: true,
            lastError: true,
          },
        },
        _count: {
          select: {
            members: { where: { removedAt: null } },
            vaults: { where: { deletedAt: null } },
            delegatedSessions: true,
            approvalRequests: true,
            apiKeys: { where: { status: 'ACTIVE' } },
            webhookSubscriptions: { where: { active: true } },
          },
        },
      },
    });

    if (!org) return null;

    const adminIds = new Set(
      org.members
        .filter((m) => m.role === 'OWNER' || m.role === 'ADMIN')
        .map((m) => m.user.id),
    );
    const memberEmailMap = new Map(
      org.members.map((m) => [m.user.id, m.user.email]),
    );

    const [
      activeSessionCount,
      pendingApprovalCount,
      recentApprovals,
      secretCount,
      recentAudit,
      lastAudit,
      activePresenceCount,
    ] = await Promise.all([
      this.prisma.delegatedSession.count({
        where: { organizationId: orgId, status: 'ACTIVE' },
      }),
      this.prisma.approvalRequest.count({
        where: { organizationId: orgId, status: 'PENDING' },
      }),
      this.prisma.approvalRequest.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: 'desc' },
        take: 15,
        select: {
          id: true,
          type: true,
          status: true,
          reason: true,
          createdAt: true,
          resolvedAt: true,
          requester: { select: { email: true, fullName: true } },
        },
      }),
      this.prisma.secret.count({
        where: {
          vault: { organizationId: orgId, deletedAt: null },
          deletedAt: null,
        },
      }),
      this.prisma.auditEvent.findMany({
        where: { organizationId: orgId },
        take: 15,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          action: true,
          resourceType: true,
          createdAt: true,
          actor: { select: { email: true, fullName: true } },
        },
      }),
      this.prisma.auditEvent.findFirst({
        where: { organizationId: orgId },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
      this.prisma.userPresence.count({
        where: {
          organizationId: orgId,
          lastSeenAt: {
            gte: new Date(Date.now() - PRESENCE_ACTIVE_WINDOW_MS),
          },
        },
      }),
    ]);

    return {
      ...org,
      subscription: org.subscription
        ? {
            ...org.subscription,
            cancelReason: formatGatewayErrorSummary(
              org.subscription.cancelReason,
            ),
            lastFailureReason: formatGatewayErrorSummary(
              org.subscription.lastFailureReason,
            ),
            payments: org.subscription.payments.map((p) => ({
              ...p,
              failureReason: formatGatewayErrorSummary(p.failureReason),
            })),
          }
        : null,
      integrationConnections: org.integrationConnections.map((ic) => ({
        ...ic,
        lastError: formatGatewayErrorSummary(ic.lastError),
      })),
      vaults: org.vaults.map((v) => ({
        ...v,
        isolation:
          v.createdBy && !adminIds.has(v.createdBy)
            ? 'MEMBER_ISOLATED'
            : 'ORG_SHARED',
        creatorEmail: v.createdBy
          ? (memberEmailMap.get(v.createdBy) ?? null)
          : null,
      })),
      activeSessionCount,
      pendingApprovalCount,
      recentApprovals,
      secretCount,
      activePresenceCount,
      recentAudit,
      lastActiveAt: lastAudit?.createdAt ?? null,
    };
  }

  // ─── Sessions ──────────────────────────────────────────────────────────────

  async getAllSessions(
    page: number = 1,
    limit: number = 25,
    filters: {
      status?: string;
      permission?: string;
      search?: string;
      from?: Date;
      to?: Date;
    } = {},
  ) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (safePage - 1) * safeLimit;
    const where: any = {};

    if (filters.status && filters.status !== 'ALL') {
      where.status = filters.status;
    }
    if (filters.permission && filters.permission !== 'ALL') {
      where.permission = filters.permission;
    }
    if (filters.from || filters.to) {
      where.createdAt = {};
      if (filters.from) where.createdAt.gte = filters.from;
      if (filters.to) where.createdAt.lte = filters.to;
    }
    if (filters.search) {
      where.OR = [
        {
          organization: {
            name: { contains: filters.search, mode: 'insensitive' },
          },
        },
        {
          grantor: { email: { contains: filters.search, mode: 'insensitive' } },
        },
        {
          grantee: { email: { contains: filters.search, mode: 'insensitive' } },
        },
        {
          integrationProvider: {
            contains: filters.search,
            mode: 'insensitive',
          },
        },
      ];
    }

    const [sessions, total] = await Promise.all([
      this.prisma.delegatedSession.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          status: true,
          scope: true,
          resourceId: true,
          permission: true,
          capabilities: true,
          maxReveals: true,
          revealCount: true,
          integrationProvider: true,
          integrationResourceType: true,
          expiresAt: true,
          createdAt: true,
          revokedAt: true,
          organization: { select: { id: true, name: true } },
          grantor: { select: { id: true, email: true, fullName: true } },
          grantee: { select: { id: true, email: true, fullName: true } },
        },
      }),
      this.prisma.delegatedSession.count({ where }),
    ]);

    const resolvedLabels = await this.resolveSessionPlatformLabels(sessions);

    return {
      data: sessions.map((s) => {
        const meta = resolvedLabels.get(s.id);
        return {
          id: s.id,
          status: s.status,
          scope: s.scope,
          permission: s.permission,
          capabilities: s.capabilities,
          maxReveals: s.maxReveals,
          revealCount: s.revealCount,
          integrationProvider: s.integrationProvider,
          resolvedPlatform: meta?.platform ?? s.integrationProvider ?? null,
          vaultName: meta?.targetName ?? null,
          integrationResourceType: s.integrationResourceType,
          expiresAt: s.expiresAt,
          createdAt: s.createdAt,
          revokedAt: s.revokedAt,
          organization: s.organization,
          grantor: s.grantor,
          grantee: s.grantee,
        };
      }),
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    };
  }

  // ─── Global Audit Events ───────────────────────────────────────────────────

  async getGlobalAuditEvents(
    page: number = 1,
    limit: number = 25,
    filters: {
      organizationId?: string;
      action?: string;
      search?: string;
      tab?: 'org' | 'login' | 'security';
      startDate?: Date;
      endDate?: Date;
    } = {},
  ) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (safePage - 1) * safeLimit;
    const andClauses: any[] = [];

    if (filters.organizationId) {
      andClauses.push({ organizationId: filters.organizationId });
    }
    if (filters.action) {
      andClauses.push({
        action: { contains: filters.action, mode: 'insensitive' },
      });
    }
    if (filters.startDate || filters.endDate) {
      const createdAt: any = {};
      if (filters.startDate) createdAt.gte = filters.startDate;
      if (filters.endDate) createdAt.lte = filters.endDate;
      andClauses.push({ createdAt });
    }

    if (filters.tab === 'login') {
      andClauses.push({
        OR: [
          { action: { in: [...AUDIT_LOGIN_ACTIONS] } },
          { action: { startsWith: 'auth.' } },
          { action: { startsWith: 'user.login' } },
        ],
      });
    } else if (filters.tab === 'security') {
      andClauses.push({
        OR: [
          { action: { in: [...AUDIT_SECURITY_ACTIONS] } },
          { action: { contains: 'fail', mode: 'insensitive' } },
          { action: { contains: 'error', mode: 'insensitive' } },
          { action: { contains: 'denied', mode: 'insensitive' } },
          { action: { contains: 'unauthorized', mode: 'insensitive' } },
          { action: { contains: 'revoked', mode: 'insensitive' } },
        ],
      });
    }

    if (filters.search) {
      andClauses.push({
        OR: [
          { action: { contains: filters.search, mode: 'insensitive' } },
          {
            resourceType: { contains: filters.search, mode: 'insensitive' },
          },
          {
            actor: { email: { contains: filters.search, mode: 'insensitive' } },
          },
          {
            organization: {
              name: { contains: filters.search, mode: 'insensitive' },
            },
          },
        ],
      });
    }

    const where = andClauses.length > 0 ? { AND: andClauses } : {};

    const [events, total] = await Promise.all([
      this.prisma.auditEvent.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          action: true,
          resourceType: true,
          resourceId: true,
          createdAt: true,
          organization: { select: { id: true, name: true } },
          actor: { select: { id: true, email: true, fullName: true } },
        },
      }),
      this.prisma.auditEvent.count({ where }),
    ]);

    return {
      data: events,
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    };
  }

  // ─── Platform Audit Log (Super Admin actions) ──────────────────────────────

  async logPlatformAction(
    actorId: string,
    action: string,
    targetType?: string,
    targetId?: string,
    metadata?: Record<string, any>,
    ipAddress?: string,
    userAgent?: string,
  ) {
    if (!actorId) return;
    await this.prisma.platformAuditEvent.create({
      data: {
        actorId,
        action,
        targetType,
        targetId,
        metadata,
        ipAddress,
        userAgent,
      },
    });
  }

  async getPlatformAuditLog(
    page: number = 1,
    limit: number = 25,
    filters: { search?: string; startDate?: Date; endDate?: Date } = {},
  ) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (safePage - 1) * safeLimit;
    const andClauses: any[] = [];

    if (filters.startDate || filters.endDate) {
      const createdAt: any = {};
      if (filters.startDate) createdAt.gte = filters.startDate;
      if (filters.endDate) createdAt.lte = filters.endDate;
      andClauses.push({ createdAt });
    }
    if (filters.search) {
      andClauses.push({
        OR: [
          { action: { contains: filters.search, mode: 'insensitive' } },
          { targetType: { contains: filters.search, mode: 'insensitive' } },
          {
            actor: { email: { contains: filters.search, mode: 'insensitive' } },
          },
        ],
      });
    }

    const where = andClauses.length > 0 ? { AND: andClauses } : {};

    const [events, total] = await Promise.all([
      this.prisma.platformAuditEvent.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: { actor: { select: { email: true, fullName: true } } },
      }),
      this.prisma.platformAuditEvent.count({ where }),
    ]);

    return {
      data: events,
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    };
  }

  // ─── WITHUS Platform Ecosystem (Single Source of Truth) ───────────────────

  async getPlatformEcosystem() {
    const presenceCutoff = new Date(Date.now() - PRESENCE_ACTIVE_WINDOW_MS);

    const [
      connectionsByProvider,
      distinctConnectionOrgs,
      allSessions,
      vaultsByPlatform,
      freeSelectedSubscriptions,
      presenceRows,
    ] = await Promise.all([
      this.prisma.integrationConnection.groupBy({
        by: ['provider', 'status'],
        where: { deletedAt: null },
        _count: { id: true },
      }),
      this.prisma.integrationConnection.groupBy({
        by: ['provider', 'organizationId'],
        where: { deletedAt: null },
      }),
      this.prisma.delegatedSession.findMany({
        select: {
          id: true,
          scope: true,
          status: true,
          resourceId: true,
          organizationId: true,
          integrationProvider: true,
        },
      }),
      this.prisma.vault.findMany({
        where: { deletedAt: null, platformId: { not: null } },
        select: { id: true, platformId: true, organizationId: true },
      }),
      this.prisma.subscription.findMany({
        where: {
          organization: { deletedAt: null },
          selectedPlatforms: { isEmpty: false },
        },
        select: { organizationId: true, selectedPlatforms: true },
      }),
      this.prisma.userPresence.findMany({
        where: { lastSeenAt: { gte: presenceCutoff } },
        select: { platform: true, userId: true },
      }),
    ]);

    const resolvedSessionPlatforms =
      await this.resolveSessionPlatformLabels(allSessions);

    // Aggregate per canonical VaultPlatformId
    const vaultCountMap = new Map<string, number>();
    const orgSetPerPlatform = new Map<string, Set<string>>();
    const addOrg = (platformId: string, orgId: string) => {
      if (!orgSetPerPlatform.has(platformId)) {
        orgSetPerPlatform.set(platformId, new Set());
      }
      orgSetPerPlatform.get(platformId)!.add(orgId);
    };

    for (const v of vaultsByPlatform) {
      const pid = normalizeToVaultPlatformId(v.platformId);
      if (pid) {
        vaultCountMap.set(pid, (vaultCountMap.get(pid) ?? 0) + 1);
        addOrg(pid, v.organizationId);
      }
    }

    const freeSelectionMap = new Map<string, number>();
    for (const sub of freeSelectedSubscriptions) {
      for (const rawPid of sub.selectedPlatforms) {
        const pid = normalizeToVaultPlatformId(rawPid);
        if (pid) {
          freeSelectionMap.set(pid, (freeSelectionMap.get(pid) ?? 0) + 1);
          addOrg(pid, sub.organizationId);
        }
      }
    }

    for (const c of distinctConnectionOrgs) {
      const pid = normalizeToVaultPlatformId(c.provider);
      if (pid) addOrg(pid, c.organizationId);
    }

    const sessionTotalMap = new Map<string, number>();
    const sessionActiveMap = new Map<string, number>();
    for (const s of allSessions) {
      const rawPlatform = resolvedSessionPlatforms.get(s.id)?.platform;
      const pid = normalizeToVaultPlatformId(rawPlatform);
      if (!pid) continue;
      sessionTotalMap.set(pid, (sessionTotalMap.get(pid) ?? 0) + 1);
      if (s.status === 'ACTIVE') {
        sessionActiveMap.set(pid, (sessionActiveMap.get(pid) ?? 0) + 1);
      }
      addOrg(pid, s.organizationId);
    }

    const activePresenceUsersMap = new Map<string, Set<string>>();
    for (const p of presenceRows) {
      const pid = normalizeToVaultPlatformId(p.platform);
      if (!pid) continue;
      if (!activePresenceUsersMap.has(pid)) {
        activePresenceUsersMap.set(pid, new Set());
      }
      activePresenceUsersMap.get(pid)!.add(p.userId);
    }

    const platforms = WITHUS_VAULT_PLATFORMS.map((id) => {
      const meta = PLATFORM_ECOSYSTEM_META[id];
      const isNative = (
        NATIVE_INTEGRATION_PROVIDERS as readonly string[]
      ).includes(id);

      let connections: {
        total: number;
        active: number;
        failed: number;
        disconnected: number;
      } | null = null;

      if (isNative) {
        const providerRows = connectionsByProvider.filter(
          (c) => c.provider === id,
        );
        const total = providerRows.reduce((sum, c) => sum + c._count.id, 0);
        const active =
          providerRows.find((c) => c.status === 'ACTIVE')?._count.id ?? 0;
        const failed =
          providerRows.find((c) => c.status === 'ERROR')?._count.id ?? 0;
        const disconnected =
          providerRows.find((c) => c.status === 'DISCONNECTED')?._count.id ?? 0;
        connections = { total, active, failed, disconnected };
      }

      return {
        id,
        ...meta,
        vaultCount: vaultCountMap.get(id) ?? 0,
        orgAdoptionCount: orgSetPerPlatform.get(id)?.size ?? 0,
        freeSelectionCount: freeSelectionMap.get(id) ?? 0,
        totalSessionCount: sessionTotalMap.get(id) ?? 0,
        activeSessionCount: sessionActiveMap.get(id) ?? 0,
        integrationConnections: connections,
        nativeSessionCount: isNative ? (sessionTotalMap.get(id) ?? 0) : null,
        activePresenceCount: activePresenceUsersMap.get(id)?.size ?? 0,
      };
    });

    return { platforms };
  }

  // ─── Vault Analytics ───────────────────────────────────────────────────────

  async getVaultAnalytics() {
    const [
      vaultSummary,
      totalSecrets,
      secretsByType,
      secretsByStatus,
      vaultsByPlatform,
      topVaultsBySecretCount,
      topRevealedSecrets,
      sessionsByScope,
      sessionsByPermission,
      recentVaultActivity,
      activeSessions,
      totalReveals,
    ] = await Promise.all([
      this.countVaultIsolation(),
      this.prisma.secret.count({
        where: {
          deletedAt: null,
          vault: { deletedAt: null, organization: { deletedAt: null } },
        },
      }),
      this.prisma.secret.groupBy({
        by: ['type'],
        where: {
          deletedAt: null,
          vault: { deletedAt: null, organization: { deletedAt: null } },
        },
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
      }),
      this.prisma.secret.groupBy({
        by: ['status'],
        where: {
          deletedAt: null,
          vault: { deletedAt: null, organization: { deletedAt: null } },
        },
        _count: { id: true },
      }),
      this.prisma.vault.groupBy({
        by: ['platformId'],
        where: { deletedAt: null, organization: { deletedAt: null } },
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
      }),
      this.prisma.vault.findMany({
        where: { deletedAt: null, organization: { deletedAt: null } },
        take: 25,
        include: {
          organization: { select: { name: true, id: true } },
          _count: { select: { secrets: { where: { deletedAt: null } } } },
        },
        orderBy: { secrets: { _count: 'desc' } },
      }),
      this.prisma.secret.findMany({
        where: {
          deletedAt: null,
          revealCount: { gt: 0 },
          vault: { deletedAt: null, organization: { deletedAt: null } },
        },
        take: 15,
        select: {
          id: true,
          name: true,
          type: true,
          revealCount: true,
          lastRevealedAt: true,
          vault: {
            select: {
              name: true,
              platformId: true,
              organization: { select: { name: true } },
            },
          },
        },
        orderBy: { revealCount: 'desc' },
      }),
      this.prisma.delegatedSession.groupBy({
        by: ['scope'],
        _count: { id: true },
      }),
      this.prisma.delegatedSession.groupBy({
        by: ['permission'],
        _count: { id: true },
      }),
      this.prisma.auditEvent.findMany({
        where: {
          action: {
            in: [
              'secret.revealed',
              'secret.created',
              'secret.updated',
              'secret.deleted',
              'session.created',
              'session.revoked',
              'session.expired',
              'approval.requested',
              'approval.approved',
              'approval.rejected',
              'integration.connected',
              'integration.disconnected',
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          action: true,
          resourceType: true,
          resourceId: true,
          createdAt: true,
          actor: { select: { email: true, fullName: true } },
          organization: { select: { name: true } },
        },
      }),
      this.prisma.delegatedSession.count({ where: { status: 'ACTIVE' } }),
      this.prisma.secret.aggregate({
        _sum: { revealCount: true },
        where: {
          deletedAt: null,
          vault: { deletedAt: null, organization: { deletedAt: null } },
        },
      }),
    ]);

    const platformCountMap = new Map<string, number>();
    for (const v of vaultsByPlatform) {
      const key = v.platformId ?? 'GENERIC';
      platformCountMap.set(key, (platformCountMap.get(key) ?? 0) + v._count.id);
    }

    return {
      summary: {
        totalVaults: vaultSummary.total,
        memberIsolatedVaults: vaultSummary.memberIsolated,
        orgSharedVaults: vaultSummary.orgShared,
        totalSecrets,
        activeSessions,
        totalReveals: totalReveals._sum.revealCount ?? 0,
      },
      secretsByType: secretsByType.map((s) => ({
        type: s.type,
        count: s._count.id,
      })),
      secretsByStatus: secretsByStatus.map((s) => ({
        status: s.status,
        count: s._count.id,
      })),
      vaultsByPlatform: Array.from(platformCountMap.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([platformId, count]) => ({ platformId, count })),
      topVaults: topVaultsBySecretCount
        .sort((a, b) => b._count.secrets - a._count.secrets)
        .slice(0, 10)
        .map((v) => ({
          id: v.id,
          name: v.name,
          platformId: v.platformId,
          orgName: v.organization.name,
          orgId: v.organization.id,
          secretCount: v._count.secrets,
        })),
      topRevealedSecrets: topRevealedSecrets.map((s) => ({
        id: s.id,
        name: s.name,
        type: s.type,
        revealCount: s.revealCount,
        lastRevealedAt: s.lastRevealedAt,
        vaultName: s.vault.name,
        platformId: s.vault.platformId,
        orgName: s.vault.organization.name,
      })),
      sessionsByScope: sessionsByScope.map((s) => ({
        scope: s.scope,
        count: s._count.id,
      })),
      sessionsByPermission: sessionsByPermission.map((s) => ({
        permission: s.permission,
        count: s._count.id,
      })),
      recentActivity: recentVaultActivity,
    };
  }
}
