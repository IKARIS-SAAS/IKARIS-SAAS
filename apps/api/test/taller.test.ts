import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildImportDraft,
  buildMaintenanceTemplate,
  formPrimaryAction,
  formSecondaryActions,
  formSchemaSchema,
  interventionInputSchema,
  maintenanceChecklist,
  maintenanceContractErrors,
  maintenanceDays,
  maintenanceTotals,
  validateRecordData,
  type FormSchema,
} from '@ikaris/shared';

// Reporte de fallas, mantenimiento y reparaciones (Supabase simulado).
const getClaims = vi.fn();
const rpcMock = vi.fn();
const svcMock = vi.fn();
const fromMock = vi.fn();

vi.mock('../src/lib/supabase.ts', () => ({
  authVerifier: { auth: { getClaims: (...args: unknown[]) => getClaims(...args) } },
  createUserClient: () => ({ rpc: (fn: string, ...args: unknown[]) => fn === 'get_login_state' ? Promise.resolve({ data: { username: 'test', mustChangePassword: false, email: 'a@b.mx', version: null }, error: null }) : rpcMock(fn, ...args) }),
  adminClient: {
    rpc: (...args: unknown[]) => svcMock(...args),
    from: (...args: unknown[]) => fromMock(...args),
    storage: { from: () => ({ info: vi.fn(), remove: vi.fn() }) },
  },
}));

const { createApp } = await import('../src/app.ts');
const { parseFailureReport, requiredDecisions } = await import('../src/modules/maintenance/import.ts');
const app = createApp();

const COMPANY = '11111111-1111-4111-8111-111111111111';
const FORM = '33333333-3333-4333-8333-333333333333';
const RECORD = '44444444-4444-4444-8444-444444444444';
const UNIT = '55555555-5555-4555-8555-555555555555';
const claims = { data: { claims: { sub: 'user-1', role: 'authenticated', email: 'a@b.mx' } }, error: null };
const ctx = (permissions: Record<string, string>) => ({
  data: { company: { id: COMPANY, name: 'Empresa A', slug: 'empresa-a', folio_prefix: 'EMA' }, member: { id: 'm1', department_id: null, position_id: null }, isPlatformAdmin: false, roles: [], permissions },
  error: null,
});
const auth = (r: request.Test) => r.set('Authorization', 'Bearer ok').set('X-Company-Id', COMPANY);
function chain(result: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'is']) c[m] = () => c;
  c.maybeSingle = () => Promise.resolve(result);
  c.then = (resolve: (v: unknown) => void) => resolve(result);
  return c;
}
const template = buildMaintenanceTemplate();

beforeEach(() => {
  getClaims.mockReset().mockResolvedValue(claims);
  rpcMock.mockReset();
  svcMock.mockReset();
  fromMock.mockReset().mockImplementation(() => chain({ data: { full_name: 'Gerente' }, error: null }));
});

