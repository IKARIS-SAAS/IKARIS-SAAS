import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({ claims:vi.fn(),userRpc:vi.fn(),serviceRpc:vi.fn(),signIn:vi.fn(),createUser:vi.fn(),updateUser:vi.fn(),deleteUser:vi.fn() }));
vi.mock('../src/lib/supabase.ts',()=>({ authVerifier:{auth:{getClaims:(...a:unknown[])=>m.claims(...a)}},createUserClient:()=>({rpc:(...a:unknown[])=>m.userRpc(...a)}),createPasswordClient:()=>({auth:{signInWithPassword:(...a:unknown[])=>m.signIn(...a)}}),adminClient:{rpc:(...a:unknown[])=>m.serviceRpc(...a),auth:{admin:{createUser:(...a:unknown[])=>m.createUser(...a),updateUserById:(...a:unknown[])=>m.updateUser(...a),deleteUser:(...a:unknown[])=>m.deleteUser(...a)}}} }));
const {createApp}=await import('../src/app.ts');const {encryptPassword,decryptPassword}=await import('../src/lib/credential-cipher.ts');const shared=await import('@ikaris/shared');const app=createApp();
const COMPANY='11111111-1111-4111-8111-111111111111',MEMBER='22222222-2222-4222-8222-222222222222';
const credentials={username:'mantenimiento',password:'Temporal123456!',names:'Prueba',surnames:'Mantenimiento',roleKeys:['operativo'],departmentId:null,positionId:null};
const auth=(r:request.Test)=>r.set('Authorization','Bearer valid').set('X-Company-Id',COMPANY);
const state={username:'admin',mustChangePassword:false,email:'admin@ikaris.saas',version:null};
beforeEach(()=>{
 vi.resetAllMocks();m.claims.mockResolvedValue({data:{claims:{sub:'actor',role:'authenticated'}},error:null});
 m.userRpc.mockImplementation(async(fn:string)=>({data:fn==='get_login_state'?state:fn==='get_my_context'?{company:{id:COMPANY},permissions:{'users.manage':'company','users.view':'company'}}:fn==='admin_begin_login_reset'?{userId:'target'}:null,error:null}));
 m.serviceRpc.mockImplementation(async(fn:string)=>({data:fn==='svc_login_identity'?{id:'target',email:'internal@users.ikaris.invalid',active:true,pending:false}:fn==='svc_create_login_member'?MEMBER:null,error:null}));
 m.signIn.mockResolvedValue({data:{user:{id:'target'},session:{access_token:'access',refresh_token:'refresh'}},error:null});m.createUser.mockResolvedValue({data:{user:{id:'created'}},error:null});m.updateUser.mockResolvedValue({data:{user:{id:'target'}},error:null});m.deleteUser.mockResolvedValue({data:{user:null},error:null});
});
describe('Login y cuentas administradas',()=>{
 it('inicia sesión sin JWT previo y solo devuelve tokens, sin el correo interno',async()=>{
  const res=await request(app).post('/api/v1/auth/login').send({username:' Mantenimiento ',password:credentials.password});
  expect(res.status).toBe(200);expect(res.body).toEqual({access_token:'access',refresh_token:'refresh'});expect(res.headers['cache-control']).toBe('no-store');expect(m.serviceRpc).toHaveBeenCalledWith('svc_login_identity',{p_username:'mantenimiento'});expect(m.signIn).toHaveBeenCalledWith({email:'internal@users.ikaris.invalid',password:credentials.password});
 });
 it.each(['missing','inactive','wrong-password','pending'])('usa un error genérico para %s',async(mode)=>{
  if(mode==='wrong-password')m.signIn.mockResolvedValue({data:{user:null,session:null},error:{message:'Invalid login'}});
  else m.serviceRpc.mockResolvedValue({data:mode==='missing'?null:{id:'target',email:'internal@users.ikaris.invalid',active:mode!=='inactive',pending:mode==='pending'},error:null});
  const res=await request(app).post('/api/v1/auth/login').send({username:'mantenimiento',password:'incorrecta'});expect(res.status).toBe(401);expect(res.body.error.message).toBe('Usuario o contraseña incorrectos');expect(m.signIn).toHaveBeenCalled();
 });
 it('crea con contraseña temporal, identidad del actor verificado y sin invitación',async()=>{
  const res=await auth(request(app).post('/api/v1/admin/members')).send({...credentials,p_actor:'attacker',isPlatformAdmin:true});expect(res.status).toBe(201);
  expect(m.createUser).toHaveBeenCalledWith(expect.objectContaining({password:credentials.password,email_confirm:true,email:'mantenimiento@users.ikaris.invalid'}));expect(m.serviceRpc).toHaveBeenCalledWith('svc_create_login_member',expect.objectContaining({p_actor:'actor',p_company_id:COMPANY,p_user_id:'created'}));
  expect(JSON.stringify(res.body)).not.toContain(credentials.password);
 });
 it('comprueba permisos antes de crear en Auth',async()=>{
  m.userRpc.mockImplementation(async(fn)=>fn==='admin_check_new_login'?{data:null,error:{code:'P0001',hint:'forbidden',message:'No puedes asignar ese rol'}}:{data:fn==='get_login_state'?state:{company:{id:COMPANY},permissions:{'users.manage':'company'}},error:null});
  const res=await auth(request(app).post('/api/v1/admin/members')).send(credentials);expect(res.status).toBe(403);expect(m.createUser).not.toHaveBeenCalled();
 });
 it('rechaza nombres duplicados antes de crear una cuenta',async()=>{
  m.userRpc.mockImplementation(async(fn)=>fn==='admin_check_new_login'?{data:null,error:{code:'P0001',hint:'conflict',message:'Ocupado'}}:{data:fn==='get_login_state'?state:{company:{id:COMPANY},permissions:{'users.manage':'company'}},error:null});
  expect((await auth(request(app).post('/api/v1/admin/members')).send(credentials)).status).toBe(409);expect(m.createUser).not.toHaveBeenCalled();
 });
 it('elimina la cuenta recién creada si falla la asignación transaccional',async()=>{
  m.serviceRpc.mockResolvedValue({data:null,error:{code:'P0001',hint:'conflict',message:'Ocupado'}});
  const res=await auth(request(app).post('/api/v1/admin/members')).send(credentials);expect(res.status).toBe(409);expect(m.deleteUser).toHaveBeenCalledWith('created');
 });
 it('bloquea la API operativa si falta cambiar contraseña',async()=>{
  m.userRpc.mockResolvedValue({data:{...state,mustChangePassword:true},error:null});
  const res=await auth(request(app).get('/api/v1/forms'));expect(res.status).toBe(403);expect(res.body.error.details.password).toContain('change_required');expect(m.userRpc.mock.calls.some(([fn])=>fn==='list_forms')).toBe(false);
 });
 it('permite consultar el estado mínimo mientras la contraseña es temporal',async()=>{
  m.userRpc.mockResolvedValue({data:{...state,mustChangePassword:true},error:null});
  const res=await auth(request(app).get('/api/v1/auth/account'));expect(res.status).toBe(200);expect(res.body).toEqual({username:'admin',mustChangePassword:true});
 });
 it('exige verificar la contraseña actual antes de cambiarla',async()=>{
  m.signIn.mockResolvedValue({data:{user:null},error:{message:'Invalid'}});
  const res=await auth(request(app).post('/api/v1/auth/password')).send({currentPassword:'wrong',password:'NuevaContraseña123!'});expect(res.status).toBe(422);expect(m.updateUser).not.toHaveBeenCalled();
 });
 it('comprueba que la cuenta reautenticada sea la del token',async()=>{
  const res=await auth(request(app).post('/api/v1/auth/password')).send({currentPassword:'old',password:'NuevaContraseña123!'});expect(res.status).toBe(422);expect(m.updateUser).not.toHaveBeenCalled();
 });
 it('cambia la contraseña propia y confirma la versión consultada',async()=>{
  m.signIn.mockResolvedValue({data:{user:{id:'actor'}},error:null});
  const res=await auth(request(app).post('/api/v1/auth/password')).send({currentPassword:'Temporal123456!',password:'NuevaContraseña123!'});expect(res.status).toBe(204);expect(m.updateUser).toHaveBeenCalledWith('actor',{password:'NuevaContraseña123!'});expect(m.serviceRpc).toHaveBeenCalledWith('svc_finish_own_password',{p_user_id:'actor',p_version:null,p_cipher:expect.stringMatching(/^v1:/)});
 });
 it('restablece credenciales solo después de autorizar el miembro en la empresa',async()=>{
  const res=await auth(request(app).put(`/api/v1/admin/members/${MEMBER}/credentials`)).send({username:'mantenimiento',password:credentials.password});expect(res.status).toBe(204);expect(m.userRpc).toHaveBeenCalledWith('admin_begin_login_reset',expect.objectContaining({p_company_id:COMPANY,p_member_id:MEMBER,p_username:'mantenimiento'}));expect(m.updateUser).toHaveBeenCalledWith('target',expect.objectContaining({password:credentials.password,app_metadata:expect.objectContaining({ikaris_credential_version:expect.any(String)})}));
 });
 it('no modifica Auth si el miembro es ajeno o está protegido',async()=>{
  m.userRpc.mockImplementation(async(fn)=>fn==='admin_begin_login_reset'?{data:null,error:{code:'P0001',hint:'forbidden',message:'Protegida'}}:{data:fn==='get_login_state'?state:{company:{id:COMPANY},permissions:{'users.manage':'company'}},error:null});
  const res=await auth(request(app).put(`/api/v1/admin/members/${MEMBER}/credentials`)).send({username:'mantenimiento',password:credentials.password});expect(res.status).toBe(403);expect(m.updateUser).not.toHaveBeenCalled();
 });
 it('mantiene bloqueado el acceso si Auth rechaza la contraseña de restablecimiento',async()=>{
  m.updateUser.mockResolvedValue({data:{user:null},error:{message:'Policy'}});
  const res=await auth(request(app).put(`/api/v1/admin/members/${MEMBER}/credentials`)).send({username:'mantenimiento',password:credentials.password});expect(res.status).toBe(422);expect(m.serviceRpc.mock.calls.some(([fn])=>fn==='svc_finish_login_reset')).toBe(false);
 });
 it('rechaza credenciales débiles sin tocar Auth',async()=>{
  const res=await auth(request(app).post('/api/v1/admin/members')).send({...credentials,password:'123'});expect(res.status).toBe(422);expect(m.createUser).not.toHaveBeenCalled();
 });
 it('guarda la contraseña cifrada al crear y nunca en texto plano',async()=>{
  await auth(request(app).post('/api/v1/admin/members')).send(credentials);
  const call=m.serviceRpc.mock.calls.find(([fn])=>fn==='svc_create_login_member')!;const cipher=(call[1] as {p_cipher:string}).p_cipher;
  expect(cipher).toMatch(/^v1:/);expect(cipher).not.toContain(credentials.password);expect(decryptPassword(cipher)).toBe(credentials.password);
  expect(m.createUser).toHaveBeenCalledWith(expect.objectContaining({user_metadata:{full_name:'Prueba Mantenimiento'}}));
 });
 it('guarda la contraseña cifrada al editarla',async()=>{
  await auth(request(app).put(`/api/v1/admin/members/${MEMBER}/credentials`)).send({username:'prueba.mantenimiento',password:'PrMa@1234'});
  const call=m.serviceRpc.mock.calls.find(([fn])=>fn==='svc_finish_login_reset')!;expect(decryptPassword((call[1] as {p_cipher:string}).p_cipher)).toBe('PrMa@1234');
 });
 it('Dirección ve las contraseñas de las cuentas que administra',async()=>{
  const base=m.userRpc.getMockImplementation()!;
  m.userRpc.mockImplementation(async(fn:string,args:unknown)=>fn==='admin_list_members'?{data:{items:[{id:'a',username:'ana.lopez'},{id:'b',username:'jefe'},{id:'c',username:'viejo'}],total:3,page:1,pageSize:20},error:null}:fn==='admin_member_password_ciphers'?{data:{a:encryptPassword('AnLo*0042'),c:null},error:null}:base(fn,args));
  const res=await auth(request(app).get('/api/v1/admin/members'));expect(res.status).toBe(200);expect(res.headers['cache-control']).toBe('no-store');
  expect(res.body.items).toEqual([{id:'a',username:'ana.lopez',password:'AnLo*0042'},{id:'b',username:'jefe'},{id:'c',username:'viejo',password:null}]);
 });
 it('sin users.manage no se consultan contraseñas',async()=>{
  m.userRpc.mockImplementation(async(fn:string)=>({data:fn==='get_login_state'?state:fn==='get_my_context'?{company:{id:COMPANY},permissions:{'users.view':'company'}}:fn==='admin_list_members'?{items:[{id:'a'}],total:1,page:1,pageSize:20}:null,error:null}));
  const res=await auth(request(app).get('/api/v1/admin/members'));expect(res.status).toBe(200);expect(res.body.items).toEqual([{id:'a'}]);expect(m.userRpc.mock.calls.some(([fn])=>fn==='admin_member_password_ciphers')).toBe(false);
 });
 it('sugiere el usuario nombre.apellido sin acentos',async()=>{
  const base=m.userRpc.getMockImplementation()!;
  m.userRpc.mockImplementation(async(fn:string,args:{p_base?:string})=>fn==='admin_suggest_username'?{data:args.p_base+'2',error:null}:base(fn,args));
  const res=await auth(request(app).get('/api/v1/admin/members/username-suggestion').query({names:'Saúl Antonio',surnames:'de la Peña Boju'}));
  expect(res.status).toBe(200);expect(res.body).toEqual({username:'saul.pena2'});
 });
 it('un dato cifrado alterado no se muestra',()=>{
  const c=encryptPassword('SaCa@1234');expect(decryptPassword(c.slice(0,-4)+'AAAA')).toBeNull();expect(decryptPassword(null)).toBeNull();
 });
});
describe('Regla de usuario y contraseña',()=>{
 it('usuario = primer nombre + primer apellido',()=>{
  expect(shared.buildUsername('Saúl Antonio','Calderón Boju')).toBe('saul.calderon');expect(shared.buildUsername('María José','Núñez')).toBe('maria.nunez');expect(shared.buildUsername('Juan','')).toBe('');
 });
 it('contraseña = 2+2 letras, símbolo de *+-_@ y 4 dígitos',()=>{
  const symbols=new Set<string>();
  for(let i=0;i<300;i++){const p=shared.generateCollaboratorPassword('Saúl','Calderón');expect(p).toMatch(shared.COLLABORATOR_PASSWORD_PATTERN);expect(p.slice(0,4)).toBe('SaCa');symbols.add(p[4]!);expect(shared.loginPasswordSchema.safeParse(p).success).toBe(true);}
  expect([...symbols].sort()).toEqual(['*','+','-','@','_']);
  expect(shared.generateCollaboratorPassword('Ñoño','Ávila').slice(0,4)).toBe('NoAv');
 });
 it('al editar toma nombre y apellido del usuario',()=>{
  expect(shared.namePartsFrom('saul.calderon2','X')).toEqual({names:'saul',surnames:'calderon'});expect(shared.namePartsFrom('admin','Ana López')).toEqual({names:'Ana',surnames:'López'.normalize('NFD').replace(/[̀-ͯ]/g,'')});
 });
});
