import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './Button.tsx';

export function Pagination({ page, pageSize, total, onChange, noun = 'registros' }: { page: number; pageSize: number; total: number; onChange: (p: number) => void; noun?: string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return (
    <nav aria-label="Paginación" className="flex flex-col items-center justify-between gap-3 px-5 py-4 text-sm text-ink-muted sm:flex-row sm:px-6">
      <p>Mostrando {from}–{to} de {total} {noun}</p>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => onChange(page - 1)} disabled={page <= 1} icon={<ChevronLeft aria-hidden className="size-4" />}>
          Anterior
        </Button>
        <span aria-current="page" className="min-w-16 text-center">{page} de {pages}</span>
        <Button variant="secondary" size="sm" onClick={() => onChange(page + 1)} disabled={page >= pages}>
          Siguiente <ChevronRight aria-hidden className="size-4" />
        </Button>
      </div>
    </nav>
  );
}
