/**
 * Arranque inicial de IKARIS-SAAS (se ejecuta UNA vez por entorno).
 *  - Crea (o reutiliza) el usuario superadministrador.
 *  - Crea las dos empresas con sus roles iniciales.
 *  - El superadministrador ve y administra ambas empresas sin necesitar membresía.
 *  - Imprime un enlace para que defina su contraseña.
 *
 * Uso:
 *   npm run bootstrap -- --email tu@correo.com --nombre "Tu Nombre" \
 *     --empresa1 "Empresa Uno" --slug1 empresa-uno --prefijo1 EUNO \
 *     --empresa2 "Empresa Dos" --slug2 empresa-dos --prefijo2 EDOS
 */
import { parseArgs } from 'node:util';
import { env } from '../config/env.ts';
import { adminClient } from '../lib/supabase.ts';

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    nombre: { type: 'string', default: 'Superadministrador' },
    empresa1: { type: 'string', default: 'Empresa Uno' },
    slug1: { type: 'string', default: 'empresa-uno' },
    prefijo1: { type: 'string', default: 'EUNO' },
    empresa2: { type: 'string', default: 'Empresa Dos' },
    slug2: { type: 'string', default: 'empresa-dos' },
    prefijo2: { type: 'string', default: 'EDOS' },
  },
});

function fail(message: string, detail?: unknown): never {
  console.error(`\n✖ ${message}`);
  if (detail) console.error(detail);
  process.exit(1);
}

async function main() {
  const email = values.email?.trim().toLowerCase();
  if (!email) fail('Indica --email del superadministrador');

  // 1. Usuario
  const { data: existing } = await adminClient.from('profiles').select('id').eq('email', email).maybeSingle();
  let userId = existing?.id as string | undefined;
  if (!userId) {
    const { data, error } = await adminClient.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: values.nombre },
    });
    if (error || !data.user) fail('No se pudo crear el usuario', error);
    userId = data.user.id;
    console.log(`✔ Usuario creado: ${email}`);
  } else {
    console.log(`• El usuario ya existía: ${email}`);
  }

  const { error: adminError } = await adminClient
    .from('profiles')
    .update({ is_platform_admin: true, full_name: values.nombre })
    .eq('id', userId);
  if (adminError) fail('No se pudo marcar como superadministrador', adminError);
  console.log('✔ Marcado como superadministrador de la plataforma');

  // 2. Empresas
  const companies = [
    { name: values.empresa1!, slug: values.slug1!, prefix: values.prefijo1! },
    { name: values.empresa2!, slug: values.slug2!, prefix: values.prefijo2! },
  ];
  for (const c of companies) {
    const { data: found } = await adminClient.from('companies').select('id').eq('slug', c.slug).maybeSingle();
    let companyId = found?.id as string | undefined;
    if (!companyId) {
      const { data, error } = await adminClient.rpc('platform_create_company', {
        p_name: c.name,
        p_slug: c.slug,
        p_folio_prefix: c.prefix,
        p_legal_name: null,
      });
      if (error) fail(`No se pudo crear la empresa ${c.name}`, error);
      companyId = data as string;
      console.log(`✔ Empresa creada: ${c.name} (${c.prefix})`);
    } else {
      console.log(`• La empresa ya existía: ${c.name}`);
    }
  }

  // 3. Enlace para definir contraseña (no se envía correo)
  const { data: link, error: linkError } = await adminClient.auth.admin.generateLink({
    type: 'recovery',
    email,
    options: { redirectTo: `${env.APP_URL}/restablecer-contrasena` },
  });
  if (linkError) fail('No se pudo generar el enlace de contraseña', linkError);
  console.log('\nAbre este enlace (es personal y caduca) para definir tu contraseña:\n');
  console.log(link.properties.action_link);
  console.log('');
}

main().catch((err) => fail('Error inesperado', err));
