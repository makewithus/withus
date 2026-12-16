import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';

describe('UsersService', () => {
  let service: UsersService;

  const mockUser = {
    id: 'uuid-1',
    email: 'test@test.com',
    passwordHash: 'hash',
    isActive: true,
    deletedAt: null,
  };

  const mockPrismaService = {
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('findByEmail()', () => {
    it('should return a user if found', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue(mockUser);
      const result = await service.findByEmail('test@test.com');
      expect(result).toEqual(mockUser);
    });

    it('should return null if not found', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue(null);
      const result = await service.findByEmail('ghost@test.com');
      expect(result).toBeNull();
    });
  });

  describe('findById()', () => {
    it('should return a user by ID', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue(mockUser);
      const result = await service.findById('uuid-1');
      expect(result).toEqual(mockUser);
    });
  });

  describe('create()', () => {
    it('should create and return a user', async () => {
      mockPrismaService.user.create.mockResolvedValue(mockUser);
      const result = await service.create({
        email: 'test@test.com',
        passwordHash: 'hash',
      });
      expect(result).toEqual(mockUser);
    });
  });

  describe('updateOnboardingState()', () => {
    it('records web tour completion while preserving mobile timestamps', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue({
        id: 'uuid-1',
        onboardingState: { mobileCompletedAt: '2026-12-01T00:00:00.000Z' },
      });
      mockPrismaService.user.update.mockImplementation(
        async ({ data }: any) => ({
          onboardingState: data.onboardingState,
        }),
      );

      const res = await service.updateOnboardingState('uuid-1', {
        surface: 'web',
        status: 'completed',
        version: 1,
      });

      expect(res.onboardingState.mobileCompletedAt).toBe(
        '2026-12-01T00:00:00.000Z',
      );
      expect(typeof res.onboardingState.webCompletedAt).toBe('string');
      expect(res.onboardingState.webSkippedAt).toBeNull();
    });

    it('clears web onboarding timestamps on reset without touching mobile', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue({
        id: 'uuid-1',
        onboardingState: {
          webCompletedAt: '2026-12-10T00:00:00.000Z',
          mobileCompletedAt: '2026-12-01T00:00:00.000Z',
        },
      });
      mockPrismaService.user.update.mockImplementation(
        async ({ data }: any) => ({
          onboardingState: data.onboardingState,
        }),
      );

      const res = await service.updateOnboardingState('uuid-1', {
        surface: 'web',
        status: 'reset',
        version: 1,
      });

      expect(res.onboardingState.webCompletedAt).toBeNull();
      expect(res.onboardingState.webSkippedAt).toBeNull();
      expect(res.onboardingState.mobileCompletedAt).toBe(
        '2026-12-01T00:00:00.000Z',
      );
    });
  });
});
