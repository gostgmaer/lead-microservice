/**
 * Pure project & notification business rules (no database, no I/O).
 * Mirrors src/utils/leadRules.js for testability and consistent access control.
 */

export const PROJECT_STATUS_ENUM = [
  'planning',
  'in_progress',
  'review',
  'completed',
  'on_hold',
  'cancelled',
];

export const MILESTONE_STATUS_ENUM = ['pending', 'in_progress', 'completed'];

export const PROJECT_PERMISSIONS = {
  read: ['project:read_all', 'project:manage', 'lead:read_all', 'lead:manage'],
  write: ['project:update', 'project:manage', 'lead:update', 'lead:manage'],
  delete: ['project:delete', 'project:manage', 'lead:delete', 'lead:manage'],
};

const PROJECT_STAFF_ROLES = ['super_admin', 'tenant_admin', 'admin'];
const PROJECT_READONLY_ROLES = ['viewer'];

export function projectAccessKind(method) {
  const m = String(method).toUpperCase();
  if (m === 'GET' || m === 'HEAD') return 'read';
  if (m === 'DELETE') return 'delete';
  return 'write';
}

/**
 * Staff access check for project management routes.
 * Permissions are authoritative whenever supplied; role fallback applies only when
 * permissions are empty (lean JWT mode without IAM introspection), matching leadRules.js.
 */
export function canAccessProjects({ kind, permissions = [], roles = [] }) {
  const needed = PROJECT_PERMISSIONS[kind];
  if (!needed) return false;
  const held = new Set(permissions);
  if (needed.some((p) => held.has(p))) return true;
  if (permissions.length > 0) return false;
  if (roles.some((r) => PROJECT_STAFF_ROLES.includes(r))) return true;
  return kind === 'read' && roles.some((r) => PROJECT_READONLY_ROLES.includes(r));
}

/**
 * Computes completion percentage (0–100) from project milestones.
 * In-progress milestones count as 50% toward completion so clients see live progress.
 */
export function computeProjectProgress(milestones = [], fallbackProgress = 0) {
  if (!Array.isArray(milestones) || milestones.length === 0) {
    const n = Number(fallbackProgress);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0;
  }
  const total = milestones.length;
  const score = milestones.reduce((acc, m) => {
    if (m.status === 'completed') return acc + 1;
    if (m.status === 'in_progress') return acc + 0.5;
    return acc;
  }, 0);
  return Math.round((score / total) * 100);
}

/**
 * Strips internal-only updates and admin-only fields before returning a project to a client.
 */
export function sanitizeProjectForClient(project) {
  const src = typeof project?.toJSON === 'function' ? project.toJSON() : { ...project };
  const updates = Array.isArray(src.updates)
    ? src.updates.filter((u) => u.visibility !== 'internal')
    : [];

  return {
    id: String(src.id ?? src._id ?? ''),
    projectNumberFormatted: src.projectNumberFormatted,
    leadId: src.leadId ? String(src.leadId) : undefined,
    leadNumber: src.leadNumber,
    title: src.title,
    description: src.description,
    clientName: src.clientName,
    clientCompany: src.clientCompany,
    projectType: src.projectType,
    status: src.status,
    progress: src.progress ?? 0,
    startDate: src.startDate,
    targetEndDate: src.targetEndDate,
    completedAt: src.completedAt,
    repoUrl: src.repoUrl,
    stagingUrl: src.stagingUrl,
    liveUrl: src.liveUrl,
    milestones: Array.isArray(src.milestones) ? src.milestones : [],
    updates,
    attachments: Array.isArray(src.attachments) ? src.attachments : [],
    createdAt: src.createdAt,
    updatedAt: src.updatedAt,
  };
}
