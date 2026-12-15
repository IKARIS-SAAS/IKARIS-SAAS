import {
  BellRing,
  Briefcase,
  Building,
  ClipboardList,
  Crown,
  FileDown,
  History,
  Home,
  Hourglass,
  ShieldCheck,
  Users,
  UsersRound,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { PermissionKey } from '@ikaris/shared';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Se muestra si el usuario tiene AL MENOS uno de estos permisos. */
  anyOf: PermissionKey[];
  /** Visible para cualquier miembro de la empresa. */
  always?: boolean;
  /** Solo para superadministradores de la plataforma. */
  platformOnly?: boolean;
}

export interface NavSection {
  title?: string;
  items: NavItem[];
}

/**
 * Solo se listan módulos IMPLEMENTADOS. Los módulos futuros (RH, nómina,
 * presupuestos…) se agregan aquí cuando existan de verdad.
 * "Inicio" siempre se ve: con dashboard.view muestra el tablero completo y
 * sin él, el inicio simple de dos tarjetas (Pendientes y Formularios).
 */
export const NAVIGATION: NavSection[] = [
  { items: [{ to: '/', label: 'Inicio', icon: Home, anyOf: [], always: true }] },
  {
    title: 'Operación',
    items: [
      { to: '/formularios', label: 'Formularios', icon: ClipboardList, anyOf: ['forms.view', 'forms.create', 'responses.create', 'responses.view'] },
      { to: '/pendientes', label: 'Pendientes', icon: Hourglass, anyOf: ['responses.approve', 'responses.view', 'responses.create'] },
      { to: '/taller', label: 'Taller', icon: Wrench, anyOf: ['maintenance.view', 'fleet.manage'] },
      { to: '/exportaciones', label: 'Exportaciones', icon: FileDown, anyOf: ['responses.export'] },
      { to: '/notificaciones', label: 'Notificaciones', icon: BellRing, anyOf: [], always: true },
    ],
  },
  {
    title: 'Administración',
    items: [
      { to: '/admin/usuarios', label: 'Usuarios', icon: Users, anyOf: ['users.view'] },
      { to: '/admin/roles', label: 'Roles y permisos', icon: ShieldCheck, anyOf: ['roles.manage', 'users.view'] },
      { to: '/admin/departamentos', label: 'Departamentos', icon: Building, anyOf: ['org.view'] },
      { to: '/admin/puestos', label: 'Puestos', icon: Briefcase, anyOf: ['org.view', 'users.view'] },
      { to: '/admin/equipos', label: 'Equipos', icon: UsersRound, anyOf: ['org.view', 'users.view'] },
      { to: '/admin/auditoria', label: 'Auditoría', icon: History, anyOf: ['audit.view'] },
    ],
  },
  {
    title: 'Plataforma',
    items: [{ to: '/plataforma', label: 'Empresas y superadmins', icon: Crown, anyOf: [], platformOnly: true }],
  },
];
