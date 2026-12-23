import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AuthController } from './auth.controller';
import { AuthService, GoogleOAuthError } from './auth.service';
import { csrfMiddleware } from '../common/middleware/csrf.middleware';

describe('AuthController', () => {
  let controller: AuthController;

  const mockAuthService = {
    register: jest.fn().mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
      user: { id: 'user-1', email: 'test@test.com', fullName: 'Test' },
      organization: { id: 'org-1', name: 'Corp' },
    }),
    login: jest
      .fn()
      .mockResolvedValue({ accessToken: 'access', refreshToken: 'refresh' }),
    refresh: jest.fn().mockResolvedValue({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
    }),
    logout: jest.fn().mockResolvedValue({ success: true }),
    getAvailableProviders: jest.fn().mockReturnValue({
      google: true,
      microsoft: true,
      github: true,
      enterpriseSso: true,
    }),
    buildGoogleAuthUrl: jest.fn().mockReturnValue({
      url: 'https://accounts.google.com/o/oauth2/v2/auth?state=s',
      csrf: 'aaa',
    }),
    handleGoogleAuth: jest.fn().mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
      redirect: '/vaults',
      isNewUser: true,
    }),
    buildMicrosoftAuthUrl: jest.fn().mockReturnValue({
      url: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?state=s',
      csrf: 'ms-csrf',
    }),
    handleMicrosoftAuth: jest.fn().mockResolvedValue({
      accessToken: 'ms-access',
      refreshToken: 'ms-refresh',
      redirect: '/dashboard',
      isNewUser: false,
    }),
    buildGithubAuthUrl: jest.fn().mockReturnValue({
      url: 'https://github.com/login/oauth/authorize?state=s',
      csrf: 'gh-csrf',
    }),
    handleGithubAuth: jest.fn().mockResolvedValue({
      accessToken: 'gh-access',
      refreshToken: 'gh-refresh',
      redirect: '/vaults',
      isNewUser: true,
    }),
    issueMobileExchangeCode: jest.fn().mockResolvedValue('mobile-code-123'),
    requestEmailOtp: jest.fn().mockResolvedValue({
      success: true,
      message: 'If that email is registered, we sent a 6-digit sign-in code.',
      cooldownSeconds: 60,
    }),
    verifyEmailOtp: jest.fn().mockResolvedValue({
      accessToken: 'otp-access',
      refreshToken: 'otp-refresh',
      user: {
        id: 'user-1',
        email: 'test@test.com',
        fullName: 'Test User',
        isSuperAdmin: false,
      },
      organization: { id: 'org-1', name: 'Corp', role: 'OWNER' },
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: mockAuthService }],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('register() should call authService.register', async () => {
    const dto = {
      email: 'test@test.com',
      password: 'password123',
      fullName: 'Test',
      companyName: 'Corp',
    };
    const mockReq = { headers: { 'user-agent': 'jest' } } as any;
    const mockRes = { cookie: jest.fn() } as any;
    const result = await controller.register(
      dto,
      mockReq,
      mockRes,
      '127.0.0.1',
    );
    expect(mockAuthService.register).toHaveBeenCalledWith(
      dto,
      '127.0.0.1',
      'jest',
    );
    expect(result.accessToken).toBe('access');
  });

  it('login() should call authService.login', async () => {
    const dto = { email: 'test@test.com', password: 'password123' };
    const mockReq = { headers: { 'user-agent': 'jest' } } as any;
    const mockRes = { cookie: jest.fn() } as any;
    const result = await controller.login(dto, mockReq, mockRes, '127.0.0.1');
    expect(mockAuthService.login).toHaveBeenCalledWith(
      dto,
      '127.0.0.1',
      'jest',
      false,
    );
    expect(result.accessToken).toBe('access');
  });

  it('login() should identify extension client via X-Extension-Client header', async () => {
    const dto = { email: 'test@test.com', password: 'password123' };
    const mockReq = {
      headers: { 'user-agent': 'jest', 'x-extension-client': 'withus-mv3' },
    } as any;
    const mockRes = { cookie: jest.fn() } as any;
    await controller.login(dto, mockReq, mockRes, '127.0.0.1');
    expect(mockAuthService.login).toHaveBeenCalledWith(
      dto,
      '127.0.0.1',
      'jest',
      true,
    );
  });

  it('logout() should call authService.logout', async () => {
    const dto = { refreshToken: 'my-token' };
    const mockRes = { clearCookie: jest.fn() } as any;
    const result = await controller.logout(
      dto,
      { cookies: {} } as any,
      mockRes,
    );
    expect(mockAuthService.logout).toHaveBeenCalledWith('my-token');
    expect(result.success).toBe(true);
  });

  describe('googleCallback()', () => {
    const state = (csrf: string, redirect = '/vaults') =>
      Buffer.from(JSON.stringify({ csrf, redirect })).toString('base64url');
    const mockRes = () =>
      ({
        cookie: jest.fn(),
        clearCookie: jest.fn(),
        redirect: jest.fn(),
      }) as any;
    const mockReq = (csrf?: string) =>
      ({
        headers: { 'user-agent': 'jest' },
        cookies: csrf ? { sdap_oauth_state: csrf } : {},
      }) as any;

    it('should reject when state nonce does not match the cookie', async () => {
      const res = mockRes();
      await controller.googleCallback(
        'code',
        state('aaa'),
        undefined as any,
        mockReq('bbb'),
        res,
        '127.0.0.1',
      );
      expect(mockAuthService.handleGoogleAuth).not.toHaveBeenCalled();
      expect(res.redirect).toHaveBeenCalledWith(
        '/login?error=google_state_mismatch',
      );
    });

    it('should reject when the state cookie is missing', async () => {
      const res = mockRes();
      await controller.googleCallback(
        'code',
        state('aaa'),
        undefined as any,
        mockReq(),
        res,
        '127.0.0.1',
      );
      expect(mockAuthService.handleGoogleAuth).not.toHaveBeenCalled();
      expect(res.redirect).toHaveBeenCalledWith(
        '/login?error=google_state_mismatch',
      );
    });

    it('should map a Google denial to google_cancelled', async () => {
      const res = mockRes();
      await controller.googleCallback(
        undefined as any,
        state('aaa'),
        'access_denied',
        mockReq('aaa'),
        res,
        '127.0.0.1',
      );
      expect(res.redirect).toHaveBeenCalledWith(
        '/login?error=google_cancelled',
      );
    });

    it('should set session cookies and hand off to the callback page on success', async () => {
      const res = mockRes();
      await controller.googleCallback(
        'code',
        state('aaa'),
        undefined as any,
        mockReq('aaa'),
        res,
        '127.0.0.1',
      );
      expect(mockAuthService.handleGoogleAuth).toHaveBeenCalledWith(
        'code',
        '/vaults',
        '127.0.0.1',
        'jest',
      );
      expect(res.cookie).toHaveBeenCalledWith(
        'sdap_token',
        'access',
        expect.any(Object),
      );
      expect(res.redirect).toHaveBeenCalledWith(
        '/auth/callback/google?redirect=%2Fvaults&new=1',
      );
    });

    it('should only expose error codes, never raw messages', async () => {
      const res = mockRes();
      mockAuthService.handleGoogleAuth.mockRejectedValueOnce(
        new Error('Prisma: connection refused'),
      );
      await controller.googleCallback(
        'code',
        state('aaa'),
        undefined as any,
        mockReq('aaa'),
        res,
        '127.0.0.1',
      );
      expect(res.redirect).toHaveBeenCalledWith(
        '/login?error=google_failed&redirect=%2Fvaults',
      );

      mockAuthService.handleGoogleAuth.mockRejectedValueOnce(
        new GoogleOAuthError('account_disabled'),
      );
      await controller.googleCallback(
        'code',
        state('aaa'),
        undefined as any,
        mockReq('aaa'),
        res,
        '127.0.0.1',
      );
      expect(res.redirect).toHaveBeenLastCalledWith(
        '/login?error=account_disabled&redirect=%2Fvaults',
      );
    });
  });

  describe('providers & Microsoft / GitHub OAuth', () => {
    const state = (csrf: string, redirect = '/vaults', client?: string) =>
      Buffer.from(
        JSON.stringify({ csrf, redirect, ...(client ? { client } : {}) }),
      ).toString('base64url');
    const mockReq = (cookieName: string, csrf?: string) =>
      ({
        cookies: csrf ? { [cookieName]: csrf } : {},
        headers: { 'user-agent': 'jest' },
      }) as any;
    const mockRes = () =>
      ({
        cookie: jest.fn(),
        clearCookie: jest.fn(),
        redirect: jest.fn(),
      }) as any;

    it('providers() returns configured external provider availability', () => {
      const result = controller.providers();
      expect(mockAuthService.getAvailableProviders).toHaveBeenCalled();
      expect(result).toEqual({
        google: true,
        microsoft: true,
        github: true,
        enterpriseSso: true,
      });
    });

    it('microsoftAuth() sets CSRF cookie and redirects to Microsoft consent screen', () => {
      const res = mockRes();
      controller.microsoftAuth('/vaults', '', res);
      expect(mockAuthService.buildMicrosoftAuthUrl).toHaveBeenCalledWith(
        '/vaults',
        '',
      );
      expect(res.cookie).toHaveBeenCalledWith(
        'sdap_ms_oauth_state',
        'ms-csrf',
        expect.objectContaining({
          httpOnly: true,
          path: '/api/v1/auth/microsoft',
        }),
      );
      expect(res.redirect).toHaveBeenCalledWith(
        'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?state=s',
      );
    });

    it('microsoftCallback() rejects mismatched CSRF cookie', async () => {
      const res = mockRes();
      await controller.microsoftCallback(
        'code',
        state('aaa'),
        undefined as any,
        mockReq('sdap_ms_oauth_state', 'bbb'),
        res,
        '127.0.0.1',
      );
      expect(res.redirect).toHaveBeenCalledWith(
        '/login?error=microsoft_state_mismatch',
      );
      expect(mockAuthService.handleMicrosoftAuth).not.toHaveBeenCalled();
    });

    it('microsoftCallback() sets cookies and redirects to /auth/callback/sso on web success', async () => {
      const res = mockRes();
      await controller.microsoftCallback(
        'code',
        state('aaa'),
        undefined as any,
        mockReq('sdap_ms_oauth_state', 'aaa'),
        res,
        '127.0.0.1',
      );
      expect(mockAuthService.handleMicrosoftAuth).toHaveBeenCalledWith(
        'code',
        '/vaults',
        'aaa',
        '127.0.0.1',
        'jest',
      );
      expect(res.cookie).toHaveBeenCalledWith(
        'sdap_token',
        'ms-access',
        expect.any(Object),
      );
      expect(res.redirect).toHaveBeenCalledWith(
        '/auth/callback/sso?provider=microsoft&redirect=%2Fdashboard',
      );
    });

    it('microsoftCallback() exchanges into mobile callback when client=mobile', async () => {
      const res = mockRes();
      await controller.microsoftCallback(
        'code',
        state('aaa', '/dashboard', 'mobile'),
        undefined as any,
        mockReq('sdap_ms_oauth_state', 'aaa'),
        res,
        '127.0.0.1',
      );
      expect(mockAuthService.issueMobileExchangeCode).toHaveBeenCalled();
      expect(res.redirect).toHaveBeenCalledWith(
        '/m/oauth-callback.html?sso_code=mobile-code-123&provider=microsoft',
      );
    });

    it('githubAuth() sets CSRF cookie and githubCallback() handles access_denied and success', async () => {
      const resInit = mockRes();
      controller.githubAuth('/vaults', '', resInit);
      expect(resInit.cookie).toHaveBeenCalledWith(
        'sdap_gh_oauth_state',
        'gh-csrf',
        expect.objectContaining({
          httpOnly: true,
          path: '/api/v1/auth/github',
        }),
      );

      const resDenied = mockRes();
      await controller.githubCallback(
        '',
        '',
        'access_denied',
        mockReq('sdap_gh_oauth_state'),
        resDenied,
        '127.0.0.1',
      );
      expect(resDenied.redirect).toHaveBeenCalledWith(
        '/login?error=github_cancelled',
      );

      const resOk = mockRes();
      await controller.githubCallback(
        'gh-code',
        state('bbb'),
        undefined as any,
        mockReq('sdap_gh_oauth_state', 'bbb'),
        resOk,
        '127.0.0.1',
      );
      expect(resOk.redirect).toHaveBeenCalledWith(
        '/auth/callback/sso?provider=github&redirect=%2Fvaults&new=1',
      );
    });
  });

  describe('Email OTP HTTP + CSRF + ZodValidationPipe integration', () => {
    it('allows exact email-otp routes without CSRF, enforces Zod + cookies, and blocks prefix-bypass paths', async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [AuthController],
        providers: [{ provide: AuthService, useValue: mockAuthService }],
      }).compile();
      const app = moduleRef.createNestApplication();
      app.setGlobalPrefix('api/v1');
      app.use((req: any, _res: any, next: any) => {
        req.cookies = req.cookies || {};
        next();
      });
      app.use(csrfMiddleware);
      await app.init();

      try {
        // 1. Bad email rejected with 400 by ZodValidationPipe
        await request(app.getHttpServer())
          .post('/api/v1/auth/email-otp/request')
          .send({ email: 'not-an-email' })
          .expect(400);

        // 2. Valid email trimmed + lowercased and passes through with @Ip()
        const reqRes = await request(app.getHttpServer())
          .post('/api/v1/auth/email-otp/request')
          .send({ email: '  Test@Test.com ' })
          .expect(200);
        expect(reqRes.body.success).toBe(true);
        expect(mockAuthService.requestEmailOtp).toHaveBeenCalledWith(
          'test@test.com',
          expect.any(String),
        );

        // 3. Non-6-digit code rejected with 400
        await request(app.getHttpServer())
          .post('/api/v1/auth/email-otp/verify')
          .send({ email: 'test@test.com', code: '12ab56' })
          .expect(400);

        // 4. Web verify sets httpOnly session cookies
        const webRes = await request(app.getHttpServer())
          .post('/api/v1/auth/email-otp/verify')
          .send({ email: 'Test@Test.com', code: '123456' })
          .expect(200);
        expect(mockAuthService.verifyEmailOtp).toHaveBeenCalledWith(
          'test@test.com',
          '123456',
          expect.any(String),
          undefined,
          false,
        );
        const setCookies = (webRes.headers['set-cookie'] ?? []) as string[];
        expect(setCookies.some((c) => c.startsWith('sdap_token='))).toBe(true);
        expect(
          setCookies.some((c) => c.startsWith('sdap_refresh_token=')),
        ).toBe(true);

        // 5. Extension client receives JSON tokens without setting browser session cookies
        const extRes = await request(app.getHttpServer())
          .post('/api/v1/auth/email-otp/verify')
          .set('x-extension-client', 'withus-mv3')
          .send({ email: 'test@test.com', code: '123456' })
          .expect(200);
        const extCookies = (extRes.headers['set-cookie'] ?? []) as string[];
        expect(extCookies.some((c) => c.startsWith('sdap_token='))).toBe(false);
        expect(extRes.body.accessToken).toBe('otp-access');

        // 6. Tightened endsWith() blocks CSRF bypass on lookalike paths
        await request(app.getHttpServer())
          .post('/api/v1/auth/email-otp/verify/evil')
          .send({ email: 'test@test.com', code: '123456' })
          .expect(403);
      } finally {
        await app.close();
      }
    });
  });
});
