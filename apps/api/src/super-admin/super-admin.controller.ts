import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { SuperAdminGuard } from './super-admin.guard';
import { SuperAdminService } from './super-admin.service';

/**
 * SuperAdminController
 *
 * All routes are prefixed /superadmin and protected by SuperAdminGuard.
 * Completely separate from organization-scoped routes and RBAC permissions.
 */
@Controller('superadmin')
@UseGuards(SuperAdminGuard)
@Throttle({ default: { limit: 100, ttl: 60000 } })
export class SuperAdminController {
  constructor(private readonly superAdminService: SuperAdminService) {}

  private parsePositiveInt(
    raw: string | undefined,
    fallback: number,
    max: number = 500,
    fieldName: string = 'value',
  ): number {
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
      throw new BadRequestException(
        `Invalid ${fieldName}: expected integer between 1 and ${max}.`,
      );
    }
    return parsed;
  }

  private parseOptionalDate(
    raw: string | undefined,
    fieldName: string,
  ): Date | undefined {
    if (!raw) return undefined;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) {
      throw new BadRequestException(`Invalid ${fieldName} date format.`);
    }
    return d;
  }

  private async auditView(
    req: Request | undefined,
    action: string,
    targetType?: string,
    targetId?: string,
    metadata?: Record<string, any>,
  ) {
    const actorId = (req?.user as any)?.id;
    if (!actorId) return;
    await this.superAdminService.logPlatformAction(
      actorId,
      action,
      targetType,
      targetId,
      metadata,
      (req as any)?.ip,
      req?.headers?.['user-agent'],
    );
  }

  // ─── Overview / KPIs ───────────────────────────────────────────────────────

  @Get('overview')
  async getOverview(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Req() req?: Request,
  ) {
    const fromDate = this.parseOptionalDate(from, 'from');
    const toDate = this.parseOptionalDate(to, 'to');
    if (fromDate && toDate && fromDate > toDate) {
      throw new BadRequestException('"from" date must not be after "to" date.');
    }
    await this.auditView(req, 'superadmin.viewed_overview');
    return this.superAdminService.getOverview(fromDate, toDate);
  }

  // ─── Growth Data (for charts) ──────────────────────────────────────────────

  @Get('growth')
  async getGrowthData(
    @Query('days') days?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Req() req?: Request,
  ) {
    const safeDays = this.parsePositiveInt(days, 30, 366, 'days');
    const fromDate = this.parseOptionalDate(from, 'from');
    const toDate = this.parseOptionalDate(to, 'to');
    if (fromDate && toDate && fromDate > toDate) {
      throw new BadRequestException('"from" date must not be after "to" date.');
    }
    await this.auditView(req, 'superadmin.viewed_growth');
    return this.superAdminService.getGrowthData(safeDays, fromDate, toDate);
  }

  // ─── Platform Analytics ────────────────────────────────────────────────────

  @Get('platforms')
  async getPlatformStats(@Req() req?: Request) {
    await this.auditView(req, 'superadmin.viewed_platforms');
    return this.superAdminService.getPlatformStats();
  }

  // ─── System Health ──────────────────────────────────────────────────────────

  @Get('health')
  async getSystemHealth(@Req() req?: Request) {
    await this.auditView(req, 'superadmin.viewed_health');
    return this.superAdminService.getSystemHealth();
  }

  // ─── Admin Management ──────────────────────────────────────────────────────

  @Get('admins')
  async getSuperAdmins(@Req() req?: Request) {
    await this.auditView(req, 'superadmin.viewed_admins');
    return this.superAdminService.getSuperAdmins();
  }

  @Post('admins/promote')
  async promoteSuperAdmin(
    @Body() body: { email?: string },
    @Req() req: Request,
  ) {
    const actorId = (req.user as any).id;
    return this.superAdminService.promoteSuperAdmin(
      actorId,
      body?.email || '',
      (req as any).ip,
      req.headers['user-agent'],
    );
  }

  @Patch('admins/:id/revoke')
  async revokeSuperAdmin(@Param('id') id: string, @Req() req: Request) {
    const actorId = (req.user as any).id;
    return this.superAdminService.revokeSuperAdmin(
      actorId,
      id,
      (req as any).ip,
      req.headers['user-agent'],
    );
  }

  // ─── Subscriptions & Revenue ───────────────────────────────────────────────

  @Get('subscriptions')
  async getSubscriptions(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('plan') plan?: string,
    @Req() req?: Request,
  ) {
    const safePage = this.parsePositiveInt(page, 1, 10000, 'page');
    const safeLimit = this.parsePositiveInt(limit, 25, 100, 'limit');
    await this.auditView(req, 'superadmin.viewed_subscriptions');
    return this.superAdminService.getSubscriptions(safePage, safeLimit, {
      search,
      status,
      plan,
    });
  }

  // ─── Product Analytics ─────────────────────────────────────────────────────

  @Get('analytics')
  async getProductAnalytics(
    @Query('days') days?: string,
    @Req() req?: Request,
  ) {
    const safeDays = this.parsePositiveInt(days, 30, 365, 'days');
    await this.auditView(req, 'superadmin.viewed_analytics');
    return this.superAdminService.getProductAnalytics(safeDays);
  }

  // ─── Notifications ─────────────────────────────────────────────────────────

  @Get('notifications')
  async getNotifications(@Req() req?: Request) {
    await this.auditView(req, 'superadmin.viewed_notifications');
    return this.superAdminService.getNotifications();
  }

  // ─── Runtime Settings (Read-Only) ──────────────────────────────────────────

  @Get('settings')
  async getRuntimeSettings(@Req() req?: Request) {
    await this.auditView(req, 'superadmin.viewed_settings');
    return this.superAdminService.getRuntimeSettings();
  }

  // ─── Users ─────────────────────────────────────────────────────────────────

  @Get('users')
  async getAllUsers(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('role') role?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Req() req?: Request,
  ) {
    const safePage = this.parsePositiveInt(page, 1, 10000, 'page');
    const safeLimit = this.parsePositiveInt(limit, 25, 100, 'limit');
    const fromDate = this.parseOptionalDate(from, 'from');
    const toDate = this.parseOptionalDate(to, 'to');
    await this.auditView(req, 'superadmin.viewed_users');
    return this.superAdminService.getAllUsers(safePage, safeLimit, {
      search,
      status,
      role,
      from: fromDate,
      to: toDate,
    });
  }

  @Get('users/:id')
  async getUserDetail(@Param('id') id: string, @Req() req: Request) {
    const user = await this.superAdminService.getUserDetail(id);
    if (!user) throw new NotFoundException('User not found');
    await this.auditView(req, 'superadmin.viewed_user_detail', 'USER', id);
    return user;
  }

  @Patch('users/:id/status')
  async setUserStatus(
    @Param('id') id: string,
    @Body() body: { isActive?: boolean },
    @Req() req: Request,
  ) {
    if (typeof body?.isActive !== 'boolean') {
      throw new BadRequestException('isActive boolean is required.');
    }
    const actorId = (req.user as any).id;
    return this.superAdminService.setUserActiveStatus(
      actorId,
      id,
      body.isActive,
      (req as any).ip,
      req.headers['user-agent'],
    );
  }

  // ─── Organizations ─────────────────────────────────────────────────────────

  @Get('organizations')
  async getAllOrganizations(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('plan') plan?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Req() req?: Request,
  ) {
    const safePage = this.parsePositiveInt(page, 1, 10000, 'page');
    const safeLimit = this.parsePositiveInt(limit, 25, 100, 'limit');
    const fromDate = this.parseOptionalDate(from, 'from');
    const toDate = this.parseOptionalDate(to, 'to');
    await this.auditView(req, 'superadmin.viewed_organizations');
    return this.superAdminService.getAllOrganizations(safePage, safeLimit, {
      search,
      status,
      plan,
      from: fromDate,
      to: toDate,
    });
  }

  @Get('organizations/:id')
  async getOrganizationDetail(@Param('id') id: string, @Req() req: Request) {
    const org = await this.superAdminService.getOrganizationDetail(id);
    if (!org) throw new NotFoundException('Organization not found');
    await this.auditView(
      req,
      'superadmin.viewed_org_detail',
      'ORGANIZATION',
      id,
      { orgName: org.name },
    );
    return org;
  }

  // ─── Sessions ──────────────────────────────────────────────────────────────

  @Get('sessions')
  async getAllSessions(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('permission') permission?: string,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Req() req?: Request,
  ) {
    const safePage = this.parsePositiveInt(page, 1, 10000, 'page');
    const safeLimit = this.parsePositiveInt(limit, 25, 100, 'limit');
    const fromDate = this.parseOptionalDate(from, 'from');
    const toDate = this.parseOptionalDate(to, 'to');
    await this.auditView(req, 'superadmin.viewed_sessions');
    return this.superAdminService.getAllSessions(safePage, safeLimit, {
      status,
      permission,
      search,
      from: fromDate,
      to: toDate,
    });
  }

  // ─── Audit ─────────────────────────────────────────────────────────────────

  @Get('audit')
  async getGlobalAudit(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('organizationId') organizationId?: string,
    @Query('action') action?: string,
    @Query('search') search?: string,
    @Query('tab') tab?: 'org' | 'login' | 'security',
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Req() req?: Request,
  ) {
    const safePage = this.parsePositiveInt(page, 1, 10000, 'page');
    const safeLimit = this.parsePositiveInt(limit, 25, 100, 'limit');
    const start = this.parseOptionalDate(startDate, 'startDate');
    const end = this.parseOptionalDate(endDate, 'endDate');
    await this.auditView(req, 'superadmin.viewed_audit');
    return this.superAdminService.getGlobalAuditEvents(safePage, safeLimit, {
      organizationId,
      action,
      search,
      tab,
      startDate: start,
      endDate: end,
    });
  }

  // ─── Platform Admin Audit Log ──────────────────────────────────────────────

  @Get('platform-audit')
  async getPlatformAudit(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Req() req?: Request,
  ) {
    const safePage = this.parsePositiveInt(page, 1, 10000, 'page');
    const safeLimit = this.parsePositiveInt(limit, 25, 100, 'limit');
    const start = this.parseOptionalDate(startDate, 'startDate');
    const end = this.parseOptionalDate(endDate, 'endDate');
    await this.auditView(req, 'superadmin.viewed_platform_audit');
    return this.superAdminService.getPlatformAuditLog(safePage, safeLimit, {
      search,
      startDate: start,
      endDate: end,
    });
  }

  // ─── WITHUS Platform Ecosystem ─────────────────────────────────────────────

  @Get('platform-ecosystem')
  async getPlatformEcosystem(@Req() req: Request) {
    await this.auditView(req, 'superadmin.viewed_platform_ecosystem');
    return this.superAdminService.getPlatformEcosystem();
  }

  // ─── Vault Analytics ───────────────────────────────────────────────────────

  @Get('vault-analytics')
  async getVaultAnalytics(@Req() req: Request) {
    await this.auditView(req, 'superadmin.viewed_vault_analytics');
    return this.superAdminService.getVaultAnalytics();
  }
}
