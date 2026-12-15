import type { FormDetail, RecordListItem, RecordListResponse } from '@ikaris/shared';
import { allFields, formSchemaSchema, RECORD_STATUS_LABELS, type FormSchema, type RecordStatus } from '@ikaris/shared';
import { AppError } from '../../lib/errors.ts';
import { relationIds, resolveRelationLabels } from '../../lib/relations.ts';
import { adminClient } from '../../lib/supabase.ts';
import { parseBody } from '../../middleware/validate.ts';
import type { buildRecordParams } from '../forms/routes.ts';

/** Tamaño de página al leer registros para exportar. */
export const EXPORT_CHUNK = 1000;

export type RecordPage = Omit<RecordListResponse, 'relationLabels'>;
/** Lee una página de registros con los permisos de quien exporta. */
export type PageReader = (params: Record<string, unknown>) => Promise<RecordPage>;

export interface CollectedRows {
  rows: RecordListItem[];
  hiddenKeys: string[];
  total: number;
}

/**
 * Recorre todas las páginas. Si el total supera el límite, se detiene con
 * un error claro (nunca exporta una parte sin avisar).
 */
export async function collectRows(read: PageReader, params: Record<string, unknown>, limit: number): Promise<CollectedRows> {
  const rows: RecordListItem[] = [];
  let hiddenKeys: string[] = [];
  let total = 0;
  for (let page = 1; ; page++) {
    const chunk = await read({ ...params, pageSize: EXPORT_CHUNK, page });
    total = chunk.total;
    hiddenKeys = chunk.hiddenKeys;
    if (total > limit) {
      throw new AppError(
        'invalid',
        `La exportación tiene ${total.toLocaleString('es-MX')} registros. El máximo es ${limit.toLocaleString('es-MX')}; aplica filtros para reducirla`,
      );
    }
    rows.push(...chunk.items);
    if (rows.length >= total || chunk.items.length < EXPORT_CHUNK) break;
  }
  return { rows, hiddenKeys, total };
}

export function publishedSchema(form: FormDetail): FormSchema {
  if (!form.currentVersion) throw new AppError('invalid', 'El formulario aún no tiene una versión publicada');
  return parseBody(formSchemaSchema, form.currentVersion.schema);
}

/** Etiquetas de relaciones, nombres de adjuntos y esquema sin campos ocultos. */
export async function prepareExport(companyId: string, schema: FormSchema, collected: CollectedRows) {
  const { rows, hiddenKeys } = collected;
  const labels = await resolveRelationLabels(companyId, relationIds(schema, rows.map((r) => r.data)));
  const fileNames: Record<string, string> = {};
  const ids = rows.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 500) {
    const { data } = await adminClient
      .from('record_files')
      .select('id, file_name')
      .eq('company_id', companyId)
      .in('record_id', ids.slice(i, i + 500))
      .is('deleted_at', null);
    for (const f of data ?? []) fileNames[f.id as string] = f.file_name as string;
  }
  const visibleSchema: FormSchema = {
    ...schema,
    sections: schema.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => !hiddenKeys.includes(f.key)) })),
  };
  const hiddenFieldCount = allFields(schema).filter((f) => hiddenKeys.includes(f.key)).length;
  return { labels, fileNames, visibleSchema, hiddenFieldCount };
}

export async function personName(userId: string, fallback: string): Promise<string> {
  const { data } = await adminClient.from('profiles').select('full_name, email').eq('id', userId).maybeSingle();
  return (data?.full_name as string | undefined) || (data?.email as string | undefined) || fallback;
}

export function exportBaseName(code: string): string {
  const stamp = new Date().toISOString().slice(0, 10);
  return `${code}-${stamp}`.replace(/[^a-zA-Z0-9._-]/g, '_');
}

export function describeFilters(scope: string, p: ReturnType<typeof buildRecordParams>, selected: number): string[] {
  if (scope === 'all') return ['Alcance: todos los registros que puedes ver'];
  if (scope === 'selected') return [`Alcance: ${selected} registro(s) seleccionado(s)`];
  const out = ['Alcance: registros filtrados'];
  if (p.status) out.push(`Estado: ${RECORD_STATUS_LABELS[p.status as RecordStatus] ?? p.status}`);
  if (p.search) out.push(`Búsqueda: «${p.search}»`);
  if (p.from || p.to) out.push(`Periodo: ${p.from ?? 'inicio'} a ${p.to ?? 'hoy'}`);
  if (p.mine) out.push('Solo pendientes de mi aprobación');
  if (p.deleted) out.push('Registros eliminados');
  for (const f of p.filters) out.push(`Filtro: ${f.field} ${f.op} «${f.value}»`);
  return out;
}