describe('Plantilla y motor', () => {
  it('la plantilla es válida, cumple el contrato y coincide con el fixture de las pruebas SQL', () => {
    expect(formSchemaSchema.safeParse(template).success).toBe(true);
    expect(maintenanceContractErrors(template)).toEqual([]);
    const fixture = JSON.parse(readFileSync(new URL('../../../supabase/tests/fixtures/plantilla_taller.json', import.meta.url), 'utf8'));
    expect(fixture).toEqual(JSON.parse(JSON.stringify(template)));
  });

  it('el contrato detecta un campo de reportes eliminado', () => {
    const broken: FormSchema = { sections: template.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => f.key !== 'estado_operativo') })) };
    expect(maintenanceContractErrors(broken)[0]).toContain('estado_operativo');
  });

  const base = { unidad: UNIT, km_actual: 1000, fecha_reporte: '2026-12-10', tipo_reporte: ['fallo'] };

  it('secciones condicionales: accidente solo cuando aplica, relevo exige unidad y motivo', () => {
    const ok = validateRecordData(template, { ...base, accidente_descripcion: 'no debería guardarse' }, 'submit');
    expect(ok.ok).toBe(true);
    expect(ok.data.accidente_descripcion).toBeUndefined();
    const acc = validateRecordData(template, { ...base, tipo_reporte: ['fallo', 'accidente'] }, 'submit');
    expect(acc.errors.accidente_descripcion).toBeDefined();
    const relevo = validateRecordData(template, { ...base, tipo_reporte: ['relevo'] }, 'submit');
    expect(Object.keys(relevo.errors).sort()).toEqual(['motivo_relevo', 'unidad_relevo']);
  });

  it('no permite fecha de reparación anterior al reporte ni gastos negativos', () => {
    const r = validateRecordData(template, { ...base, fecha_reparacion: '2026-12-09', gasto_vf: -1 }, 'draft');
    expect(r.errors.fecha_reparacion).toContain('anterior');
    expect(r.errors.gasto_vf).toBeDefined();
    const ingreso = validateRecordData(template, { ...base, fecha_ingreso_taller: '2026-12-12', fecha_reparacion: '2026-12-11' }, 'draft');
    expect(ingreso.errors.fecha_reparacion).toContain('ingreso');
  });

  it('total de gastos calculado solo con lo capturado; vacío no es cero', () => {
    const r = validateRecordData(template, { ...base, gasto_vf: '450', gasto_vc: 120 }, 'draft');
    expect(r.data.total_gastos).toBe(570);
    const t = maintenanceTotals(r.data, []);
    expect(t.expensesMissing).toBe(2);
    expect(t.complete).toBe(false);
  });

  it('totales sin duplicar: el desglose sustituye al total y un costo pendiente no suma', () => {
    const t = maintenanceTotals({ gasto_vf: 100, gasto_vc: 0, gasto_vt: 0, gasto_gen: 0 }, [
      { costAmount: 99999, partsAmount: 1000, laborAmount: 850 },
      { costAmount: 650.5 },
      { costAmount: null },
    ]);
    expect(t.repairTotal).toBe(2500.5);
    expect(t.repairPending).toBe(1);
    expect(t.expensesTotal).toBe(100);
    expect(t.grandTotal).toBe(2600.5);
    expect(t.complete).toBe(false);
  });

  it('días: definición del Excel (reparación − reporte) y días en taller aparte', () => {
    expect(maintenanceDays({ fecha_reporte: '2026-11-10', fecha_reparacion: '2026-11-11', fecha_ingreso_taller: '2026-11-10' }, '2026-12-01'))
      .toEqual({ daysInRepair: 1, daysInShop: 1, daysOpen: null });
    expect(maintenanceDays({ fecha_reporte: '2026-12-10' }, '2026-12-15').daysOpen).toBe(5);
  });

  it('mano de obra es texto, y la intervención valida fechas, negativos y desglose', () => {
    const ok = interventionInputSchema.parse({ systemId: 'enfriamiento', failureDescription: 'Sobrecalentamiento', laborDescription: 'SE REALIZÓ SERVICIO DE LIMPIEZA AL RADIADOR' });
    expect(ok.laborDescription).toBe('SE REALIZÓ SERVICIO DE LIMPIEZA AL RADIADOR');
    expect(ok.costAmount).toBeUndefined();
    const bad = interventionInputSchema.safeParse({ systemId: 'motor', solution: 'x', startedOn: '2026-12-12', finishedOn: '2026-12-11', costAmount: -1, partsAmount: 5 });
    expect(bad.success).toBe(false);
    const paths = bad.error!.issues.map((i) => i.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['finishedOn', 'costAmount', 'laborAmount']));
  });

  it('checklist de lo que falta para terminar', () => {
    const missing = maintenanceChecklist({ unidad: UNIT, km_actual: 1, fecha_reporte: '2026-12-10' }, [{ laborDescription: null, solution: 'x', costAmount: null }]).missing.map((m) => m.key);
    expect(missing).toEqual(expect.arrayContaining(['mano_obra', 'costos', 'gastos', 'fecha_reparacion', 'estado', 'conformidad']));
    expect(missing).not.toContain('intervenciones');
  });
});

