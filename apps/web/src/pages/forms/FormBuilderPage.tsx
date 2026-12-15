import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { Archive, ArrowDown, ArrowLeft, ArrowUp, CheckCircle2, ChevronDown, Copy, Eye, Plus, RotateCcw, Rocket, Rows3, Save, Settings2, Trash2, Undo2 } from 'lucide-react';
import {
  FIELD_TYPE_LABELS,
  allFields,
  formSchemaSchema,
  validateRecordData,
  workflowSchema,
  slugifyKey,
  type DepartmentRow,
  type FieldType,
  type FormDetail,
  type FormField,
  type FormListItem,
  type FormSchema,
  type PrincipalCatalog,
  type RecordData,
  type Workflow,
} from '@ikaris/shared';
import { DepartmentMark, departmentCardStyle } from '../../components/ui/DepartmentIdentity.tsx';
import { StatusFieldBadge } from '../../components/forms/StatusField.tsx';
import { FormRenderer } from '../../components/forms/FormRenderer.tsx';
import { ErrorState, LoadingState } from '../../components/states/States.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Badge, StatusBadge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card, CardHeader } from '../../components/ui/Card.tsx';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog.tsx';
import { Field, Input, Select } from '../../components/ui/Field.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { Tabs } from '../../components/ui/Tabs.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';
import { formatDateTime } from '../../lib/format.ts';
import { newId } from '../../lib/records.ts';
import { AccessTab } from './builder/AccessTab.tsx';
import { FieldTypeIcon, FieldTypeSelect } from './builder/FieldTypeSelect.tsx';
import { FieldEditor, newField } from './builder/FieldEditor.tsx';
import { WorkflowTab } from './builder/WorkflowTab.tsx';

type TabId = 'design' | 'access' | 'workflow' | 'preview' | 'versions';
interface Draft {
  name: string;
  code: string;
  category: string;
  departmentId: string | null;
  description: string;
  schema: FormSchema;
  workflow: Workflow;
}

function moveItem<T>(arr: T[], i: number, d: number): T[] {
  const next = [...arr];
  const [item] = next.splice(i, 1);
  next.splice(i + d, 0, item!);
  return next;
}

/** Errores legibles del esquema antes de publicar. */
function publishIssues(d: Draft): string[] {
  const out: string[] = [];
  const s = formSchemaSchema.safeParse(d.schema);
  if (!s.success) for (const i of s.error.issues.slice(0, 8)) out.push(i.message);
  if (allFields(d.schema).length === 0) out.push('Agrega al menos un campo');
  const w = workflowSchema.safeParse(d.workflow);
  if (!w.success) for (const i of w.error.issues.slice(0, 5)) out.push(`Aprobaciones: ${i.message}`);
  return [...new Set(out)];
}

