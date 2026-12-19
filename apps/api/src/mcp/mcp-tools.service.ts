import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  ApprovalType,
  Permission,
  SessionPermission,
  SessionScope,
} from '@repo/types';
import { z } from 'zod';
export interface McpServerInstance {
  registerTool: (
    name: string,
    config: {
      title?: string;
      description?: string;
      inputSchema?: Record<string, unknown> | z.ZodTypeAny;
    },
    cb: (args: Record<string, unknown>) => Promise<unknown>,
  ) => void;
  connect: (transport: unknown) => Promise<void>;
  close: () => Promise<void>;
}

// Lazy-typed CJS import avoids TS5.9 ExpandRecursively hang on sdk 1.32 zod/v4 .d.ts
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js') as {
  McpServer: new (
    info: { name: string; version: string },
    options?: { capabilities?: Record<string, unknown>; instructions?: string },
  ) => McpServerInstance;
};
import { PrismaService } from '../prisma/prisma.service';
import { AuthorizationService } from '../authorization/authorization.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { SessionsService } from '../sessions/sessions.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { ApprovalPolicyService } from '../approvals/approval-policy.service';
import { EntitlementService } from '../billing/subscription/entitlement.service';
import { WITHUS_VAULT_PLATFORMS } from '../billing/subscription/platform-catalog';
import type { McpAuthContext } from './mcp-oauth.service';

const InviteMemberArgsSchema = z.object({
  email: z.string().email('Provide a valid teammate email address'),
});

const GrantAccessArgsSchema = z.object({
  grantee: z
    .string()
    .min(1)
    .optional()
    .describe('Teammate full name or email (e.g. "Rahul" or "rahul@acme.com")'),
  granteeEmail: z
    .string()
    .email()
    .optional()
    .describe('Exact teammate email if known'),
  vault: z
    .string()
    .min(1)
    .optional()
    .describe('Vault name or platform keyword (e.g. "GST portal", "Razorpay")'),
  vaultId: z.string().uuid().optional().describe('Exact vault UUID if known'),
  platform: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Platform identifier such as GITHUB, VERCEL, GODADDY, GST, MCA, UDYAM, INCOMETAX, RAZORPAY, STRIPE, SHOPIFY, LINKEDIN, GMAIL',
    ),
  secret: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Specific secret name inside the chosen vault (recommended when the vault contains multiple credentials)',
    ),
  secretId: z
    .string()
    .uuid()
    .optional()
    .describe('Exact secret UUID inside the vault if known'),
  durationHours: z
    .number()
    .min(0.1)
    .max(720)
    .optional()
    .describe('Duration in hours (defaults to 2 hours)'),
  durationMinutes: z
    .number()
    .int()
    .min(5)
    .max(43200)
    .optional()
    .describe('Duration in minutes (overrides durationHours if supplied)'),
  maxReveals: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe(
      'Optional maximum number of reveals/uses allowed (e.g. 5 or 20; omit or pass null for unlimited)',
    ),
  permission: z
    .enum(['EXTENSION', 'REVEAL'])
    .optional()
    .default('EXTENSION')
    .describe(
      'EXTENSION keeps passwords hidden via browser extension autofill (recommended default). REVEAL allows portal password reveal.',
    ),
  accessMode: z
    .enum(['FULL', 'RESTRICTED'])
    .optional()
    .default('FULL')
    .describe(
      'FULL allows all platform modules; RESTRICTED limits access strictly to the modules listed in capabilities.',
    ),
  capabilities: z
    .array(z.string().min(1))
    .max(30)
    .optional()
    .describe(
      'Allowed module keys or labels when accessMode is RESTRICTED (e.g. ["gst.returns", "gst.ledgers"] or ["Returns", "Ledgers"]). Call view_permissions to see availableModules for each vault.',
    ),
  reason: z.string().max(400).optional(),
});

const RevokeAccessArgsSchema = z.object({
  sessionId: z
    .string()
    .uuid()
    .optional()
    .describe('Exact delegated session ID to revoke'),
  grantee: z
    .string()
    .min(1)
    .optional()
    .describe('Teammate name or email whose access should be revoked'),
  granteeEmail: z.string().email().optional(),
  platform: z
    .string()
    .min(1)
    .optional()
    .describe('Optional platform filter (e.g. GITHUB, GST, RAZORPAY)'),
  vault: z.string().min(1).optional().describe('Optional vault name filter'),
  revokeAllMatching: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Set true only after confirming when multiple active sessions match.',
    ),
  reason: z.string().max(400).optional(),
});

const ViewPermissionsArgsSchema = z.object({
  platform: z
    .string()
    .min(1)
    .optional()
    .describe('Filter by platform (e.g. RAZORPAY, GST, GITHUB)'),
  vault: z.string().min(1).optional().describe('Filter by vault name'),
  member: z
    .string()
    .min(1)
    .optional()
    .describe('Filter by teammate name or email'),
  includePendingApprovals: z.boolean().optional().default(true),
  includeVaults: z.boolean().optional().default(true),
  includeMembers: z.boolean().optional().default(true),
});

export interface PlatformModuleOption {
  key: string;
  label: string;
}

