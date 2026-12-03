import { Button } from './Button';

interface PaginationProps {
  page: number;
  totalPages: number;
  total: number;
  noun: string;
  /** Irregular plural, e.g. "batches" (defaults to noun + "s"). */
  plural?: string;
  onPageChange: (page: number) => void;
}

export function Pagination({ page, totalPages, total, noun, plural, onPageChange }: PaginationProps) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
      <p>
        {total} {total === 1 ? noun : (plural ?? `${noun}s`)}
      </p>
      {totalPages > 1 && (
        <nav className="flex items-center gap-2" aria-label="Pagination">
          <Button variant="secondary" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
            Previous
          </Button>
          <span aria-current="page">
            Page {page} of {totalPages}
          </span>
          <Button variant="secondary" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
