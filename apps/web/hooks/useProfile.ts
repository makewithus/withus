import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { UpdateOnboardingDto } from '@repo/types';
import { usersApi } from '../lib/api/users';

export const userKeys = {
  profile: () => ['user', 'profile'] as const,
};

export function useProfile() {
  return useQuery({
    queryKey: userKeys.profile(),
    queryFn: usersApi.getProfile,
    staleTime: 5 * 60 * 1000, // 5 minutes
  });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { fullName?: string; githubUsername?: string }) => usersApi.updateProfile(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: userKeys.profile() });
      queryClient.invalidateQueries({ queryKey: ['organization'] }); // prefix of orgKeys.detail/members
    },
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (data: { currentPassword: string; newPassword: string }) =>
      usersApi.changePassword(data),
  });
}

export function useUpdateOnboardingState() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateOnboardingDto) =>
      usersApi.updateOnboardingState(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: userKeys.profile() });
    },
  });
}
