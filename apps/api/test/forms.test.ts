import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Bloque 2: formularios, respuestas, archivos y exportación (Supabase simulado).
const getClaims = vi.fn();
const rpcMock = vi.fn(); // cliente del usuario (RLS)
const svcMock = vi.fn(); // cliente del servidor (funciones svc_*)
const storageInfo = vi.fn();
const fromMock = vi.fn();

vi.mock('../src/lib/supabase.ts', () => ({
  authVerifier: { auth: { getClaims: (...args: unknown[]) => getClaims(...args) } },
  createUserClient: () => ({ rpc: (fn: string, ...args: unknown[]) => fn === 'get_login_state' ? Promise.resolve({ data: { username: 'test', mustChangePassword: false, email: 'a@b.mx', version: null }, error: null }) : rpcMock(fn, ...args) }),
  adminClient: {
    rpc: (...args: unknown[]) => svcMock(...args),
    from: (...args: unknown[]) => fromMock(...args),
    storage: { from: () => ({ info: (...a: unknown[]) => storageInfo(...a), remove: vi.fn() }) },
  },
}));

const { createApp } = await import('../src/app.ts');
const app = createApp();

const COMPANY = '11111111-1111-4111-8111-111111111111';
const FORM = '33333333-3333-4333-8333-333333333333';
const RECORD = '44444444-4444-4444-8444-444444444444';
const claims = { data: { claims: { sub: 'user-1', role: 'authenticated', email: 'a@b.mx' } }, error: null };
const ctx = {
  data: {
    company: { id: COMPANY, name: 'Empresa A', slug: 'empresa-a', folio_prefix: 'EMA' },
    member: { id: 'm1', department_id: null, position_id: null },
    isPlatformAdmin: false,
    roles: [],
    permissions: { 'responses.create': 'own' },
  },
  error: null,
};
const schema = {
  sections: [
    {
      id: 's1',
      title: 'Datos',
      fields: [
        { key: 'concepto', type: 'text', label: 'Concepto', required: true },
        { key: 'monto', type: 'currency', label: 'Monto', required: true },
        { key: 'cuenta', type: 'text', label: 'Cuenta bancaria', sensitive: true },
      ],
    },
  ],
};
const rights = { respond: true, view: 'own', edit: false, export: false, sensitive: false, manage: false };
const form = (r: Partial<typeof rights> = {}) => ({
  data: { id: FORM, code: 'GASTOS', name: 'Gastos', status: 'published', currentVersion: { id: 'v1', version: 1, schema }, rights: { ...rights, ...r } },
  error: null,
});

/** Simula el query builder encadenable de supabase-js. */
function chain(result: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'is']) c[m] = () => c;
  c.maybeSingle = () => Promise.resolve(result);
  c.then = (resolve: (v: unknown) => void) => resolve(result);
  return c;
}

const auth = (r: request.Test) => r.set('Authorization', 'Bearer ok').set('X-Company-Id', COMPANY);

beforeEach(() => {
  getClaims.mockReset().mockResolvedValue(claims);
  rpcMock.mockReset();
  svcMock.mockReset();
  storageInfo.mockReset();
  fromMock.mockReset().mockImplementation(() => chain({ data: [], error: null }));
});

