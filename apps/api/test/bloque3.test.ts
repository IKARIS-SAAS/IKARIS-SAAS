import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Correcciones y Bloque 3 (Supabase simulado): permisos de estado, campo de
// estado, inicio operativo, exportación en segundo plano, push y organización.
const getClaims = vi.fn();
const rpcMock = vi.fn();
const svcMock = vi.fn();
const signedUrl = vi.fn();

vi.mock('../src/lib/supabase.ts', () => ({
  authVerifier: { auth: { getClaims: (...args: unknown[]) => getClaims(...args) } },
  createUserClient: () => ({ rpc: (fn: string, ...args: unknown[]) => fn === 'get_login_state' ? Promise.resolve({ data: { username: 'test', mustChangePassword: false, email: 'a@b.mx', version: null }, error: null }) : rpcMock(fn, ...args) }),
  adminClient: {
    rpc: (...args: unknown[]) => svcMock(...args),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null }) }) }) }),
    storage: { from: () => ({ createSignedUrl: (...a: unknown[]) => signedUrl(...a) }) },
  },
}));

const { createApp } = await import('../src/app.ts');
const { pushPayload } = await import('../src/workers/push.ts');
const app = createApp();

const COMPANY = '11111111-1111-4111-8111-111111111111';
const FORM = '33333333-3333-4333-8333-333333333333';
const RECORD = '44444444-4444-4444-8444-444444444444';
const JOB = '55555555-5555-4555-8555-555555555555';
const claims = { data: { claims: { sub: 'user-1', role: 'authenticated', email: 'a@b.mx' } }, error: null };
const ctx = (permissions: Record<string, string> = {}, roles: { key: string }[] = []) => ({
  data: {
    company: { id: COMPANY, name: 'Empresa A', slug: 'empresa-a', folio_prefix: 'EMA' },
    member: { id: 'm1', department_id: null, position_id: null },
    isPlatformAdmin: false,
    roles,
    permissions,
  },
  error: null,
});
const schema = { sections: [{ id: 's1', title: 'Datos', fields: [{ key: 'concepto', type: 'text', label: 'Concepto', required: true }] }] };
const form = {
  data: { id: FORM, code: 'GASTOS', name: 'Gastos', status: 'published', currentVersion: { id: 'v1', version: 1, schema }, rights: { export: true } },
  error: null,
};
const auth = (r: request.Test) => r.set('Authorization', 'Bearer ok').set('X-Company-Id', COMPANY);

beforeEach(() => {
  getClaims.mockReset().mockResolvedValue(claims);
  rpcMock.mockReset();
  svcMock.mockReset();
  signedUrl.mockReset();
});

describe('Correcciones', () => {
  it('el campo de estado usa la función dedicada (no reinicia la revisión)', async () => {
    rpcMock.mockResolvedValueOnce(ctx({ 'responses.edit': 'own' }));
    svcMock.mockResolvedValueOnce({ data: { id: RECORD, version: 3 }, error: null });
    const res = await auth(request(app).patch(`/api/v1/records/${RECORD}/fields/seguimiento`)).send({ value: 'en_proceso', version: 2 });
    expect(res.status).toBe(200);
    expect(svcMock).toHaveBeenCalledTimes(1);
    const [fn, args] = svcMock.mock.calls[0]!;
    expect(fn).toBe('svc_set_record_field');
    expect(args).toMatchObject({ p_actor: 'user-1', p_company_id: COMPANY, p_record_id: RECORD, p_field_key: 'seguimiento', p_value: 'en_proceso', p_expected_version: 2 });
  });

  it('el cambio administrativo de estado exige el permiso, no el rol', async () => {
    rpcMock.mockResolvedValueOnce(ctx({}, [{ key: 'company_admin' }]));
    const res = await auth(request(app).post(`/api/v1/records/${RECORD}/status`)).send({ status: 'approved', version: 1 });
    expect(res.status).toBe(403);
    expect(svcMock).not.toHaveBeenCalled();
  });

  it('el operativo no obtiene el tablero completo', async () => {
    rpcMock.mockResolvedValueOnce(ctx({ 'forms.view': 'company', 'responses.view': 'own' }));
    const res = await auth(request(app).get('/api/v1/dashboard'));
    expect(res.status).toBe(403);
  });

  it('el inicio operativo lee solo mis solicitudes en la empresa verificada', async () => {
    rpcMock.mockResolvedValueOnce(ctx({ 'responses.view': 'own' })).mockResolvedValueOnce({ data: { counts: { returned: 1 }, items: [] }, error: null });
    const res = await auth(request(app).get('/api/v1/my-records'));
    expect(res.status).toBe(200);
    expect(res.body.counts.returned).toBe(1);
    expect(rpcMock.mock.calls[1]).toEqual(['list_my_records', { p_company_id: COMPANY }]);
  });
});