export function FormBuilderPage() {
  const { formId = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const formKey = useCompanyKey('form', formId);
  const formsKey = useCompanyKey('forms');
  const form = useQuery({ queryKey: formKey, queryFn: () => api<FormDetail>(`/forms/${formId}`) });
  const forms = useQuery({ queryKey: formsKey, queryFn: () => api<FormListItem[]>('/forms') });
  const catalog = useQuery({ queryKey: useCompanyKey('principals'), queryFn: () => api<PrincipalCatalog>('/principals'), staleTime: 60_000 });

  const [tab, setTab] = useState<TabId>('design');
  const departments = useQuery({ queryKey: useCompanyKey('form-theme-departments'), queryFn: () => api<DepartmentRow[]>('/forms/theme/departments') });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const editRevision = useRef(0);
  const reduceMotion = useReducedMotion();
  // Identidades visuales independientes de la posición y de la clave editable.
  // Nunca se agregan al esquema que se guarda en la API.
  const questionIds = useRef(new WeakMap<FormField, string>());
  const questionId = (field: FormField) => {
    let id = questionIds.current.get(field);
    if (!id) {
      id = newId('question');
      questionIds.current.set(field, id);
    }
    return id;
  };
  const cardTransition = { duration: reduceMotion ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] as const };
  const [undo, setUndo] = useState<{ schema: FormSchema; selected: { s: number; f: number } | null } | null>(null);
  const [selected, setSelected] = useState<{ s: number; f: number } | null>(null);
  const [addType, setAddType] = useState<FieldType>('text');
  const [confirm, setConfirm] = useState<'publish' | 'archive' | 'delete' | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [previewData, setPreviewData] = useState<RecordData>({});
  const [previewErrors, setPreviewErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const f = form.data;
    if (f?.draft && !dirty) {
      // Una recarga tras guardar conserva las tarjetas que siguen existiendo.
      for (const section of f.draft.schema.sections) {
        const previous = draft?.schema.sections.find((item) => item.id === section.id);
        for (const field of section.fields) {
          const old = previous?.fields.find((item) => item.key === field.key);
          const id = old && questionIds.current.get(old);
          if (id) questionIds.current.set(field, id);
        }
      }
      setDraft({ name: f.name, code: f.code, category: f.category ?? '', departmentId: f.departmentId ?? null, description: f.description ?? '', schema: f.draft.schema, workflow: f.draft.workflow });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.data]);

  // Evita perder cambios al salir sin guardar.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  const change = (patch: Partial<Draft>) => {
    editRevision.current += 1;
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setDirty(true);
  };
  const setSchema = (schema: FormSchema) => {
    setUndo(null);
    change({ schema });
  };

  const save = useMutation({
    onMutate: () => ({ revision: editRevision.current }),
    mutationFn: (d: Draft) =>
      api(`/forms/${formId}`, {
        method: 'PUT',
        body: { name: d.name, code: d.code, category: d.category || null, departmentId: d.departmentId, description: d.description || null, schema: d.schema, workflow: d.workflow },
      }),
    onSuccess: (_data, _draft, context) => {
      if (context?.revision === editRevision.current) setDirty(false);
      qc.invalidateQueries({ queryKey: formKey });
      qc.invalidateQueries({ queryKey: formsKey });
    },
  });
  const publish = useMutation({
    mutationFn: async (d: Draft) => {
      if (dirty) await save.mutateAsync(d);
      return api<{ version: number }>(`/forms/${formId}/publish`, { method: 'POST' });
    },
    onSuccess: ({ version }) => {
      toast.success(`Versión ${version} publicada. Las respuestas nuevas usarán esta versión.`);
      setConfirm(null);
      qc.invalidateQueries({ queryKey: formKey });
      qc.invalidateQueries({ queryKey: formsKey });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const setStatus = useMutation({
    mutationFn: (status: 'published' | 'archived') => api(`/forms/${formId}/status`, { method: 'PATCH', body: { status } }),
    onSuccess: (_d, status) => {
      toast.success(status === 'archived' ? 'Formulario archivado: ya no recibe respuestas' : 'Formulario reactivado');
      setConfirm(null);
      qc.invalidateQueries({ queryKey: formKey });
      qc.invalidateQueries({ queryKey: formsKey });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const removeForm = useMutation({
    mutationFn: () => api(`/forms/${formId}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Formulario eliminado');
      setConfirm(null);
      setDirty(false);
      qc.invalidateQueries({ queryKey: formsKey });
      // Después de que se aplique setDirty(false), para que no salte el aviso de cambios sin guardar.
      setTimeout(() => navigate('/formularios', { replace: true }), 0);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const issues = useMemo(() => (draft ? publishIssues(draft) : []), [draft]);

  if (form.isLoading || (!draft && !form.error && form.data?.draft)) return <LoadingState label="Cargando diseño…" />;
  if (form.error) return <ErrorState error={form.error} onRetry={() => form.refetch()} />;
  if (!form.data?.draft || !draft) return <ErrorState error={new Error('forbidden')} />;
  const f = form.data;
  const theme = departments.data?.find((d) => d.id === draft.departmentId) ?? (form.data.department?.id === draft.departmentId ? form.data.department : null);
  const keys = new Set(allFields(draft.schema).flatMap((x) => [x.key, ...(x.fields ?? []).map((s) => s.key)]));

  const updateField = (s: number, i: number, field: FormField) => {
    const previous = draft.schema.sections[s]?.fields[i];
    if (previous) questionIds.current.set(field, questionId(previous));
    setSchema({ sections: draft.schema.sections.map((sec, si) => (si === s ? { ...sec, fields: sec.fields.map((x, fi) => (fi === i ? field : x)) } : sec)) });
  };

  const focusQuestion = (section: number, index: number) => {
    setSelected({ s: section, f: index });
    requestAnimationFrame(() => {
      const element = document.getElementById(`question-${draft.schema.sections[section]?.id}-${index}`);
      element?.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth', block: 'nearest' });
      element?.querySelector<HTMLInputElement>('input[data-question-title]')?.focus({ preventScroll: true });
    });
  };

  const addQuestion = (section: number) => {
    const target = draft.schema.sections[section];
    if (!target || target.fields.length >= 80) return;
    const index = selected?.s === section ? selected.f + 1 : target.fields.length;
    const fields = [...target.fields];
    fields.splice(index, 0, newField(addType, keys));
    setSchema({ sections: draft.schema.sections.map((sec, i) => i === section ? { ...sec, fields } : sec) });
    focusQuestion(section, index);
  };

  const addSection = () => {
    if (draft.schema.sections.length >= 20) return;
    const id = newId('sec');
    setSchema({ sections: [...draft.schema.sections, { id, title: `Sección ${draft.schema.sections.length + 1}`, fields: [] }] });
    setSelected(null);
    requestAnimationFrame(() => {
      const section = document.getElementById(`section-${id}`);
      section?.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth', block: 'nearest' });
      section?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    });
  };

  const moveQuestion = (section: number, index: number, direction: number) => {
    setSchema({ sections: draft.schema.sections.map((sec, i) => i === section ? { ...sec, fields: moveItem(sec.fields, index, direction) } : sec) });
    focusQuestion(section, index + direction);
  };

  const duplicateQuestion = (section: number, index: number) => {
    const target = draft.schema.sections[section];
    const field = target?.fields[index];
    if (!target || !field || target.fields.length >= 80) return;
    const copy = { ...structuredClone(field), key: slugifyKey(`${field.key}_copia`, keys), label: `${field.label.slice(0, 112)} (copia)` };
    const fields = [...target.fields];
    fields.splice(index + 1, 0, copy);
    setSchema({ sections: draft.schema.sections.map((sec, i) => i === section ? { ...sec, fields } : sec) });
    focusQuestion(section, index + 1);
  };

  const removeQuestion = (section: number, index: number) => {
    const snapshot = { schema: draft.schema, selected };
    const sections = draft.schema.sections.map((sec, i) => i === section ? { ...sec, fields: sec.fields.filter((_, fi) => fi !== index) } : sec);
    setSchema({ sections });
    setUndo(snapshot);
    setSelected(null);
  };

  const removeSection = (section: number) => {
    if (draft.schema.sections.length <= 1) return;
    const snapshot = { schema: draft.schema, selected };
    setSchema({ sections: draft.schema.sections.filter((_, i) => i !== section) });
    setUndo(snapshot);
    setSelected(null);
  };

  const doSave = () =>
    save.mutate(draft, {
      onSuccess: () => toast.success('Borrador guardado'),
      onError: (err) => toast.error(errorMessage(err)),
    });

  return (
    <>
      <Link to="/formularios" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden className="size-4" /> Formularios
      </Link>
      <PageHeader
        eyebrow={`Diseño · ${f.code}`}
        title={draft.name || 'Formulario sin nombre'}
        description={f.currentVersion ? `Versión publicada: ${f.currentVersion.version}. Los cambios se guardan como borrador hasta que publiques.` : 'Aún no se ha publicado.'}
        actions={
          <>
            <Button variant="secondary" onClick={doSave} loading={save.isPending} disabled={!dirty} icon={<Save aria-hidden className="size-4" />}>
              {dirty ? 'Guardar borrador' : 'Guardado'}
            </Button>
            <Button onClick={() => setConfirm('publish')} disabled={issues.length > 0 || (!dirty && !f.hasUnpublishedChanges && f.status === 'published')} icon={<Rocket aria-hidden className="size-4" />}>
              Publicar
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusBadge status={f.status} />
        {(dirty || f.hasUnpublishedChanges) && f.currentVersion && <Badge tone="warning">Cambios sin publicar</Badge>}
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" onClick={() => setDuplicating(true)} icon={<Copy aria-hidden className="size-4" />}>Duplicar</Button>
          {f.status === 'published' && <Button variant="ghost" size="sm" onClick={() => setConfirm('archive')} icon={<Archive aria-hidden className="size-4" />}>Archivar</Button>}
          {f.status === 'archived' && <Button variant="ghost" size="sm" onClick={() => setStatus.mutate('published')} loading={setStatus.isPending} icon={<RotateCcw aria-hidden className="size-4" />}>Reactivar</Button>}
          {f.status === 'draft' && !f.currentVersion && <Button variant="ghost" size="sm" onClick={() => setConfirm('delete')} icon={<Trash2 aria-hidden className="size-4 text-danger-600" />}>Eliminar</Button>}
        </div>
      </div>

      <Tabs
        label="Secciones del diseño"
        value={tab}
        onChange={setTab}
        className="mb-5"
        items={[
          { id: 'design', label: 'Preguntas' },
          { id: 'access', label: 'Accesos' },
          { id: 'workflow', label: 'Aprobaciones', count: draft.workflow.steps.length },
          { id: 'preview', label: 'Vista previa' },
          { id: 'versions', label: 'Versiones', count: f.versions?.length ?? 0 },
        ]}
      />

      {issues.length > 0 && tab !== 'access' && tab !== 'versions' && (
        <Alert tone="warning" title="Para publicar, corrige lo siguiente" className="mb-4">
          <ul className="mt-1 list-disc pl-5">
            {issues.map((i) => <li key={i}>{i}</li>)}
          </ul>
        </Alert>
      )}

      {tab === 'design' && (
        <div className="mx-auto w-full max-w-4xl space-y-5 pb-8">
          <div className="relative z-20 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface/95 p-3 shadow-card backdrop-blur lg:sticky lg:top-16">
            <FieldTypeSelect
              aria-label="Tipo de campo a agregar"
              className="w-full sm:w-60"
              value={addType}
              onValueChange={setAddType}
            />
            <Button
              onClick={() => addQuestion(selected?.s ?? draft.schema.sections.length - 1)}
              disabled={(draft.schema.sections[selected?.s ?? draft.schema.sections.length - 1]?.fields.length ?? 0) >= 80}
              icon={<Plus aria-hidden className="size-4" />}
            >
              Agregar pregunta
            </Button>
            <Button variant="secondary" onClick={addSection} disabled={draft.schema.sections.length >= 20} icon={<Rows3 aria-hidden className="size-4" />}>
              Nueva sección
            </Button>
            <span className="ml-auto flex items-center gap-1.5 px-1 text-xs text-ink-muted" role="status">
              <span aria-hidden className={`size-1.5 rounded-full ${dirty ? 'bg-warning-700' : 'bg-success-700'}`} />
              {save.isPending ? 'Guardando…' : dirty ? 'Cambios sin guardar' : 'Borrador guardado'}
            </span>
          </div>

          {undo && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-100 bg-brand-50 px-4 py-2 text-sm text-brand-800">
              Elemento eliminado del borrador.
              <Button variant="ghost" size="sm" icon={<Undo2 aria-hidden className="size-4" />} onClick={() => {
                setSchema(undo.schema);
                setSelected(undo.selected);
              }}>Deshacer</Button>
            </div>
          )}

          <Card className="overflow-hidden" style={departmentCardStyle(theme?.color)}>
            <div aria-hidden className="h-1.5 bg-iris" style={theme ? { background: theme.color } : undefined} />
            <div className="space-y-4 p-5 sm:p-7">
              {theme && <div className="flex items-center gap-3"><DepartmentMark icon={theme.icon} color={theme.color} /><span className="text-sm font-medium">{theme.name}</span></div>} 
              <Field label="Título del formulario" required>
                {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} className="text-xl font-semibold" value={draft.name} maxLength={120} placeholder="Formulario sin título" onChange={(e) => change({ name: e.target.value })} />}
              </Field>
              <Field label="Descripción">
                {({ id, describedBy, invalid }) => <Textarea id={id} aria-describedby={describedBy} invalid={invalid} rows={2} value={draft.description} maxLength={500} placeholder="Explica para qué sirve y cómo responderlo." onChange={(e) => change({ description: e.target.value })} />}
              </Field>
              <Field label="Departamento principal" hint="Su icono y color identifican este formulario; no cambia quién puede responder.">
                {({ id }) => <Select id={id} value={draft.departmentId ?? ''} disabled={departments.isLoading || Boolean(departments.error)} onChange={(e) => change({ departmentId: e.target.value || null })}><option value="">Sin departamento</option>{theme && !departments.data?.some((d) => d.id === theme.id) && <option value={theme.id}>{theme.name}</option>}{departments.data?.filter((d) => d.isActive || d.id === draft.departmentId).map((d) => <option key={d.id} value={d.id}>{d.name}{d.isActive ? '' : ' (inactivo)'}</option>)}</Select>}
              </Field>
              {departments.error && <Alert tone="danger">{errorMessage(departments.error)} <button type="button" className="underline" onClick={() => void departments.refetch()}>Reintentar</button></Alert>}
              <details className="group/config rounded-xl border border-line">
                <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium text-ink-muted [&::-webkit-details-marker]:hidden">
                  <Settings2 aria-hidden className="size-4" /> Identificación y categoría
                  <ChevronDown aria-hidden className="ml-auto size-4 transition-transform group-open/config:rotate-180 motion-reduce:transition-none" />
                </summary>
                <div className="grid gap-4 border-t border-line p-4 sm:grid-cols-2">
                  <Field label="Clave interna del formulario" required hint="Identificador para organizar el sistema.">{(p) => <Input {...p} value={draft.code} maxLength={20} className="uppercase" onChange={(e) => change({ code: e.target.value.toUpperCase() })} />}</Field>
                  <Field label="Categoría">{(p) => <Input {...p} value={draft.category} maxLength={60} onChange={(e) => change({ category: e.target.value })} />}</Field>
                </div>
              </details>
            </div>
          </Card>

          <AnimatePresence initial={false}>
          {draft.schema.sections.map((sec, si) => (
            <motion.section
              layout={reduceMotion ? false : 'position'}
              initial={{ opacity: 0, y: reduceMotion ? 0 : 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, height: 0, overflow: 'hidden', pointerEvents: 'none' }}
              transition={cardTransition}
              key={sec.id} id={`section-${sec.id}`} aria-label={`Sección ${si + 1}: ${sec.title}`} className="scroll-mt-44 space-y-3">
              <div className="flex items-center gap-2 px-1 pt-4">
                <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">Sección {si + 1} de {draft.schema.sections.length}</span>
                <span className="text-xs text-ink-muted">{sec.fields.length} pregunta(s)</span>
                <div className="ml-auto flex gap-1">
                  <Button variant="ghost" size="icon" aria-label={`Subir sección ${sec.title}`} disabled={si === 0} onClick={() => { setSchema({ sections: moveItem(draft.schema.sections, si, -1) }); setSelected(null); }} icon={<ArrowUp aria-hidden className="size-4" />} />
                  <Button variant="ghost" size="icon" aria-label={`Bajar sección ${sec.title}`} disabled={si === draft.schema.sections.length - 1} onClick={() => { setSchema({ sections: moveItem(draft.schema.sections, si, 1) }); setSelected(null); }} icon={<ArrowDown aria-hidden className="size-4" />} />
                  <Button variant="ghost" size="icon" aria-label={`Eliminar sección ${sec.title}`} disabled={draft.schema.sections.length <= 1} onClick={() => removeSection(si)} icon={<Trash2 aria-hidden className="size-4 text-danger-600" />} />
                </div>
              </div>

              <Card className="space-y-3 p-5 sm:p-6">
                <Input aria-label={`Título de la sección ${si + 1}`} className="font-semibold" value={sec.title} maxLength={120} onChange={(e) => setSchema({ sections: draft.schema.sections.map((x, i) => i === si ? { ...x, title: e.target.value } : x) })} />
                <Input aria-label={`Descripción de la sección ${si + 1}`} placeholder="Descripción de la sección (opcional)" value={sec.description ?? ''} maxLength={300} onChange={(e) => setSchema({ sections: draft.schema.sections.map((x, i) => i === si ? { ...x, description: e.target.value || undefined } : x) })} />
              </Card>

              <motion.div layout={reduceMotion ? false : 'position'} className="relative space-y-3">
              <AnimatePresence initial={false} mode="popLayout" propagate>
              {sec.fields.map((field, fi) => {
                const active = selected?.s === si && selected.f === fi;
                return (
                  <motion.div
                    key={questionId(field)}
                    layout={reduceMotion ? false : 'position'}
                    initial={{ opacity: 0, y: reduceMotion ? 0 : 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: reduceMotion ? 0 : -8, pointerEvents: 'none' }}
                    transition={cardTransition}
                    id={`question-${sec.id}-${fi}`}
                    className={cn('relative scroll-mt-44 overflow-hidden rounded-2xl border border-line/80 bg-surface shadow-card transition-[border-color,box-shadow]', active ? 'border-brand-300 ring-2 ring-brand-100' : 'hover:border-brand-200')}
                  >
                    {active && <div aria-hidden className="absolute inset-y-0 left-0 w-1 bg-brand-600" />}
                    <div className="flex items-center gap-2 border-b border-line/60 px-5 py-2 sm:px-6">
                      <FieldTypeIcon type={field.type} className="size-4 text-brand-600" />
                      <span className="text-xs font-medium text-ink-muted">Pregunta {fi + 1}</span>
                      {field.sensitive && <Badge tone="warning">Dato sensible</Badge>}
                      {field.visibleIf && <Badge tone="brand">Condicional</Badge>}
                      <div className="ml-auto flex gap-1">
                        <Button variant="ghost" size="icon" aria-label={`Subir ${field.label}`} disabled={fi === 0} onClick={() => moveQuestion(si, fi, -1)} icon={<ArrowUp aria-hidden className="size-4" />} />
                        <Button variant="ghost" size="icon" aria-label={`Bajar ${field.label}`} disabled={fi === sec.fields.length - 1} onClick={() => moveQuestion(si, fi, 1)} icon={<ArrowDown aria-hidden className="size-4" />} />
                        <Button variant="ghost" size="icon" aria-label={`Duplicar ${field.label}`} disabled={sec.fields.length >= 80} onClick={() => duplicateQuestion(si, fi)} icon={<Copy aria-hidden className="size-4" />} />
                        <Button variant="ghost" size="icon" aria-label={`Eliminar ${field.label}`} onClick={() => removeQuestion(si, fi)} icon={<Trash2 aria-hidden className="size-4 text-danger-600" />} />
                      </div>
                    </div>
                    {active ? (
                      <div className="p-5 sm:p-6">
                        <FieldEditor
                          field={field}
                          siblings={allFields(draft.schema)}
                          forms={(forms.data ?? []).filter((item) => item.id !== formId)}
                          onChange={(next) => updateField(si, fi, next)}
                        />
                      </div>
                    ) : (
                      <button type="button" className="block w-full rounded-b-2xl p-5 text-left hover:bg-surface-muted/30 sm:p-6" aria-label={`Editar pregunta: ${field.label || 'Sin título'}`} onClick={() => setSelected({ s: si, f: fi })}>
                        <span className="block text-base font-medium text-ink">{field.label || 'Pregunta sin título'}{field.required && <span className="text-brand-600"> *</span>}</span>
                        {field.help && <span className="mt-1 block text-sm text-ink-muted">{field.help}</span>}
                        <QuestionPreview field={field} />
                        <span className="mt-4 block text-xs text-brand-600">Haz clic para editar</span>
                      </button>
                    )}
                  </motion.div>
                );
              })}
              </AnimatePresence>
              </motion.div>

              {sec.fields.length === 0 && (
                <button type="button" onClick={() => addQuestion(si)} className="flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-brand-200 bg-brand-50/30 px-5 py-10 text-brand-700 hover:bg-brand-50">
                  <Plus aria-hidden className="size-6" />
                  <span className="font-medium">Agrega la primera pregunta</span>
                  <span className="text-xs text-ink-muted">Podrás cambiar su tipo y editarla en la misma tarjeta.</span>
                </button>
              )}
              <div className="flex justify-center py-2">
                <Button variant="secondary" disabled={sec.fields.length >= 80} onClick={() => addQuestion(si)} icon={<Plus aria-hidden className="size-4" />}>Agregar pregunta a esta sección</Button>
              </div>
            </motion.section>
          ))}
          </AnimatePresence>
        </div>
      )}

      {tab === 'access' && <AccessTab formId={formId} initial={f.access ?? []} catalog={catalog.data} queryKey={formKey} />}

      {tab === 'workflow' && <WorkflowTab workflow={draft.workflow} schema={draft.schema} catalog={catalog.data} onChange={(workflow) => change({ workflow })} />}

      {tab === 'preview' && (
        <div className="mx-auto max-w-3xl space-y-4">
          <Alert tone="info">Vista previa del borrador. Lo que captures aquí no se guarda.</Alert>
          <FormRenderer schema={draft.schema} data={previewData} onChange={setPreviewData} errors={previewErrors} preview />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => { setPreviewData({}); setPreviewErrors({}); }}>Limpiar</Button>
            <Button
              icon={<Eye aria-hidden className="size-4" />}
              onClick={() => {
                const r = validateRecordData(draft.schema, previewData, 'submit');
                setPreviewErrors(r.errors);
                if (r.ok) toast.success('La captura de prueba es válida');
              }}
            >
              Probar validación
            </Button>
          </div>
        </div>
      )}

      {tab === 'versions' && (
        <Card>
          <CardHeader title="Historial de versiones" description="Cada publicación crea una versión inmutable. Las respuestas conservan la versión con la que se capturaron." />
          <ul className="divide-y divide-line px-5 py-3 sm:px-6">
            {(f.versions ?? []).length === 0 && <li className="py-6 text-center text-sm text-ink-muted">Aún no hay versiones publicadas.</li>}
            {(f.versions ?? []).map((v) => (
              <li key={v.id} className="flex items-center gap-3 py-3">
                <CheckCircle2 aria-hidden className="size-5 text-success-600" />
                <span className="flex-1 font-medium">Versión {v.version}{v.id === f.currentVersion?.id && <Badge tone="brand" className="ml-2">Vigente</Badge>}</span>
                <span className="text-sm text-ink-muted">{v.records} respuesta(s)</span>
                <span className="hidden text-sm text-ink-muted sm:inline">{formatDateTime(v.publishedAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ConfirmDialog
        open={confirm === 'publish'}
        onClose={() => setConfirm(null)}
        onConfirm={() => publish.mutate(draft)}
        loading={publish.isPending}
        title="Publicar nueva versión"
        description={f.currentVersion ? `Se creará la versión ${f.currentVersion.version + 1}. Las respuestas existentes conservan su versión; las nuevas usarán esta.` : 'El formulario quedará disponible para quienes tengan acceso a responderlo.'}
        confirmLabel="Publicar"
      />
      <ConfirmDialog
        open={confirm === 'archive'}
        onClose={() => setConfirm(null)}
        onConfirm={() => setStatus.mutate('archived')}
        loading={setStatus.isPending}
        title="Archivar formulario"
        description="Ya no se podrán capturar respuestas nuevas. Las respuestas existentes siguen consultables y puedes reactivarlo después."
        confirmLabel="Archivar"
        tone="danger"
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        onConfirm={() => removeForm.mutate()}
        loading={removeForm.isPending}
        title="Eliminar formulario"
        description="Se borra el formulario en borrador y su diseño. No se puede deshacer. Solo es posible porque nunca se publicó ni tiene respuestas; los publicados se archivan."
        confirmLabel="Eliminar"
        tone="danger"
      />
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        onConfirm={() => blocker.proceed?.()}
        title="Tienes cambios sin guardar"
        description="Si sales ahora, perderás los cambios del diseño."
        confirmLabel="Salir sin guardar"
        tone="danger"
      />
      <DuplicateDialog open={duplicating} onClose={() => setDuplicating(false)} formId={formId} name={f.name} onDone={(id) => navigate(`/formularios/${id}/disenar`)} />
    </>
  );
}


function QuestionPreview({ field }: { field: FormField }) {
  if (field.type === 'status_select') return <span className="mt-4 block"><StatusFieldBadge field={field} value={field.defaultValue ?? field.options?.[0]?.value} /></span>;
  if (field.type === 'select' || field.type === 'multiselect') {
    return (
      <span aria-hidden className="mt-4 grid gap-2 text-sm text-ink-muted">
        {(field.options ?? []).slice(0, 3).map((option) => (
          <span key={option.value} className="flex items-center gap-2">
            <span className={`size-4 border border-line-strong ${field.type === 'select' ? 'rounded-full' : 'rounded'}`} />
            {option.label}
          </span>
        ))}
        {(field.options?.length ?? 0) > 3 && <span className="text-xs">+{field.options!.length - 3} opciones más</span>}
      </span>
    );
  }
  const labels: Partial<Record<FieldType, string>> = {
    text: 'Respuesta corta', textarea: 'Respuesta larga', number: 'Respuesta numérica',
    currency: '$ 0.00', percent: '0 %', date: 'dd/mm/aaaa', time: 'hh:mm',
    email: 'nombre@empresa.com', phone: '+52', file: 'Adjuntar archivo',
    relation: 'Seleccionar registro relacionado', group: 'Agregar partidas',
    calculated: 'El valor se calcula automáticamente', checkbox: 'Casilla de confirmación',
  };
  return <span aria-hidden className="mt-4 block max-w-md border-b border-dashed border-line-strong py-2 text-sm text-ink-muted">{field.placeholder || labels[field.type]}</span>;
}

function DuplicateDialog({ open, onClose, formId, name, onDone }: { open: boolean; onClose: () => void; formId: string; name: string; onDone: (id: string) => void }) {
  const [newName, setNewName] = useState(`${name} (copia)`);
  const [code, setCode] = useState('');
  const toast = useToast();
  const qc = useQueryClient();
  const formsKey = useCompanyKey('forms');
  const dup = useMutation({
    mutationFn: () => api<{ id: string }>(`/forms/${formId}/duplicate`, { method: 'POST', body: { name: newName, code } }),
    onSuccess: ({ id }) => {
      toast.success('Copia creada como borrador');
      qc.invalidateQueries({ queryKey: formsKey });
      onClose();
      onDone(id);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Duplicar formulario"
      description="Se copian campos, aprobaciones y accesos. La copia inicia como borrador sin respuestas."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => dup.mutate()} loading={dup.isPending} disabled={newName.trim().length < 2 || !/^[A-Z0-9_]{2,20}$/.test(code)}>Duplicar</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Nombre" required>{(p) => <Input {...p} value={newName} onChange={(e) => setNewName(e.target.value)} />}</Field>
        <Field label="Clave" required hint="De 2 a 20 letras mayúsculas, números o guion bajo">{(p) => <Input {...p} value={code} className="uppercase" onChange={(e) => setCode(e.target.value.toUpperCase())} />}</Field>
      </div>
    </Dialog>
  );
}
