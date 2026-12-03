import { z } from 'zod';

/** Shared `page` / `pageSize` query fields for every paginated listing. */
export const paginationQueryShape = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export interface PageQuery {
  page: number;
  pageSize: number;
}

export function pageArgs({ page, pageSize }: PageQuery) {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

export function pageMeta({ page, pageSize }: PageQuery, total: number) {
  return { page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
}

/** Case-insensitive name/email/phone search used by people listings. */
export function personSearchFilter(search: string | undefined) {
  if (!search) return undefined;
  const digits = search.replace(/\D/g, '');
  return {
    OR: [
      { fullName: { contains: search, mode: 'insensitive' as const } },
      { email: { contains: search, mode: 'insensitive' as const } },
      ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
    ],
  };
}
