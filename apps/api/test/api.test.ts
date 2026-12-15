import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Simulamos Supabase: estas pruebas validan el comportamiento del backend
// (autenticación, empresa activa, permisos, validación y errores) sin red.
const getClaims = vi.fn();
const rpcMock = vi.fn();

vi.mock('../src/lib/supabase.ts', () => ({
  authVerifier: { auth: { getClaims: (...args: unknown[]) => getClaims(...args) } },
  createUserClient: () => ({ rpc: (fn: string, ...args: unknown[]) => fn === 'get_login_state' ? Promise.resolve({ data: { username: 'test', mustChangePassword: false, email: 'a@b.mx', version: null }, error: null }) : rpcMock(fn, ...args) }),
  adminClient: {},
}));

const { createApp } = await import('../src/app.ts');
const app = createApp();

const COMPANY_A = '11111111-1111-4111-8111-111111111111';
const validClaims = { data: { claims: { sub: 'user-1', role: 'authenticated', email: 'a@b.mx' } }, error: null };

function context(permissions: Record<string, string>) {
  return {
    data: {
      company: { id: COMPANY_A, name: 'Empresa A', slug: 'empresa-a', folio_prefix: 'EMA' },
      member: { id: 'm1', department_id: null, position_id: null },
      isPlatformAdmin: false,
      roles: [],
      permissions,
    },
    error: null,
  };
}

beforeEach(() => {
  getClaims.mockReset();
  rpcMock.mockReset();
});

describe('API IKARIS-SAAS', () => {
  it('responde /health sin autenticación', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('rechaza solicitudes sin token', async () => {
    const res = await request(app).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
    expect(res.body.error.message).toMatch(/Inicia sesión/);
  });

  it('rechaza tokens inválidos o vencidos', async () => {
    getClaims.mockResolvedValue({ data: null, error: new Error('invalid') });
    const res = await request(app).get('/api/v1/me').set('Authorization', 'Bearer malo');
    expect(res.status).toBe(401);
  });

  it('exige un X-Company-Id válido para rutas de empresa', async () => {
    getClaims.mockResolvedValue(validClaims);
    const res = await request(app).get('/api/v1/admin/members').set('Authorization', 'Bearer ok').set('X-Company-Id', 'no-es-uuid');
    expect(res.status).toBe(422);
  });

  it('no confía en el company_id: si la BD niega la membresía responde 403', async () => {
    getClaims.mockResolvedValue(validClaims);
    rpcMock.mockResolvedValue({ data: null, error: { code: 'P0001', hint: 'forbidden', message: 'No tienes acceso a esta empresa' } });
    const res = await request(app).get('/api/v1/admin/members').set('Authorization', 'Bearer ok').set('X-Company-Id', COMPANY_A);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toBe('No tienes acceso a esta empresa');
    expect(rpcMock).toHaveBeenCalledWith('get_my_context', { p_company_id: COMPANY_A });
  });

  it('bloquea invitar usuarios sin users.manage a nivel empresa', async () => {
    getClaims.mockResolvedValue(validClaims);
    rpcMock.mockResolvedValueOnce(context({ 'users.view': 'company' }));
    const res = await request(app)
      .post('/api/v1/admin/members')
      .set('Authorization', 'Bearer ok')
      .set('X-Company-Id', COMPANY_A)
      .send({ email: 'nuevo@empresa.mx', fullName: 'Nuevo', roleKeys: ['colaborador'] });
    expect(res.status).toBe(403);
  });

  it('valida el cuerpo y devuelve errores por campo', async () => {
    getClaims.mockResolvedValue(validClaims);
    rpcMock.mockResolvedValueOnce(context({ 'users.manage': 'company' }));
    const res = await request(app)
      .post('/api/v1/admin/members')
      .set('Authorization', 'Bearer ok')
      .set('X-Company-Id', COMPANY_A)
      .send({ username: '?', password: '', names: 'N', surnames: 'C', roleKeys: [] });
    expect(res.status).toBe(422);
    expect(Object.keys(res.body.error.details)).toEqual(expect.arrayContaining(['username', 'password', 'names', 'surnames', 'roleKeys']));
  });

  it('bloquea rutas de plataforma a quien no es superadministrador antes de cualquier efecto', async () => {
    getClaims.mockResolvedValue(validClaims);
    rpcMock.mockResolvedValueOnce({ data: { id: 'user-1', email: 'a@b.mx', fullName: 'A', isPlatformAdmin: false }, error: null });
    const res = await request(app)
      .post('/api/v1/platform/admins')
      .set('Authorization', 'Bearer ok')
      .send({ email: 'otro@empresa.mx', fullName: 'Otro Admin' });
    expect(res.status).toBe(403);
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it('traduce el error de último administrador', async () => {
    getClaims.mockResolvedValue(validClaims);
    rpcMock
      .mockResolvedValueOnce(context({ 'users.manage': 'company' }))
      .mockResolvedValueOnce({ data: null, error: { code: 'P0001', hint: 'last_admin', message: 'La empresa debe conservar al menos un administrador activo' } });
    const res = await request(app)
      .patch('/api/v1/admin/members/22222222-2222-4222-8222-222222222222/status')
      .set('Authorization', 'Bearer ok')
      .set('X-Company-Id', COMPANY_A)
      .send({ status: 'inactive' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('last_admin');
  });
});
