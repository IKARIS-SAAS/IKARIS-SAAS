import type { ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';

export function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-iris p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div
          aria-hidden
          className="absolute -top-24 -right-24 size-96 rounded-full bg-white/10 blur-3xl"
        />

        <div
          aria-hidden
          className="absolute -bottom-32 -left-16 size-[28rem] rounded-full bg-iris-cyan/30 blur-3xl"
        />

        <div className="relative flex w-full justify-center">
          <img
            src="/ikaris-logo.png"
            alt="IKARIS SAAS"
            className="block h-auto w-full max-w-[360px] object-contain"
          />
        </div>

        <div className="relative max-w-md">
          <h2 className="text-4xl leading-tight font-bold tracking-tight">
            Los procesos de tus empresas, en un solo lugar.
          </h2>

          <p className="mt-4 text-lg text-white/85">
            Solicitudes, aprobaciones, personas y presupuestos con la
            información de cada empresa protegida por separado.
          </p>
        </div>

        <p className="relative flex items-center gap-2 text-sm text-white/80">
          <ShieldCheck aria-hidden className="size-4" />
          Acceso seguro y auditado
        </p>
      </aside>

      <main className="flex items-center justify-center px-5 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center justify-center lg:hidden">
            <img
              src="/ikaris-logo-black.png"
              alt="IKARIS SAAS"
              className="block h-auto w-full max-w-[260px] object-contain"
            />
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-ink">
            {title}
          </h1>

          {description && (
            <p className="mt-1.5 text-[0.9375rem] text-ink-muted">
              {description}
            </p>
          )}

          <div className="mt-8">{children}</div>
        </div>
      </main>
    </div>
  );
}