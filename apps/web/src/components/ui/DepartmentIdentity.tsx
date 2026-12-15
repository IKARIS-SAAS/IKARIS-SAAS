import type { CSSProperties } from 'react';
import { Building, Users, Crown, Wallet, Calculator, ShoppingCart, Truck, Package, Wrench, Monitor, Megaphone, Shield, Briefcase, ClipboardList, Heart, Factory } from 'lucide-react';
import { DEPARTMENT_ICONS, type DepartmentIconKey } from '@ikaris/shared';

const ICONS = { building: Building, users: Users, crown: Crown, wallet: Wallet, calculator: Calculator, 'shopping-cart': ShoppingCart, truck: Truck, package: Package, wrench: Wrench, monitor: Monitor, megaphone: Megaphone, shield: Shield, briefcase: Briefcase, clipboard: ClipboardList, heart: Heart, factory: Factory };
const LABELS: Record<DepartmentIconKey, string> = { building: 'Edificio', users: 'Personas', crown: 'Dirección', wallet: 'Finanzas', calculator: 'Contabilidad', 'shopping-cart': 'Compras', truck: 'Logística', package: 'Almacén', wrench: 'Mantenimiento', monitor: 'Tecnología', megaphone: 'Comunicación', shield: 'Seguridad', briefcase: 'Administración', clipboard: 'Operaciones', heart: 'Bienestar', factory: 'Producción' };
export const DEPARTMENT_COLORS = ['#6366F1', '#7C3AED', '#2563EB', '#0891B2', '#0D9488', '#16A34A', '#D97706', '#DC2626', '#DB2777', '#475569'];
export function departmentColor(raw?: string) { return raw && /^#[0-9a-f]{6}$/i.test(raw) ? raw : '#6366F1'; }
/** Identidad IKARIS: se usa cuando el formulario no tiene departamento principal (nunca se infiere uno). */
export const IKARIS_IDENTITY = { icon: 'clipboard' as DepartmentIconKey, color: '#6366F1', name: 'IKARIS' };
/** Icono y color de un formulario: los de su departamento principal o la identidad IKARIS. */
export function formIdentity(department?: { icon?: string | null; color?: string | null; name?: string | null } | null) {
  if (!department) return IKARIS_IDENTITY;
  return {
    icon: (department.icon && department.icon in ICONS ? department.icon : IKARIS_IDENTITY.icon) as DepartmentIconKey,
    color: departmentColor(department.color ?? undefined),
    name: department.name ?? IKARIS_IDENTITY.name,
  };
}
export function departmentCardStyle(color?: string): CSSProperties | undefined {
  if (!color) return undefined;
  const c = departmentColor(color);
  return { backgroundImage: `linear-gradient(135deg, ${c}12 0%, ${c}05 50%, transparent 100%)`, borderColor: `${c}40`, boxShadow: `0 5px 18px ${c}12` };
}
export function DepartmentMark({ icon, color, className = 'size-11' }: { icon?: string; color?: string; className?: string }) {
  const Icon = ICONS[icon as DepartmentIconKey] ?? Building;
  const c = departmentColor(color);
  return <span aria-hidden className={`inline-flex shrink-0 items-center justify-center rounded-xl ${className}`} style={{ color: c, backgroundColor: `${c}18` }}><Icon className="size-5" /></span>;
}
export function DepartmentAppearancePicker({ icon, color, onIcon, onColor }: { icon: DepartmentIconKey; color: string; onIcon: (icon: DepartmentIconKey) => void; onColor: (color: string) => void }) {
  return <div className="space-y-4 rounded-xl border border-line bg-surface-muted/50 p-4">
    <div className="flex items-center gap-3"><DepartmentMark icon={icon} color={color} /><div><p className="text-sm font-medium">Identidad del departamento</p><p className="text-xs text-ink-muted">También se mostrará en sus formularios.</p></div></div>
    <fieldset><legend className="mb-2 text-sm font-medium">Icono</legend><div className="grid grid-cols-4 gap-2 sm:grid-cols-8">{DEPARTMENT_ICONS.map((key) => <button key={key} type="button" title={LABELS[key]} aria-label={LABELS[key]} aria-pressed={icon === key} onClick={() => onIcon(key)} className={`flex justify-center rounded-xl border p-1 outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${icon === key ? 'border-brand-500 bg-brand-50' : 'border-transparent hover:border-line-strong'}`}><DepartmentMark icon={key} color={color} className="size-9" /></button>)}</div></fieldset>
    <fieldset><legend className="mb-2 text-sm font-medium">Color</legend><div className="flex flex-wrap gap-2">{DEPARTMENT_COLORS.map((c) => <button key={c} type="button" aria-label={`Color ${c}`} aria-pressed={color.toUpperCase() === c} onClick={() => onColor(c)} className="size-8 rounded-full border-2 border-white outline-none focus-visible:ring-2 focus-visible:ring-brand-500" style={{ backgroundColor: c, boxShadow: color.toUpperCase() === c ? `0 0 0 2px ${c}` : undefined }} />)}</div></fieldset>
    <label className="flex flex-col gap-1.5 text-sm font-medium">Color personalizado (HEX)<input value={color} maxLength={7} onChange={(e) => onColor(e.target.value)} placeholder="#6366F1" className="h-10 rounded-xl border border-line-strong bg-surface px-3 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" /></label>
  </div>;
}
