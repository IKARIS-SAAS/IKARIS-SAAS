import { Building2 } from 'lucide-react';
import { Select } from '../ui/Field.tsx';
import { useCompany } from '../../company/CompanyProvider.tsx';

/** Selector de empresa. Solo lista empresas con asignación explícita. */
export function CompanySwitcher() {
  const { companies, activeCompany, switchCompany } = useCompany();
  if (!activeCompany) return null;

  if (companies.length === 1) {
    return (
      <div className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2.5 text-sm font-medium">
        <Building2 aria-hidden className="size-4 text-ink-muted" />
        <span className="truncate">{activeCompany.name}</span>
      </div>
    );
  }

  return (
    <div className="relative">
      <label htmlFor="company-switcher" className="sr-only">Empresa activa</label>
      <Building2 aria-hidden className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-ink-muted" />
      <Select
        id="company-switcher"
        value={activeCompany.id}
        onChange={(e) => switchCompany(e.target.value)}
        className="pl-9 text-sm font-medium"
      >
        {companies.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </Select>
    </div>
  );
}