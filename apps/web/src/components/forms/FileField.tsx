import { useEffect, useRef, useState } from 'react';
import { FileText, Loader2, Paperclip, RotateCcw, X } from 'lucide-react';
import { ALLOWED_MIME_TYPES, MAX_FILE_BYTES, type FormField } from '@ikaris/shared';
import { api, ApiError, errorMessage } from '../../lib/api.ts';
import { supabase } from '../../lib/supabase.ts';
import { Button } from '../ui/Button.tsx';
import { useToast } from '../ui/Toast.tsx';
import { AttachmentGallery } from './AttachmentGallery.tsx';

export interface FileInfo { id: string; fileName: string; sizeBytes: number; mimeType: string; }
interface Props {
  field: FormField;
  value: unknown;
  onChange: (ids: string[]) => void;
  files: Record<string, FileInfo>;
  onFileAdded: (f: FileInfo) => void;
  ensureRecordId: () => Promise<string>;
  onUploadStateChange?: (active: boolean) => void;
  id: string;
  describedBy?: string;
  disabled?: boolean;
}
interface Pending { token: string; file: File; url?: string; error?: string; }

/** Adjuntos privados: miniaturas locales inmediatas y registro confirmado en la API. */
export function FileField({ field, value, onChange, files, onFileAdded, ensureRecordId, onUploadStateChange, id, describedBy, disabled }: Props) {
  const ids = Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];
  const latestIds = useRef(ids); latestIds.current = ids;
  const input = useRef<HTMLInputElement>(null);
  const locked = useRef(false);
  const objectUrls = useRef(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [localPreviews, setLocalPreviews] = useState<Record<string, string>>({});
  const toast = useToast();
  const max = field.maxFiles ?? 10;
  const accept = field.accept === 'image' ? 'image/png,image/jpeg,image/webp,image/gif' : ALLOWED_MIME_TYPES.join(',');
  useEffect(() => () => { objectUrls.current.forEach((url) => URL.revokeObjectURL(url)); objectUrls.current.clear(); }, []);
  const forgetPending = (item: Pending) => {
    setPending((current) => current.filter((p) => p.token !== item.token));
    if (item.url) { URL.revokeObjectURL(item.url); objectUrls.current.delete(item.url); }
  };

  async function upload(list: Iterable<File>) {
    if (locked.current || disabled) return;
    const incoming = [...list];
    const available = Math.max(0, max - latestIds.current.length);
    if (incoming.length > available) toast.info(`Puedes adjuntar ${available} archivo(s) más. Se procesarán los primeros.`);
    const valid: File[] = [];
    for (const file of incoming.slice(0, available)) {
      if (!file.size || file.size > MAX_FILE_BYTES) { toast.error(`«${file.name}»: el archivo debe pesar entre 1 byte y 25 MB`); continue; }
      if (!(ALLOWED_MIME_TYPES as readonly string[]).includes(file.type) || (field.accept === 'image' && !file.type.startsWith('image/'))) { toast.error(`«${file.name}»: tipo de archivo no permitido`); continue; }
      valid.push(file);
    }
    if (!valid.length) return;
    const items = valid.map((file) => {
      const url = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
      if (url) objectUrls.current.add(url);
      return { token: crypto.randomUUID(), file, url };
    });
    locked.current = true; setBusy(true); setPending((current) => [...current, ...items]); onUploadStateChange?.(true);
    try {
      // El padre comparte una sola creación de borrador entre todos los campos.
      const recordId = await ensureRecordId();
      for (const item of items) {
        try {
          const file = item.file;
          const meta = { fieldKey: field.key, fileName: file.name, mimeType: file.type, size: file.size };
          const signed = await api<{ path: string; token: string }>(`/records/${recordId}/files/upload-url`, { method: 'POST', body: meta });
          const { error } = await supabase.storage.from('record-files').uploadToSignedUrl(signed.path, signed.token, file, { contentType: file.type });
          if (error) throw new Error(`No se pudo subir «${file.name}». Intenta de nuevo`);
          const { id: fileId } = await api<{ id: string }>(`/records/${recordId}/files`, { method: 'POST', body: { ...meta, path: signed.path } });
          onFileAdded({ id: fileId, fileName: file.name, sizeBytes: file.size, mimeType: file.type });
          if (item.url) setLocalPreviews((current) => ({ ...current, [fileId]: item.url! }));
          const next = [...latestIds.current, fileId]; latestIds.current = next; onChange(next);
          setPending((current) => current.filter((p) => p.token !== item.token));
        } catch (err) {
          const message = err instanceof Error ? err.message : errorMessage(err);
          setPending((current) => current.map((p) => p.token === item.token ? { ...p, error: message } : p));
          toast.error(message);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : errorMessage(err);
      setPending((current) => current.map((p) => items.some((item) => item.token === p.token) ? { ...p, error: message } : p));
      toast.error(message);
    } finally {
      locked.current = false; setBusy(false); onUploadStateChange?.(false);
      if (input.current) input.current.value = '';
    }
  }

  async function remove(fileId: string) {
    if (locked.current || disabled) return;
    locked.current = true; onUploadStateChange?.(true);
    try {
      try { await api(`/files/${fileId}`, { method: 'DELETE' }); }
      catch (error) { if (!(error instanceof ApiError && error.status === 404)) throw error; }
      const next = latestIds.current.filter((x) => x !== fileId); latestIds.current = next; onChange(next);
      const local = localPreviews[fileId];
      if (local) {
        URL.revokeObjectURL(local); objectUrls.current.delete(local);
        setLocalPreviews((current) => { const copy = { ...current }; delete copy[fileId]; return copy; });
      }
    } finally { locked.current = false; onUploadStateChange?.(false); }
  }

  return <div id={id} aria-describedby={describedBy} aria-busy={busy} className="space-y-3">
    {ids.length > 0 && <AttachmentGallery files={ids.map((fid) => files[fid] ?? { id: fid, fileName: 'Archivo', mimeType: 'application/octet-stream', sizeBytes: 0 })} localPreviews={localPreviews} onRemove={disabled ? undefined : remove} disabled={disabled || busy} />}
    {pending.length > 0 && <ul className="flex gap-3 overflow-x-auto py-1" aria-label="Archivos en proceso">
      {pending.map((item) => <li key={item.token} className={`relative w-36 shrink-0 overflow-hidden rounded-2xl border bg-surface ${item.error ? 'border-danger-600' : 'border-brand-200'}`}>
        <span className="flex h-24 items-center justify-center bg-surface-muted">{item.url ? <img src={item.url} alt="" className="h-full w-full object-cover" /> : <FileText aria-hidden className="size-8 text-brand-400" />}</span>
        <div className="space-y-1 p-2"><p className="truncate text-xs font-medium" title={item.file.name}>{item.file.name}</p><p role="status" className={`flex items-center gap-1 text-[11px] ${item.error ? 'text-danger-700' : 'text-ink-muted'}`}>{item.error ? 'No se pudo subir' : <><Loader2 aria-hidden className="size-3 animate-spin" />Subiendo…</>}</p>
          {item.error && <Button variant="ghost" size="sm" className="h-7 px-0 text-xs" disabled={busy || disabled} onClick={() => { forgetPending(item); void upload([item.file]); }} icon={<RotateCcw aria-hidden className="size-3" />}>Reintentar</Button>}
        </div>
        {item.error && <button type="button" aria-label={`Descartar ${item.file.name}`} disabled={busy} onClick={() => forgetPending(item)} className="absolute top-1 right-1 rounded-full bg-surface p-1 shadow-sm"><X aria-hidden className="size-3" /></button>}
      </li>)}
    </ul>}
    {!disabled && ids.length < max && <div onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); void upload(event.dataTransfer.files); }} className={`rounded-2xl border border-dashed p-3 transition-colors ${dragging ? 'border-brand-500 bg-brand-50' : 'border-line-strong bg-surface-muted/30'}`}>
      <input ref={input} type="file" aria-label={`Adjuntar a ${field.label}`} className="sr-only" tabIndex={-1} accept={accept} multiple={max - ids.length > 1} disabled={busy} onChange={(event) => { if (event.target.files) void upload(event.target.files); }} />
      <Button variant="secondary" onClick={() => input.current?.click()} disabled={busy} icon={busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Paperclip aria-hidden className="size-4" />}>{busy ? 'Subiendo archivos…' : field.accept === 'image' ? 'Adjuntar imágenes' : 'Adjuntar archivos'}</Button>
      <span className="ml-2 hidden text-xs text-ink-muted sm:inline">o arrástralos aquí</span>
      <p className="mt-2 text-xs text-ink-muted">Máximo {max} archivo(s) de hasta 25 MB. {field.accept === 'image' ? 'Solo imágenes.' : 'PDF, imágenes, Office, CSV, TXT, XML o ZIP.'}</p>
    </div>}
  </div>;
}