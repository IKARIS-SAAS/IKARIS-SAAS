import type { ApiErrorBody } from '@ikaris/shared';
import { env } from './env.ts';
import { supabase } from './supabase.ts';

export type ApiErrorCode = ApiErrorBody['error']['code'] | 'network';

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details?: Record<string, string[]>;

  constructor(code: ApiErrorCode, message: string, status: number, details?: Record<string, string[]>) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** Empresa activa. La fija CompanyProvider; el backend la verifica siempre. */
let activeCompanyId: string | null = null;
export function setActiveCompanyId(id: string | null) {
  activeCompanyId = id;
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | undefined | null>;
  signal?: AbortSignal;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;

  const url = new URL(`${env.apiUrl}/api/v1${path}`);
  for (const [k, v] of Object.entries(options.query ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (activeCompanyId) headers['X-Company-Id'] = activeCompanyId;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError('network', 'No hay conexión con el servidor. Revisa tu internet e intenta de nuevo', 0);
  }

  if (res.status === 204) return undefined as T;

  const payload = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const body = payload as ApiErrorBody | null;
    const code = body?.error?.code ?? 'internal';
    if (res.status === 401) onUnauthorized?.();
    throw new ApiError(code, body?.error?.message ?? 'Ocurrió un error inesperado', res.status, body?.error?.details);
  }
  return payload as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return 'Ocurrió un error inesperado. Intenta de nuevo';
}

/**
 * Descarga un archivo generado por la API (Excel/PDF) con la sesión y la
 * empresa activa, y lo guarda en el equipo del usuario.
 */
export type DownloadResult = { kind: 'downloaded' } | { kind: 'queued'; jobId: string; total: number };

/**
 * Si la API responde 202 (exportación grande), no hay archivo todavía:
 * devuelve el trabajo en cola y el aviso llega por notificación.
 */
export async function apiDownload(path: string, options: { method?: 'GET' | 'POST'; body?: unknown; fallbackName: string }): Promise<DownloadResult> {
  const { data } = await supabase.auth.getSession();
  const headers: Record<string, string> = {};
  if (data.session?.access_token) headers.Authorization = `Bearer ${data.session.access_token}`;
  if (activeCompanyId) headers['X-Company-Id'] = activeCompanyId;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(`${env.apiUrl}/api/v1${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError('network', 'No hay conexión con el servidor. Revisa tu internet e intenta de nuevo', 0);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(body?.error?.code ?? 'internal', body?.error?.message ?? 'No se pudo generar el archivo', res.status, body?.error?.details);
  }
  if (res.status === 202) {
    const queued = (await res.json()) as { jobId: string; total: number };
    return { kind: 'queued', jobId: queued.jobId, total: queued.total };
  }
  const blob = await res.blob();
  const match = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = match?.[1] ?? options.fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { kind: 'downloaded' };
}