describe('Bloque 2: respuestas', () => {
  it('valida en el servidor y no llama a la BD si faltan obligatorios', async () => {
    rpcMock.mockResolvedValueOnce(ctx).mockResolvedValueOnce(form());
    const res = await auth(request(app).post(`/api/v1/forms/${FORM}/records`)).send({ data: { concepto: '' }, submit: true });
    expect(res.status).toBe(422);
    expect(Object.keys(res.body.error.details)).toEqual(expect.arrayContaining(['data.concepto', 'data.monto']));
    expect(svcMock).not.toHaveBeenCalled();
  });

  it('el actor es el usuario del token, nunca un valor del navegador', async () => {
    rpcMock.mockResolvedValueOnce(ctx).mockResolvedValueOnce(form());
    svcMock.mockResolvedValueOnce({ data: { id: RECORD, folio: 'EMA-000001', status: 'in_review', version: 1 }, error: null });
    const res = await auth(request(app).post(`/api/v1/forms/${FORM}/records`)).send({
      data: { concepto: 'Viáticos', monto: '1500.5', p_actor: 'otro', campo_inventado: 'x' },
      submit: true,
    });
    expect(res.status).toBe(201);
    const [fn, args] = svcMock.mock.calls[0]!;
    expect(fn).toBe('svc_save_record');
    expect(args.p_actor).toBe('user-1');
    expect(args.p_company_id).toBe(COMPANY);
    expect(args.p_data).toEqual({ concepto: 'Viáticos', monto: 1500.5 });
  });

  it('rechaza responder sin el derecho del formulario', async () => {
    rpcMock.mockResolvedValueOnce(ctx).mockResolvedValueOnce(form({ respond: false }));
    const res = await auth(request(app).post(`/api/v1/forms/${FORM}/records`)).send({ data: {}, submit: false });
    expect(res.status).toBe(403);
    expect(svcMock).not.toHaveBeenCalled();
  });

  it('al editar conserva los campos sensibles que el usuario no ve', async () => {
    rpcMock.mockResolvedValueOnce(ctx).mockResolvedValueOnce({ data: { hiddenKeys: ['cuenta'], actions: ['edit'] }, error: null });
    svcMock
      .mockResolvedValueOnce({
        data: { id: RECORD, formId: FORM, formVersionId: 'v1', schema, status: 'draft', version: 3, ownerUserId: 'user-1', data: { concepto: 'A', monto: 1, cuenta: '0123' } },
        error: null,
      })
      .mockResolvedValueOnce({ data: { id: RECORD, folio: 'EMA-1', status: 'draft', version: 4 }, error: null });
    const res = await auth(request(app).put(`/api/v1/records/${RECORD}`)).send({ data: { concepto: 'B', monto: 2, cuenta: 'HACKEADO' }, submit: false, version: 3 });
    expect(res.status).toBe(200);
    const [fn, args] = svcMock.mock.calls[1]!;
    expect(fn).toBe('svc_save_record');
    expect(args.p_data).toEqual({ concepto: 'B', monto: 2, cuenta: '0123' });
    expect(args.p_expected_version).toBe(3);
  });

  it('traduce el conflicto de versión (edición simultánea)', async () => {
    rpcMock.mockResolvedValueOnce(ctx);
    svcMock.mockResolvedValueOnce({ data: null, error: { code: 'P0001', hint: 'conflict', message: 'Otra persona modificó el registro. Recarga para ver los cambios' } });
    const res = await auth(request(app).post(`/api/v1/records/${RECORD}/transition`)).send({ action: 'approve', version: 2 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('conflict');
  });
});

describe('Bloque 2: archivos y exportación', () => {
  it('no registra archivos de una ruta de otra empresa', async () => {
    rpcMock.mockResolvedValueOnce(ctx);
    const res = await auth(request(app).post(`/api/v1/records/${RECORD}/files`)).send({
      fieldKey: 'soporte',
      path: `99999999-9999-4999-8999-999999999999/${RECORD}/x.pdf`,
      fileName: 'x.pdf',
      mimeType: 'application/pdf',
      size: 100,
    });
    expect(res.status).toBe(422);
    expect(storageInfo).not.toHaveBeenCalled();
  });

  it('exige el derecho de exportar', async () => {
    rpcMock.mockResolvedValueOnce(ctx).mockResolvedValueOnce(form({ export: false }));
    const res = await auth(request(app).post(`/api/v1/forms/${FORM}/export`)).send({ format: 'xlsx', scope: 'all' });
    expect(res.status).toBe(403);
  });

  it('genera un Excel real con los registros visibles', async () => {
    const page = {
      data: {
        items: [
          { id: RECORD, folio: 'EMA-000001', status: 'approved', data: { concepto: '=HYPERLINK("x")', monto: 10 }, ownerName: 'Ana', departmentName: null, createdAt: '2026-12-01T10:00:00Z', submittedAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', decidedAt: null, revision: 1, version: 1 },
        ],
        total: 1,
        page: 1,
        pageSize: 1000,
        counts: {},
        hiddenKeys: ['cuenta'],
        rights,
      },
      error: null,
    };
    // 1) contexto, 2) formulario, 3) conteo previo, 4) página de registros
    rpcMock.mockResolvedValueOnce(ctx).mockResolvedValueOnce(form({ export: true })).mockResolvedValueOnce(page).mockResolvedValueOnce(page);
    const res = await auth(request(app).post(`/api/v1/forms/${FORM}/export`))
      .send({ format: 'xlsx', scope: 'all' })
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    const body = res.body as Buffer;
    expect(body.subarray(0, 2).toString()).toBe('PK'); // archivo .xlsx (zip)
    const listCall = rpcMock.mock.calls.find((c) => c[0] === 'list_records');
    expect(listCall?.[1].p_company_id).toBe(COMPANY);
  });
});
