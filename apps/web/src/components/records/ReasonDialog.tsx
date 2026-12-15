import { useEffect, useState } from 'react';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Textarea } from '../ui/Textarea.tsx';

/** Diálogo con comentario (obligatorio para rechazar, devolver o eliminar). */
export function ReasonDialog({
  open, onClose, onConfirm, title, description, confirmLabel, required, tone = 'primary', loading, label = 'Comentario',
}: {
  open: boolean; onClose: () => void; onConfirm: (comment: string) => void; title: string; description?: string;
  confirmLabel: string; required?: boolean; tone?: 'primary' | 'danger'; loading?: boolean; label?: string;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (open) {
      setText('');
      setError(undefined);
    }
  }, [open]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>Cancelar</Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={loading}
            onClick={() => {
              if (required && !text.trim()) {
                setError('Escribe el motivo');
                return;
              }
              onConfirm(text.trim());
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <Field label={label} required={required} error={error} hint={required ? 'La persona que envió la solicitud verá este motivo.' : 'Opcional'}>
        {(p) => <Textarea {...p} rows={4} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />}
      </Field>
    </Dialog>
  );
}