const PLATFORM_MODULE_CATALOG: Record<string, PlatformModuleOption[]> = {
  MCA: [
    { key: 'mca.master_data', label: 'Master Data' },
    { key: 'mca.llp_efiling', label: 'LLP e-Filing' },
    { key: 'mca.fo_services', label: 'FO Services' },
    { key: 'mca.dsc_services', label: 'DSC Services' },
    { key: 'mca.company_efiling', label: 'Company e-Filing' },
    { key: 'mca.complaints', label: 'Complaints' },
    {
      key: 'mca.document_related_services',
      label: 'Document Related Services',
    },
    { key: 'mca.payment_services', label: 'Payment Services' },
    { key: 'mca.id_databank', label: 'ID Databank' },
  ],
  GITHUB: [
    { key: 'github.repo_actions', label: 'Actions' },
    { key: 'github.repo_projects', label: 'Projects' },
    { key: 'github.repo_security', label: 'Security & Quality' },
    { key: 'github.repo_wiki', label: 'Wiki' },
    { key: 'github.repo_insights', label: 'Insights' },
    { key: 'github.repo_settings', label: 'Settings' },
    { key: 'github.org_members', label: 'Organization Members' },
    { key: 'github.org_projects', label: 'Organization Projects' },
  ],
  VERCEL: [
    { key: 'vercel.domains', label: 'Domains' },
    { key: 'vercel.analytics', label: 'Analytics' },
    { key: 'vercel.env', label: 'Environment Variables' },
    { key: 'vercel.storage', label: 'Storage' },
    { key: 'vercel.integrations', label: 'Integrations' },
    { key: 'vercel.settings', label: 'Settings' },
  ],
  STRIPE: [
    { key: 'stripe.payments', label: 'Payments' },
    { key: 'stripe.customers', label: 'Customers' },
    { key: 'stripe.products', label: 'Products' },
    { key: 'stripe.billing', label: 'Billing' },
    { key: 'stripe.balance', label: 'Balance' },
    { key: 'stripe.reports', label: 'Reports' },
    { key: 'stripe.developers', label: 'Developers' },
  ],
  GODADDY: [
    { key: 'godaddy.domain', label: 'Domain' },
    { key: 'godaddy.website', label: 'Website' },
    { key: 'godaddy.email', label: 'Email' },
    { key: 'godaddy.store', label: 'Store' },
    { key: 'godaddy.appointments', label: 'Appointments' },
    { key: 'godaddy.marketing', label: 'Marketing' },
    { key: 'godaddy.conversations', label: 'Conversations' },
    { key: 'godaddy.customers', label: 'Customers' },
    { key: 'godaddy.deals', label: 'Deals' },
    { key: 'godaddy.users', label: 'Users' },
    { key: 'godaddy.app_switcher', label: 'App Switcher' },
    { key: 'godaddy.my_products', label: 'My Products' },
    { key: 'godaddy.account_settings', label: 'Account Settings' },
    { key: 'godaddy.billing', label: 'Renewals & Billing' },
    { key: 'godaddy.shop', label: 'Shop GoDaddy.com' },
  ],
  LINKEDIN: [
    { key: 'linkedin.my_network', label: 'My Network' },
    { key: 'linkedin.jobs', label: 'Jobs' },
    { key: 'linkedin.messaging', label: 'Messaging' },
    { key: 'linkedin.notifications', label: 'Notifications' },
  ],
  SHOPIFY: [
    { key: 'shopify.orders', label: 'Orders' },
    { key: 'shopify.products', label: 'Products' },
    { key: 'shopify.customers', label: 'Customers' },
    { key: 'shopify.growth', label: 'Growth' },
    { key: 'shopify.discounts', label: 'Discounts' },
    { key: 'shopify.content', label: 'Content' },
    { key: 'shopify.markets', label: 'Markets' },
    { key: 'shopify.analytics', label: 'Analytics' },
    { key: 'shopify.sales_channels', label: 'Sales Channels' },
    { key: 'shopify.apps', label: 'Apps' },
    { key: 'shopify.settings', label: 'Settings' },
  ],
  GST: [
    { key: 'gst.registration', label: 'Registration' },
    { key: 'gst.ledgers', label: 'Ledgers' },
    { key: 'gst.returns', label: 'Returns' },
    { key: 'gst.payments', label: 'Payments' },
    { key: 'gst.refunds', label: 'Refunds' },
  ],
  RAZORPAY: [
    { key: 'razorpay.transactions', label: 'Transactions' },
    { key: 'razorpay.settlements', label: 'Settlements' },
    { key: 'razorpay.reports', label: 'Reports' },
    { key: 'razorpay.payment_links', label: 'Payment Links' },
    { key: 'razorpay.payment_pages', label: 'Payment Pages' },
    { key: 'razorpay.invoices', label: 'Invoices' },
    { key: 'razorpay.payment_button', label: 'Payment Button' },
    { key: 'razorpay.subscriptions', label: 'Subscriptions' },
    { key: 'razorpay.smart_collect', label: 'Smart Collect' },
    { key: 'razorpay.optimizer', label: 'Optimizer' },
    { key: 'razorpay.account_settings', label: 'Account & Settings' },
  ],
  UDYAM: [
    { key: 'udyam.cancellation', label: 'Cancellation' },
    { key: 'udyam.print_certificate', label: 'Print Certificate' },
    { key: 'udyam.edit_details', label: 'Edit Details' },
  ],
  GMAIL: [
    { key: 'gmail.inbox', label: 'Inbox' },
    { key: 'gmail.starred', label: 'Starred' },
    { key: 'gmail.snoozed', label: 'Snoozed' },
    { key: 'gmail.sent', label: 'Sent Mail' },
    { key: 'gmail.drafts', label: 'Drafts' },
    { key: 'gmail.purchases', label: 'Purchases' },
    { key: 'gmail.important', label: 'Important' },
    { key: 'gmail.scheduled', label: 'Scheduled' },
    { key: 'gmail.all_mail', label: 'All Mail' },
    { key: 'gmail.spam', label: 'Spam' },
    { key: 'gmail.trash', label: 'Trash / Bin' },
    { key: 'gmail.labels', label: 'Labels & Subscriptions' },
    { key: 'gmail.compose', label: 'Compose' },
    { key: 'gmail.settings', label: 'Settings' },
    { key: 'gmail.contacts', label: 'Contacts' },
  ],
  INCOMETAX: [
    { key: 'incometax.efile', label: 'e-File' },
    { key: 'incometax.authorised_partners', label: 'Authorised Partners' },
    { key: 'incometax.services', label: 'Services' },
    { key: 'incometax.ais', label: 'AIS (Annual Information Statement)' },
    { key: 'incometax.pending_actions', label: 'Pending Actions' },
    { key: 'incometax.grievances', label: 'Grievances' },
    { key: 'incometax.help', label: 'Help' },
    { key: 'incometax.individual_huf', label: 'Individual / HUF' },
    { key: 'incometax.company', label: 'Company' },
    { key: 'incometax.non_company', label: 'Non-Company (Firms/LLPs/Trusts)' },
    { key: 'incometax.tax_professionals', label: 'Tax Professionals & CAs' },
    { key: 'incometax.downloads', label: 'Downloads' },
  ],
};

function resolvePlatformKeyForCapabilities(
  ...hints: Array<string | null | undefined>
): string | undefined {
  for (const h of hints) {
    const norm = normalizePlatformHint(h ?? undefined);
    if (norm && PLATFORM_MODULE_CATALOG[norm]) return norm;
  }
  return undefined;
}

function normalizeCapabilitiesSelection(
  requested: string[] | undefined,
  availableModules: PlatformModuleOption[],
): { valid: true; keys: string[] } | { valid: false; unknown: string[] } {
  if (!requested || requested.length === 0) {
    return { valid: true, keys: [] };
  }
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');
  const resolved: string[] = [];
  const unknown: string[] = [];
  for (const raw of requested) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const targetNorm = norm(trimmed);
    const match = availableModules.find((m) => {
      const suffix = m.key.split('.')[1] ?? '';
      return (
        m.key.toLowerCase() === trimmed.toLowerCase() ||
        m.label.toLowerCase() === trimmed.toLowerCase() ||
        norm(m.key) === targetNorm ||
        norm(suffix) === targetNorm ||
        norm(m.label) === targetNorm
      );
    });
    if (match) {
      if (!resolved.includes(match.key)) resolved.push(match.key);
    } else if (
      availableModules.length === 0 &&
      /^[a-z0-9._-]+$/i.test(trimmed)
    ) {
      if (!resolved.includes(trimmed)) resolved.push(trimmed);
    } else {
      unknown.push(trimmed);
    }
  }
  if (unknown.length > 0) {
    return { valid: false, unknown };
  }
  return { valid: true, keys: resolved };
}

