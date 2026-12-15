/**
 * Reglas de acceso definidas por Dirección:
 *  - Usuario: primer nombre + primer apellido  →  "saul.calderon"
 *  - Contraseña: 2 letras del nombre + 2 del apellido + un símbolo de *+-_@ + 4 dígitos  →  "SaCa@4821"
 * Se usan igual en el navegador y en la API (sin acentos ni ñ para que se puedan teclear en cualquier equipo).
 */
export const PASSWORD_SYMBOLS = ['*', '+', '-', '_', '@'] as const;

/** Partículas que no cuentan como apellido: "de la Cruz" → "cruz". */
const SURNAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'da', 'das', 'do', 'dos', 'van', 'von', 'di']);

/** Quita acentos, diéresis y ñ; deja solo letras y números. */
export function plainWord(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]/g, '');
}

function words(value: string): string[] {
  return value.trim().split(/\s+/).map(plainWord).filter(Boolean);
}

/** Primer nombre: la primera palabra de "Nombre(s)". */
export function firstGivenName(names: string): string {
  return words(names)[0] ?? '';
}

/** Primer apellido: la primera palabra de "Apellidos" que no sea partícula. */
export function firstSurname(surnames: string): string {
  const list = words(surnames);
  return list.find((w) => !SURNAME_PARTICLES.has(w.toLowerCase())) ?? list[0] ?? '';
}

/** "Saúl Antonio" + "Calderón Boju" → "saul.calderon". La API agrega un número si ya existe. */
export function buildUsername(names: string, surnames: string): string {
  const given = firstGivenName(names).toLowerCase();
  const surname = firstSurname(surnames).toLowerCase();
  if (!given || !surname) return '';
  return `${given}.${surname}`.slice(0, 29);
}

/** Nombre y apellido a partir de un usuario "nombre.apellido" o, si no, del nombre completo. */
export function namePartsFrom(username: string | undefined, fullName: string | undefined): { names: string; surnames: string } {
  const pieces = (username ?? '').split('.').map((p) => p.replace(/[0-9]+$/, '')).filter(Boolean);
  if (pieces.length >= 2) return { names: pieces[0]!, surnames: pieces[1]! };
  const list = words(fullName ?? '');
  return { names: list[0] ?? '', surnames: list[1] ?? list[0] ?? '' };
}

const secureRandom = (globalThis as unknown as { crypto: { getRandomValues(array: Uint32Array): Uint32Array } }).crypto;

function randomInt(max: number): number {
  // Muestreo sin sesgo con el generador criptográfico (navegador y Node 22).
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buffer = new Uint32Array(1);
  for (;;) {
    secureRandom.getRandomValues(buffer);
    if (buffer[0]! < limit) return buffer[0]! % max;
  }
}

function twoLetters(word: string): string {
  const clean = plainWord(word).replace(/[0-9]/g, '');
  const pair = (clean + 'xx').slice(0, 2).toLowerCase();
  return pair.charAt(0).toUpperCase() + pair.charAt(1);
}

/** "Saúl" + "Calderón" → "SaCa" + símbolo + 4 dígitos, p. ej. "SaCa@4821". */
export function generateCollaboratorPassword(names: string, surnames: string): string {
  const symbol = PASSWORD_SYMBOLS[randomInt(PASSWORD_SYMBOLS.length)]!;
  const digits = Array.from({ length: 4 }, () => String(randomInt(10))).join('');
  return `${twoLetters(firstGivenName(names))}${twoLetters(firstSurname(surnames))}${symbol}${digits}`;
}

/** Comprueba que una contraseña siga la regla (útil en pruebas y en la pantalla). */
export const COLLABORATOR_PASSWORD_PATTERN = /^[A-Z][a-z][A-Z][a-z][*+\-_@][0-9]{4}$/;
