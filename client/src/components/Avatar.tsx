import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { api } from '@/services/api';

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

const SIZES = { sm: 'size-8 text-xs', md: 'size-12 text-sm', lg: 'size-20 text-xl' } as const;

/**
 * Photos are private: they are fetched with the bearer token as a blob (an <img src> cannot
 * send the Authorization header) and shown via an object URL.
 */
export function Avatar({ name, photoUrl, size = 'md' }: { name: string; photoUrl?: string | null; size?: keyof typeof SIZES }) {
  const photo = useQuery({
    queryKey: ['photo', photoUrl],
    queryFn: async () => (await api.get<Blob>(photoUrl!, { responseType: 'blob' })).data,
    enabled: !!photoUrl,
    staleTime: 5 * 60_000,
  });
  const objectUrl = useMemo(() => (photo.data ? URL.createObjectURL(photo.data) : null), [photo.data]);
  useEffect(() => () => (objectUrl ? URL.revokeObjectURL(objectUrl) : undefined), [objectUrl]);

  if (objectUrl) {
    return <img src={objectUrl} alt="" className={`${SIZES[size]} shrink-0 rounded-full object-cover ring-1 ring-slate-200`} />;
  }
  return (
    <span className={`${SIZES[size]} grid shrink-0 place-items-center rounded-full bg-brand-100 font-semibold text-brand-800`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
