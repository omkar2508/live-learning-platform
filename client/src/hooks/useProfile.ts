import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { profileService, type UpdateMyProfileInput } from '@/services/profile.service';
import { useAuth } from './useAuth';

export const profileKeys = { me: ['profile', 'me'] as const };

export function useMyProfile() {
  return useQuery({ queryKey: profileKeys.me, queryFn: profileService.getMe });
}

export function useUpdateMyProfile() {
  const queryClient = useQueryClient();
  const { setUser } = useAuth();
  return useMutation({
    mutationFn: (input: UpdateMyProfileInput) => profileService.updateMe(input),
    onSuccess: (user) => {
      queryClient.setQueryData(profileKeys.me, user);
      setUser(user);
    },
  });
}
