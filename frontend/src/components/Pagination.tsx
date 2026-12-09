import type { Meta } from '../lib/api';
import { Button } from './ui';

export function Pagination({ meta, onPage }: { meta: Meta; onPage: (page: number) => void }) {
  if (meta.last_page <= 1) return null;
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3">
      <Button variant="secondary" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
        Previous
      </Button>
      <p aria-live="polite" className="text-fern-900">
        Page {meta.page} of {meta.last_page} ({meta.total} in total)
      </p>
      <Button variant="secondary" disabled={meta.page >= meta.last_page} onClick={() => onPage(meta.page + 1)}>
        Next
      </Button>
    </nav>
  );
}
