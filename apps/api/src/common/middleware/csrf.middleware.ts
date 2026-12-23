import { ForbiddenException } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import * as crypto from 'crypto';

export function csrfMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  // 1. Ensure a CSRF token exists for this session
  let csrfCookie = req.cookies['sdap_csrf'];
  if (!csrfCookie) {
    csrfCookie = crypto.randomBytes(32).toString('hex');
    // Non-httpOnly so the frontend JS can read it to send it back as a header
    res.cookie('sdap_csrf', csrfCookie, {
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/',
    });
  }

  // 2. Skip verification for safe methods, auth endpoints, or extension requests with Bearer auth.
  //
  // Extension CSRF bypass requires a Bearer Authorization header to be present.
  // Bearer token auth is inherently CSRF-resistant — the browser cannot auto-inject it
  // on cross-site requests the way it can inject cookies. A malicious page sending only
  // the X-Extension-Client header (without a Bearer token) still hits CSRF verification.
  //
  // /auth/logout and /auth/refresh are excluded alongside login/register because they are
  // part of the auth flow; the extension calls them without a Bearer token.
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  const isExtensionWithBearer =
    req.header('X-Extension-Client') === 'withus-mv3' &&
    (req.header('Authorization') ?? '').startsWith('Bearer ');
  if (isExtensionWithBearer && req.cookies) {
    // Security (F-001): CSRF is skipped here only because a Bearer token can't be
    // forged cross-site, so this request must authenticate with that token — never
    // with the sdap_token cookie (the JWT extractor reads the cookie first).
    delete req.cookies['sdap_token'];
  }
  const isAuthEndpoint =
    req.path.includes('/auth/login') ||
    // Mobile Google sign-in & SSO exchange: bearerless code/ID-token exchange, sets no cookies.
    req.path.includes('/auth/google/mobile') ||
    req.path.includes('/auth/sso/mobile-exchange') ||
    // Enterprise SSO domain discovery & SAML ACS POST (verified via X.509 XML signature + InResponseTo).
    req.path.includes('/auth/sso/discover') ||
    req.path.includes('/auth/sso/saml/acs') ||
    req.path.includes('/auth/logout') ||
    req.path.includes('/auth/refresh') ||
    req.path.includes('/auth/register') ||
    req.path.includes('/auth/forgot-password') ||
    req.path.includes('/auth/reset-password') ||
    req.path.endsWith('/auth/email-otp/request') ||
    req.path.endsWith('/auth/email-otp/verify');

  // Gateway return URLs and webhooks are public endpoints — gateways never send a CSRF token.
  // billing/return & billing/razorpay/return: browser redirects after payment.
  // billing/webhook & billing/razorpay/webhook: server-to-server POSTs (verified separately via Basic Auth / HMAC).
  // [HDFC CODE PRESERVED FOR FUTURE USE]
  const isGatewayEndpoint =
    req.path.includes('/billing/return') ||
    req.path.includes('/billing/webhook') ||
    req.path.includes('/billing/razorpay/return') ||
    req.path.includes('/billing/razorpay/webhook');

  // Remote MCP protocol & OAuth 2.1 endpoints:
  // - /mcp: Bearer-only endpoint (cookies are stripped below so browser CSRF cannot ride on sdap_token).
  // - /mcp/oauth/register & /mcp/oauth/token: standard public RFC 7591 DCR & RFC 6749 PKCE token endpoints.
  // Note: /mcp/oauth/authorize & /organizations/:orgId/mcp/* STILL require full browser CSRF verification.
  const isMcpProtocolOrTokenEndpoint =
    req.path === '/api/v1/mcp' ||
    req.path === '/mcp' ||
    req.path.endsWith('/mcp/oauth/register') ||
    req.path.endsWith('/mcp/oauth/token');

  if (isMcpProtocolOrTokenEndpoint && req.cookies) {
    delete req.cookies['sdap_token'];
  }

  if (
    safeMethods.includes(req.method) ||
    isExtensionWithBearer ||
    isAuthEndpoint ||
    isGatewayEndpoint ||
    isMcpProtocolOrTokenEndpoint
  ) {
    return next();
  }

  // 3. Verify the CSRF token on state-changing methods
  const csrfHeader = req.header('X-CSRF-Token');
  if (!csrfHeader) {
    throw new ForbiddenException('CSRF token missing');
  }

  // Use constant-time comparison to prevent timing attacks
  try {
    const cookieBuffer = Buffer.from(csrfCookie, 'utf8');
    const headerBuffer = Buffer.from(csrfHeader, 'utf8');

    if (
      cookieBuffer.length !== headerBuffer.length ||
      !crypto.timingSafeEqual(cookieBuffer, headerBuffer)
    ) {
      throw new Error();
    }
  } catch {
    throw new ForbiddenException('Invalid CSRF token');
  }

  next();
}
