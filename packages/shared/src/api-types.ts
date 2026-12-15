import type { PermissionMap, PermissionScope } from './permissions.ts';

/** Contratos de respuesta de la API (lo que el frontend recibe). */

export interface ApiErrorBody {
  error: {
    code: 'unauthorized' | 'forbidden' | 'not_found' | 'conflict' | 'invalid' | 'last_admin' | 'rate_limited' | 'internal';
    message: string;
    details?: Record<string, string[]>;
    requestId?: string;
  };
}

export interface CompanySummary {
  id: string;
  name: string;
  slug: string;
  folio_prefix: string;
}

export interface MeResponse {
  user: { id: string; email: string; fullName: string; isPlatformAdmin: boolean };
  companies: CompanySummary[];
}

export interface CompanyContext {
  company: CompanySummary;
  /** null cuando un superadministrador entra a una empresa sin ser miembro */
  member: { id: string; department_id: string | null; position_id: string | null } | null;
  isPlatformAdmin: boolean;
  roles: { key: string; name: string }[];
  permissions: PermissionMap;
}

export interface MemberRow {
  username?: string;
  canManageCredentials?: boolean;
  /** Superadministrador: entra a todas las empresas; en la lista es de solo lectura. */
  isPlatformAdmin?: boolean;
  /** Solo para quien administra usuarios. null = no registrada (cuenta anterior a esta función). */
  password?: string | null;
  permissions?: { key: string; label: string; scope: 'own' | 'team' | 'department' | 'company' }[];
  id: string;
  userId: string;
  email: string;
  fullName: string;
  status: 'invited' | 'active' | 'inactive';
  departmentId: string | null;
  departmentName: string | null;
  positionId: string | null;
  positionName: string | null;
  roles: { key: string; name: string }[];
  createdAt: string;
}

export interface RoleRow {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  memberCount: number;
  permissions: { key: string; scope: PermissionScope }[];
}

export interface PermissionRow {
  key: string;
  module: string;
  action: string;
  label: string;
  isSensitive: boolean;
}

export interface DepartmentRow {
  color?: string;
  icon?: import('./departments.ts').DepartmentIconKey;
  id: string;
  name: string;
  code: string | null;
  parentId: string | null;
  isActive: boolean;
  memberCount: number;
}

