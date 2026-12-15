/** Los archivos de marca viven en apps/web/public. */
export function Logo({ compact = false }: { compact?: boolean }) {
  const base = import.meta.env.BASE_URL;

  return compact ? (
    <img
      src={`${base}ikaris-favicon.png`}
      alt="IKARIS-SAAS"
      width={40}
      height={40}
      className="size-10 shrink-0 rounded-xl object-contain"
    />
  ) : (
    <span className="flex w-full items-center justify-center px-3 py-3">
      <img
        src={`${base}ikaris-logo-black.png`}
        alt="IKARIS-SAAS"
        width={220}
        height={72}
        className="h-14 w-full max-w-56 object-contain"
      />
    </span>
  );
}