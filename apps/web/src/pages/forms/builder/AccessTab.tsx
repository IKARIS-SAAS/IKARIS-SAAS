import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Building, Save, Shield, Trash2, User, UserPlus } from 'lucide-react';
import type { FormAccessRule, FormViewScope, PrincipalCatalog } from '@ikaris/shared';
import { Alert } from '../../../components/ui/Alert.tsx';
import { Button } from '../../../components/ui/Button.tsx';
import { Card, CardHeader } from '../../../components/ui/Card.tsx';
import { Select } from '../../../components/ui/Field.tsx';
import { useToast } from '../../../components/ui/Toast.tsx';
import { api, errorMessage } from '../../../lib/api.ts';

const SCOPES: Record<FormViewScope, string> = { none: 'No ve respuestas', own: 'Solo las suyas', department: 'Las de su departamento', company: 'Todas' };
const TYPE_LABEL = { role: 'Rol', department: 'Departamento', member: 'Persona' } as const;
const TYPE_ICON = { role: Shield, department: Building, member: User } as const;

/**
 * Matriz de accesos por formulario: por rol, departamento o persona.
 * Los derechos se suman (si alguien aparece por rol y por persona, recibe ambos).
 * Se guarda al momento, sin necesidad de publicar.
 */
export function AccessTab({ formId, initial, catalog, queryKey }: { formId: string; initial: FormAccessRule[]; catalog?: PrincipalCatalog; queryKey: unknown[] }) {
  const [rules, setRules] = useState<FormAccessRule[]>(initial);
  const [dirty, setDirty] = useState(false);
  const [addType, setAddType] = useState<'role' | 'department' | 'member'>('role');
  const [addId, setAddId] = useState('');
  const toast = useToast();
  const qc = useQueryClient();
  useEffect(() => {
    setRules(initial);
    setDirty(false);
  }, [initial]);

  const update = (i: number, patch: Partial<FormAccessRule>) => {
    setRules((r) => r.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
    setDirty(true);
  };
  const options = (addType === 'role' ? catalog?.roles : addType === 'department' ? catalog?.departments : catalog?.members) ?? [];
  const available = options.filter((o) => !rules.some((r) => r.principalType === addType && r.principalId === o.id));

  const save = useMutation({
    mutationFn: () =>
      api(`/forms/${formId}/access`, {
        method: 'PUT',
        body: { rules: rules.map(({ principalName: _n, ...r }) => r) },
      }),
    onSuccess: () => {
      toast.success('Accesos guardados');
      setDirty(false);
      qc.invalidateQueries({ queryKey });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <Card>
      <CardHeader
        title="¿Quién puede hacer qué?"
        description="Asigna derechos por rol, departamento o persona. Se suman entre sí."
        actions={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty} icon={<Save aria-hidden className="size-4" />}>Guardar accesos</Button>}
      />
      <div className="px-5 pt-4 sm:px-6">
        <Alert tone="info">
          Quien aprueba un paso puede ver la respuesta aunque aquí no tenga «Ver respuestas». Los cambios de accesos aplican de inmediato.
        </Alert>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <caption className="sr-only">Accesos del formulario</caption>
          <thead className="bg-surface-muted text-left text-xs font-semibold tracking-wide text-ink-muted uppercase">
            <tr>
              <th scope="col" className="px-5 py-3 sm:px-6">Quién</th>
              <th scope="col" className="px-3 py-3 text-center">Responder</th>
              <th scope="col" className="px-3 py-3">Ver respuestas</th>
              <th scope="col" className="px-3 py-3 text-center">Editar</th>
              <th scope="col" className="px-3 py-3 text-center">Exportar</th>
              <th scope="col" className="px-3 py-3 text-center">Ver sensibles</th>
              <th scope="col" className="px-3 py-3"><span className="sr-only">Quitar</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rules.length === 0 && (
              <tr>
                <td colSpan={7} className="px-6 py-8 text-center text-ink-muted">Nadie tiene acceso todavía. Agrega roles, departamentos o personas.</td>
              </tr>
            )}
            {rules.map((r, i) => {
              const Icon = TYPE_ICON[r.principalType];
              const name = r.principalName ?? options.find((o) => o.id === r.principalId)?.name ?? [...(catalog?.roles ?? []), ...(catalog?.departments ?? []), ...(catalog?.members ?? [])].find((o) => o.id === r.principalId)?.name ?? 'Sin nombre';
              return (
                <tr key={`${r.principalType}-${r.principalId}`}>
                  <th scope="row" className="px-5 py-3 text-left font-medium sm:px-6">
                    <span className="flex items-center gap-2">
                      <Icon aria-hidden className="size-4 text-brand-600" />
                      <span>
                        {name}
                        <span className="block text-xs font-normal text-ink-muted">{TYPE_LABEL[r.principalType]}</span>
                      </span>
                    </span>
                  </th>
                  <td className="px-3 py-3 text-center">
                    <input type="checkbox" className="size-[18px] accent-brand-600" aria-label={`${name}: responder`} checked={r.canRespond} onChange={(e) => update(i, { canRespond: e.target.checked })} />
                  </td>
                  <td className="px-3 py-3">
                    <Select aria-label={`${name}: ver respuestas`} className="h-9 min-w-44" value={r.viewScope} onChange={(e) => update(i, { viewScope: e.target.value as FormViewScope })}>
                      {(Object.keys(SCOPES) as FormViewScope[]).map((s) => (
                        <option key={s} value={s}>{SCOPES[s]}</option>
                      ))}
                    </Select>
                  </td>
                  {(['canEdit', 'canExport', 'canViewSensitive'] as const).map((k) => (
                    <td key={k} className="px-3 py-3 text-center">
                      <input
                        type="checkbox"
                        className="size-[18px] accent-brand-600"
                        aria-label={`${name}: ${k === 'canEdit' ? 'editar' : k === 'canExport' ? 'exportar' : 'ver sensibles'}`}
                        checked={r[k]}
                        onChange={(e) => update(i, { [k]: e.target.checked })}
                      />
                    </td>
                  ))}
                  <td className="px-3 py-3 text-right">
                    <Button variant="ghost" size="sm" aria-label={`Quitar acceso de ${name}`} onClick={() => { setRules(rules.filter((_, idx) => idx !== i)); setDirty(true); }} icon={<Trash2 aria-hidden className="size-4 text-danger-600" />} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-2 border-t border-line px-5 py-4 sm:flex-row sm:items-center sm:px-6">
        <Select aria-label="Tipo" className="sm:w-44" value={addType} onChange={(e) => { setAddType(e.target.value as typeof addType); setAddId(''); }}>
          <option value="role">Rol</option>
          <option value="department">Departamento</option>
          <option value="member">Persona</option>
        </Select>
        <Select aria-label="A quién" className="sm:max-w-xs" value={addId} onChange={(e) => setAddId(e.target.value)}>
          <option value="">{catalog ? (available.length ? 'Selecciona…' : 'No hay más opciones') : 'Cargando…'}</option>
          {available.map((o) => (
            <option key={o.id} value={o.id}>{o.name}</option>
          ))}
        </Select>
        <Button
          variant="secondary"
          disabled={!addId}
          icon={<UserPlus aria-hidden className="size-4" />}
          onClick={() => {
            const name = available.find((o) => o.id === addId)?.name ?? null;
            setRules([...rules, { principalType: addType, principalId: addId, principalName: name, canRespond: true, viewScope: 'own', canEdit: false, canExport: false, canViewSensitive: false }]);
            setAddId('');
            setDirty(true);
          }}
        >
          Agregar
        </Button>
      </div>
    </Card>
  );
}