/** Reproduce la estructura de la hoja "Reporte" del segundo archivo (datos de prueba). */
async function sampleWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Reporte');
  const put = (addr: string, v: ExcelJS.CellValue) => { ws.getCell(addr).value = v; };
  put('D1', 'REPORTE DE FALLAS, MANTENIMIENTO\nY ACCIDENTES DE UNIDAD'); put('H1', 'FOLIO'); put('H2', 1);
  put('A5', 'DATOS DE LA UNIDAD');
  put('A6', 'No. UNIDAD'); put('B6', 39); put('C6', 'PLACAS'); put('D6', 234566); put('E6', 'KM ACTUAL'); put('F6', 213455); put('G6', 'MISMA FALLA'); put('H6', 213000);
  put('A7', 'FECHA REPORTE'); put('B7', new Date(Date.UTC(2026, 11, 10))); put('C7', 'FECHA REPARACIÓN'); put('E7', 'DÍAS EN REPARACIÓN'); put('G7', 'HORA REPORTE');
  put('A8', 'CHOFER / USUARIO'); put('B8', 'Chofer Prueba'); put('E8', 'RUTA / CLIENTE');
  put('A9', 'UBICACIÓN'); put('B9', 'Taller de prueba');
  put('A12', 'AUXILIO DE RUTA'); put('C12', 'REPORTE DE ACCIDENTE'); put('E12', 'REPORTE DE FALLO'); put('F12', 'X'); put('G12', 'UNIDAD DE RELEVO');
  put('A13', 'UNIDAD RELEVO No.'); put('C13', 'MOTIVO DEL RELEVO');
  put('A16', 'SISTEMAS (use el número en la tabla de fallas)');
  put('A22', '8. Sist. de Enfriamiento'); put('A23', '9. Sist. de Inyección'); put('A25', '11. Sist. Eléctrico');
  put('A28', 'SISTEMA #'); put('B28', 'SISTEMA'); put('C28', 'DESCRIPCIÓN DE FALLO'); put('E28', 'SOLUCIÓN DE FALLO'); put('G28', 'TALLER'); put('H28', 'COSTO');
  ws.mergeCells('C29:D29'); ws.mergeCells('E29:F29'); ws.mergeCells('C30:D30'); ws.mergeCells('E30:F30'); ws.mergeCells('C31:D31'); ws.mergeCells('E31:F31');
  put('A29', 9); put('B29', 'Inyeccion'); put('C29', 'Pérdida de potencia y'); put('E29', 'Se realizó cambio de bobinas'); put('G29', 'Proveedor X'); put('H29', 3227);
  put('A30', 11); put('B30', 'Electrico'); put('C30', 'vibración estando en baja o'); put('E30', 'cambio de bujías');
  put('C31', 'neutral'); put('E31', 'lavado de inyectores');
  put('B32', { formula: 'IF(A32="","",1)', result: '' });
  put('G37', 'TOTAL REPARACIÓN'); put('H37', { formula: 'SUM(H29:H36)', result: 3227 });
  put('A39', 'REPORTE DE ACCIDENTE (llenar solo si aplica)'); put('A40', 'DESCRIBIR CÓMO FUE EL ACCIDENTE:');
  put('A44', 'CAUSADO POR:'); put('B44', 'COLISIÓN'); put('D44', 'VOLCADURA'); put('F44', 'OTRO:');
  put('A45', 'CONCEPTO'); put('E45', 'SÍ'); put('F45', 'NO'); put('G45', 'DETALLE / No. DE REPORTE');
  put('A46', 'DAÑOS A VEHÍCULO PROPIEDAD DE LA EMPRESA');
  put('A52', 'OBSERVACIONES');
  put('A56', 'Nombre Uno'); put('D56', 'Nombre Dos'); put('G56', 'Nombre Tres');
  put('A57', 'REPORTÓ'); put('D57', 'RECIBIÓ'); put('G57', 'CHOFER CONFORME');
  const ej = wb.addWorksheet('Ejemplo');
  ej.getCell('A5').value = 'DATOS DE LA UNIDAD';
  ej.getCell('A6').value = 'No. UNIDAD'; ej.getCell('B6').value = 71;
  wb.addWorksheet('Catalogo').getCell('A1').value = 'No.';
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Importación con vista previa', () => {
  it('lee el formato, ignora Ejemplo, une continuaciones y pide confirmar ambigüedades', async () => {
    const p = await parseFailureReport(await sampleWorkbook());
    expect(p.sheetName).toBe('Reporte');
    expect(p.ignoredSheets.map((s) => s.name)).toEqual(expect.arrayContaining(['Ejemplo', 'Catalogo']));
    expect(p.legendScheme).toBe('printed');
    expect(p.header.unitNumber).toBe('39');
    expect(p.header.reportDate).toBe('2026-12-10');
    expect(p.header.reportTypes).toEqual(['fallo']);
    expect(p.header.expensesPresent).toBe(false);
    expect(p.header.expenses.gasto_vf).toBeNull();
    expect(p.rows).toHaveLength(2);
    expect(p.rows[0]!.candidates).toEqual({ catalog: 'enfriamiento', printed: 'inyeccion', byText: 'inyeccion' });
    expect(p.rows[1]!.failure).toBe('vibración estando en baja o neutral');
    expect(p.rows[1]!.solution).toBe('cambio de bujías\nlavado de inyectores');
    expect(p.rows[1]!.continuationRows).toEqual([31]);
    expect(p.rows[1]!.cost).toBeNull();
    expect(requiredDecisions(p)).toEqual(expect.arrayContaining(['misma_falla', 'sistema_29', 'sistema_30']));
    expect(p.issues.find((i) => i.key === 'misma_falla')!.suggested).toBeNull();
    expect(p.header.reporto).toBe('Nombre Uno');
  });

  it('arma el borrador solo con lo decidido: misma falla como km, firmas como nombres, costo pendiente', async () => {
    const p = await parseFailureReport(await sampleWorkbook());
    const decisions = { misma_falla: 'km_anterior', sistema_29: 'inyeccion', sistema_30: 'electrico' };
    const d = buildImportDraft(p, decisions, { unitId: '33333333-3333-4333-8333-333333333333', relayUnitId: null }, { 29: 'external' });
    expect(d.unresolvedRows).toEqual([]);
    expect(d.data.reincidencia).toBe('si');
    expect(d.data.km_falla_anterior).toBe(213000);
    expect(d.data.tipo_reporte).toEqual(['fallo']);
    expect(d.data).not.toHaveProperty('gasto_vf');
    expect(d.data).not.toHaveProperty('chofer_conforme');
    expect(d.data.chofer_conforme_nombre).toBe('Nombre Tres');
    expect(String(d.data.observaciones)).toContain('Folio en papel: 1');
    expect(d.interventions).toHaveLength(2);
    expect(d.interventions[0]).toMatchObject({ systemId: 'inyeccion', workshopType: 'external', workshopName: 'Proveedor X', costAmount: 3227, laborDescription: null, sourceCode: '9' });
    expect(d.interventions[1]).toMatchObject({ systemId: 'electrico', costAmount: null, solution: 'cambio de bujías\nlavado de inyectores' });
    for (const i of d.interventions) expect(interventionInputSchema.safeParse(i).success).toBe(true);
    expect(validateRecordData(buildMaintenanceTemplate(), d.data, 'draft').ok).toBe(true);

    const unknown = buildImportDraft(p, { ...decisions, misma_falla: 'desconocido' }, { unitId: null, relayUnitId: null });
    expect(unknown.data).not.toHaveProperty('reincidencia');
    expect(unknown.data).not.toHaveProperty('km_falla_anterior');
    expect(String(unknown.data.observaciones)).toContain('213000 (sin interpretar)');
    expect(unknown.interventions[0]!.workshopType).toBe('internal');
  });

  it('confirmar sin decidir las ambigüedades no crea nada', async () => {
    rpcMock.mockResolvedValueOnce(ctx({ 'responses.create': 'own' }));
    const res = await auth(request(app).post('/api/v1/maintenance/import/confirm')).send({
      fileName: 'reporte.xlsx', contentBase64: (await sampleWorkbook()).toString('base64'), formId: FORM,
      data: {}, interventions: [], decisions: [{ key: 'misma_falla', value: 'km_anterior' }],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.details.decisions).toEqual(expect.arrayContaining(['sistema_29', 'sistema_30']));
    expect(svcMock).not.toHaveBeenCalled();
  });
});