function normalizePlatformHint(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/\bPORTAL\b|\bACCOUNT\b|\bDASHBOARD\b/g, '')
    .replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return undefined;
  const aliases: Record<string, string> = {
    ITR: 'INCOMETAX',
    EFILING: 'INCOMETAX',
    INCOMETAXPORTAL: 'INCOMETAX',
    GOOGLEMAIL: 'GMAIL',
  };
  if (aliases[cleaned]) return aliases[cleaned];
  const matched = WITHUS_VAULT_PLATFORMS.find(
    (p) => p === cleaned || cleaned.includes(p),
  );
  return matched ?? cleaned;
}

@Injectable()
export class McpToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorizationService: AuthorizationService,
    private readonly organizationsService: OrganizationsService,
    private readonly sessionsService: SessionsService,
    private readonly approvalsService: ApprovalsService,
    private readonly approvalPolicyService: ApprovalPolicyService,
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly entitlementService?: EntitlementService,
  ) {}

  private auditContext(
    context: McpAuthContext,
    extra?: Record<string, unknown>,
  ) {
    return {
      via: 'mcp',
      clientId: context.clientId,
      clientName: context.clientName,
      actorEmail: context.userEmail,
      actorRole: context.role,
      ...extra,
    };
  }

  private assertMcpScope(context: McpAuthContext, requiredScope: string): void {
    const scopes = context.scopes ?? [];
    if (scopes.includes('mcp:tools') || scopes.includes(requiredScope)) {
      return;
    }
    throw new ForbiddenException(
      `OAuth token does not include the required "${requiredScope}" scope.`,
    );
  }

  private parseToolArgs<T>(
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    rawArgs: unknown,
  ): T {
    try {
      return schema.parse(rawArgs ?? {});
    } catch (err) {
      if (err instanceof z.ZodError) {
        const message =
          err.issues.map((issue) => issue.message).join('; ') ||
          'Invalid MCP tool arguments';
        throw new BadRequestException(message);
      }
      throw err;
    }
  }

  private async resolveTargetMember(
    organizationId: string,
    query?: string,
    exactEmail?: string,
  ) {
    const members = await this.prisma.organizationMember.findMany({
      where: { organizationId, removedAt: null },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            isActive: true,
            deletedAt: true,
          },
        },
      },
      orderBy: { joinedAt: 'asc' },
    });

    const active = members.filter(
      (m) => m.user && m.user.isActive && !m.user.deletedAt,
    );

    if (exactEmail) {
      const targetEmail = exactEmail.trim().toLowerCase();
      const matched = active.find(
        (m) => m.user.email.toLowerCase() === targetEmail,
      );
      if (!matched) {
        return {
          status: 'NOT_FOUND' as const,
          candidates: active.map((m) => ({
            userId: m.userId,
            fullName: m.user.fullName,
            email: m.user.email,
            role: m.role,
          })),
        };
      }
      return { status: 'FOUND' as const, member: matched };
    }

    const q = (query ?? '').trim().toLowerCase();
    if (!q) {
      return {
        status: 'AMBIGUOUS' as const,
        candidates: active.map((m) => ({
          userId: m.userId,
          fullName: m.user.fullName,
          email: m.user.email,
          role: m.role,
        })),
      };
    }

    const exactMatches = active.filter(
      (m) =>
        m.user.email.toLowerCase() === q || m.user.fullName.toLowerCase() === q,
    );
    if (exactMatches.length === 1) {
      return { status: 'FOUND' as const, member: exactMatches[0]! };
    }

    const partialMatches = active.filter(
      (m) =>
        m.user.fullName.toLowerCase().includes(q) ||
        m.user.email.toLowerCase().includes(q),
    );
    if (partialMatches.length === 1) {
      return { status: 'FOUND' as const, member: partialMatches[0]! };
    }
    if (partialMatches.length === 0) {
      return {
        status: 'NOT_FOUND' as const,
        candidates: active.map((m) => ({
          userId: m.userId,
          fullName: m.user.fullName,
          email: m.user.email,
          role: m.role,
        })),
      };
    }

    return {
      status: 'AMBIGUOUS' as const,
      candidates: partialMatches.map((m) => ({
        userId: m.userId,
        fullName: m.user.fullName,
        email: m.user.email,
        role: m.role,
      })),
    };
  }

  private async resolveTargetVault(
    organizationId: string,
    opts: { vaultId?: string; vaultQuery?: string; platform?: string },
  ) {
    const vaults = await this.prisma.vault.findMany({
      where: { organizationId, deletedAt: null },
      select: {
        id: true,
        name: true,
        description: true,
        platformId: true,
        createdBy: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (opts.vaultId) {
      const exact = vaults.find((v) => v.id === opts.vaultId);
      if (!exact) {
        return { status: 'NOT_FOUND' as const, candidates: vaults };
      }
      return { status: 'FOUND' as const, vault: exact };
    }

    const normalizedPlatform = normalizePlatformHint(
      opts.platform || opts.vaultQuery,
    );
    const q = (opts.vaultQuery ?? '').trim().toLowerCase();
    const cleanedQuery = q
      .replace(/\b(our|clients?|portal|account|dashboard|the|to|for)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (opts.platform && !opts.vaultQuery) {
      const byPlatform = vaults.filter(
        (v) =>
          v.platformId?.toUpperCase() === normalizedPlatform ||
          v.name.toLowerCase().includes(opts.platform!.trim().toLowerCase()),
      );
      if (byPlatform.length === 1) {
        return { status: 'FOUND' as const, vault: byPlatform[0]! };
      }
      if (byPlatform.length > 1) {
        return { status: 'AMBIGUOUS' as const, candidates: byPlatform };
      }
      return { status: 'NOT_FOUND' as const, candidates: vaults };
    }

    if (q) {
      const exactName = vaults.filter((v) => v.name.toLowerCase() === q);
      if (exactName.length === 1) {
        return { status: 'FOUND' as const, vault: exactName[0]! };
      }
    }

    const matched = vaults.filter((v) => {
      const nameLower = v.name.toLowerCase();
      const descLower = (v.description ?? '').toLowerCase();
      const platUpper = (v.platformId ?? '').toUpperCase();
      return (
        (q && (nameLower.includes(q) || descLower.includes(q))) ||
        (cleanedQuery &&
          (nameLower.includes(cleanedQuery) ||
            descLower.includes(cleanedQuery))) ||
        (normalizedPlatform && platUpper === normalizedPlatform)
      );
    });

    if (matched.length === 1) {
      return { status: 'FOUND' as const, vault: matched[0]! };
    }
    if (matched.length > 1) {
      return { status: 'AMBIGUOUS' as const, candidates: matched };
    }

    return { status: 'NOT_FOUND' as const, candidates: vaults };
  }

  /**
   * 1. Invite Member
   */
  async inviteMember(
    context: McpAuthContext,
    rawArgs: z.input<typeof InviteMemberArgsSchema>,
  ) {
    this.assertMcpScope(context, 'member:invite');
    const args = this.parseToolArgs(InviteMemberArgsSchema, rawArgs);
    await this.authorizationService.checkPermissions(
      { userId: context.userId, organizationId: context.organizationId },
      [Permission.MEMBER_INVITE],
    );

    const email = args.email.trim().toLowerCase();
    const existingMember = await this.prisma.organizationMember.findFirst({
      where: {
        organizationId: context.organizationId,
        removedAt: null,
        user: { email, deletedAt: null },
      },
      include: { user: { select: { email: true, fullName: true } } },
    });
    if (existingMember) {
      throw new ConflictException(
        `${email} is already an active member (${existingMember.role}) of ${context.organizationName}.`,
      );
    }

    await this.organizationsService.invite(
      context.userId,
      context.organizationId,
      email,
    );

    this.eventEmitter.emit('audit.log', {
      organizationId: context.organizationId,
      actorId: context.userId,
      action: 'mcp.member.invited',
      resourceType: 'ORGANIZATION_INVITATION',
      metadata: this.auditContext(context, { invitedEmail: email }),
    });

    // Security: NEVER return raw invitation token to the AI model or logs.
    return {
      status: 'INVITED',
      email,
      organization: context.organizationName,
      expiresInDays: 3,
      message: `Invitation email queued for ${email} in ${context.organizationName} (valid for 3 days).`,
    };
  }

  private async loadSecretsMetadataForVaults(vaultIds: string[]): Promise<
    Map<
      string,
      Array<{
        id: string;
        vaultId: string;
        name: string;
        description: string | null;
        type: string;
      }>
    >
  > {
    const map = new Map<
      string,
      Array<{
        id: string;
        vaultId: string;
        name: string;
        description: string | null;
        type: string;
      }>
    >();
    if (
      vaultIds.length === 0 ||
      typeof this.prisma?.secret?.findMany !== 'function'
    ) {
      return map;
    }

    // Security: metadata only — NEVER select encryptedDek, ciphertext, iv, authTag, or keyMetadataId.
    const rows = await this.prisma.secret.findMany({
      where: {
        vaultId: { in: vaultIds },
        deletedAt: null,
        status: { not: 'DELETED' },
      },
      select: {
        id: true,
        vaultId: true,
        name: true,
        description: true,
        type: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    for (const s of rows) {
      const list = map.get(s.vaultId) ?? [];
      list.push(s);
      map.set(s.vaultId, list);
    }
    return map;
  }

  private resolveTargetSecret(
    vaultId: string,
    secrets: Array<{
      id: string;
      name: string;
      description: string | null;
      type: string;
    }>,
    opts: {
      secretId?: string;
      secretQuery?: string;
      hasSecretModel?: boolean;
    },
  ) {
    if (opts.secretId) {
      const exact = secrets.find((s) => s.id === opts.secretId);
      if (!exact) {
        return { status: 'NOT_FOUND' as const, candidates: secrets };
      }
      return {
        status: 'FOUND' as const,
        scope: SessionScope.SECRET,
        resourceId: exact.id,
        secret: exact,
      };
    }

    const q = (opts.secretQuery ?? '').trim().toLowerCase();
    if (q) {
      const exactName = secrets.filter((s) => s.name.toLowerCase() === q);
      if (exactName.length === 1) {
        return {
          status: 'FOUND' as const,
          scope: SessionScope.SECRET,
          resourceId: exactName[0]!.id,
          secret: exactName[0]!,
        };
      }
      const partial = secrets.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          (s.description ?? '').toLowerCase().includes(q),
      );
      if (partial.length === 1) {
        return {
          status: 'FOUND' as const,
          scope: SessionScope.SECRET,
          resourceId: partial[0]!.id,
          secret: partial[0]!,
        };
      }
      if (partial.length > 1) {
        return { status: 'AMBIGUOUS' as const, candidates: partial };
      }
      return { status: 'NOT_FOUND' as const, candidates: secrets };
    }

    if (secrets.length > 1) {
      return { status: 'MULTIPLE' as const, candidates: secrets };
    }

    if (secrets.length === 1) {
      return {
        status: 'FOUND' as const,
        scope: SessionScope.SECRET,
        resourceId: secrets[0]!.id,
        secret: secrets[0]!,
      };
    }

    if (opts.hasSecretModel) {
      return { status: 'EMPTY' as const, candidates: [] as typeof secrets };
    }

    // Minimal unit-test mocks without prisma.secret retain legacy fallback.
    return {
      status: 'FOUND' as const,
      scope: SessionScope.VAULT,
      resourceId: vaultId,
      secret: null,
    };
  }

  /**
   * 2. Grant Access (Active Session or Pending Approval per ApprovalPolicyService)
   */
  async grantAccess(
    context: McpAuthContext,
    rawArgs: z.input<typeof GrantAccessArgsSchema>,
  ) {
    this.assertMcpScope(context, 'session:grant');
    const args = this.parseToolArgs(GrantAccessArgsSchema, rawArgs);
    await this.authorizationService.checkPermissions(
      { userId: context.userId, organizationId: context.organizationId },
      [Permission.SESSION_START],
    );

    const memberRes = await this.resolveTargetMember(
      context.organizationId,
      args.grantee,
      args.granteeEmail,
    );
    if (memberRes.status === 'NOT_FOUND') {
      return {
        status: 'NEEDS_CLARIFICATION',
        reason: 'MEMBER_NOT_FOUND',
        message: `No active workspace member matched "${args.granteeEmail || args.grantee || ''}".`,
        availableMembers: memberRes.candidates.slice(0, 15).map((m) => ({
          name: m.fullName,
          email: m.email,
          role: m.role,
        })),
      };
    }
    if (memberRes.status === 'AMBIGUOUS') {
      return {
        status: 'NEEDS_CLARIFICATION',
        reason: 'MULTIPLE_MEMBERS_MATCHED',
        message:
          'Multiple workspace members matched. Ask the user to confirm the exact teammate email.',
        candidates: memberRes.candidates.map((m) => ({
          name: m.fullName,
          email: m.email,
          role: m.role,
        })),
      };
    }

    const vaultRes = await this.resolveTargetVault(context.organizationId, {
      vaultId: args.vaultId,
      vaultQuery: args.vault,
      platform: args.platform,
    });
    if (vaultRes.status === 'NOT_FOUND') {
      return {
        status: 'NEEDS_CLARIFICATION',
        reason: 'VAULT_NOT_FOUND',
        message: `No workspace vault matched "${args.vault || args.platform || args.vaultId || ''}".`,
        availableVaults: vaultRes.candidates.slice(0, 15).map((v) => ({
          id: v.id,
          name: v.name,
          platform: v.platformId,
        })),
      };
    }
    if (vaultRes.status === 'AMBIGUOUS') {
      return {
        status: 'NEEDS_CLARIFICATION',
        reason: 'MULTIPLE_VAULTS_MATCHED',
        message:
          'Multiple vaults matched. Ask the user which specific vault to grant access to.',
        candidates: vaultRes.candidates.map((v) => ({
          id: v.id,
          name: v.name,
          platform: v.platformId,
        })),
      };
    }

    const targetMember = memberRes.member;
    const targetVault = vaultRes.vault;

    // Preserve Secret/Vault entitlement boundaries before creating session OR approval request
    if (this.entitlementService) {
      await this.entitlementService.assertNotOverUserLimit(
        context.organizationId,
      );
      await this.entitlementService.assertVaultPlatformAllowed(
        context.organizationId,
        targetVault.platformId ?? null,
      );
    }

    const hasSecretModel = typeof this.prisma?.secret?.findMany === 'function';
    const secretsMap = await this.loadSecretsMetadataForVaults([
      targetVault.id,
    ]);
    const vaultSecrets = secretsMap.get(targetVault.id) ?? [];
    const secretRes = this.resolveTargetSecret(targetVault.id, vaultSecrets, {
      secretId: args.secretId,
      secretQuery: args.secret,
      hasSecretModel,
    });

    const platformKey = resolvePlatformKeyForCapabilities(
      targetVault.platformId,
      targetVault.name,
      args.platform,
      secretRes.status === 'FOUND' ? secretRes.secret?.name : undefined,
    );
    const availableModules = platformKey
      ? (PLATFORM_MODULE_CATALOG[platformKey] ?? [])
      : [];

    if (
      secretRes.status === 'NOT_FOUND' ||
      secretRes.status === 'AMBIGUOUS' ||
      secretRes.status === 'MULTIPLE' ||
      secretRes.status === 'EMPTY'
    ) {
      const reasonMap = {
        NOT_FOUND: 'SECRET_NOT_FOUND',
        AMBIGUOUS: 'MULTIPLE_SECRETS_MATCHED',
        MULTIPLE: 'MULTIPLE_SECRETS_IN_VAULT',
        EMPTY: 'NO_SECRETS_IN_VAULT',
      } as const;
      const msgMap = {
        NOT_FOUND: `No credential in vault "${targetVault.name}" matched "${args.secret || args.secretId || ''}".`,
        AMBIGUOUS: `Multiple credentials in "${targetVault.name}" matched "${args.secret}". Choose the exact secret.`,
        MULTIPLE: `Vault "${targetVault.name}" contains ${secretRes.candidates.length} credentials. Ask the user which secret, plus desired permission (EXTENSION vs REVEAL), maxReveals limit, and module restrictions.`,
        EMPTY: `Vault "${targetVault.name}" does not have any saved credentials yet. Ask the user to add a secret to this vault in WITHUS first.`,
      } as const;
      return {
        status: 'NEEDS_CLARIFICATION',
        reason: reasonMap[secretRes.status],
        message: msgMap[secretRes.status],
        vault: {
          id: targetVault.id,
          name: targetVault.name,
          platform: targetVault.platformId,
        },
        availableSecrets: secretRes.candidates.map((s) => ({
          id: s.id,
          name: s.name,
          type: s.type,
          description: s.description,
        })),
        availableModules,
      };
    }

    const wantsRestricted =
      args.accessMode === 'RESTRICTED' ||
      (Array.isArray(args.capabilities) && args.capabilities.length > 0);
    let resolvedCapabilities: string[] | null = null;

    if (wantsRestricted) {
      if (!args.capabilities || args.capabilities.length === 0) {
        return {
          status: 'NEEDS_CLARIFICATION',
          reason: 'CAPABILITIES_REQUIRED_FOR_RESTRICTED_MODE',
          message: `Restricted access requires choosing one or more modules for ${platformKey || targetVault.name}. Ask the user which modules to allow.`,
          vault: {
            id: targetVault.id,
            name: targetVault.name,
            platform: targetVault.platformId,
          },
          availableModules,
        };
      }
      const normalizedCaps = normalizeCapabilitiesSelection(
        args.capabilities,
        availableModules,
      );
      if (!normalizedCaps.valid) {
        return {
          status: 'NEEDS_CLARIFICATION',
          reason: 'UNKNOWN_CAPABILITIES',
          message: `Unknown module option(s): ${normalizedCaps.unknown.join(', ')}. Choose from availableModules.`,
          vault: {
            id: targetVault.id,
            name: targetVault.name,
            platform: targetVault.platformId,
          },
          availableModules,
        };
      }
      resolvedCapabilities =
        normalizedCaps.keys.length > 0 ? normalizedCaps.keys : null;
    }

    const minutes =
      args.durationMinutes ?? Math.round((args.durationHours ?? 2) * 60);
    const clampedMinutes = Math.min(Math.max(minutes, 5), 43200);
    const expiresAt = new Date(Date.now() + clampedMinutes * 60 * 1000);
    const permission =
      args.permission === 'REVEAL'
        ? SessionPermission.REVEAL
        : SessionPermission.EXTENSION;
    const integrationProvider =
      platformKey ||
      targetVault.platformId ||
      normalizePlatformHint(targetVault.name) ||
      undefined;

    const dto = {
      granteeId: targetMember.userId,
      scope: secretRes.scope,
      resourceId: secretRes.resourceId,
      permission,
      expiresAt,
      ...(args.maxReveals != null ? { maxReveals: args.maxReveals } : {}),
      capabilities: resolvedCapabilities,
      ...(integrationProvider ? { integrationProvider } : {}),
      justification:
        args.reason?.trim() ||
        `Granted via ${context.clientName} MCP by ${context.userEmail}`,
    };

    const requiresApproval = await this.approvalPolicyService.requiresApproval(
      context.organizationId,
      context.userId,
      ApprovalType.DELEGATED_SESSION,
      dto,
    );

    if (requiresApproval) {
      const request = await this.approvalsService.createApprovalRequest(
        context.organizationId,
        context.userId,
        ApprovalType.DELEGATED_SESSION,
        dto,
      );

      this.eventEmitter.emit('audit.log', {
        organizationId: context.organizationId,
        actorId: context.userId,
        action: 'mcp.session.granted',
        resourceType: 'APPROVAL_REQUEST',
        resourceId: request.id,
        metadata: this.auditContext(context, {
          status: 'PENDING_APPROVAL',
          granteeEmail: targetMember.user.email,
          scope: secretRes.scope,
          vaultId: targetVault.id,
          vaultName: targetVault.name,
          ...(secretRes.secret
            ? {
                secretId: secretRes.secret.id,
                secretName: secretRes.secret.name,
              }
            : {}),
          platform: targetVault.platformId,
          durationMinutes: clampedMinutes,
          maxReveals: args.maxReveals ?? null,
          capabilities: resolvedCapabilities,
          permission,
        }),
      });

      return {
        status: 'PENDING_APPROVAL',
        approvalId: request.id,
        scope: secretRes.scope,
        grantee: {
          name: targetMember.user.fullName,
          email: targetMember.user.email,
        },
        vault: {
          id: targetVault.id,
          name: targetVault.name,
          platform: targetVault.platformId,
        },
        ...(secretRes.secret
          ? {
              secret: {
                id: secretRes.secret.id,
                name: secretRes.secret.name,
                type: secretRes.secret.type,
              },
            }
          : {}),
        permission,
        accessMode: resolvedCapabilities ? 'RESTRICTED' : 'FULL',
        capabilities: resolvedCapabilities,
        maxReveals: args.maxReveals ?? null,
        durationMinutes: clampedMinutes,
        message: `Access request submitted for approval by the vault owner or workspace admin before ${targetMember.user.fullName || targetMember.user.email} can use ${secretRes.secret?.name || targetVault.name}.`,
      };
    }

    const session = await this.sessionsService.createSession(
      context.organizationId,
      context.userId,
      dto as any,
    );

    this.eventEmitter.emit('audit.log', {
      organizationId: context.organizationId,
      actorId: context.userId,
      action: 'mcp.session.granted',
      resourceType: 'DELEGATED_SESSION',
      resourceId: session.id,
      metadata: this.auditContext(context, {
        status: session.status,
        granteeEmail: targetMember.user.email,
        scope: secretRes.scope,
        vaultId: targetVault.id,
        vaultName: targetVault.name,
        ...(secretRes.secret
          ? { secretId: secretRes.secret.id, secretName: secretRes.secret.name }
          : {}),
        platform: targetVault.platformId,
        durationMinutes: clampedMinutes,
        maxReveals: args.maxReveals ?? null,
        capabilities: resolvedCapabilities,
        permission,
      }),
    });

    return {
      status: session.status,
      sessionId: session.id,
      scope: session.scope,
      grantee: {
        name: targetMember.user.fullName,
        email: targetMember.user.email,
      },
      vault: {
        id: targetVault.id,
        name: targetVault.name,
        platform: targetVault.platformId,
      },
      ...(secretRes.secret
        ? {
            secret: {
              id: secretRes.secret.id,
              name: secretRes.secret.name,
              type: secretRes.secret.type,
            },
          }
        : {}),
      permission: session.permission,
      accessMode: resolvedCapabilities ? 'RESTRICTED' : 'FULL',
      capabilities: resolvedCapabilities,
      maxReveals: args.maxReveals ?? null,
      expiresAt: session.expiresAt.toISOString(),
      message: `Granted ${targetMember.user.fullName || targetMember.user.email} ${session.permission === 'EXTENSION' ? 'passwordless extension' : 'reveal'} access to ${secretRes.secret ? `${targetVault.name} (${secretRes.secret.name})` : targetVault.name}${args.maxReveals ? ` (max ${args.maxReveals} reveals)` : ''}${resolvedCapabilities ? ` [restricted to ${resolvedCapabilities.length} module(s)]` : ''} until ${session.expiresAt.toISOString()}.`,
    };
  }

  /**
   * 3. Revoke Access
   */
  async revokeAccess(
    context: McpAuthContext,
    rawArgs: z.input<typeof RevokeAccessArgsSchema>,
  ) {
    this.assertMcpScope(context, 'session:revoke');
    const args = this.parseToolArgs(RevokeAccessArgsSchema, rawArgs);
    await this.authorizationService.checkPermissions(
      { userId: context.userId, organizationId: context.organizationId },
      [Permission.ORGANIZATION_READ],
    );

    const normPlatform = normalizePlatformHint(args.platform);
    const granteeFilter = (args.granteeEmail || args.grantee || '')
      .trim()
      .toLowerCase();
    const vaultFilter = (args.vault || '').trim().toLowerCase();
    if (!args.sessionId && !granteeFilter && !normPlatform && !vaultFilter) {
      throw new BadRequestException(
        'Provide sessionId, grantee, granteeEmail, platform, or vault to identify which access session to revoke.',
      );
    }

    const isAdminOrOwner = context.role === 'OWNER' || context.role === 'ADMIN';
    const now = new Date();

    const activeSessions = await this.prisma.delegatedSession.findMany({
      where: {
        organizationId: context.organizationId,
        status: { in: ['ACTIVE', 'PENDING_GRANT'] },
        expiresAt: { gt: now },
        ...(isAdminOrOwner ? {} : { grantorId: context.userId }),
        ...(args.sessionId ? { id: args.sessionId } : {}),
      },
      include: {
        grantee: { select: { id: true, email: true, fullName: true } },
        grantor: { select: { id: true, email: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const enriched =
      await this.sessionsService.enrichSessionsWithResourceNames(
        activeSessions,
      );

    if (args.sessionId && enriched.length === 0) {
      throw new NotFoundException(
        'No active delegated session found matching that sessionId (or you do not have permission to revoke it).',
      );
    }

    const matching = enriched.filter((s) => {
      if (args.sessionId) return s.id === args.sessionId;
      if (granteeFilter) {
        const gName = (s.grantee?.fullName ?? '').toLowerCase();
        const gEmail = (s.grantee?.email ?? '').toLowerCase();
        if (!gName.includes(granteeFilter) && !gEmail.includes(granteeFilter)) {
          return false;
        }
      }
      if (normPlatform) {
        const plat = (
          s.platformId ||
          s.integrationProvider ||
          ''
        ).toUpperCase();
        if (plat !== normPlatform) return false;
      }
      if (vaultFilter) {
        const resName = (s.resourceName ?? '').toLowerCase();
        if (!resName.includes(vaultFilter)) return false;
      }
      return true;
    });

    if (matching.length === 0) {
      return {
        status: 'NO_ACTIVE_SESSIONS',
        revokedCount: 0,
        message:
          'No active matching delegated sessions were found to revoke for your role.',
      };
    }

    if (matching.length > 1 && !args.sessionId && !args.revokeAllMatching) {
      return {
        status: 'NEEDS_CONFIRMATION',
        reason: 'MULTIPLE_ACTIVE_SESSIONS',
        message: `Found ${matching.length} active matching sessions. Ask the user which session to revoke, or re-run with revokeAllMatching=true to revoke all ${matching.length}.`,
        matchingSessions: matching.map((s) => ({
          sessionId: s.id,
          granteeName: s.grantee?.fullName ?? '',
          granteeEmail: s.grantee?.email ?? '',
          resourceName: s.resourceName,
          platform: s.platformId || s.integrationProvider,
          expiresAt: s.expiresAt,
        })),
      };
    }

    const revoked: Array<{
      sessionId: string;
      status: string;
      granteeEmail: string;
      resourceName: string | null;
      platform: string | null;
    }> = [];

    for (const session of matching) {
      const result = await this.sessionsService.revokeSession(
        context.organizationId,
        session.id,
        context.userId,
      );
      this.eventEmitter.emit('audit.log', {
        organizationId: context.organizationId,
        actorId: context.userId,
        action: 'mcp.session.revoked',
        resourceType: 'DELEGATED_SESSION',
        resourceId: session.id,
        metadata: this.auditContext(context, {
          granteeEmail: session.grantee?.email,
          resourceName: session.resourceName,
          platform: session.platformId || session.integrationProvider,
          revokeStatus: result.status,
          ...(args.reason ? { reason: args.reason } : {}),
        }),
      });
      revoked.push({
        sessionId: session.id,
        status: result.status,
        granteeEmail: session.grantee?.email ?? '',
        resourceName: session.resourceName ?? null,
        platform: session.platformId || session.integrationProvider || null,
      });
    }

    return {
      status: 'REVOKED',
      revokedCount: revoked.length,
      revokedSessions: revoked,
      message:
        revoked.length === 1
          ? `Revoked ${revoked[0]!.granteeEmail}'s access to ${revoked[0]!.resourceName || revoked[0]!.platform || 'session'}.`
          : `Revoked ${revoked.length} active sessions.`,
    };
  }

  /**
   * 4. View Permissions (Metadata Only — ZERO secrets or decrypted payloads)
   */
  async viewPermissions(
    context: McpAuthContext,
    rawArgs: z.input<typeof ViewPermissionsArgsSchema>,
  ) {
    this.assertMcpScope(context, 'permissions:read');
    const args = this.parseToolArgs(ViewPermissionsArgsSchema, rawArgs);
    await this.authorizationService.checkPermissions(
      { userId: context.userId, organizationId: context.organizationId },
      [Permission.ORGANIZATION_READ],
    );

    const isAdminOrOwner = context.role === 'OWNER' || context.role === 'ADMIN';
    const now = new Date();
    const normPlatform = normalizePlatformHint(args.platform);
    const vaultFilter = (args.vault || '').trim().toLowerCase();
    const memberFilter = (args.member || '').trim().toLowerCase();

    const activeSessionsRaw = await this.prisma.delegatedSession.findMany({
      where: {
        organizationId: context.organizationId,
        status: { in: ['ACTIVE', 'PENDING_GRANT'] },
        expiresAt: { gt: now },
        // Members can only view permissions they granted or received — never workspace-wide logs
        ...(isAdminOrOwner
          ? {}
          : {
              OR: [
                { granteeId: context.userId },
                { grantorId: context.userId },
              ],
            }),
      },
      include: {
        grantee: { select: { id: true, email: true, fullName: true } },
        grantor: { select: { id: true, email: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    const enrichedSessions =
      await this.sessionsService.enrichSessionsWithResourceNames(
        activeSessionsRaw,
      );

    const filteredSessions = enrichedSessions.filter((s) => {
      if (normPlatform) {
        const plat = (
          s.platformId ||
          s.integrationProvider ||
          ''
        ).toUpperCase();
        if (plat !== normPlatform) return false;
      }
      if (vaultFilter) {
        if (!(s.resourceName ?? '').toLowerCase().includes(vaultFilter)) {
          return false;
        }
      }
      if (memberFilter) {
        const matchGrantee =
          (s.grantee?.fullName ?? '').toLowerCase().includes(memberFilter) ||
          (s.grantee?.email ?? '').toLowerCase().includes(memberFilter);
        const matchGrantor =
          (s.grantor?.fullName ?? '').toLowerCase().includes(memberFilter) ||
          (s.grantor?.email ?? '').toLowerCase().includes(memberFilter);
        if (!matchGrantee && !matchGrantor) return false;
      }
      return true;
    });

    let pendingApprovals: Array<Record<string, unknown>> = [];
    if (args.includePendingApprovals !== false) {
      const pendingRaw = await this.approvalsService.getPendingApprovals(
        context.organizationId,
        context.userId,
      );
      pendingApprovals = (pendingRaw || [])
        .filter((req) => {
          if (
            normPlatform &&
            (req.platformId ?? '').toUpperCase() !== normPlatform
          ) {
            return false;
          }
          if (
            vaultFilter &&
            !(req.resourceName ?? '').toLowerCase().includes(vaultFilter)
          ) {
            return false;
          }
          if (memberFilter) {
            const reqName = (req.requester?.fullName ?? '').toLowerCase();
            const reqEmail = (req.requester?.email ?? '').toLowerCase();
            if (
              !reqName.includes(memberFilter) &&
              !reqEmail.includes(memberFilter)
            ) {
              return false;
            }
          }
          return true;
        })
        .slice(0, 25)
        .map((req) => ({
          approvalId: req.id,
          type: req.type,
          status: req.status,
          requesterName: req.requester?.fullName ?? '',
          requesterEmail: req.requester?.email ?? '',
          vaultOrResource: req.resourceName ?? null,
          platform: req.platformId ?? null,
          createdAt: req.createdAt,
        }));
    }

    let vaultsSummary: Array<Record<string, unknown>> = [];
    if (args.includeVaults !== false) {
      const vaults = await this.prisma.vault.findMany({
        where: { organizationId: context.organizationId, deletedAt: null },
        select: {
          id: true,
          name: true,
          description: true,
          platformId: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      const filteredVaults = vaults.filter((v) => {
        if (
          normPlatform &&
          (v.platformId ?? '').toUpperCase() !== normPlatform
        ) {
          return false;
        }
        if (vaultFilter && !v.name.toLowerCase().includes(vaultFilter)) {
          return false;
        }
        return true;
      });
      const secretsByVault = await this.loadSecretsMetadataForVaults(
        filteredVaults.map((v) => v.id),
      );
      vaultsSummary = filteredVaults.map((v) => {
        const secrets = (secretsByVault.get(v.id) ?? []).map((s) => ({
          secretId: s.id,
          name: s.name,
          type: s.type,
          description: s.description,
        }));
        const platKey = resolvePlatformKeyForCapabilities(
          v.platformId,
          v.name,
          secrets[0]?.name,
        );
        return {
          vaultId: v.id,
          name: v.name,
          platform: v.platformId,
          description: v.description,
          secrets,
          availableModules: platKey
            ? (PLATFORM_MODULE_CATALOG[platKey] ?? [])
            : [],
        };
      });
    }

    let membersSummary: Array<{
      userId: string;
      name: string;
      email: string;
      role: string;
    }> = [];
    if (args.includeMembers !== false && isAdminOrOwner) {
      const rawMembers = await this.prisma.organizationMember.findMany({
        where: { organizationId: context.organizationId, removedAt: null },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              fullName: true,
              isActive: true,
              deletedAt: true,
            },
          },
        },
        orderBy: { joinedAt: 'asc' },
      });
      membersSummary = rawMembers
        .filter((m) => m.user && m.user.isActive && !m.user.deletedAt)
        .map((m) => ({
          userId: m.userId,
          name: m.user.fullName,
          email: m.user.email,
          role: m.role,
        }));
    }

    this.eventEmitter.emit('audit.log', {
      organizationId: context.organizationId,
      actorId: context.userId,
      action: 'mcp.permissions.viewed',
      resourceType: 'ORGANIZATION',
      resourceId: context.organizationId,
      metadata: this.auditContext(context, {
        platform: normPlatform ?? null,
        sessionCount: filteredSessions.length,
      }),
    });

    return {
      organization: context.organizationName,
      viewerRole: context.role,
      scopeNote: isAdminOrOwner
        ? 'Showing organization-wide active delegated sessions, pending requests, members, and vault/secret/module options (metadata only; no passwords or secrets exposed).'
        : 'Showing your own granted/received sessions and requests (metadata only).',
      activeSessions: filteredSessions.map((s) => ({
        sessionId: s.id,
        status: s.status,
        scope: s.scope,
        permission: s.permission,
        maxReveals: (s as any).maxReveals ?? null,
        revealCount: (s as any).revealCount ?? 0,
        capabilities: (s as any).capabilities ?? null,
        resourceName: s.resourceName ?? null,
        platform: s.platformId || s.integrationProvider || null,
        granteeName: s.grantee?.fullName ?? '',
        granteeEmail: s.grantee?.email ?? '',
        grantorName: s.grantor?.fullName ?? '',
        grantorEmail: s.grantor?.email ?? '',
        expiresAt: s.expiresAt,
      })),
      pendingApprovals,
      vaults: vaultsSummary,
      ...(membersSummary.length > 0 ? { members: membersSummary } : {}),
    };
  }

  /**
   * Direct invocation helper used by both MCP tools and the authenticated Web
   * Sandbox Tester using the exact same service layer & RBAC rules.
   */
  async invokeTool(
    context: McpAuthContext,
    tool:
      'invite_member' | 'grant_access' | 'revoke_access' | 'view_permissions',
    args: Record<string, unknown>,
  ) {
    switch (tool) {
      case 'invite_member':
        return this.inviteMember(
          context,
          args as z.infer<typeof InviteMemberArgsSchema>,
        );
      case 'grant_access':
        return this.grantAccess(
          context,
          args as z.infer<typeof GrantAccessArgsSchema>,
        );
      case 'revoke_access':
        return this.revokeAccess(
          context,
          args as z.infer<typeof RevokeAccessArgsSchema>,
        );
      case 'view_permissions':
        return this.viewPermissions(
          context,
          args as z.infer<typeof ViewPermissionsArgsSchema>,
        );
      default:
        throw new BadRequestException(`Unknown MCP tool: ${String(tool)}`);
    }
  }

  /**
   * Builds a per-request stateless MCP Server bound to the authenticated user & org.
   */
  createMcpServer(context: McpAuthContext): McpServerInstance {
    const server = new McpServer(
      {
        name: 'withus-workspace-mcp',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
        instructions:
          'WITHUS Secure Delegated Access MCP. All actions execute under the connected user RBAC permissions and workspace policies. Never fabricate credentials or bypass approvals. Before calling grant_access when the user has not specified exact details, call view_permissions first so you can help them choose the teammate, exact vault & secret, access type (EXTENSION autofill vs REVEAL password reveal), access mode (FULL vs RESTRICTED specific platform modules), duration, maxReveals limit, and reason.',
      },
    );

    const wrap =
      (fn: (args: Record<string, unknown>) => Promise<unknown>) =>
      async (args: Record<string, unknown>) => {
        try {
          const result = await fn(args);
          return {
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify(result, null, 2),
              },
            ],
          };
        } catch (err: unknown) {
          const message =
            err instanceof ForbiddenException ||
            err instanceof BadRequestException ||
            err instanceof ConflictException ||
            err instanceof NotFoundException
              ? err.message
              : err instanceof Error
                ? err.message
                : 'Action failed';
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify({ error: message }, null, 2),
              },
            ],
          };
        }
      };

    server.registerTool(
      'invite_member',
      {
        title: 'Invite Workspace Member',
        description:
          'Invite a teammate by email into your connected WITHUS workspace (requires Owner/Admin permission and available plan seats).',
        inputSchema: InviteMemberArgsSchema,
      },
      wrap((args) =>
        this.inviteMember(
          context,
          args as z.input<typeof InviteMemberArgsSchema>,
        ),
      ),
    );

    server.registerTool(
      'grant_access',
      {
        title: 'Grant Delegated Access',
        description:
          'Grant a teammate time-bounded delegated access to a WITHUS vault secret with full form parity: teammate, vault, specific secret, permission (EXTENSION passwordless vs REVEAL), accessMode (FULL vs RESTRICTED + capabilities modules), durationHours/Minutes, maxReveals limit, and reason.',
        inputSchema: GrantAccessArgsSchema,
      },
      wrap((args) =>
        this.grantAccess(
          context,
          args as z.input<typeof GrantAccessArgsSchema>,
        ),
      ),
    );

    server.registerTool(
      'revoke_access',
      {
        title: 'Revoke Delegated Access',
        description:
          'Immediately revoke a teammate’s active delegated session (by teammate name/email, platform, or sessionId).',
        inputSchema: RevokeAccessArgsSchema,
      },
      wrap((args) =>
        this.revokeAccess(
          context,
          args as z.input<typeof RevokeAccessArgsSchema>,
        ),
      ),
    );

    server.registerTool(
      'view_permissions',
      {
        title: 'View Current Permissions & Active Sessions',
        description:
          'Inspect who currently has active delegated access, pending access approvals, and reachable vaults in your WITHUS workspace (no passwords or secrets returned).',
        inputSchema: ViewPermissionsArgsSchema,
      },
      wrap((args) =>
        this.viewPermissions(
          context,
          args as z.input<typeof ViewPermissionsArgsSchema>,
        ),
      ),
    );

    return server;
  }
}
