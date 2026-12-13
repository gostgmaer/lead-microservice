/**
 * Pure lead business rules (no database, no I/O) so they can be unit tested
 * with `node --test`. Imported by the Lead model, leadService and controllers.
 */
import crypto from 'node:crypto';

// ─── Status transitions ─────────────────────────────────────────────────────
// `reviewing` is the optional triage step between `new` and `qualified`.
export const VALID_TRANSITIONS = {
  new:               ['reviewing', 'contacted', 'qualified', 'proposal_draft', 'proposal_sent', 'quotation_sent', 'disqualified', 'on_hold', 'archived'],
  reviewing:         ['contacted', 'qualified', 'proposal_draft', 'proposal_sent', 'quotation_sent', 'disqualified', 'on_hold', 'archived'],
  contacted:         ['qualified', 'proposal_draft', 'proposal_sent', 'quotation_sent', 'disqualified', 'on_hold', 'archived'],
  qualified:         ['proposal_draft', 'proposal_sent', 'quotation_sent', 'disqualified', 'on_hold', 'archived'],
  disqualified:      [],
  proposal_draft:    ['proposal_sent', 'quotation_sent', 'invoice_sent', 'archived'],
  proposal_sent:     ['proposal_sent', 'proposal_viewed', 'proposal_accepted', 'proposal_declined', 'proposal_revised', 'proposal_expired', 'quotation_sent', 'invoice_sent', 'negotiation', 'on_hold'],
  proposal_viewed:   ['proposal_accepted', 'proposal_declined', 'proposal_revised', 'quotation_sent', 'invoice_sent', 'negotiation', 'on_hold'],
  proposal_accepted: ['quotation_sent', 'invoice_sent', 'contract_sent', 'negotiation', 'won'],
  proposal_declined: ['proposal_revised', 'proposal_sent', 'quotation_sent', 'lost', 'on_hold'],
  proposal_revised:  ['proposal_sent', 'quotation_sent'],
  proposal_expired:  ['proposal_revised', 'proposal_sent', 'quotation_sent', 'lost', 'on_hold'],
  quotation_sent:    ['quotation_sent', 'proposal_sent', 'proposal_viewed', 'proposal_accepted', 'proposal_declined', 'proposal_revised', 'invoice_sent', 'contract_sent', 'negotiation', 'won', 'lost'],
  invoice_sent:      ['invoice_sent', 'proposal_accepted', 'proposal_declined', 'proposal_revised', 'contract_sent', 'negotiation', 'won', 'lost'],
  negotiation:       ['proposal_sent', 'quotation_sent', 'invoice_sent', 'contract_sent', 'won', 'lost', 'on_hold'],
  contract_sent:     ['contract_signed', 'invoice_sent', 'lost', 'on_hold'],
  contract_signed:   ['invoice_sent', 'won'],
  won:               ['invoice_sent', 'archived'],
  lost:              ['on_hold', 'archived', 'new'],
  on_hold:           ['new', 'reviewing', 'contacted', 'qualified', 'proposal_draft', 'proposal_sent', 'negotiation'],
  archived:          [],
};

export function isValidTransition(from, to) {
  if (from === to) return true;
  return (VALID_TRANSITIONS[from] || []).includes(to);
}

// ─── Priority ───────────────────────────────────────────────────────────────
/**
 * Suggested priority from budget/timeline. Applied ONCE when a lead is created;
 * afterwards the priority is whatever a team member sets.
 */
export function derivePriority({ budget, timeline } = {}) {
  if (budget === 'over-1500k' || budget === '500k-1500k') return 'urgent';
  if (budget === '150k-500k' || timeline === 'asap') return 'high';
  if (budget === 'under-50k' || timeline === '6months+') return 'low';
  return 'medium';
}

// ─── Duplicate submission protection ────────────────────────────────────────
export const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

/** Stable hash of who sent what, ignoring case and whitespace differences. */
export function submissionFingerprint({ email, message, projectType } = {}) {
  const norm = (v) => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha256').update([norm(email), norm(message), norm(projectType)].join('|')).digest('hex');
}

// ─── Follow-ups ─────────────────────────────────────────────────────────────
/**
 * Classifies a follow-up relative to `now`:
 * completed | overdue (due before today) | today | upcoming.
 */
export function followUpBucket(followUp, now = new Date()) {
  if (followUp.status === 'completed') return 'completed';
  const due = new Date(followUp.dueAt);
  const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date(now); endOfToday.setHours(23, 59, 59, 999);
  if (due < startOfToday) return 'overdue';
  if (due <= endOfToday) return 'today';
  return 'upcoming';
}

/** The earliest pending due date, used to keep `nextFollowUp` in sync. */
export function nextPendingDue(followUps = []) {
  const pending = followUps.filter((f) => f.status !== 'completed').map((f) => new Date(f.dueAt).getTime());
  return pending.length ? new Date(Math.min(...pending)) : null;
}

// ─── Qualification ──────────────────────────────────────────────────────────
export const QUALIFICATION_OUTCOMES = ['qualified', 'needs_more_information', 'not_a_fit'];
export const SUITABILITY = ['suitable', 'unsure', 'unsuitable'];
export const FEASIBILITY = ['feasible', 'needs_review', 'not_feasible'];
export const DECISION_MAKER = ['yes', 'no', 'unknown'];