describe('Rutas de taller', () => {
  it('valida la intervención antes de llamar a la base de datos', async () => {
    rpcMock.mockResolvedValueOnce(ctx({}));
    const res = await auth(request(app).post(`/api/v1/maintenance/records/${RECORD}/interventions`)).send({ systemId: 'motor', solution: 'x', costAmount: -10 });
    expect(res.status).toBe(422);
    expect(svcMock).not.toHaveBeenCalled();
  });

  it('con desglose el servidor recalcula el costo y actúa como el usuario del token', async () => {
    rpcMock.mockResolvedValueOnce(ctx({}));
    svcMock.mockResolvedValueOnce({ data: { id: 'i1' }, error: null });
    const res = await auth(request(app).post(`/api/v1/maintenance/records/${RECORD}/interventions`))
      .send({ systemId: 'enfriamiento', laborDescription: 'SE REALIZÓ SERVICIO DE LIMPIEZA AL RADIADOR', partsAmount: 1000, laborAmount: '850', costAmount: 1, p_actor: 'otro' });
    expect(res.status).toBe(201);
    const [fn, args] = svcMock.mock.calls[0]!;
    expect(fn).toBe('svc_save_intervention');
    expect(args.p_actor).toBe('user-1');
    expect(args.p_payload.costAmount).toBe(1850);
    expect(args.p_payload.laborDescription).toBe('SE REALIZÓ SERVICIO DE LIMPIEZA AL RADIADOR');
  });

  it('eliminar formulario llama a svc_delete_form como el usuario del token', async () => {
    rpcMock.mockResolvedValueOnce(ctx({ 'forms.delete': 'company' }));
    svcMock.mockResolvedValueOnce({ data: null, error: null });
    const res = await auth(request(app).delete(`/api/v1/forms/${FORM}`));
    expect(res.status).toBe(204);
    const [fn, args] = svcMock.mock.calls[0]!;
    expect(fn).toBe('svc_delete_form');
    expect(args).toMatchObject({ p_actor: 'user-1', p_form_id: FORM });
  });

  it('el seguimiento solo acepta campos de seguimiento y recalcula el total de gastos', async () => {
    rpcMock.mockResolvedValueOnce(ctx({})).mockResolvedValueOnce({ data: { hiddenKeys: [] }, error: null });
    svcMock.mockResolvedValueOnce({ data: { id: RECORD, formId: FORM, schema: template, status: 'in_review', version: 2, ownerUserId: 'user-1', data: { unidad: UNIT, km_actual: 1, fecha_reporte: '2026-12-10', tipo_reporte: ['fallo'] } }, error: null });
    const bad = await auth(request(app).patch(`/api/v1/maintenance/records/${RECORD}/tracking`)).send({ values: { km_actual: 5 }, version: 2 });
    expect(bad.status).toBe(422);

    rpcMock.mockResolvedValueOnce(ctx({})).mockResolvedValueOnce({ data: { hiddenKeys: [] }, error: null });
    svcMock
      .mockResolvedValueOnce({ data: { id: RECORD, formId: FORM, schema: template, status: 'in_review', version: 2, ownerUserId: 'user-1', data: { unidad: UNIT, km_actual: 1, fecha_reporte: '2026-12-10', tipo_reporte: ['fallo'] } }, error: null })
      .mockResolvedValueOnce({ data: { id: RECORD, version: 3 }, error: null });
    const ok = await auth(request(app).patch(`/api/v1/maintenance/records/${RECORD}/tracking`)).send({ values: { estado_operativo: 'en_reparacion', gasto_vf: 450 }, version: 2 });
    expect(ok.status).toBe(200);
    const [fn, args] = svcMock.mock.calls[2]!;
    expect(fn).toBe('svc_set_tracking_fields');
    expect(args.p_values).toEqual({ estado_operativo: 'en_reparacion', gasto_vf: 450, total_gastos: 450 });

    rpcMock.mockResolvedValueOnce(ctx({})).mockResolvedValueOnce({ data: { hiddenKeys: [] }, error: null });
    svcMock.mockResolvedValueOnce({ data: { id: RECORD, formId: FORM, schema: template, status: 'in_review', version: 3, ownerUserId: 'user-1', data: { unidad: UNIT, km_actual: 1, fecha_reporte: '2026-12-10', tipo_reporte: ['fallo'] } }, error: null });
    const dates = await auth(request(app).patch(`/api/v1/maintenance/records/${RECORD}/tracking`)).send({ values: { fecha_reparacion: '2026-12-01' }, version: 3 });
    expect(dates.status).toBe(422);
    expect(dates.body.error.details['data.fecha_reparacion']).toBeDefined();
  });

  it('la consulta exige la capacidad maintenance.view (no el nombre del puesto)', async () => {
    rpcMock.mockResolvedValueOnce(ctx({ 'responses.view': 'company' }));
    const res = await auth(request(app).get('/api/v1/maintenance/reports'));
    expect(res.status).toBe(403);
  });

  const row = {
    id: RECORD, folio: 'EMA-0001', formId: FORM, formName: 'Taller', status: 'in_review', operationalStatus: 'en_reparacion', unitId: UNIT, unitNumber: '39', plates: 'ABC-123',
    reportDate: '2026-12-10', repairDate: null, reportTypes: ['fallo'], systems: ['enfriamiento', 'electrico'], responsibles: [], workshops: ['Taller interno'], interventions: 2,
    repairTotal: 1850, repairPending: 1, expensesTotal: 570, expensesMissing: 2, daysInRepair: null, daysOpen: 5, ownerName: 'Mecánico', updatedAt: '2026-12-15T00:00:00Z', version: 3,
    data: {}, items: [
      { id: 'i1', seq: 1, systemId: 'enfriamiento', failureDescription: 'Sobrecalentamiento', diagnosis: null, solution: 'Se verificó', laborDescription: 'SE REALIZÓ SERVICIO DE LIMPIEZA AL RADIADOR', responsibleLabel: null, responsibleName: null, workshopType: 'internal', workshopName: null, startedOn: null, finishedOn: null, costAmount: 1850, partsAmount: 1000, laborAmount: 850, sourceCode: null, sourceText: null, createdByName: 'Mecánico', createdAt: '2026-12-15T00:00:00Z' },
      { id: 'i2', seq: 2, systemId: 'electrico', failureDescription: 'Batería', diagnosis: null, solution: null, laborDescription: null, responsibleLabel: null, responsibleName: null, workshopType: 'external', workshopName: 'Proveedor', startedOn: null, finishedOn: null, costAmount: null, partsAmount: null, laborAmount: null, sourceCode: '11', sourceText: 'Electrico', createdByName: 'Mecánico', createdAt: '2026-12-15T00:00:00Z' },
    ],
  };

  it('exporta Excel de detalle con mano de obra, respetando filtros y permisos', async () => {
    rpcMock.mockResolvedValueOnce(ctx({ 'maintenance.view': 'company', 'responses.export': 'company' }))
      .mockResolvedValueOnce({ data: { items: [row], total: 1, page: 1, pageSize: 5000 }, error: null });
    const res = await auth(request(app).get('/api/v1/maintenance/export?mode=detail&systemId=enfriamiento')).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = []; r.on('data', (c: Buffer) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    const [fn, args] = rpcMock.mock.calls[1]!;
    expect(fn).toBe('list_maintenance_reports');
    expect(args.p_params).toMatchObject({ systemId: 'enfriamiento', export: true });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Reportes', 'Trabajos y mano de obra', 'Información']);
    const detail = wb.getWorksheet('Trabajos y mano de obra')!;
    expect(detail.getRow(2).getCell(10).value).toBe('SE REALIZÓ SERVICIO DE LIMPIEZA AL RADIADOR');
    expect(detail.getRow(3).getCell(19).value).toBe('Sí');
    expect(wb.getWorksheet('Reportes')!.getRow(2).getCell(15).value).toBe(1850);
  });

  it('sin permiso de exportar no hay Excel', async () => {
    rpcMock.mockResolvedValueOnce(ctx({ 'maintenance.view': 'company' }));
    const res = await auth(request(app).get('/api/v1/maintenance/export'));
    expect(res.status).toBe(403);
  });

  it('genera el PDF individual del expediente', async () => {
    const detail = {
      id: RECORD, folio: 'EMA-0001', status: 'in_review', form: { id: FORM, name: 'Taller', code: 'TALLER' }, formVersion: { id: 'v1', version: 1, schema: template },
      data: { unidad: UNIT, km_actual: 213455, fecha_reporte: '2026-12-10', tipo_reporte: ['fallo', 'accidente'], estado_operativo: 'en_reparacion', gasto_vf: 450, accidente_descripcion: 'Texto largo '.repeat(50) },
      hiddenKeys: [], owner: { id: 'user-1', name: 'Mecánico', email: 'm@x' }, files: [], actions: ['export'], steps: [], events: [], comments: [],
    };
    const items = row.items.map((i) => ({ ...i, canEdit: false, files: [], version: 1, createdBy: 'user-1', updatedByName: null, updatedAt: i.createdAt, responsibleMemberId: null }));
    rpcMock.mockResolvedValueOnce(ctx({}))
      .mockResolvedValueOnce({ data: detail, error: null })
      .mockResolvedValueOnce({ data: { kind: 'maintenance' }, error: null })
      .mockResolvedValueOnce({ data: { canAdd: false, items: Array.from({ length: 8 }, (_, k) => ({ ...items[k % 2]!, seq: k + 1 })) }, error: null });
    fromMock.mockImplementation(() => chain({ data: [{ id: UNIT, unit_number: '39', plates: 'ABC-123' }], error: null }));
    const res = await auth(request(app).get(`/api/v1/maintenance/records/${RECORD}/pdf`)).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = []; r.on('data', (c: Buffer) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect((res.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    // Varias páginas: no se fuerza todo a una hoja
    expect(((res.body as Buffer).toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
});

describe('Tarjetas del catálogo de formularios', () => {
  const rights = (r: Partial<{ respond: boolean; view: 'none' | 'own' | 'department' | 'company'; manage: boolean }>) => ({ respond: false, view: 'none' as const, manage: false, ...r });
  it('la flecha lleva a la acción que el usuario sí puede hacer, sin repetirla abajo', () => {
    expect(formPrimaryAction({ status: 'published', rights: rights({ respond: true, view: 'own', manage: true }) } as never)).toBe('respond');
    expect(formSecondaryActions({ status: 'published', rights: rights({ respond: true, view: 'own', manage: true }) } as never)).toEqual(['responses', 'design']);
    expect(formPrimaryAction({ status: 'published', rights: rights({ view: 'company' }) } as never)).toBe('responses');
    expect(formSecondaryActions({ status: 'published', rights: rights({ view: 'company' }) } as never)).toEqual([]);
    expect(formPrimaryAction({ status: 'draft', rights: rights({ respond: true, view: 'company', manage: true }) } as never)).toBe('design');
    expect(formPrimaryAction({ status: 'archived', rights: rights({}) } as never)).toBeNull();
  });
});
