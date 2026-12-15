import { ArrowDown, ArrowUp, GitBranch, Plus, Trash2 } from 'lucide-react';
import { APPROVER_TYPE_LABELS, allFields, type FormSchema, type PrincipalCatalog, type Workflow, type WorkflowStep } from '@ikaris/shared';
import { EmptyState } from '../../../components/states/States.tsx';
import { Button } from '../../../components/ui/Button.tsx';
import { Card, CardHeader } from '../../../components/ui/Card.tsx';
import { Field, Input, Select } from '../../../components/ui/Field.tsx';
import { newId } from '../../../lib/records.ts';

const OPS = { eq: 'es igual a', neq: 'es distinto de', gt: 'es mayor que', gte: 'es mayor o igual a', lt: 'es menor que', lte: 'es menor o igual a' } as const;

/**
 * Pasos de aprobación en orden. Cada paso indica quién aprueba y, si se
 * quiere, una condición (ej. «Monto es mayor que 50 000»). Los pasos cuya
 * condición no se cumple se omiten al enviar la respuesta.
 */
export function WorkflowTab({ workflow, schema, catalog, onChange }: { workflow: Workflow; schema: FormSchema; catalog?: PrincipalCatalog; onChange: (w: Workflow) => void }) {
  const steps = workflow.steps;
  const condFields = allFields(schema).filter((f) => ['number', 'currency', 'percent', 'calculated', 'select', 'checkbox', 'text'].includes(f.type));
  const setStep = (i: number, patch: Partial<WorkflowStep>) => onChange({ steps: steps.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) });
  const move = (i: number, d: number) => {
    const next = [...steps];
    const [item] = next.splice(i, 1);
    next.splice(i + d, 0, item!);
    onChange({ steps: next });
  };

  return (
    <Card>
      <CardHeader
        title="Flujo de aprobación"
        description="Sin pasos, las respuestas enviadas quedan aprobadas automáticamente."
        actions={
          steps.length < 10 && (
            <Button
              variant="secondary"
              icon={<Plus aria-hidden className="size-4" />}
              onClick={() => onChange({ steps: [...steps, { id: newId('paso'), name: `Paso ${steps.length + 1}`, approver: { type: 'role', id: '' }, condition: null, dueHours: null }] })}
            >
              Agregar paso
            </Button>
          )
        }
      />
      {steps.length === 0 ? (
        <EmptyState icon={<GitBranch aria-hidden className="size-6" />} title="Sin pasos de aprobación" description="Agrega un paso para que alguien revise cada respuesta antes de darla por aprobada." />
      ) : (
        <ol className="space-y-4 p-5 sm:p-6">
          {steps.map((s, i) => {
            const people = s.approver.type === 'member' ? catalog?.members : catalog?.roles;
            const cf = condFields.find((f) => f.key === s.condition?.field);
            return (
              <li key={s.id} className="rounded-2xl border border-line p-4">
                <div className="mb-3 flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-full bg-iris text-sm font-bold text-white">{i + 1}</span>
                  <span className="flex-1 font-semibold">{s.name || 'Paso sin nombre'}</span>
                  <Button variant="ghost" size="sm" aria-label="Subir paso" disabled={i === 0} onClick={() => move(i, -1)} icon={<ArrowUp aria-hidden className="size-4" />} />
                  <Button variant="ghost" size="sm" aria-label="Bajar paso" disabled={i === steps.length - 1} onClick={() => move(i, 1)} icon={<ArrowDown aria-hidden className="size-4" />} />
                  <Button variant="ghost" size="sm" aria-label={`Quitar ${s.name}`} onClick={() => onChange({ steps: steps.filter((_, idx) => idx !== i) })} icon={<Trash2 aria-hidden className="size-4 text-danger-600" />} />
                </div>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                  <Field label="Nombre del paso" required>
                    {(p) => <Input {...p} value={s.name} maxLength={80} onChange={(e) => setStep(i, { name: e.target.value })} />}
                  </Field>
                  <Field label="Quién aprueba">
                    {(p) => (
                      <Select {...p} value={s.approver.type} onChange={(e) => setStep(i, { approver: { type: e.target.value as WorkflowStep['approver']['type'], id: '' } })}>
                        {(Object.keys(APPROVER_TYPE_LABELS) as (keyof typeof APPROVER_TYPE_LABELS)[]).map((t) => (
                          <option key={t} value={t}>{APPROVER_TYPE_LABELS[t]}</option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <Field label={s.approver.type === 'member' ? 'Persona' : 'Rol'} required>
                    {(p) => (
                      <Select {...p} value={s.approver.id} onChange={(e) => setStep(i, { approver: { ...s.approver, id: e.target.value } })}>
                        <option value="">{catalog ? 'Selecciona…' : 'Cargando…'}</option>
                        {(people ?? []).map((o) => (
                          <option key={o.id} value={o.id}>{o.name}</option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <Field label="Plazo (horas)" hint="Opcional. Se marca como vencido al pasar el plazo.">
                    {(p) => <Input {...p} type="number" min={1} max={2160} value={s.dueHours ?? ''} onChange={(e) => setStep(i, { dueHours: e.target.value === '' ? null : Math.max(1, Math.min(2160, Number(e.target.value))) })} />}
                  </Field>
                </div>
                <fieldset className="mt-4 grid gap-3 rounded-xl bg-surface-muted/60 p-3 sm:grid-cols-3">
                  <legend className="sr-only">Condición del paso</legend>
                  <Select aria-label="Condición: campo" value={s.condition?.field ?? ''} onChange={(e) => setStep(i, { condition: e.target.value ? { field: e.target.value, op: 'gt', value: '' } : null })}>
                    <option value="">Aplica siempre</option>
                    {condFields.map((f) => (
                      <option key={f.key} value={f.key}>Solo si «{f.label}»</option>
                    ))}
                  </Select>
                  {s.condition && (
                    <>
                      <Select aria-label="Condición: operador" value={s.condition.op} onChange={(e) => setStep(i, { condition: { ...s.condition!, op: e.target.value as keyof typeof OPS } })}>
                        {(Object.keys(OPS) as (keyof typeof OPS)[]).map((o) => (
                          <option key={o} value={o}>{OPS[o]}</option>
                        ))}
                      </Select>
                      {cf?.options ? (
                        <Select aria-label="Condición: valor" value={String(s.condition.value)} onChange={(e) => setStep(i, { condition: { ...s.condition!, value: e.target.value } })}>
                          <option value="">Selecciona…</option>
                          {cf.options.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          aria-label="Condición: valor"
                          value={String(s.condition.value)}
                          inputMode={['number', 'currency', 'percent', 'calculated'].includes(cf?.type ?? '') ? 'decimal' : undefined}
                          onChange={(e) => {
                            const numeric = ['number', 'currency', 'percent', 'calculated'].includes(cf?.type ?? '');
                            const v = e.target.value;
                            setStep(i, { condition: { ...s.condition!, value: numeric && v !== '' && Number.isFinite(Number(v)) ? Number(v) : v } });
                          }}
                        />
                      )}
                    </>
                  )}
                </fieldset>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
