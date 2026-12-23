// Stale tracked .js twins (e.g. ../dto/sessions.dto.js) are resolved by jest before
// the .ts sources and fail to load; fetchOtp needs none of them.
jest.mock('../dto/sessions.dto', () => ({
  CreateSessionDto: class {},
  RevealSessionDto: class {},
}));
jest.mock('../sessions.service', () => ({ SessionsService: class {} }));
jest.mock('../../approvals/approvals.service', () => ({
  ApprovalsService: class {},
}));
jest.mock('../../approvals/approval-policy.service', () => ({
  ApprovalPolicyService: class {},
}));
jest.mock('../../integrations/gmail/gmail.adapter', () => ({
  GmailAdapter: class {},
}));

import { ForbiddenException } from '@nestjs/common';
import { SessionsController } from './sessions.controller';

describe('SessionsController.fetchOtp — platform binding', () => {
  const req = { user: { id: 'grantee-1' } } as any;
  let prisma: any;
  let gmailOtpService: { fetchLatestOtp: jest.Mock };
  let controller: SessionsController;

  function session(overrides: Record<string, unknown> = {}) {
    return {
      id: 'sess-1',
      organizationId: 'org-1',
      granteeId: 'grantee-1',
      grantorId: 'grantor-1',
      status: 'ACTIVE',
      expiresAt: new Date(Date.now() + 3_600_000),
      scope: 'SECRET',
      resourceId: 'secret-1',
      integrationProvider: null,
      grantor: { id: 'grantor-1' },
      ...overrides,
    };
  }

  function setup(
    sess: any,
    vaultPlatformId: string | null,
    membership: any = { removedAt: null },
  ) {
    prisma = {
      delegatedSession: { findUnique: jest.fn().mockResolvedValue(sess) },
      organizationMember: {
        findUnique: jest.fn().mockResolvedValue(membership),
      },
      secret: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ vault: { platformId: vaultPlatformId } }),
      },
      vault: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ platformId: vaultPlatformId }),
      },
    };
    gmailOtpService = { fetchLatestOtp: jest.fn().mockResolvedValue('123456') };
    controller = new SessionsController(
      {} as any,
      {} as any,
      {} as any,
      {
        getValidAccessToken: jest.fn().mockResolvedValue('gmail-token'),
      } as any,
      gmailOtpService as any,
      { emit: jest.fn() } as any,
      prisma,
      undefined as any,
    );
  }

  it.each(['VERCEL', 'STRIPE', 'RAZORPAY'])(
    'existing flow: %s vault session with matching extension platform succeeds',
    async (platform) => {
      setup(session(), platform);
      await expect(
        controller.fetchOtp('org-1', 'sess-1', req, {
          platform,
          loginStartTime: 42,
        }),
      ).resolves.toEqual({ otp: '123456' });
      expect(gmailOtpService.fetchLatestOtp).toHaveBeenCalledWith(
        'gmail-token',
        platform,
        42,
      );
    },
  );

  it('rejects a request whose platform differs from the vault platform, without touching Gmail', async () => {
    setup(session(), 'VERCEL');
    await expect(
      controller.fetchOtp('org-1', 'sess-1', req, { platform: 'STRIPE' }),
    ).rejects.toThrow(ForbiddenException);
    expect(gmailOtpService.fetchLatestOtp).not.toHaveBeenCalled();
  });

  it('uses the vault platform when the request omits it', async () => {
    setup(session({ scope: 'VAULT', resourceId: 'vault-1' }), 'RAZORPAY');
    await controller.fetchOtp('org-1', 'sess-1', req, {});
    expect(prisma.vault.findUnique).toHaveBeenCalledWith({
      where: { id: 'vault-1' },
      select: { platformId: true },
    });
    expect(gmailOtpService.fetchLatestOtp.mock.calls[0][1]).toBe('RAZORPAY');
  });

  it('integrationProvider takes precedence and cannot be overridden', async () => {
    setup(
      session({ scope: 'INTEGRATION', integrationProvider: 'GITHUB' }),
      null,
    );
    await expect(
      controller.fetchOtp('org-1', 'sess-1', req, { platform: 'VERCEL' }),
    ).rejects.toThrow(ForbiddenException);
    expect(gmailOtpService.fetchLatestOtp).not.toHaveBeenCalled();
  });

  it('legacy generic vault (no stored platform) falls back to the extension platform', async () => {
    setup(session(), null);
    await controller.fetchOtp('org-1', 'sess-1', req, { platform: 'VERCEL' });
    expect(gmailOtpService.fetchLatestOtp.mock.calls[0][1]).toBe('VERCEL');
  });

  it('still refuses a non-grantee before any platform lookup', async () => {
    setup(session({ granteeId: 'someone-else' }), 'VERCEL');
    await expect(
      controller.fetchOtp('org-1', 'sess-1', req, { platform: 'VERCEL' }),
    ).resolves.toEqual({ error: 'You are not the grantee of this session.' });
    expect(prisma.secret.findUnique).not.toHaveBeenCalled();
  });

  it.each([null, { removedAt: new Date() }])(
    'F-003: refuses a grantee who is no longer an org member (%p), without touching Gmail',
    async (membership) => {
      setup(session(), 'VERCEL', membership);
      await expect(
        controller.fetchOtp('org-1', 'sess-1', req, { platform: 'VERCEL' }),
      ).resolves.toEqual({
        error: 'You are no longer a member of this organization.',
      });
      expect(gmailOtpService.fetchLatestOtp).not.toHaveBeenCalled();
    },
  );

  describe('Owner OTP Approval Toggle (otpApprovalRequired)', () => {
    function setupWithToggle(options: {
      otpApprovalRequired: boolean;
      role?: string;
      grantorId?: string;
      approvalsService?: Record<string, jest.Mock>;
    }) {
      prisma = {
        delegatedSession: {
          findUnique: jest.fn().mockResolvedValue(
            session({
              grantorId: options.grantorId ?? 'grantor-1',
            }),
          ),
        },
        organizationMember: {
          findUnique: jest.fn().mockResolvedValue({
            role: options.role ?? 'MEMBER',
            removedAt: null,
          }),
        },
        organization: {
          findUnique: jest.fn().mockResolvedValue({
            otpApprovalRequired: options.otpApprovalRequired,
          }),
        },
        secret: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ vault: { platformId: 'GITHUB' } }),
        },
        vault: {
          findUnique: jest.fn().mockResolvedValue({ platformId: 'GITHUB' }),
        },
      };
      gmailOtpService = {
        fetchLatestOtp: jest.fn().mockResolvedValue('654321'),
      };
      const approvalsSvc = options.approvalsService ?? {
        findOrCreateOtpApproval: jest
          .fn()
          .mockResolvedValue({ state: 'PENDING', approvalId: 'apr-1' }),
        checkOtpApprovalStatus: jest.fn().mockResolvedValue({
          status: 'APPROVED',
          approvalId: 'apr-1',
          loginStartTime: 12345,
        }),
        consumeOtpApproval: jest.fn().mockResolvedValue(undefined),
      };

      controller = new SessionsController(
        {} as any,
        {} as any,
        approvalsSvc as any,
        {
          getValidAccessToken: jest.fn().mockResolvedValue('gmail-token'),
        } as any,
        gmailOtpService as any,
        { emit: jest.fn() } as any,
        prisma,
        undefined as any,
      );
      return { approvalsSvc };
    }

    it('returns PENDING_APPROVAL without reading Gmail when toggle is ON for MEMBER', async () => {
      const { approvalsSvc } = setupWithToggle({
        otpApprovalRequired: true,
        role: 'MEMBER',
      });

      const res = await controller.fetchOtp('org-1', 'sess-1', req, {
        platform: 'GITHUB',
        loginStartTime: 5000,
      });

      expect(res).toEqual({
        otp: null,
        status: 'PENDING_APPROVAL',
        approvalId: 'apr-1',
      });
      expect(approvalsSvc.findOrCreateOtpApproval).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 'org-1',
          requesterId: 'grantee-1',
          sessionId: 'sess-1',
          platform: 'GITHUB',
          loginStartTime: 5000,
        }),
      );
      expect(gmailOtpService.fetchLatestOtp).not.toHaveBeenCalled();
    });

    it('bypasses approval gate for OWNER or self-grantor even when toggle is ON', async () => {
      const { approvalsSvc } = setupWithToggle({
        otpApprovalRequired: true,
        role: 'OWNER',
      });

      const res = await controller.fetchOtp('org-1', 'sess-1', req, {
        platform: 'GITHUB',
        loginStartTime: 7000,
      });

      expect(res).toEqual({ otp: '654321' });
      expect(approvalsSvc.findOrCreateOtpApproval).not.toHaveBeenCalled();
      expect(gmailOtpService.fetchLatestOtp).toHaveBeenCalledTimes(1);
    });

    it('extracts OTP with original loginStartTime and consumes approval once APPROVED', async () => {
      const { approvalsSvc } = setupWithToggle({
        otpApprovalRequired: true,
        role: 'MEMBER',
      });

      const res = await controller.fetchOtp('org-1', 'sess-1', req, {
        platform: 'GITHUB',
        loginStartTime: 999999,
        approvalId: 'apr-1',
      });

      expect(gmailOtpService.fetchLatestOtp).toHaveBeenCalledWith(
        'gmail-token',
        'GITHUB',
        12345, // original loginStartTime stored in ApprovalRequest
      );
      expect(approvalsSvc.consumeOtpApproval).toHaveBeenCalledWith('apr-1');
      expect(res).toEqual({
        otp: '654321',
        status: 'APPROVED',
        approvalId: 'apr-1',
      });
    });

    it('getOtpApprovalStatus polls approval state cleanly for active grantee', async () => {
      const { approvalsSvc } = setupWithToggle({
        otpApprovalRequired: true,
        role: 'MEMBER',
      });

      const res = await controller.getOtpApprovalStatus(
        'org-1',
        'sess-1',
        'apr-1',
        req,
      );

      expect(approvalsSvc.checkOtpApprovalStatus).toHaveBeenCalledWith(
        'org-1',
        'sess-1',
        'grantee-1',
        'apr-1',
      );
      expect(res).toEqual({
        status: 'APPROVED',
        approvalId: 'apr-1',
        loginStartTime: 12345,
      });
    });
  });
});