/** Returns a list of problems with a qualification payload (empty = valid). */
export function validateQualification(q = {}) {
  const errors = [];
  const check = (field, list) => { if (q[field] !== undefined && q[field] !== null && !list.includes(q[field])) errors.push(`${field} must be one of: ${list.join(', ')}`); };
  check('budgetSuitability', SUITABILITY);
  check('timelineSuitability', SUITABILITY);
  check('feasibility', FEASIBILITY);
  check('decisionMaker', DECISION_MAKER);
  check('outcome', QUALIFICATION_OUTCOMES);
  if (q.requirementUnderstood !== undefined && typeof q.requirementUnderstood !== 'boolean') errors.push('requirementUnderstood must be true or false');
  if (q.nextAction !== undefined && (typeof q.nextAction !== 'string' || q.nextAction.length > 500)) errors.push('nextAction must be text up to 500 characters');
  return errors;
}

// ─── Activity ───────────────────────────────────────────────────────────────
export const ACTIVITY_LIMIT = 200;

// ─── Search ─────────────────────────────────────────────────────────────────
export function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds the `$or` conditions for the lead search box. User input is regex-escaped (no ReDoS /
 * injection), lead numbers (EASY-2026-29-00012, L-12, 12) match exactly, and an email matches
 * exactly through the blind index (`emailHashOf`), since stored emails are encrypted.
 * Returns null for an empty query.
 */
export function buildSearchConditions(q, { emailHashOf } = {}) {
  const clean = String(q ?? '').trim().slice(0, 100);
  if (!clean) return null;
  const rx = (value) => ({ $regex: escapeRegex(value), $options: 'i' });
  const conditions = [{ firstName: rx(clean) }, { lastName: rx(clean) }, { company: rx(clean) }, { subject: rx(clean) }];

  const numberMatch = clean.match(/^EASY-\d{4}-\d{2}-(\d+)$/i) || clean.match(/^L-(\d+)$/i) || clean.match(/^(\d+)$/);
  if (numberMatch) conditions.push({ leadNumber: parseInt(numberMatch[1], 10) });

  const words = clean.split(/\s+/);
  // Match multi-word names ("First Last" as well as "QA Full E2E 179..." or "John Paul Smith")
  if (words.length >= 2) {
    const splitLimit = Math.min(words.length, 5);
    for (let i = 1; i < splitLimit; i++) {
      conditions.push({
        firstName: rx(words.slice(0, i).join(' ')),
        lastName: rx(words.slice(i).join(' ')),
      });
    }
  }

  if (clean.includes('@') && typeof emailHashOf === 'function') {
    const hash = emailHashOf(clean);
    if (hash) conditions.push({ emailHash: hash });
  }
  return conditions;
}

// ─── Access control ─────────────────────────────────────────────────────────
export const LEAD_PERMISSIONS = {
  read: ['lead:read_all', 'lead:manage'],
  write: ['lead:update', 'lead:manage'],
  delete: ['lead:delete', 'lead:manage'],
};
// Roles that may use the lead admin API when the platform has not supplied permissions.
export const LEAD_STAFF_ROLES = ['super_admin', 'tenant_admin', 'admin'];
export const LEAD_READONLY_ROLES = ['viewer'];

/** Which permission class an HTTP method needs. */
export function leadAccessKind(method) {
  const m = String(method).toUpperCase();
  if (m === 'GET' || m === 'HEAD') return 'read';
  if (m === 'DELETE') return 'delete';
  return 'write';
}

/**
 * Decides whether a caller may use the lead admin API.
 *
 * Permissions are authoritative whenever the platform supplies them (IAM introspection, or a JWT
 * that carries them). The signed role claim is only a fallback when NO permissions were supplied
 * at all (introspection not configured), so a missing IAM setting cannot lock staff out, while
 * customer roles (member, customer, service_account) are denied in every configuration.
 */
export function canAccessLeads({ kind, permissions = [], roles = [] }) {
  const needed = LEAD_PERMISSIONS[kind];
  if (!needed) return false;
  const held = new Set(permissions);
  if (needed.some((p) => held.has(p))) return true;
  if (permissions.length > 0) return false;
  if (roles.some((r) => LEAD_STAFF_ROLES.includes(r))) return true;
  return kind === 'read' && roles.some((r) => LEAD_READONLY_ROLES.includes(r));
}

// ─── Region -> Currency resolution (India -> INR, Outside India -> USD) ──────
const INDIA_COUNTRY_RE = /^(in|ind|india|bharat)$/i;
const INDIA_TZ_RE = /^Asia\/(Kolkata|Calcutta)$/i;

/**
 * Resolves the commercial currency for a lead/enquiry:
 * - Preserves an explicit 3-letter currency if provided.
 * - Country = India / IN, timezone = Asia/Kolkata|Calcutta, or phone +91 -> "INR".
 * - Explicit foreign country, non-India timezone, or non-+91 international E.164 phone -> "USD".
 * - Otherwise returns `fallback` (default "INR").
 */
export function inferLeadCurrency(data = {}, fallback = 'INR') {
  const explicit = String(data?.quotedCurrency || data?.currency || '').trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(explicit)) return explicit;

  const country = String(data?.country || data?.customFields?.country || '').trim();
  const timezone = String(data?.timezone || '').trim();
  const phone = String(data?.phone || '').trim().replace(/[\s()-]/g, '');

  if (country) {
    return INDIA_COUNTRY_RE.test(country) ? 'INR' : 'USD';
  }
  if (phone.startsWith('+91') || /^91\d{10}$/.test(phone)) {
    return 'INR';
  }
  if (/^\+(?!91)\d{6,}/.test(phone)) {
    return 'USD';
  }
  if (timezone) {
    return INDIA_TZ_RE.test(timezone) ? 'INR' : 'USD';
  }
  return fallback;
}
