import type { CSSProperties } from 'react';
import { Link } from 'react-router';
import { ArrowRight, PenSquare, Table2 } from 'lucide-react';
import { formPrimaryAction, formSecondaryActions, type FormCardAction, type FormListItem } from '@ikaris/shared';
import { DepartmentMark, formIdentity } from '../../components/ui/DepartmentIdentity.tsx';

const PATHS: Record<FormCardAction, (id: string) => string> = {
  respond: (id) => `/formularios/${id}/responder`,
  responses: (id) => `/formularios/${id}/respuestas`,
  design: (id) => `/formularios/${id}/disenar`,
};
const MAIN_LABEL: Record<FormCardAction, (name: string) => string> = {
  respond: (n) => `Responder «${n}»`,
  responses: (n) => `Ver respuestas de «${n}»`,
  design: (n) => `Diseñar «${n}»`,
};
const SECONDARY = {
  responses: { label: 'Respuestas', Icon: Table2 },
  design: { label: 'Diseñar', Icon: PenSquare },
} as const;
const STATUS_NOTE: Record<string, string> = { draft: 'Borrador · sin publicar', archived: 'Archivado' };

/**
 * Tarjeta horizontal compacta del catálogo (como la referencia):
 * franja de color a la izquierda, icono en contenedor suave, título,
 * descripción corta y flecha circular abajo a la derecha.
 * Color e icono = departamento principal; sin departamento, identidad IKARIS.
 * La tarjeta NO es un enlace: los controles son la flecha y dos iconos
 * discretos (Respuestas / Diseñar) según permisos, nunca anidados.
 */
export function FormCard({ form: f }: { form: FormListItem }) {
  const identity = formIdentity(f.department);
  const action = formPrimaryAction(f);
  const secondary = formSecondaryActions(f) as ('responses' | 'design')[];
  const titleId = `form-card-${f.id}`;
  const note = STATUS_NOTE[f.status] ?? (f.rights.manage && f.hasUnpublishedChanges ? 'Cambios sin publicar' : null);

  return (
    <article
      aria-labelledby={titleId}
      style={{ '--card-accent': identity.color, borderLeftColor: identity.color } as CSSProperties}
      className="group relative flex h-full min-h-[7.5rem] min-w-0 gap-4 overflow-hidden rounded-2xl border border-l-4 border-line/60 bg-surface p-5 transition-[background-color,box-shadow,transform] duration-300 ease-out hover:-translate-y-px hover:bg-[color-mix(in_srgb,var(--card-accent)_3%,white)] hover:shadow-[0_12px_32px_-20px_color-mix(in_srgb,var(--card-accent)_55%,transparent)] focus-within:bg-[color-mix(in_srgb,var(--card-accent)_3%,white)] focus-within:shadow-[0_12px_32px_-20px_color-mix(in_srgb,var(--card-accent)_55%,transparent)] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <DepartmentMark icon={identity.icon} color={identity.color} className="size-11" />

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-start gap-2">
          <h2 id={titleId} className="min-w-0 flex-1 text-[0.95rem] leading-snug font-semibold break-words text-ink">{f.name}</h2>
          {secondary.length > 0 && (
            <div className="-mt-1 -mr-1 flex shrink-0 gap-0.5">
              {secondary.map((s) => {
                const { label, Icon } = SECONDARY[s];
                return (
                  <Link key={s} to={PATHS[s](f.id)} aria-label={`${label} de «${f.name}»`} title={label} className="flex size-8 items-center justify-center rounded-lg text-ink-muted outline-none hover:bg-surface-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-500">
                    <Icon aria-hidden className="size-4" />
                  </Link>
                );
              })}
            </div>
          )}
        </div>
        {f.description && <p className="mt-1 line-clamp-2 text-sm leading-relaxed break-words text-ink-muted">{f.description}</p>}
        <div className="mt-auto flex items-end justify-between gap-3 pt-3">
          <p className="min-w-0 truncate text-xs text-ink-muted">{note ?? f.department?.name ?? ''}</p>
          {action && (
            <Link
              to={PATHS[action](f.id)}
              aria-label={MAIN_LABEL[action](f.name)}
              title={MAIN_LABEL[action](f.name)}
              className="flex size-9 shrink-0 items-center justify-center rounded-full text-white shadow-sm outline-none transition-transform duration-200 group-hover:translate-x-0.5 hover:brightness-110 focus-visible:ring-2 focus-visible:ring-[var(--card-accent)] focus-visible:ring-offset-2 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
              style={{ backgroundColor: identity.color }}
            >
              <ArrowRight aria-hidden className="size-4" />
            </Link>
          )}
        </div>
      </div>
    </article>
  );
}