export interface AuditRow {
  id: number;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  actorName: string | null;
  createdAt: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PlatformCompanyRow extends CompanySummary {
  status: 'active' | 'suspended';
  memberCount: number;
}

export interface PlatformAdminRow {
  id: string;
  email: string;
  fullName: string;
  status: 'active' | 'disabled';
  isSelf: boolean;
}

// ------------------------- Bloque 2 -------------------------

export type FormViewScope = 'none' | 'own' | 'department' | 'company';

export interface FormRights {
  respond: boolean;
  view: FormViewScope;
  edit: boolean;
  export: boolean;
  sensitive: boolean;
  manage: boolean;
}

export interface FormListItem {
  department?: import('./departments.ts').DepartmentTheme | null;
  /** 'maintenance' = reporte de taller (intervenciones, seguimiento e indicadores). */
  kind?: 'generic' | 'maintenance';
  departmentId?: string | null;
  id: string;
  code: string;
  name: string;
  description: string | null;
  category: string | null;
  status: 'draft' | 'published' | 'archived';
  hasUnpublishedChanges: boolean;
  version: number | null;
  rights: FormRights;
  updatedAt: string;
}

export interface FormAccessRule {
  principalType: 'role' | 'department' | 'member';
  principalId: string;
  principalName?: string | null;
  canRespond: boolean;
  viewScope: FormViewScope;
  canEdit: boolean;
  canExport: boolean;
  canViewSensitive: boolean;
}

export interface FormDetail extends Omit<FormListItem, 'version' | 'updatedAt'> {
  currentVersion: { id: string; version: number; schema: import('./forms.ts').FormSchema; workflow: import('./forms.ts').Workflow; publishedAt: string } | null;
  draft: { schema: import('./forms.ts').FormSchema; workflow: import('./forms.ts').Workflow } | null;
  access: FormAccessRule[] | null;
  versions: { id: string; version: number; publishedAt: string; records: number }[] | null;
}

export interface RecordListItem {
  id: string;
  folio: string;
  status: import('./forms.ts').RecordStatus;
  data: Record<string, unknown>;
  ownerUserId: string;
  ownerName: string;
  updatedByName?: string | null;
  departmentName: string | null;
  currentStepName: string | null;
  assignees: string | null;
  revision: number;
  version: number;
  formVersionId: string;
  createdAt: string;
  submittedAt: string | null;
  updatedAt: string;
  decidedAt: string | null;
  deletedAt: string | null;
}

export interface RecordListResponse extends Paginated<RecordListItem> {
  counts: Partial<Record<import('./forms.ts').RecordStatus, number>>;
  hiddenKeys: string[];
  rights: FormRights;
  relationLabels: Record<string, string>;
}

export type RecordAction = 'edit' | 'submit' | 'approve' | 'reject' | 'return' | 'cancel' | 'delete' | 'restore' | 'comment' | 'export' | 'change_status';

export interface RecordStep {
  id: string;
  name: string;
  approverLabel: string;
  dueHours: number | null;
  state: 'approved' | 'rejected' | 'returned' | 'current' | 'pending';
  decidedBy: string | null;
  decidedAt: string | null;
  comment: string | null;
  assignees: string[] | null;
  dueAt: string | null;
}

export interface RecordDetail {
  id: string;
  folio: string;
  status: import('./forms.ts').RecordStatus;
  revision: number;
  version: number;
  form: { id: string; name: string; code: string; kind?: 'generic' | 'maintenance' };
  formVersion: { id: string; version: number; schema: import('./forms.ts').FormSchema };
  data: Record<string, unknown>;
  hiddenKeys: string[];
  owner: { id: string; name: string; email: string };
  department: { id: string; name: string } | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  decidedAt: string | null;
  deletedAt: string | null;
  deleteReason: string | null;
  currentStep: number | null;
  steps: RecordStep[];
  events: { id: number; type: string; summary: string; comment: string | null; changes: { campos?: string[]; valores?: Record<string, { antes: unknown; despues: unknown }> }; actorName: string; createdAt: string }[];
  comments: { id: string; body: string; authorName: string; authorId: string; createdAt: string }[];
  files: { id: string; fieldKey: string; fileName: string; mimeType: string; sizeBytes: number; createdAt: string }[];
  actions: RecordAction[];
  rights: FormRights;
  relationLabels: Record<string, string>;
}

export interface PendingItem {
  id: string;
  folio: string;
  formId: string;
  formName: string;
  status: string;
  stepName: string;
  ownerName: string;
  submittedAt: string;
  dueAt: string | null;
}

export interface DashboardStats {
  period: { from: string; to: string };
  received: number;
  approved: number;
  inReview: number;
  rejected: number;
  returned: number;
  avgDecisionHours: number | null;
  myPending: number;
  byDay: { date: string; received: number; approved: number }[];
  byForm: { formId: string; name: string; count: number }[];
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string | null;
  recordId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface SavedView {
  id: string;
  name: string;
  config: { columns?: string[]; status?: string; search?: string; filters?: { field: string; op: string; value: string }[]; sort?: { field: string; dir: 'asc' | 'desc' } };
}

export interface PrincipalCatalog {
  roles: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  members: { id: string; name: string }[];
}

/** Inicio operativo: mis solicitudes abiertas (borrador, devueltas, en revisión). */
export interface MyRecordItem {
  id: string;
  folio: string;
  formId: string;
  formName: string;
  status: 'draft' | 'returned' | 'in_review';
  stepName: string | null;
  updatedAt: string;
  submittedAt: string | null;
}

export interface MyRecords {
  counts: Partial<Record<'draft' | 'returned' | 'in_review', number>>;
  items: MyRecordItem[];
}

export type ExportJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'expired';

export interface ExportJob {
  id: string;
  formId: string;
  formName: string;
  format: 'xlsx';
  status: ExportJobStatus;
  rowCount: number | null;
  fileName: string | null;
  error: string | null;
  description: string[];
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
}

export const EXPORT_JOB_STATUS_LABELS: Record<ExportJobStatus, string> = {
  queued: 'En cola',
  running: 'Generando',
  done: 'Lista',
  failed: 'Falló',
  expired: 'Caducada',
};

export interface PositionRow {
  id: string;
  name: string;
  departmentId: string | null;
  departmentName: string | null;
  isActive: boolean;
  memberCount: number;
}

export interface TeamRow {
  id: string;
  name: string;
  departmentId: string | null;
  departmentName: string | null;
  isActive: boolean;
  leadMemberId: string | null;
  leadName: string | null;
  members: { id: string; name: string }[];
}

export interface NotificationPreferences {
  pushEnabled: boolean;
  mutedTypes: string[];
  devices: number;
}

/** Tipos de notificación que la persona puede silenciar para push. */
export const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  approval_pending: 'Solicitudes por aprobar',
  approval_overdue: 'Recordatorios de plazos vencidos',
  approval_reset: 'Aprobaciones reiniciadas por cambios',
  step_approved: 'Pasos aprobados',
  manual_review_pending: 'Revisión administrativa pendiente',
  record_approved: 'Respuestas aprobadas',
  record_rejected: 'Respuestas rechazadas',
  record_returned: 'Respuestas devueltas',
  record_cancelled: 'Respuestas canceladas',
  record_commented: 'Comentarios',
  record_modified: 'Respuestas modificadas',
  record_deleted: 'Respuestas eliminadas',
  record_status_changed: 'Cambios de estado administrativos',
  export_ready: 'Exportaciones listas',
  export_failed: 'Exportaciones fallidas',
};
