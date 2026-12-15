import type { CSSProperties } from 'react';
import { Link } from 'react-router';
import { ArrowRight, PenSquare, Table2, Wrench } from 'lucide-react';
import { formPrimaryAction, formSecondaryActions, type FormCardAction, type FormListItem } from '@ikaris/shared';
import { DepartmentMark, formIdentity } from '../../components/ui/DepartmentIdentity.tsx';
import { StatusBadge } from '../../components/ui/Badge.tsx';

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

/**
 * Tarjeta horizontal compacta del catálogo de formularios.
 * Color e icono vienen del departamento principal elegido en el constructor;
 * sin departamento se usa la identidad IKARIS. La tarjeta NO es un enlace:
 * los controles son la flecha (acción principal) y los enlaces secundarios,
 * nunca anidados.
 */
export function FormCard({ form: f }: { form: FormListItem }) {
  const identity = formIdentity(f.department);
  const action = formPrimaryAction(f);
  const main = action ? { to: PATHS[action](f.id), label: MAIN_LABEL[action](f.name) } : null;
  const secondary = formSecondaryActions(f);
  const showResponses = secondary.includes('responses');
  const showDesign = secondary.includes('design');
  const style = { '--card-accent': identity.color } as CSSProperties;
  const titleId = `form-card-${f.id}`;

  return (
    <article
      aria-labelledby={titleId}
      style={style}
      className="group relative flex h-full min-w-0 items-stretch gap-3 overflow-hidden rounded-2xl border border-line/80 bg-surface py-4 pr-4 pl-5 shadow-card transition-[box-shadow,border-color,transform] duration-200 hover:-translate-y-0.5 hover:border-[color-mix(in_srgb,var(--card-accent)_35%,transparent)] hover:shadow-[0_10px_28px_-12px_color-mix(in_srgb,var(--card-accent)_45%,transparent)] focus-within:border-[color-mix(in_srgb,var(--card-accent)_45%,transparent)] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <span aria-hidden className="absolute inset-y-3 left-0 w-1 rounded-r-full" style={{ backgroundColor: identity.color }} />
      <DepartmentMark icon={identity.icon} color={identity.color} className="mt-0.5 size-11" />

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 items-start gap-2">
          <h2 id={titleId} className="min-w-0 flex-1 text-base leading-snug font-semibold break-words text-ink">{f.name}</h2>
        </div>
        <p className="mt-0.5 line-clamp-2 text-sm leading-relaxed break-words text-ink-muted">
          {f.description || (f.department ? f.department.name : 'Formulario de IKARIS')}
        </p>
        <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-muted">
          <span className="font-semibold tracking-wider uppercase" style={{ color: identity.color }}>{f.code}</span>
          {f.department && <span className="truncate">· {f.department.name}</span>}
          {f.kind === 'maintenance' && <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 font-medium text-ink-soft"><Wrench aria-hidden className="size-3" />Taller</span>}
          {f.status !== 'published' && <StatusBadge status={f.status} />}
          {f.rights.manage && f.hasUnpublishedChanges && <span className="rounded-full bg-warning-50 px-2 py-0.5 font-medium text-warning-700">Cambios sin publicar</span>}
        </div>
        {(showResponses || showDesign) && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {showResponses && (
              <Link to={`/formularios/${f.id}/respuestas`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs font-medium text-ink-soft outline-none hover:bg-surface-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-500">
                <Table2 aria-hidden className="size-3.5" /> Respuestas
              </Link>
            )}
            {showDesign && (
              <Link to={`/formularios/${f.id}/disenar`} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-ink-soft outline-none hover:bg-surface-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-500">
                <PenSquare aria-hidden className="size-3.5" /> Diseñar
              </Link>
            )}
          </div>
        )}
      </div>

      {main && (
        <Link
          to={main.to}
          aria-label={main.label}
          title={main.label}
          className="flex size-10 shrink-0 items-center justify-center self-center rounded-full text-white shadow-sm outline-none transition-transform duration-200 group-hover:translate-x-0.5 hover:brightness-110 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[var(--card-accent)] motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
          style={{ backgroundColor: identity.color }}
        >
          <ArrowRight aria-hidden className="size-4.5" />
        </Link>
      )}
    </article>
  );
}
