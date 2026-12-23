import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { TokenService } from './token.service';
import { PrismaService } from '../prisma/prisma.service';
import { MailerService } from '../notifications/mailer.service';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import { isDeepStrictEqual } from 'util';

describe('AuthService', () => {
  let service: AuthService;
  let _usersService: UsersService;
  let _tokenService: TokenService;
  let _prisma: PrismaService;

  const mockUsersService = {
    findByEmail: jest.fn(),
    create: jest.fn(),
  };

  const mockTokenService = {
    generateAccessToken: jest.fn().mockReturnValue('mock-access-token'),
  };

  const mockPrismaService: any = {
    refreshToken: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    organization: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'org-1', name: 'Test Org' }),
    },
    user: {
      create: jest.fn().mockResolvedValue({
        id: '1',
        email: 'new@test.com',
        fullName: 'Test User',
      }),
      update: jest.fn().mockResolvedValue({ id: '1' }),
    },
    organizationMember: {
      create: jest.fn(),
      findFirst: jest
        .fn()
        .mockResolvedValue({ organization: { id: 'org-1', name: 'Test Org' } }),
    },
    $transaction: jest.fn(async (cb) => {
      if (typeof cb === 'function') {
        return cb(mockPrismaService);
      }
      return Promise.all(cb);
    }),
  };

  const mockMailerService = {
    send: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsersService },
        { provide: TokenService, useValue: mockTokenService },
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: MailerService, useValue: mockMailerService },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn(
              (key: string) =>
                ({
                  GOOGLE_CLIENT_ID: 'test-client-id',
                  VAULT_ENCRYPTION_KEY: 'test-vault-key-0123456789abcdef0123',
                })[key],
            ),
          },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    _usersService = module.get<UsersService>(UsersService);
    _tokenService = module.get<TokenService>(TokenService);
    _prisma = module.get<PrismaService>(PrismaService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('register()', () => {
    it('should throw BadRequestException if email already exists', async () => {
      mockUsersService.findByEmail.mockResolvedValue({
        id: '1',
        email: 'test@test.com',
      });

      await expect(
        service.register({
          email: 'test@test.com',
          password: 'password123',
          fullName: 'Test User',
          companyName: 'Acme Corp',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should create user, org, and member and return tokens', async () => {
      mockUsersService.findByEmail.mockResolvedValue(null);

      const result = await service.register({
        email: 'new@test.com',
        password: 'password123',
        fullName: 'Test User',
        companyName: 'Acme Corp',
      });
      expect(result.accessToken).toBe('mock-access-token');
      expect(result.refreshToken).toBeDefined();
      expect(result.user).toBeDefined();
      expect(result.organization).toBeDefined();
      expect(mockPrismaService.$transaction).toHaveBeenCalled();
      expect(mockPrismaService.user.create).toHaveBeenCalled();
      expect(mockPrismaService.organization.create).toHaveBeenCalled();
      expect(mockPrismaService.organizationMember.create).toHaveBeenCalled();
    });
  });

  describe('login()', () => {
    it('should throw UnauthorizedException for non-existent user', async () => {
      mockUsersService.findByEmail.mockResolvedValue(null);

      await expect(
        service.login({ email: 'ghost@test.com', password: 'password' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException for inactive user', async () => {
      mockUsersService.findByEmail.mockResolvedValue({
        id: '1',
        email: 'test@test.com',
        isActive: false,
        deletedAt: null,
        passwordHash: 'hash',
      });

      await expect(
        service.login({ email: 'test@test.com', password: 'wrong' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should revoke previous web sessions with SESSION_DISPLACED when a new web login occurs', async () => {
      const { HashService } = require('@repo/security');
      const validHash = await HashService.hash('password123');
      mockUsersService.findByEmail.mockResolvedValue({
        id: 'user-1',
        email: 'test@test.com',
        isActive: true,
        deletedAt: null,
        passwordHash: validHash,
      });

      await service.login(
        { email: 'test@test.com', password: 'password123' },
        '1.2.3.4',
        'Mozilla',
        false,
      );

      expect(mockPrismaService.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId: 'user-1',
            isRevoked: false,
            NOT: { deviceInfo: { path: ['client'], equals: 'extension' } },
          }),
          data: expect.objectContaining({
            isRevoked: true,
            replacedByTokenId: 'SESSION_DISPLACED',
          }),
        }),
      );
    });
  });

  describe('logout()', () => {
    it('should revoke the refresh token', async () => {
      mockPrismaService.refreshToken.updateMany.mockResolvedValue({ count: 1 });
      const result = await service.logout('raw-token');
      expect(result.success).toBe(true);
      expect(mockPrismaService.refreshToken.updateMany).toHaveBeenCalled();
    });
  });

  describe('buildGoogleAuthUrl()', () => {
    it('should generate a Google OAuth URL with a CSRF nonce bound to state', () => {
      const originalAppUrl = process.env.APP_URL;
      delete process.env.APP_URL;
      try {
        const { url, csrf } = service.buildGoogleAuthUrl('/vaults');
        expect(url).toContain('https://accounts.google.com/o/oauth2/v2/auth');
        expect(url).toContain('response_type=code');
        expect(url).toContain('scope=openid+email+profile');
        expect(url).not.toContain('access_type=offline');
        expect(new URL(url).searchParams.get('redirect_uri')).toBe(
          'http://localhost:3000/api/v1/auth/google/callback',
        );

        const state = new URL(url).searchParams.get('state')!;
        expect(AuthService.parseGoogleState(state)).toEqual({
          csrf,
          redirect: '/vaults',
        });
      } finally {
        if (originalAppUrl !== undefined) {
          process.env.APP_URL = originalAppUrl;
        }
      }
    });

    it('should drop unsafe redirects from state', () => {
      const { url } = service.buildGoogleAuthUrl('//evil.com');
      const state = new URL(url).searchParams.get('state')!;
      expect(AuthService.parseGoogleState(state)?.redirect).toBe('/dashboard');
    });

    it('should fallback to production domain when NODE_ENV is production', () => {
      const originalEnv = process.env.NODE_ENV;
      const originalAppUrl = process.env.APP_URL;
      process.env.NODE_ENV = 'production';
      delete process.env.APP_URL;
      try {
        const { url } = service.buildGoogleAuthUrl('/vaults');
        expect(new URL(url).searchParams.get('redirect_uri')).toBe(
          'https://withus.makewithus.in/api/v1/auth/google/callback',
        );
      } finally {
        process.env.NODE_ENV = originalEnv;
        if (originalAppUrl !== undefined) {
          process.env.APP_URL = originalAppUrl;
        }
      }
    });
  });

  describe('sanitizeRedirect()', () => {
    it.each([
      ['/dashboard', '/dashboard'],
      ['/invite/abc123', '/invite/abc123'],
      ['https://evil.com', '/dashboard'],
      ['//evil.com', '/dashboard'],
      ['/\\evil.com', '/dashboard'],
      ['javascript:alert(1)', '/dashboard'],
      [undefined, '/dashboard'],
    ])('%s -> %s', (input, expected) => {
      expect(AuthService.sanitizeRedirect(input)).toBe(expected);
    });
  });

  describe('parseGoogleState()', () => {
    it('should reject malformed or nonce-less state', () => {
      expect(AuthService.parseGoogleState(undefined)).toBeNull();
      expect(AuthService.parseGoogleState('not-base64-json')).toBeNull();
      const noCsrf = Buffer.from(JSON.stringify({ redirect: '/x' })).toString(
        'base64url',
      );
      expect(AuthService.parseGoogleState(noCsrf)).toBeNull();
    });
  });
  describe('handleGoogleIdTokenAuth() (mobile)', () => {
    const realFetch = global.fetch;
    const nowSec = Math.floor(Date.now() / 1000);
    const goodClaims = {
      aud: 'test-client-id',
      iss: 'https://accounts.google.com',
      exp: String(nowSec + 600),
      sub: 'google-sub-1',
      email: 'User@Test.com',
      email_verified: 'true',
      name: 'Test User',
    };
    const mockTokenInfo = (body: unknown, ok = true) => {
      global.fetch = jest.fn().mockResolvedValue({
        ok,
        json: async () => body,
      }) as any;
    };

    afterEach(() => {
      global.fetch = realFetch;
    });

    it.each([
      ['wrong audience', { ...goodClaims, aud: 'someone-elses-client' }],
      ['wrong issuer', { ...goodClaims, iss: 'https://evil.com' }],
      ['expired token', { ...goodClaims, exp: String(nowSec - 10) }],
      ['missing subject', { ...goodClaims, sub: undefined }],
    ])('rejects %s without touching the database', async (_label, claims) => {
      mockTokenInfo(claims);
      mockPrismaService.user.findFirst = jest.fn();
      await expect(
        service.handleGoogleIdTokenAuth('x'.repeat(40)),
      ).rejects.toMatchObject({ code: 'google_failed' });
      expect(mockPrismaService.user.findFirst).not.toHaveBeenCalled();
    });

    it('rejects a token Google refuses', async () => {
      mockTokenInfo({ error: 'invalid_token' }, false);
      await expect(
        service.handleGoogleIdTokenAuth('x'.repeat(40)),
      ).rejects.toMatchObject({ code: 'google_failed' });
    });

    it('rejects an unverified email', async () => {
      mockTokenInfo({ ...goodClaims, email_verified: 'false' });
      await expect(
        service.handleGoogleIdTokenAuth('x'.repeat(40)),
      ).rejects.toMatchObject({ code: 'google_email_unverified' });
    });

    it('logs an existing user in with the login() response shape and web-session rules', async () => {
      mockTokenInfo(goodClaims);
      const existing = {
        id: 'u-1',
        email: 'user@test.com',
        fullName: 'Test User',
        isActive: true,
        deletedAt: null,
        emailVerifiedAt: new Date(),
        providerProfiles: {},
      };
      mockPrismaService.user.findFirst = jest.fn().mockResolvedValue(existing);
      mockPrismaService.user.update = jest.fn().mockResolvedValue(existing);
      (mockUsersService as any).findById = jest
        .fn()
        .mockResolvedValue(existing);
      mockPrismaService.organizationMember.findFirst = jest
        .fn()
        .mockResolvedValue({
          organizationId: 'org-1',
          role: 'OWNER',
          organization: { id: 'org-1', name: 'Test Org' },
        });

      const res = await service.handleGoogleIdTokenAuth(
        'x'.repeat(40),
        '1.2.3.4',
        'ua',
      );

      expect(res.accessToken).toBe('mock-access-token');
      expect(typeof res.refreshToken).toBe('string');
      expect(res.user).toMatchObject({ id: 'u-1', email: 'user@test.com' });
      expect(res.organization).toMatchObject({ id: 'org-1', role: 'OWNER' });
      expect(res.isNewUser).toBe(false);
      expect(mockPrismaService.refreshToken.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ deviceInfo: { client: 'web' } }),
        }),
      );
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining(
          'https://oauth2.googleapis.com/tokeninfo?id_token=',
        ),
      );
    });
  });

  describe('Email OTP passwordless login', () => {
    const activeUser = {
      id: 'otp-user-1',
      email: 'alice@company.com',
      fullName: 'Alice Doe',
      isActive: true,
      deletedAt: null,
      emailVerifiedAt: null,
      isSuperAdmin: false,
    };

    function setupOtpStore(userRow: any = activeUser) {
      const challenges = new Map<string, any>();
      mockPrismaService.user.findFirst = jest.fn().mockResolvedValue(userRow);
      mockPrismaService.organizationMember.findFirst = jest
        .fn()
        .mockResolvedValue({
          organizationId: 'org-1',
          role: 'OWNER',
          organization: { id: 'org-1', name: 'Test Org' },
        });
      mockPrismaService.ssoFlowChallenge = {
        findUnique: jest.fn(async ({ where }: any) => {
          const row = challenges.get(where.tokenHash);
          return row ? { ...row, payload: { ...row.payload } } : null;
        }),
        upsert: jest.fn(async ({ where, create }: any) => {
          const row = { id: 'chal-1', ...create };
          challenges.set(where.tokenHash, row);
          return row;
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          let count = 0;
          for (const row of challenges.values()) {
            const matchId = !where.id || row.id === where.id;
            const matchConsumed =
              where.consumedAt === undefined ||
              (where.consumedAt === null && row.consumedAt === null);
            const matchExpiry =
              !where.expiresAt?.gt || row.expiresAt > where.expiresAt.gt;
            const matchPayload =
              !where.payload ||
              isDeepStrictEqual(row.payload, where.payload.equals);
            if (matchId && matchConsumed && matchExpiry && matchPayload) {
              Object.assign(row, data);
              count++;
            }
          }
          return { count };
        }),
      };
      return challenges;
    }

    const INVALID_MSG =
      'Invalid or expired sign-in code. Please request a new one.';
    const lastSentCode = (): string =>
      /\b(\d{6})\b/.exec(mockMailerService.send.mock.lastCall![0].text)![1]!;
    const wrongCodeFor = (code: string) =>
      code === '000000' ? '111111' : '000000';

    it('returns generic success without sending email for unknown or inactive users', async () => {
      const challenges = setupOtpStore(null);
      const res = await service.requestEmailOtp(
        'unknown@company.com',
        '1.1.1.1',
      );
      expect(res.success).toBe(true);
      expect(res.message).toMatch(/If that email is registered/i);
      expect(mockMailerService.send).not.toHaveBeenCalled();
      expect(challenges.size).toBe(0);

      setupOtpStore({ ...activeUser, isActive: false });
      const res2 = await service.requestEmailOtp(
        'alice@company.com',
        '1.1.1.1',
      );
      expect(res2.message).toBe(res.message);
      expect(mockMailerService.send).not.toHaveBeenCalled();
    });

    it('stores only a hashed 6-digit code and enforces 60s resend cooldown & 5/hour cap', async () => {
      const challenges = setupOtpStore(activeUser);
      await service.requestEmailOtp('Alice@Company.com', '1.1.1.1');
      expect(mockMailerService.send).toHaveBeenCalledTimes(1);

      const mailArg = mockMailerService.send.mock.calls[0][0];
      const match = /\b(\d{6})\b/.exec(mailArg.text);
      expect(match).not.toBeNull();
      const sentCode = match![1]!;

      const stored = Array.from(challenges.values())[0];
      expect(stored.kind).toBe('EMAIL_OTP');
      expect(JSON.stringify(stored.payload)).not.toContain(sentCode);

      // Cooldown blocks immediate resend silently
      await service.requestEmailOtp('alice@company.com', '1.1.1.1');
      expect(mockMailerService.send).toHaveBeenCalledTimes(1);

      // Hourly cap (5) blocks 6th send silently
      stored.payload.lastSentAt = Date.now() - 120_000;
      stored.payload.windowStart = Date.now() - 10 * 60_000;
      stored.payload.sentCountHour = 5;
      await service.requestEmailOtp('alice@company.com', '1.1.1.1');
      expect(mockMailerService.send).toHaveBeenCalledTimes(1);
    });

    it('locks the challenge after 5 wrong guesses', async () => {
      const challenges = setupOtpStore(activeUser);
      await service.requestEmailOtp('alice@company.com', '1.1.1.1');
      const sentCode = /\b(\d{6})\b/.exec(
        mockMailerService.send.mock.calls[0][0].text,
      )![1]!;
      const wrongCode = sentCode === '000000' ? '111111' : '000000';

      for (let i = 0; i < 4; i++) {
        await expect(
          service.verifyEmailOtp('alice@company.com', wrongCode),
        ).rejects.toThrow(INVALID_MSG);
      }
      await expect(
        service.verifyEmailOtp('alice@company.com', wrongCode),
      ).rejects.toThrow(INVALID_MSG);

      const stored = Array.from(challenges.values())[0];
      expect(stored.consumedAt).not.toBeNull();
      await expect(
        service.verifyEmailOtp('alice@company.com', sentCode),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('rejects expired codes', async () => {
      const challenges = setupOtpStore(activeUser);
      await service.requestEmailOtp('alice@company.com', '1.1.1.1');
      const sentCode = /\b(\d{6})\b/.exec(
        mockMailerService.send.mock.calls[0][0].text,
      )![1]!;
      Array.from(challenges.values())[0].expiresAt = new Date(
        Date.now() - 1000,
      );

      await expect(
        service.verifyEmailOtp('alice@company.com', sentCode),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('verifies a valid code once, displaces old web session, and blocks replay', async () => {
      setupOtpStore(activeUser);
      await service.requestEmailOtp('alice@company.com', '1.1.1.1');
      const sentCode = /\b(\d{6})\b/.exec(
        mockMailerService.send.mock.calls[0][0].text,
      )![1]!;

      const res = await service.verifyEmailOtp(
        'alice@company.com',
        sentCode,
        '2.2.2.2',
        'ua-test',
        false,
      );
      expect(res.accessToken).toBe('mock-access-token');
      expect(typeof res.refreshToken).toBe('string');
      expect(res.user).toMatchObject({
        id: 'otp-user-1',
        email: 'alice@company.com',
      });
      expect(res.organization).toMatchObject({ id: 'org-1', role: 'OWNER' });
      expect(mockPrismaService.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            replacedByTokenId: 'SESSION_DISPLACED',
          }),
        }),
      );
      expect(mockPrismaService.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'otp-user-1' },
          data: expect.objectContaining({
            lastLoginAt: expect.any(Date),
            emailVerifiedAt: expect.any(Date),
          }),
        }),
      );

      // Replay attempt fails
      await expect(
        service.verifyEmailOtp('alice@company.com', sentCode),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('does not treat _ in an email as a wildcard (john_doe vs john.doe)', async () => {
      setupOtpStore();
      const users = [
        { ...activeUser, id: 'dot', email: 'john.doe@company.com' },
        { ...activeUser, id: 'underscore', email: 'john_doe@company.com' },
      ];
      // Postgres ILIKE: `\\x` is a literal x, `_` any one character, `%` anything.
      const ilike = (pattern: string) =>
        new RegExp(
          `^${pattern.replace(
            /\\(.)|([_%])|([^\w@])/g,
            (_m, lit, wild, other) =>
              wild
                ? wild === '_'
                  ? '.'
                  : '.*'
                : `\\x${(lit ?? other).charCodeAt(0).toString(16)}`,
          )}$`,
          'i',
        );
      mockPrismaService.user.findFirst = jest.fn(
        async ({ where }: any) =>
          users.find((u) => ilike(where.email.equals).test(u.email)) ?? null,
      );

      await service.requestEmailOtp('john_doe@company.com');
      expect(mockMailerService.send).toHaveBeenCalledTimes(1);
      expect(mockMailerService.send.mock.lastCall![0].to).toBe(
        'john_doe@company.com',
      );
      const res = await service.verifyEmailOtp(
        'john_doe@company.com',
        lastSentCode(),
      );
      expect(res.user.id).toBe('underscore');

      users.pop();
      await service.requestEmailOtp('john_doe@company.com');
      expect(mockMailerService.send).toHaveBeenCalledTimes(1);
    });

    it('never compares more than 5 codes under parallel wrong guesses, then locks', async () => {
      const challenges = setupOtpStore();
      await service.requestEmailOtp('alice@company.com');
      const sentCode = lastSentCode();
      const hashSpy = jest.spyOn(service as any, 'hashEmailOtpCode');

      for (let round = 0; round < 6; round++) {
        const results = await Promise.allSettled(
          Array.from({ length: 20 }, () =>
            service.verifyEmailOtp('alice@company.com', wrongCodeFor(sentCode)),
          ),
        );
        expect(results.every((r) => r.status === 'rejected')).toBe(true);
      }

      expect(hashSpy).toHaveBeenCalledTimes(5);
      expect(Array.from(challenges.values())[0].consumedAt).not.toBeNull();
      await expect(
        service.verifyEmailOtp('alice@company.com', sentCode),
      ).rejects.toThrow(INVALID_MSG);
    });

    it.each(['before', 'after'])(
      'a late 5th wrong guess leaves a new code usable (resent %s the attempt claim)',
      async (when) => {
        const challenges = setupOtpStore();
        await service.requestEmailOtp('alice@company.com');
        const wrongCode = wrongCodeFor(lastSentCode());
        const { payload } = Array.from(challenges.values())[0];
        payload.attempts = 4;
        payload.lastSentAt = Date.now() - 120_000;

        const { updateMany } = mockPrismaService.ssoFlowChallenge;
        const claim = updateMany.getMockImplementation();
        updateMany.mockImplementationOnce(async (args: any) => {
          if (when === 'before') {
            await service.requestEmailOtp('alice@company.com');
            return claim(args);
          }
          const result = await claim(args);
          await service.requestEmailOtp('alice@company.com');
          return result;
        });

        await expect(
          service.verifyEmailOtp('alice@company.com', wrongCode),
        ).rejects.toThrow(INVALID_MSG);

        expect(mockMailerService.send).toHaveBeenCalledTimes(2);
        const row = Array.from(challenges.values())[0];
        expect(row.consumedAt).toBeNull();
        expect(row.payload.attempts).toBe(0);
        const res = await service.verifyEmailOtp(
          'alice@company.com',
          lastSentCode(),
        );
        expect(res.accessToken).toBe('mock-access-token');
      },
    );

    it('fails closed when no HMAC secret is configured', async () => {
      const challenges = setupOtpStore();
      (service as any).config.get.mockReturnValue(undefined);
      await expect(
        service.requestEmailOtp('alice@company.com'),
      ).rejects.toThrow('must be configured');
      expect(challenges.size).toBe(0);
      expect(mockMailerService.send).not.toHaveBeenCalled();
    });

    it('keeps the code out of the email subject', async () => {
      setupOtpStore();
      await service.requestEmailOtp('alice@company.com');
      const { subject } = mockMailerService.send.mock.lastCall![0];
      expect(subject).toBe('Your WITHUS sign-in code');
    });

    it('returns the same error for every verify failure', async () => {
      const verify = (code: string) =>
        service.verifyEmailOtp('alice@company.com', code);

      const challenges = setupOtpStore();
      await expect(verify('000000')).rejects.toThrow(INVALID_MSG); // no code requested

      await service.requestEmailOtp('alice@company.com');
      const code = lastSentCode();
      const row = Array.from(challenges.values())[0];
      await expect(verify(wrongCodeFor(code))).rejects.toThrow(INVALID_MSG);

      row.payload.attempts = 5;
      await expect(verify(code)).rejects.toThrow(INVALID_MSG); // locked
      row.payload.attempts = 0;

      row.expiresAt = new Date(Date.now() - 1000);
      await expect(verify(code)).rejects.toThrow(INVALID_MSG); // expired
      row.expiresAt = new Date(Date.now() + 60_000);

      mockPrismaService.user.findFirst.mockResolvedValue(null);
      await expect(verify(code)).rejects.toThrow(INVALID_MSG); // account gone
      await expect(verify(code)).rejects.toThrow(INVALID_MSG); // already used
    });
  });
});
