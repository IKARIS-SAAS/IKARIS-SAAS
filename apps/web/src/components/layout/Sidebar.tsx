import { NavLink } from 'react-router';
import { can } from '@ikaris/shared';
import { cn } from '../../lib/cn.ts';
import { useCompany } from '../../company/CompanyProvider.tsx';
import { CompanySwitcher } from './CompanySwitcher.tsx';
import { Logo } from './Logo.tsx';
import { NAVIGATION } from './navigation.ts';

export function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { context, me } = useCompany();
  const permissions = context?.permissions;
  const isPlatformAdmin = Boolean(me?.user.isPlatformAdmin);

  return (
    <div className="flex h-full flex-col gap-6 px-4 py-5">
      <div className="px-2">
        <Logo />
      </div>
      <CompanySwitcher />
      <nav aria-label="Navegación principal" className="flex-1 space-y-6 overflow-y-auto">
        {NAVIGATION.map((section, i) => {
          const items = section.items.filter((it) => (it.platformOnly ? isPlatformAdmin : it.always || it.anyOf.some((p) => can(permissions, p))));
          if (items.length === 0) return null;
          return (
            <div key={section.title ?? i}>
              {section.title && <p className="mb-2 px-3 text-xs font-semibold tracking-wider text-ink-muted uppercase">{section.title}</p>}
              <ul className="space-y-1">
                {items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.9375rem] font-medium transition-colors',
                          isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-soft hover:bg-surface-muted hover:text-ink',
                        )
                      }
                    >
                      <item.icon aria-hidden className="size-5" />
                      {item.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>
    </div>
  );
}
