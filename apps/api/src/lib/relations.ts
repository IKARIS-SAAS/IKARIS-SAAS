import type { FormSchema, RecordData, RelationTarget } from '@ikaris/shared';
import { allFields } from '@ikaris/shared';
import { adminClient } from './supabase.ts';

type Target = RelationTarget;

/** Reúne los ids de relaciones presentes en un conjunto de respuestas. */
export function relationIds(schema: FormSchema, rows: RecordData[]): Record<Target, Set<string>> {
  const ids: Record<Target, Set<string>> = { member: new Set(), department: new Set(), record: new Set(), fleet_unit: new Set() };
  const visit = (fields: ReturnType<typeof allFields>, scope: RecordData) => {
    for (const f of fields) {
      if (f.type === 'relation' && f.relation && typeof scope[f.key] === 'string') ids[f.relation.target]?.add(scope[f.key] as string);
      if (f.type === 'group' && Array.isArray(scope[f.key])) for (const r of scope[f.key] as RecordData[]) visit(f.fields ?? [], r);
    }
  };
  for (const row of rows) visit(allFields(schema), row);
  return ids;
}

/**
 * Etiquetas legibles para relaciones (nombre de persona, departamento o folio).
 * Siempre filtrado por la empresa activa.
 */
export async function resolveRelationLabels(companyId: string, ids: Record<Target, Set<string>>): Promise<Record<string, string>> {
  const labels: Record<string, string> = {};
  if (ids.member.size) {
    const { data } = await adminClient
      .from('company_members')
      .select('id, profiles!company_members_user_id_fkey(full_name, email)')
      .eq('company_id', companyId)
      .in('id', [...ids.member]);
    for (const m of (data ?? []) as unknown as { id: string; profiles: { full_name: string; email: string } | null }[]) {
      labels[m.id] = m.profiles?.full_name || m.profiles?.email || 'Persona';
    }
  }
  if (ids.department.size) {
    const { data } = await adminClient.from('departments').select('id, name').eq('company_id', companyId).in('id', [...ids.department]);
    for (const d of data ?? []) labels[d.id as string] = d.name as string;
  }
  if (ids.record.size) {
    const { data } = await adminClient.from('records').select('id, folio').eq('company_id', companyId).in('id', [...ids.record]);
    for (const r of data ?? []) labels[r.id as string] = r.folio as string;
  }
  if (ids.fleet_unit.size) {
    const { data } = await adminClient.from('fleet_units').select('id, unit_number, plates').eq('company_id', companyId).in('id', [...ids.fleet_unit]);
    for (const u of data ?? []) labels[u.id as string] = `Unidad ${u.unit_number as string}${u.plates ? ` · ${u.plates as string}` : ''}`;
  }
  return labels;
}
