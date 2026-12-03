import { useQuery } from '@tanstack/react-query';
import { skillsService } from '@/services/academy.service';
import type { SkillStatus } from '@/types/academy';

export const skillKeys = { list: (status?: SkillStatus) => ['skills', status ?? 'all'] as const };

/** Skill catalog from the API — never hardcoded in the UI. */
export function useSkills(status?: SkillStatus) {
  return useQuery({ queryKey: skillKeys.list(status), queryFn: () => skillsService.list(status ? { status } : {}) });
}