describe('Bloque 3: exportación en segundo plano', () => {
  it('más de 5,000 registros crea un trabajo y responde 202', async () => {
    rpcMock
      .mockResolvedValueOnce(ctx())
      .mockResolvedValueOnce(form)
      .mockResolvedValueOnce({ data: { items: [], total: 12_000, hiddenKeys: [] }, error: null });
    svcMock.mockResolvedValueOnce({ data: JOB, error: null });
    const res = await auth(request(app).post(`/api/v1/forms/${FORM}/export`)).send({ format: 'xlsx', scope: 'all' });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ jobId: JOB, total: 12_000 });
    const [fn, args] = svcMock.mock.calls[0]!;
    expect(fn).toBe('svc_create_export_job');
    expect(args.p_actor).toBe('user-1');
    expect(args.p_company_id).toBe(COMPANY);
  });

  it('rechaza más de 50,000 registros', async () => {
    rpcMock
      .mockResolvedValueOnce(ctx())
      .mockResolvedValueOnce(form)
      .mockResolvedValueOnce({ data: { items: [], total: 60_000, hiddenKeys: [] }, error: null });
    const res = await auth(request(app).post(`/api/v1/forms/${FORM}/export`)).send({ format: 'xlsx', scope: 'all' });
    expect(res.status).toBe(422);
    expect(svcMock).not.toHaveBeenCalled();
  });

  it('la descarga pide a la BD validar dueño y empresa antes de firmar el enlace', async () => {
    rpcMock.mockResolvedValueOnce(ctx());
    svcMock.mockResolvedValueOnce({ data: { path: `${COMPANY}/${JOB}.xlsx`, fileName: 'GASTOS.xlsx' }, error: null });
    signedUrl.mockResolvedValueOnce({ data: { signedUrl: 'https://ejemplo.supabase.co/firmado' }, error: null });
    const res = await auth(request(app).post(`/api/v1/exports/${JOB}/download`));
    expect(res.status).toBe(200);
    expect(svcMock.mock.calls[0]).toEqual(['svc_export_file', { p_actor: 'user-1', p_company_id: COMPANY, p_job_id: JOB }]);
    expect(signedUrl.mock.calls[0]![1]).toBe(60);
  });
});

describe('Bloque 3: push y organización', () => {
  it('el push lleva solo título y texto genérico', () => {
    const body = JSON.parse(pushPayload({ id: 'n1', companyId: COMPANY, type: 'approval_pending', title: 'Aprobación pendiente: EMA-000001', recordId: RECORD }));
    expect(body.body).toBe('Abre IKARIS para ver el detalle');
    expect(Object.keys(body).sort()).toEqual(['body', 'id', 'title', 'type', 'url']);
    expect(body.url).toBe(`/respuestas/${RECORD}?empresa=${COMPANY}`);
  });

  it('sin VAPID configurado no registra dispositivos', async () => {
    rpcMock.mockResolvedValueOnce(ctx());
    const res = await auth(request(app).post('/api/v1/push/subscriptions')).send({
      endpoint: 'https://push.ejemplo.com/abc',
      keys: { p256dh: 'x'.repeat(40), auth: 'y'.repeat(16) },
    });
    expect(res.status).toBe(422);
    expect(svcMock).not.toHaveBeenCalled();
  });

  it('crear equipos exige org.manage', async () => {
    rpcMock.mockResolvedValueOnce(ctx({ 'org.view': 'company' }));
    const res = await auth(request(app).post('/api/v1/org/teams')).send({ name: 'Ventas', memberIds: [] });
    expect(res.status).toBe(403);
  });

  it('guardar equipo quita integrantes repetidos', async () => {
    const m = '66666666-6666-4666-8666-666666666666';
    rpcMock.mockResolvedValueOnce(ctx({ 'org.manage': 'company' })).mockResolvedValueOnce({ data: 'nuevo', error: null });
    const res = await auth(request(app).post('/api/v1/org/teams')).send({ name: 'Ventas', memberIds: [m, m] });
    expect(res.status).toBe(201);
    expect(rpcMock.mock.calls[1]![1].p_member_ids).toEqual([m]);
  });
});
