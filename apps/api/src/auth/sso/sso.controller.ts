import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  DiscoverSsoDto,
  DiscoverSsoSchema,
  Permission,
  UpsertOrganizationSsoDto,
  UpsertOrganizationSsoSchema,
} from '@repo/types';
import { OrganizationContext } from '../../authorization/decorators/organization-context.decorator';
import { RequirePermissions } from '../../authorization/decorators/require-permissions.decorator';
import { PermissionsGuard } from '../../authorization/guards/permissions.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { RequestWithUser } from '../../common/interfaces/request-with-user.interface';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuthService, GoogleOAuthError } from '../auth.service';
import { EnterpriseSsoService } from './enterprise-sso.service';

const SSO_STATE_COOKIE = 'sdap_oauth_state';
const SSO_STATE_COOKIE_PATH = '/api/v1/auth';

@ApiTags('Enterprise SSO')
@Controller()
export class SsoController {
  private readonly logger = new Logger(SsoController.name);

  constructor(
    private readonly ssoService: EnterpriseSsoService,
    private readonly authService: AuthService,
  ) {}

  private setAuthCookies(
    res: Response,
    accessToken: string,
    refreshToken: string,
  ) {
    const isProd = process.env.NODE_ENV === 'production';
    res.cookie('sdap_token', accessToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      path: '/',
      maxAge: 60 * 60 * 1000,
    });
    res.cookie('sdap_refresh_token', refreshToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      path: '/api/v1/auth/refresh',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }

  private errorCode(err: unknown): string {
    return err instanceof GoogleOAuthError ? err.code : 'sso_failed';
  }

