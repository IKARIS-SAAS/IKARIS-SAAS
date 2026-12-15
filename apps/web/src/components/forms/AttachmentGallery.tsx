import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight, Download, FileText, Loader2, RotateCcw, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { formatBytes } from '../../lib/records.ts';
import { Button } from '../ui/Button.tsx';
import { useToast } from '../ui/Toast.tsx';
import type { FileInfo } from './FileField.tsx';

/** El permiso se comprueba siempre en la API; las URLs privadas no se persisten. */
function useFileUrl(fileId: string, enabled: boolean) {
  return useQuery({
    queryKey: useCompanyKey('file-preview', fileId),
    queryFn: ({ signal }) => api<{ url: string }>(`/files/${fileId}/url`, { query: { mode: 'preview' }, signal }),
    enabled: enabled && Boolean(fileId), staleTime: 240_000, gcTime: 300_000,
    refetchInterval: enabled ? 240_000 : false, retry: false,
  });
}
async function openDownload(fileId: string) {
  const { url } = await api<{ url: string }>(`/files/${fileId}/url`);
  const link = document.createElement('a');
  link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer';
  document.body.appendChild(link); link.click(); link.remove();
}

interface GalleryProps {
  files: FileInfo[];
  onRemove?: (id: string) => Promise<void>;
  disabled?: boolean;
  localPreviews?: Record<string, string>;
}

/** Tarjetas compactas como adjuntos de chat; un único visor para toda la galería. */
export function AttachmentGallery({ files, onRemove, disabled, localPreviews = {} }: GalleryProps) {
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const toast = useToast();
  const index = files.findIndex((f) => f.id === previewId);
  const selected = files[index];
  return <>
    <ul className="flex gap-3 overflow-x-auto py-2" aria-label="Archivos adjuntos">
      {files.map((file) => <li key={file.id} className="group relative w-36 shrink-0 rounded-2xl border border-line bg-surface shadow-sm transition-colors hover:border-brand-300">
        <button type="button" onClick={() => setPreviewId(file.id)} aria-label={`Ver ${file.fileName}`} className="block w-full overflow-hidden rounded-2xl text-left focus-visible:ring-4 focus-visible:ring-brand-100">
          <AttachmentThumbnail file={file} localUrl={localPreviews[file.id]} />
          <span className="block border-t border-line p-2.5">
            <span className="block truncate text-xs font-medium text-ink" title={file.fileName}>{file.fileName}</span>
            <span className="mt-1 block text-[11px] text-ink-muted">{formatBytes(file.sizeBytes)}</span>
          </span>
        </button>
        {onRemove && <Button variant="secondary" size="icon" className="absolute top-1 right-1 size-7 rounded-full bg-surface/95 shadow-sm" disabled={disabled || Boolean(removing)} aria-label={`Quitar ${file.fileName}`} onClick={async () => {
          setRemoving(file.id);
          try { await onRemove(file.id); } catch (err) { toast.error(errorMessage(err)); } finally { setRemoving(null); }
        }}>{removing === file.id ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <Trash2 aria-hidden className="size-3.5 text-danger-600" />}</Button>}
      </li>)}
    </ul>
    {selected && <FilePreview key={selected.id} file={selected} index={index} count={files.length} onClose={() => setPreviewId(null)}
      onPrevious={index > 0 ? () => setPreviewId(files[index - 1]!.id) : undefined}
      onNext={index < files.length - 1 ? () => setPreviewId(files[index + 1]!.id) : undefined} />}
  </>;
}

function AttachmentThumbnail({ file, localUrl }: { file: FileInfo; localUrl?: string }) {
  const image = /^(image\/png|image\/jpeg|image\/webp|image\/gif)$/.test(file.mimeType);
  const url = useFileUrl(file.id, image && !localUrl);
  const [failed, setFailed] = useState(false);
  return <span className="flex h-28 items-center justify-center overflow-hidden rounded-t-2xl bg-surface-muted">
    {image && (localUrl || url.data?.url) && !failed ? <img src={localUrl || url.data?.url} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setFailed(true)} />
      : image && url.isLoading ? <Loader2 aria-hidden className="size-5 animate-spin text-brand-400" />
      : <span className="flex flex-col items-center gap-2 text-brand-500"><FileText aria-hidden className="size-9" /><span className="text-[10px] font-semibold uppercase">{file.fileName.split('.').pop()?.slice(0, 8) || 'Archivo'}</span></span>}
  </span>;
}

