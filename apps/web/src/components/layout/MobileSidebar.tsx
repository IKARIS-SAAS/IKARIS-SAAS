import * as Dialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import { Button } from '../ui/Button.tsx';
import { SidebarContent } from './Sidebar.tsx';

/** Permanece montado durante la salida; Radix gestiona foco, Esc y bloqueo del scroll. */
export function MobileSidebar({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const reduceMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {open && (
        <Dialog.Portal forceMount key="mobile-sidebar">
          <Dialog.Overlay forceMount asChild>
            <motion.div
              className="fixed inset-0 z-40 bg-ink/40 lg:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.2 }}
            />
          </Dialog.Overlay>
          <Dialog.Content forceMount asChild aria-describedby={undefined}>
            <motion.aside
              className="fixed inset-y-0 left-0 z-50 w-[85%] max-w-xs border-r border-line bg-surface shadow-pop outline-none lg:hidden"
              initial={{ x: reduceMotion ? 0 : '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: reduceMotion ? 0 : '-100%' }}
              transition={{ duration: reduceMotion ? 0 : 0.26, ease: [0.22, 1, 0.36, 1] }}
            >
              <Dialog.Title className="sr-only">Menú principal</Dialog.Title>
              <div className="absolute top-4 right-3 z-10">
                <Dialog.Close asChild>
                  <Button variant="ghost" size="icon" aria-label="Cerrar menú">
                    <X aria-hidden className="size-5" />
                  </Button>
                </Dialog.Close>
              </div>
              <SidebarContent onNavigate={onNavigate} />
            </motion.aside>
          </Dialog.Content>
        </Dialog.Portal>
      )}
    </AnimatePresence>
  );
}