  // ─── Organization Admin Config Routes (OWNER only) ─────────────────────────

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @OrganizationContext('orgId')
  @RequirePermissions(Permission.ORGANIZATION_UPDATE)
  @Get('organizations/:orgId/sso')
  @ApiOperation({ summary: 'Get Enterprise SSO configuration for workspace' })
  getOrgSsoConfig(@Param('orgId') orgId: string) {
    return this.ssoService.getOrganizationSsoConfig(orgId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @OrganizationContext('orgId')
  @RequirePermissions(Permission.ORGANIZATION_UPDATE)
  @Put('organizations/:orgId/sso')
  @ApiOperation({ summary: 'Create or update Enterprise OIDC/SAML SSO config' })
  upsertOrgSsoConfig(
    @Param('orgId') orgId: string,
    @Req() req: RequestWithUser,
    @Body(new ZodValidationPipe(UpsertOrganizationSsoSchema))
    dto: UpsertOrganizationSsoDto,
  ) {
    return this.ssoService.upsertOrganizationSsoConfig(orgId, req.user.id, dto);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @OrganizationContext('orgId')
  @RequirePermissions(Permission.ORGANIZATION_UPDATE)
  @Delete('organizations/:orgId/sso')
  @ApiOperation({
    summary: 'Delete Enterprise SSO configuration for workspace',
  })
  deleteOrgSsoConfig(
    @Param('orgId') orgId: string,
    @Req() req: RequestWithUser,
  ) {
    return this.ssoService.deleteOrganizationSsoConfig(orgId, req.user.id);
  }

  // ─── Public SSO Metadata & Login Flows ─────────────────────────────────────

  @Get('auth/sso/saml/metadata/:orgId')
  @ApiOperation({ summary: 'SAML 2.0 Service Provider Metadata XML' })
  getSamlMetadata(@Param('orgId') orgId: string, @Res() res: Response) {
    if (!orgId || !/^[a-f0-9-]{36}$/i.test(orgId)) {
      throw new BadRequestException('Invalid organization identifier');
    }
    const xml = this.ssoService.getSamlMetadataXml(orgId);
    res.setHeader(
      'Content-Type',
      'application/samlmetadata+xml; charset=utf-8',
    );
    return res.status(HttpStatus.OK).send(xml);
  }

  @Post('auth/sso/discover')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Discover Enterprise SSO configuration for email' })
  discover(
    @Body(new ZodValidationPipe(DiscoverSsoSchema)) dto: DiscoverSsoDto,
    @Query('redirect') redirect?: string,
    @Query('client') client?: string,
  ) {
    return this.ssoService.discoverByEmail(dto.email, redirect, client);
  }

  @Get('auth/sso/oidc/login')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Initiate Enterprise OIDC login flow' })
  async initiateOidc(
    @Query('domain') domain: string,
    @Query('redirect') redirect: string,
    @Query('client') client: string,
    @Res() res: Response,
  ) {
    try {
      const { url, csrf } = await this.ssoService.initiateOidcLogin(
        domain,
        redirect,
        client,
      );
      res.cookie(SSO_STATE_COOKIE, csrf, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: SSO_STATE_COOKIE_PATH,
        maxAge: 10 * 60 * 1000,
      });
      return res.redirect(url);
    } catch (err: unknown) {
      return res.redirect(`/login?error=${this.errorCode(err)}`);
    }
  }

  @Get('auth/sso/oidc/callback')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Handle Enterprise OIDC callback' })
  async handleOidcCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Req() req: Request,
    @Res() res: Response,
    @Ip() ip: string,
  ) {
    const expectedCsrf: string | undefined = (req as any).cookies?.[
      SSO_STATE_COOKIE
    ];
    res.clearCookie(SSO_STATE_COOKIE, { path: SSO_STATE_COOKIE_PATH });

    if (error) {
      const codeStr =
        error === 'access_denied' ? 'sso_cancelled' : 'sso_failed';
      return res.redirect(`/login?error=${codeStr}`);
    }

    try {
      const result = await this.ssoService.handleOidcCallback(
        code,
        state,
        expectedCsrf,
        ip,
        req.headers['user-agent'],
      );
      if (result.client === 'mobile') {
        const exchangeCode = await this.authService.issueMobileExchangeCode({
          userId: result.userId,
          redirect: result.redirect,
          isNewUser: result.isNewUser,
          preferredOrganizationId: result.preferredOrganizationId,
          provider: 'oidc',
        });
        return res.redirect(
          `/m/oauth-callback.html?sso_code=${encodeURIComponent(exchangeCode)}&provider=oidc`,
        );
      }

      this.setAuthCookies(res, result.accessToken, result.refreshToken);
      const params = new URLSearchParams({
        provider: 'oidc',
        redirect: result.redirect,
      });
      if (result.isNewUser) params.set('new', '1');
      if (result.preferredOrganizationId) {
        params.set('orgId', result.preferredOrganizationId);
      }
      return res.redirect(`/auth/callback/sso?${params.toString()}`);
    } catch (err: unknown) {
      if (!(err instanceof GoogleOAuthError)) {
        this.logger.error('OIDC callback failed', err as Error);
      }
      return res.redirect(`/login?error=${this.errorCode(err)}`);
    }
  }

  @Get('auth/sso/saml/login')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Initiate Enterprise SAML 2.0 login flow' })
  async initiateSaml(
    @Query('domain') domain: string,
    @Query('redirect') redirect: string,
    @Query('client') client: string,
    @Res() res: Response,
  ) {
    try {
      const { url } = await this.ssoService.initiateSamlLogin(
        domain,
        redirect,
        client,
      );
      return res.redirect(url);
    } catch (err: unknown) {
      return res.redirect(`/login?error=${this.errorCode(err)}`);
    }
  }

  @Post('auth/sso/saml/acs')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Handle SAML 2.0 Assertion Consumer Service POST' })
  async handleSamlAcs(
    @Body() body: { SAMLResponse?: string; RelayState?: string },
    @Req() req: Request,
    @Res() res: Response,
    @Ip() ip: string,
  ) {
    try {
      const result = await this.ssoService.handleSamlAcs(
        body,
        ip,
        req.headers['user-agent'],
      );
      if (result.client === 'mobile') {
        const exchangeCode = await this.authService.issueMobileExchangeCode({
          userId: result.userId,
          redirect: result.redirect,
          isNewUser: result.isNewUser,
          preferredOrganizationId: result.preferredOrganizationId,
          provider: 'saml',
        });
        return res.redirect(
          `/m/oauth-callback.html?sso_code=${encodeURIComponent(exchangeCode)}&provider=saml`,
        );
      }

      this.setAuthCookies(res, result.accessToken, result.refreshToken);
      const params = new URLSearchParams({
        provider: 'saml',
        redirect: result.redirect,
      });
      if (result.isNewUser) params.set('new', '1');
      if (result.preferredOrganizationId) {
        params.set('orgId', result.preferredOrganizationId);
      }
      return res.redirect(`/auth/callback/sso?${params.toString()}`);
    } catch (err: unknown) {
      if (!(err instanceof GoogleOAuthError)) {
        this.logger.error('SAML ACS handling failed', err as Error);
      }
      return res.redirect(`/login?error=${this.errorCode(err)}`);
    }
  }

  @Post('auth/sso/mobile-exchange')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Exchange single-use mobile SSO code for session' })
  exchangeMobileCode(
    @Body() body: { code?: unknown },
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    if (typeof body?.code !== 'string') {
      throw new BadRequestException('Invalid SSO exchange code');
    }
    return this.authService.redeemMobileExchangeCode(
      body.code,
      ip,
      req.headers['user-agent'],
    );
  }
}
