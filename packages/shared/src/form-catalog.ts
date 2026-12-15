import type { FormListItem } from './api-types.ts';

export type FormCardAction = 'respond' | 'responses' | 'design';

/**
 * Acción principal (flecha) de una tarjeta del catálogo de formularios,
 * coherente con los derechos del usuario:
 * 1) Responder si está publicado y puede responder; 2) Respuestas si puede verlas;
 * 3) Diseñar si lo administra. Sin derechos: null (la tarjeta no muestra flecha).
 */
export function formPrimaryAction(f: Pick<FormListItem, 'status' | 'rights'>): FormCardAction | null {
  if (f.status === 'published' && f.rights.respond) return 'respond';
  if (f.status !== 'draft' && f.rights.view !== 'none') return 'responses';
  if (f.rights.manage) return 'design';
  return null;
}

/** Acciones secundarias visibles (nunca repiten la principal). */
export function formSecondaryActions(f: Pick<FormListItem, 'status' | 'rights'>): FormCardAction[] {
  const main = formPrimaryAction(f);
  const out: FormCardAction[] = [];
  if (f.status !== 'draft' && f.rights.view !== 'none' && main !== 'responses') out.push('responses');
  if (f.rights.manage && main !== 'design') out.push('design');
  return out;
}
