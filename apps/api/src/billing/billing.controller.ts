import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { BillingService, isMobileOrderId } from './billing.service';
import { HdfcWebhookGuard } from './hdfc/hdfc-webhook.guard';
import { InitiateBillingDto, CancelSubscriptionDto } from './dto/billing.dto';
import { EntitlementService } from './subscription/entitlement.service';
import type {
  HdfcReturnUrlParams,
  HdfcWebhookPayload,
} from './hdfc/hdfc-types';

/**
 * BillingController
 *
 * Routes:
 *   POST /organizations/:orgId/billing/initiate   [JWT]         — start payment
 *   GET  /organizations/:orgId/billing/status     [JWT]         — get subscription state
 *   POST /organizations/:orgId/billing/cancel     [JWT, OWNER]  — cancel subscription
 *   GET  /billing/return                          [PUBLIC]      — HDFC return URL handler
 *   POST /billing/webhook                         [Basic Auth]  — HDFC webhook receiver
 *
 * Security note:
 *   - /billing/return and /billing/webhook are intentionally PUBLIC routes
 *     (HDFC calls them server-to-server, no JWT available)
 *   - Webhook is protected by HdfcWebhookGuard (Basic Auth)
 *   - Return URL is protected by HMAC signature verification inside BillingService
 */
@Controller()
export class BillingController {
  constructor(
    private readonly billingService: BillingService,
    private readonly entitlementService: EntitlementService,
  ) {}

  // ─── Org-scoped routes (JWT protected) ─────────────────────────────────────

  @UseGuards(JwtAuthGuard)
  @Post('organizations/:orgId/billing/initiate')
  async initiatePayment(
    @Param('orgId') orgId: string,
    @Body() dto: InitiateBillingDto,
    @Req() req: Request & { user: { userId: string; email: string } },
    @Query('client') client?: string,
  ) {
    return this.billingService.initiatePayment(
      orgId,
      req.user.email,
      dto.plan,
      dto.billingCycle,
      dto.phone,
      { mobile: client === 'mobile' },
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('organizations/:orgId/billing/status')
  async getStatus(@Param('orgId') orgId: string) {
    return this.billingService.getStatus(orgId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('organizations/:orgId/billing/payments/:orderId')
  async getPaymentReceipt(
    @Param('orgId') orgId: string,
    @Param('orderId') orderId: string,
    @Req() req: Request & { user: { id: string; userId?: string } },
  ) {
    return this.billingService.getPaymentReceipt(
      orgId,
      req.user.id ?? req.user.userId,
      orderId,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post('organizations/:orgId/billing/cancel')
  async cancelSubscription(
    @Param('orgId') orgId: string,
    @Body() dto: CancelSubscriptionDto,
  ) {
    return this.billingService.cancelSubscription(
      orgId,
      dto.reason ?? 'User requested cancellation',
    );
  }

  /**
   * POST /organizations/:orgId/billing/dev/force-expire
   * DEV/UAT ONLY: Immediately expires a paid or cancelled subscription.
   * This is used to test the FREE downgrade and compliance popup flows
   * without waiting for the actual billing cycle to end.
   */
  @UseGuards(JwtAuthGuard)
  @Post('organizations/:orgId/billing/dev/force-expire')
  async forceExpireSubscription(@Param('orgId') orgId: string) {
    return this.billingService.forceExpireSubscription(orgId);
  }

  /**
   * GET /organizations/:orgId/billing/compliance
   * Returns the current complianceState, selectedPlatforms, and plan.
   * Called by the frontend ComplianceGate on every authenticated page load.
   */
  @UseGuards(JwtAuthGuard)
  @Get('organizations/:orgId/billing/compliance')
  async getComplianceStatus(@Param('orgId') orgId: string) {
    return this.entitlementService.getComplianceStatus(orgId);
  }

  /**
   * POST /organizations/:orgId/billing/compliance/confirm
   * Validates and stores exactly 2 platform selections for a FREE org.
   * Sets complianceState=COMPLIANT and selectionLockedUntil=now+15days.
   * Body: { platforms: ["GITHUB", "VERCEL"] }
   */
  @UseGuards(JwtAuthGuard)
  @Post('organizations/:orgId/billing/compliance/confirm')
  async confirmPlatformSelection(
    @Param('orgId') orgId: string,
    @Body() body: { platforms: string[] },
    @Req() req?: Request & { user?: { id?: string; userId?: string } },
  ) {
    const actorUserId = req?.user?.id ?? req?.user?.userId;
    await this.entitlementService.confirmPlatformSelection(
      orgId,
      body.platforms ?? [],
      actorUserId,
    );
    return { success: true };
  }

  // ─── Public routes (no JWT — HDFC server-to-server) ────────────────────────

  /**
   * HDFC Return URL handler.
   * HDFC redirects the customer here after payment completes.
   * Verifies HMAC, calls Order Status, then redirects the browser to the app.
   * Must be HTTPS — UAT uses the Render API URL.
   */
  @Post('billing/return')
  async handleReturn(
    @Body() bodyParams: HdfcReturnUrlParams,
    @Query() queryParams: HdfcReturnUrlParams,
    @Res() res: Response,
  ) {
    const params =
      Object.keys(bodyParams || {}).length > 0 ? bodyParams : queryParams;
    return this.redirectAfterReturn(params, res);
  }

  /**
   * GET variant of the return URL (some gateway flows redirect with a query string).
   * Must be its own handler: stacking @Get and @Post on one method makes the
   * last-applied decorator overwrite the route metadata, so only POST was registered.
   */
  @Get('billing/return')
  async handleReturnGet(
    @Query() queryParams: HdfcReturnUrlParams,
    @Res() res: Response,
  ) {
    return this.redirectAfterReturn(queryParams, res);
  }

  private async redirectAfterReturn(
    params: HdfcReturnUrlParams,
    res: Response,
  ) {
    const result = await this.billingService.handleReturn(params);
    // Redirect customer browser to frontend pricing page
    const appUrl = process.env.APP_URL ?? 'http://localhost:3000';
    // Mobile-app checkouts go to a static page that reopens the app (same query; the app re-checks status itself)
    const path = isMobileOrderId(result.orderId)
      ? result.redirectPath.replace(/^\/pricing/, '/m/billing-return.html')
      : result.redirectPath;
    return res.redirect(`${appUrl}${path}`);
  }

  /**
   * HDFC Webhook receiver.
   * Protected by HdfcWebhookGuard (Basic Auth — HDFC_WEBHOOK_USERNAME/PASSWORD).
   * Must return HTTP 200 — HDFC retries until it receives 200.
   * Processing is fully idempotent.
   */
  @UseGuards(HdfcWebhookGuard)
  @Post('billing/webhook')
  @HttpCode(HttpStatus.OK)
  async handleWebhook(@Body() payload: HdfcWebhookPayload) {
    await this.billingService.handleWebhook(payload);
    return { received: true };
  }
}