function FilePreview({ file, index, count, onClose, onPrevious, onNext }: {
  file: FileInfo; index: number; count: number; onClose: () => void; onPrevious?: () => void; onNext?: () => void;
}) {
  const source = useFileUrl(file.id, true);
  const [zoom, setZoom] = useState(1);
  const [imageFailed, setImageFailed] = useState(false);
  const toast = useToast();
  const image = /^(image\/png|image\/jpeg|image\/webp|image\/gif)$/.test(file.mimeType);
  const pdf = file.mimeType === 'application/pdf';
  const text = ['text/plain', 'text/csv', 'text/xml', 'application/xml'].includes(file.mimeType);
  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[140] bg-ink/65 backdrop-blur-sm" />
      <Dialog.Content aria-describedby={undefined} onCloseAutoFocus={(event) => {
        // No hay Trigger de Radix: restaura el foco en la tarjeta que abrió el visor.
        event.preventDefault();
        const buttons = document.querySelectorAll<HTMLButtonElement>('button[aria-label]');
        [...buttons].find((button) => button.getAttribute('aria-label') === `Ver ${file.fileName}`)?.focus();
      }} className="fixed inset-2 z-[150] flex min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-canvas text-ink shadow-pop outline-none sm:inset-6">
        <header className="flex shrink-0 items-center gap-3 border-b border-line bg-surface p-3 sm:px-5">
          <span className="hidden rounded-xl bg-brand-50 p-2 text-brand-600 sm:block"><FileText aria-hidden className="size-5" /></span>
          <div className="min-w-0 flex-1"><Dialog.Title className="truncate text-sm font-semibold" title={file.fileName}>{file.fileName}</Dialog.Title><p className="mt-0.5 text-xs text-ink-muted">{formatBytes(file.sizeBytes)} · Vista previa privada</p></div>
          <Button variant="secondary" size="icon" aria-label={`Descargar ${file.fileName}`} onClick={() => openDownload(file.id).catch((error) => toast.error(errorMessage(error)))}><Download aria-hidden className="size-4" /></Button>
          <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Cerrar vista previa"><X aria-hidden className="size-5" /></Button></Dialog.Close>
        </header>
        <div className={`relative flex min-h-0 flex-1 overflow-auto p-3 sm:p-6 ${image && zoom > 1 ? 'items-start justify-start' : 'items-center justify-center'}`}>
          {source.isLoading ? <p role="status" className="flex items-center gap-2 text-sm text-ink-muted"><Loader2 aria-hidden className="size-5 animate-spin" />Cargando vista previa…</p>
            : source.error || imageFailed ? <div className="space-y-3 text-center"><p role="alert" className="text-sm text-danger-700">No se pudo cargar la vista previa.</p><Button variant="secondary" onClick={() => { setImageFailed(false); void source.refetch(); }}>Reintentar</Button></div>
            : source.data && image ? <img src={source.data.url} alt={file.fileName} onError={() => setImageFailed(true)} className="max-h-full max-w-full rounded-lg object-contain shadow-card" style={{ width: zoom > 1 ? `${zoom * 100}%` : undefined, maxWidth: zoom > 1 ? 'none' : undefined, maxHeight: zoom > 1 ? 'none' : undefined, flexShrink: 0 }} />
            : source.data && pdf ? <iframe key={source.data.url} src={source.data.url} title={`Vista previa de ${file.fileName}`} className="h-full min-h-64 w-full rounded-xl border border-line bg-white" />
            : source.data && text ? <TextPreview url={source.data.url} />
            : <div className="max-w-sm space-y-3 text-center"><FileText aria-hidden className="mx-auto size-14 text-brand-400" /><p className="font-medium">Este formato no tiene vista previa integrada</p><p className="text-sm text-ink-muted">Puedes descargarlo y abrirlo con su aplicación.</p><Button variant="secondary" onClick={() => openDownload(file.id).catch((error) => toast.error(errorMessage(error)))}>Descargar archivo</Button></div>}
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-3 py-2 sm:px-5">
          <div className="flex items-center gap-2"><Button size="icon" variant="ghost" disabled={!onPrevious} aria-label="Archivo anterior" onClick={onPrevious}><ChevronLeft aria-hidden className="size-4" /></Button><span className="text-xs text-ink-muted">{index + 1} de {count}</span><Button size="icon" variant="ghost" disabled={!onNext} aria-label="Archivo siguiente" onClick={onNext}><ChevronRight aria-hidden className="size-4" /></Button></div>
          {image && <div className="flex items-center gap-1"><Button size="icon" variant="ghost" aria-label="Alejar" disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(1, z - 0.25))}><ZoomOut aria-hidden className="size-4" /></Button><span className="w-12 text-center text-xs text-ink-muted">{Math.round(zoom * 100)} %</span><Button size="icon" variant="ghost" aria-label="Acercar" disabled={zoom >= 3} onClick={() => setZoom((z) => Math.min(3, z + 0.25))}><ZoomIn aria-hidden className="size-4" /></Button><Button size="icon" variant="ghost" aria-label="Restablecer zoom" onClick={() => setZoom(1)}><RotateCcw aria-hidden className="size-4" /></Button></div>}
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function TextPreview({ url }: { url: string }) {
  const [content, setContent] = useState<string>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setContent(undefined); setError(false);
    void fetch(url, { signal: controller.signal, headers: { Range: 'bytes=0-262143' } })
      .then((response) => { if (!response.ok) throw new Error('No disponible'); return response.text(); })
      .then((body) => { if (!controller.signal.aborted) setContent(body.slice(0, 262144)); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [url]);
  if (error) return <p role="alert" className="text-sm text-danger-700">No se pudo leer el archivo. Puedes descargarlo.</p>;
  if (content === undefined) return <p role="status">Leyendo archivo…</p>;
  return <div className="h-full w-full overflow-auto rounded-xl border border-line bg-surface p-4"><p className="mb-3 text-xs text-ink-muted">Vista de texto · primeros 256 KB como máximo</p><pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-ink-soft">{content}</pre></div>;
}