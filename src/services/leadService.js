/**
 * Lead Service
 * All business logic lives here. Controllers call these methods only.
 */
import Lead, { PRIORITY_ENUM } from '../models/Lead.js';
import * as leadEmail from './leadEmailService.js';
import AppError from '../utils/appError.js';
import { config } from '../config/index.js';
import axios from 'axios';
import crypto from 'crypto';
import { renderPdf } from '../utils/pdfRunner.js';
import { uploadFile } from '../utils/storage.js';
import logger from '../utils/logger.js';
import { blindIndex } from '../utils/encryption.js';
import {
  buildSearchConditions, VALID_TRANSITIONS, isValidTransition, DUPLICATE_WINDOW_MS, submissionFingerprint, followUpBucket, nextPendingDue, validateQualification, inferLeadCurrency,
} from '../utils/leadRules.js';
import { createNotification } from './notificationService.js';
import { cleanProjectName, leadProjectName } from '../utils/projectName.js';

const DASH = config.dashboard.url;

const DOC_PREFIX = {
  proposal: 'P',
  quotation: 'Q',
  invoice: 'INV',
  contract: 'SA',
};

function _formatDocNumber(docType, leadNumber, version) {
  const prefix = DOC_PREFIX[docType] || 'P';
  return `${prefix}-${String(leadNumber).padStart(5, '0')}-v${version}`;
}

function _resolveInternalFileUrl(fileUrl) {
  if (!fileUrl) return fileUrl;
  const serviceUrl = config.fileUpload?.serviceUrl;
  if (serviceUrl && typeof fileUrl === 'string') {
    const cleanBase = String(serviceUrl).replace(/\/+$/, '');
    if (fileUrl.startsWith('/api/files/')) {
      return `${cleanBase}${fileUrl}`;
    }
    const match = fileUrl.match(/https?:\/\/(?:localhost|127\.0\.0\.1|[^/]+)(?::\d+)?(\/api\/files\/.+)$/i);
    if (match) {
      return `${cleanBase}${match[1]}`;
    }
  }
  return fileUrl;
}

function _ensurePublicUrl(fileUrl) {
  if (!fileUrl || typeof fileUrl !== 'string') return fileUrl;
  if (/^https?:\/\//i.test(fileUrl)) return fileUrl;
  const publicBase = (process.env.GATEWAY_URL || process.env.API_PUBLIC_URL || process.env.PUBLIC_BASE_URL || DASH || 'http://localhost:8000').replace(/\/+$/, '');
  return fileUrl.startsWith('/') ? `${publicBase}${fileUrl}` : `${publicBase}/${fileUrl}`;
}

/** Helper to generate and store PDF on the backend */
async function _generateAndStoreProposalPdf(proposalData, leadNumber, req) {
  const breakdown = proposalData?.breakdown && typeof proposalData.breakdown === 'object' ? proposalData.breakdown : {};
  const merged = { ...breakdown, ...proposalData };
  const buffer = await renderPdf(merged);
  const docType = merged.documentType || 'proposal';
  const fileName = `${docType}-${leadNumber}-${Date.now()}.pdf`;
  return await uploadFile(buffer, fileName, 'application/pdf', req);
}

// ─── Status transition map ────────────────────────────────────────────────────

export { VALID_TRANSITIONS };

/**
 * The single entry point for all status changes.
 */
export async function updateLeadStatus(lead, newStatus, note = null, changedBy = null, agentName = '') {
  const current = lead.status;
  let targetStatus = newStatus;

  // If trying to contact lead but lead is already in an advanced status,
  // do not downgrade the status, but still run contacted side-effects.
  if (newStatus === 'contacted') {
    const advancedStatuses = [
      'qualified', 'proposal_draft', 'proposal_sent', 'proposal_viewed',
      'proposal_accepted', 'proposal_declined', 'proposal_revised', 'proposal_expired',
      'quotation_sent', 'invoice_sent', 'negotiation', 'contract_sent', 'contract_signed',
      'won'
    ];
    if (advancedStatuses.includes(current)) {
      targetStatus = current;
    }
  }

  if (current !== targetStatus) {
    const allowed = VALID_TRANSITIONS[current] || [];
    if (!allowed.includes(targetStatus)) {
      throw AppError.unprocessable(`Invalid status transition: ${current} → ${targetStatus}`);
    }
  }

  const now = new Date();
  const reviewUrl = `${DASH}/dashboard/requests/detail/?id=${lead._id}`;
  lead.status = targetStatus;
  lead.updatedBy = changedBy;

  switch (newStatus) {
    case 'contacted':
      lead.lastContactedAt = now;
      lead.followUpCount = (lead.followUpCount || 0) + 1;
      break;
    case 'qualified':
      lead.qualifiedAt = lead.qualifiedAt || now;
      break;
    case 'disqualified':
      lead.disqualifiedAt = now;
      if (note) lead.disqualificationReason = note;
      break;
    case 'proposal_sent': {
      lead.proposalSentAt = now;
      const activeEntry = lead.proposals[lead.activeProposalVersion - 1];
      if (activeEntry) { activeEntry.sentAt = now; activeEntry.status = 'sent'; }
      break;
    }
    case 'proposal_viewed': {
      if (!lead.proposalViewedAt) lead.proposalViewedAt = now;
      const activeEntry = lead.proposals[lead.activeProposalVersion - 1];
      if (activeEntry) {
        if (!activeEntry.viewedAt) activeEntry.viewedAt = now;
        activeEntry.viewCount = (activeEntry.viewCount || 0) + 1;
        activeEntry.status = 'viewed';
      }
      break;
    }
    case 'proposal_accepted':
      lead.proposalAcceptedAt = now;
      if (lead.proposals[lead.activeProposalVersion - 1])
        lead.proposals[lead.activeProposalVersion - 1].status = 'accepted';
      break;
    case 'proposal_declined':
      lead.proposalDeclinedAt = now;
      if (note) lead.proposalDeclinedReason = note;
      if (lead.proposals[lead.activeProposalVersion - 1]) {
        lead.proposals[lead.activeProposalVersion - 1].status = 'declined';
        if (note) lead.proposals[lead.activeProposalVersion - 1].declinedReason = note;
      }
      break;
    case 'proposal_revised':
      lead.proposalRevisionCount = (lead.proposalRevisionCount || 0) + 1;
      break;
    case 'proposal_expired':
      if (lead.proposals[lead.activeProposalVersion - 1])
        lead.proposals[lead.activeProposalVersion - 1].status = 'expired';
      break;
    case 'negotiation':
      lead.lastContactedAt = now;
      break;
    case 'contract_sent':
      lead.contractSentAt = lead.contractSentAt || now;
      lead.contractSentBy = lead.contractSentBy || changedBy;
      break;
    case 'contract_signed':
      lead.contractSignedAt = now;
      break;
    case 'won':
      lead.qualifiedAt = lead.qualifiedAt || now;
      break;
    case 'on_hold':
      lead.onHoldAt = now;
      if (note) lead.onHoldReason = note;
      break;
    case 'archived':
      lead.isDeleted = true;
      lead.deletedAt = now;
      lead.deletedBy = changedBy;
      break;
    default:
      break;
  }

  lead.statusHistory.push({ status: targetStatus, pipelineStage: lead.pipelineStage, changedBy, changedAt: now, note });
  if (current !== targetStatus) lead.logActivity('status_changed', changedBy, `Status ${current} -> ${targetStatus}`);
  await lead.save();

  // Fire-and-forget emails
  switch (targetStatus) {
    case 'proposal_accepted':
      leadEmail.sendProposalAccepted(lead, agentName);
      leadEmail.sendAdminProposalAccepted(lead, reviewUrl);
      break;
    case 'proposal_declined':
      leadEmail.sendProposalDeclinedAck(lead, agentName);
      leadEmail.sendAdminProposalDeclined(lead, { declinedReason: note || '', reviewUrl });
      break;
    case 'proposal_expired': {
      const entry = lead.proposals[lead.activeProposalVersion - 1];
      leadEmail.sendProposalExpired(lead, { proposalNumber: entry?.proposalNumber || '', expiredAt: now, reviewUrl });
      break;
    }
    case 'contract_sent':
      leadEmail.sendContractEmail(lead, { contractUrl: lead.contractUrl || '', message: note || '', agentName });
      break;
    case 'contract_signed':
      leadEmail.sendContractSigned(lead, agentName);
      break;
    case 'won':
      leadEmail.sendWonNotification(lead, { agentName, reviewUrl });
      break;
    case 'lost':
      leadEmail.sendLostNotification(lead, { lostReason: note || '', agentName, reviewUrl });
      break;
    default:
      break;
  }

  // Fire-and-forget in-app notifications
  if (current !== targetStatus) {
    if (['proposal_accepted', 'proposal_declined', 'contract_signed'].includes(targetStatus)) {
      void createNotification({
        tenantId: lead.tenantId,
        audience: 'staff',
        type: targetStatus === 'proposal_accepted' ? 'proposal_accepted' : targetStatus === 'proposal_declined' ? 'proposal_declined' : 'contract_signed',
        title: `Lead ${lead.leadNumberFormatted}: ${targetStatus.replace(/_/g, ' ')}`,
        message: `${lead.firstName} ${lead.lastName} — ${lead.subject}`,
        link: `/dashboard/requests/detail/?id=${lead._id}`,
        entityType: 'lead',
        entityId: lead._id,
      });
    }
    if (lead.email) {
      void createNotification({
        tenantId: lead.tenantId,
        audience: 'user',
        recipientEmail: lead.email,
        type: targetStatus === 'proposal_sent' ? 'proposal_sent' : targetStatus === 'contract_sent' ? 'contract_sent' : 'lead_status',
        title: `Inquiry ${lead.leadNumberFormatted} updated`,
        message: `Status changed to ${targetStatus.replace(/_/g, ' ')}.`,
        link: '/dashboard/overview',
        entityType: 'lead',
        entityId: lead._id,
      });
    }
  }

  return lead;
}

// ─── Lead CRUD ────────────────────────────────────────────────────────────────

// Signature of raw MIME/email source (headers, multipart boundaries) being pasted
// into a free-text field — a classic contact-form injection/spam-bot pattern that
// would otherwise be stored and echoed verbatim into notification emails.
const MIME_INJECTION_PATTERN = /Content-(Type|Transfer-Encoding|Disposition):|^-{2,}=?_?Part_|MIME-Version:/im;

function looksLikeMimeInjection(...fields) {
  return fields.some((f) => typeof f === 'string' && MIME_INJECTION_PATTERN.test(f));
}

// Fields a public visitor may set. Everything else (status, priority, assignment, score,
// notes, follow-ups, activity, tags, deletion flags...) is controlled by the server.
const PUBLIC_LEAD_FIELDS = [
  'firstName', 'lastName', 'email', 'phone', 'company', 'jobTitle', 'website', 'linkedIn', 'country', 'city', 'timezone',
  'subject', 'message', 'projectType', 'budget', 'requestedBudgetAmount', 'quotedCurrency', 'timeline', 'requirements', 'category',
  'preferredContactMethod', 'preferredContactTime', 'gdprConsent', 'marketingConsent', 'brand', 'customFields',
  'utmSource', 'utmMedium', 'utmCampaign', 'utmContent', 'utmTerm', 'landingPage', 'referrer', 'medium', 'campaign',
  'referralSource',
];

function pickPublicFields(data = {}) {
  return Object.fromEntries(PUBLIC_LEAD_FIELDS.filter((k) => data[k] !== undefined).map((k) => [k, data[k]]));
}

/**
 * Returns a lead created in the last DUPLICATE_WINDOW_MS with the same email, message and
 * project type, so an accidental double submit does not create a second record or email.
 */
export async function findRecentDuplicate(data, tenantId) {
  const fingerprint = submissionFingerprint({ email: data.email, message: data.message, projectType: data.projectType });
  return Lead.findOne({
    tenantId,
    isDeleted: false,
    submissionFingerprint: fingerprint,
    createdAt: { $gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
  });
}

export async function createLead(data, tenantId, meta = {}) {
  const { ipAddress, userAgent, source } = meta;
  // SECURITY FIX: align honeypot field with UI (hp)
  const isSpam = !!(
    (data.hp && data.hp.trim().length > 0) ||
    (data.website_url && data.website_url.trim().length > 0) ||
    looksLikeMimeInjection(data.message, data.subject)
  );
  const resolvedCurrency = inferLeadCurrency(data, 'INR');
  const lead = new Lead({
    ...pickPublicFields(data),
    quotedCurrency: resolvedCurrency,
    tenantId,
    ipAddress,
    userAgent,
    source: source || 'website',
    isSpam,
    gdprConsentAt: data.gdprConsent === true || data.gdprConsent === 'true' ? new Date() : undefined,
    submissionFingerprint: submissionFingerprint({ email: data.email, message: data.message, projectType: data.projectType }),
  });
  lead.logActivity('lead_created', 'public', 'Enquiry submitted through the website form');
  await lead.save();
  return lead;
}

export async function getLeads(tenantId, { page = 1, limit = 20, status, priority, source, brand, sort = 'createdAt', order = 'desc', assignedTo, dateFrom, dateTo, followUp, projectType, q } = {}) {
  const query = { tenantId, isDeleted: false };
  const searchConditions = buildSearchConditions(q, { emailHashOf: blindIndex });
  if (searchConditions) query.$or = searchConditions;
  if (projectType) query.projectType = projectType;
  if (dateFrom || dateTo) {
    query.createdAt = {};
    if (dateFrom) query.createdAt.$gte = new Date(dateFrom);
    if (dateTo) query.createdAt.$lte = new Date(dateTo);
  }
  if (followUp) {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date(); end.setHours(23, 59, 59, 999);
    const open = { $nin: ['won', 'lost', 'archived', 'disqualified'] };
    if (followUp === 'overdue') { query.nextFollowUp = { $lt: start }; query.status = open; }
    else if (followUp === 'today') { query.nextFollowUp = { $gte: start, $lte: end }; query.status = open; }
    else if (followUp === 'upcoming') { query.nextFollowUp = { $gt: end }; query.status = open; }
    else if (followUp === 'none') { query.nextFollowUp = null; }
  }
  if (status) query.status = status;
  // Archiving soft-deletes the lead; the Archived view must be able to see those (and only those).
  if (status === 'archived') query.isDeleted = true;
  if (priority) query.priority = priority;
  if (source) query.source = source;
  if (brand) query.brand = brand;
  if (assignedTo) query.assignedTo = assignedTo;
  return Lead.paginate(query, { page, limit, sort: { [sort]: order === 'desc' ? -1 : 1 } });
}

export async function getLeadById(id, tenantId) {
  const lead = await Lead.findOne({ _id: id, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  return lead;
}

// Read-only variant for the detail view: archived leads (soft-deleted) stay viewable so they can be
// reviewed and restored. Mutating paths keep using getLeadById, so an archived lead cannot be edited.
export async function getLeadForView(id, tenantId) {
  const lead = await Lead.findOne({ _id: id, tenantId, $or: [{ isDeleted: false }, { status: 'archived' }] });
  if (!lead) throw AppError.notFound('Lead not found');
  return lead;
}

export async function updateLead(id, tenantId, updates, updatedBy) {
  const ALLOWED = [
    'firstName', 'lastName', 'email', 'phone', 'company', 'jobTitle',
    'website', 'linkedIn', 'country', 'city', 'timezone',
    'subject', 'message', 'projectType', 'budget', 'requestedBudgetAmount', 'timeline', 'requirements', 'category',
    'tags', 'labels', 'customFields', 'siteKey', 'pipelineStage',
    'assignedTo', 'nextFollowUp', 'preferredContactMethod', 'preferredContactTime', 'priority', 'referralSource',
    'utmSource', 'utmMedium', 'utmCampaign', 'utmContent', 'utmTerm', 'landingPage', 'externalId',
  ];

  const lead = await Lead.findOne({ _id: id, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');

  const { status: newStatus, internalNotes, ...otherUpdates } = updates;

  // 1. Handle status change if provided
  if (newStatus && newStatus !== lead.status) {
    await updateLeadStatus(lead, newStatus, updates.statusNote || 'Updated via lead profile', updatedBy);
  }

  // 2. Handle internal notes if provided
  const lastInternalNote = lead.notes.filter((n) => n.isInternal).slice(-1)[0]?.content;
  if (internalNotes && internalNotes !== lastInternalNote) {
    lead.notes.push({ content: internalNotes, isInternal: true, createdBy: updatedBy, createdAt: new Date() });
  }

  // 3. Apply other allowed updates (recording who changed priority / assignment / follow-up date)
  if (otherUpdates.priority !== undefined && !PRIORITY_ENUM.includes(otherUpdates.priority)) {
    throw AppError.unprocessable(`Invalid priority: ${otherUpdates.priority}`);
  }
  const before = { priority: lead.priority, assignedTo: lead.assignedTo, nextFollowUp: lead.nextFollowUp ? lead.nextFollowUp.getTime() : null };
  for (const key of ALLOWED) {
    if (otherUpdates[key] !== undefined) {
      lead[key] = otherUpdates[key];
    }
  }

  if (lead.priority !== before.priority) lead.logActivity('priority_changed', updatedBy, `Priority ${before.priority} -> ${lead.priority}`);
  if (String(lead.assignedTo || '') !== String(before.assignedTo || '')) {
    lead.assignedAt = new Date();
    lead.logActivity('assignment_changed', updatedBy, lead.assignedTo ? 'Lead assigned to a team member' : 'Lead unassigned');
  }
  const afterFollowUp = lead.nextFollowUp ? lead.nextFollowUp.getTime() : null;
  if (afterFollowUp !== before.nextFollowUp) lead.logActivity('followup_date_changed', updatedBy, afterFollowUp ? 'Next follow-up date set' : 'Next follow-up date cleared');

  lead.updatedBy = updatedBy;
  await lead.save();
  return lead;
}

export async function softDeleteLead(id, tenantId, deletedBy) {
  const lead = await Lead.findOne({ _id: id, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  lead.isDeleted = true;
  lead.deletedAt = new Date();
  lead.deletedBy = deletedBy;
  await lead.save();
  return lead;
}

export async function hardDeleteLead(id, tenantId, deletedBy) {
  return softDeleteLead(id, tenantId, deletedBy);
}

export async function assignLead(leadId, tenantId, assignedTo, assignedBy) {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  lead.assignedTo = assignedTo;
  lead.assignedAt = new Date();
  lead.updatedBy = assignedBy;
  lead.logActivity('assignment_changed', assignedBy, 'Lead assigned to a team member');
  await lead.save();
  return lead;
}

export async function addNote(leadId, tenantId, content, isInternal, createdBy) {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  lead.notes.push({ content, isInternal: !!isInternal, createdBy, createdAt: new Date() });
  lead.logActivity('note_added', createdBy, isInternal ? 'Internal note added' : 'Note added');
  await lead.save();
  return lead;
}

export async function computeAndSaveScore(lead) {
  lead.score = Lead.computeLeadScore(lead);
  await lead.save();
  return lead;
}

export async function getLeadStats(tenantId, range = {}) {
  return Lead.getDashboardStats(tenantId, range);
}

// ─── Follow-ups ──────────────────────────────────────────────────────────────

const CLOSED_STATUSES = ['won', 'lost', 'archived', 'disqualified'];

function parseDue(value) {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) throw AppError.unprocessable('dueAt must be a valid date');
  return d;
}

function syncNextFollowUp(lead) {
  lead.nextFollowUp = nextPendingDue(lead.followUps) || undefined;
}

export async function addFollowUp(leadId, tenantId, { dueAt, note }, by) {
  const lead = await getLeadById(leadId, tenantId);
  lead.followUps.push({ dueAt: parseDue(dueAt), note: note || undefined, createdBy: by });
  syncNextFollowUp(lead);
  lead.logActivity('followup_scheduled', by, 'Follow-up scheduled');
  lead.updatedBy = by;
  await lead.save();
  return lead;
}

function findFollowUp(lead, followUpId) {
  const fu = lead.followUps.id(followUpId);
  if (!fu) throw AppError.notFound('Follow-up not found');
  return fu;
}

export async function completeFollowUp(leadId, tenantId, followUpId, { note } = {}, by) {
  const lead = await getLeadById(leadId, tenantId);
  const fu = findFollowUp(lead, followUpId);
  if (fu.status === 'completed') return lead; // idempotent
  fu.status = 'completed';
  fu.completedAt = new Date();
  fu.completedBy = by;
  if (note) fu.completionNote = note;
  lead.lastContactedAt = fu.completedAt;
  syncNextFollowUp(lead);
  lead.logActivity('followup_completed', by, 'Follow-up completed');
  lead.updatedBy = by;
  await lead.save();
  return lead;
}

export async function rescheduleFollowUp(leadId, tenantId, followUpId, { dueAt, note } = {}, by) {
  const lead = await getLeadById(leadId, tenantId);
  const fu = findFollowUp(lead, followUpId);
  if (fu.status === 'completed') throw AppError.unprocessable('A completed follow-up cannot be rescheduled');
  fu.dueAt = parseDue(dueAt);
  fu.rescheduleCount = (fu.rescheduleCount || 0) + 1;
  if (note !== undefined) fu.note = note || undefined;
  syncNextFollowUp(lead);
  lead.logActivity('followup_rescheduled', by, 'Follow-up rescheduled');
  lead.updatedBy = by;
  await lead.save();
  return lead;
}

/** Follow-ups across all open leads, grouped as overdue / today / upcoming / completed (last 30 days). */
export async function getFollowUpSummary(tenantId, { assignedTo, now = new Date() } = {}) {
  const query = { tenantId, isDeleted: false, 'followUps.0': { $exists: true } };
  if (assignedTo) query.assignedTo = assignedTo;
  const leads = await Lead.find(query)
    .select('leadNumber createdAt firstName lastName company status priority assignedTo followUps')
    .limit(1000);
  const since = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const groups = { overdue: [], today: [], upcoming: [], completed: [] };
  for (const lead of leads) {
    const open = !CLOSED_STATUSES.includes(lead.status);
    for (const fu of lead.followUps) {
      const bucket = followUpBucket(fu, now);
      if (bucket === 'completed') {
        if (fu.completedAt && fu.completedAt.getTime() < since) continue;
      } else if (!open) {
        continue;
      }
      groups[bucket].push({
        leadId: lead._id,
        leadNumber: lead.leadNumberFormatted,
        name: `${lead.firstName} ${lead.lastName}`,
        company: lead.company,
        leadStatus: lead.status,
        priority: lead.priority,
        assignedTo: lead.assignedTo,
        followUpId: fu._id,
        dueAt: fu.dueAt,
        note: fu.note,
        completedAt: fu.completedAt,
      });
    }
  }
  const byDue = (x, y) => new Date(x.dueAt) - new Date(y.dueAt);
  groups.overdue.sort(byDue);
  groups.today.sort(byDue);
  groups.upcoming.sort(byDue);
  groups.completed.sort((x, y) => new Date(y.completedAt) - new Date(x.completedAt));
  return { counts: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])), ...groups };
}

// ─── Qualification ───────────────────────────────────────────────────────────

export async function updateQualification(leadId, tenantId, payload, by) {
  const problems = validateQualification(payload);
  if (problems.length) throw AppError.unprocessable('Invalid qualification', problems);
  const lead = await getLeadById(leadId, tenantId);
  const FIELDS = ['requirementUnderstood', 'budgetSuitability', 'feasibility', 'timelineSuitability', 'decisionMaker', 'nextAction', 'outcome'];
  const next = { ...(lead.qualification?.toObject?.() ?? {}) };
  for (const f of FIELDS) if (payload[f] !== undefined) next[f] = payload[f];
  next.updatedBy = by;
  next.updatedAt = new Date();
  lead.qualification = next;
  lead.logActivity('qualification_updated', by, next.outcome ? `Qualification outcome: ${next.outcome}` : 'Qualification updated');
  lead.updatedBy = by;
  await lead.save();
  return lead;
}

// ─── Proposal Operations ──────────────────────────────────────────────────────

const PROPOSAL_ALLOWED_STATUSES = ['new', 'reviewing', 'qualified', 'contacted', 'proposal_draft', 'negotiation', 'quotation_sent', 'invoice_sent'];

export async function sendProposal(leadId, tenantId, proposalData, sentBy, agentName = '', req = null) {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  if (!PROPOSAL_ALLOWED_STATUSES.includes(lead.status))
    throw AppError.unprocessable(`Cannot send proposal from status: ${lead.status}`);

  const docType = proposalData.documentType || proposalData.breakdown?.documentType || 'proposal';
  const version = lead.proposals.length + 1;
  const proposalNumber = proposalData.documentNumber || _formatDocNumber(docType, lead.leadNumber, version);

  // Backend Atomic Generation: if no URL is provided, generate and store it now.
  let proposalUrl = proposalData.proposalUrl;
  if (!proposalUrl) {
    logger.info('Backend generating proposal PDF atomically', { leadId, docType, proposalNumber });
    proposalUrl = await _generateAndStoreProposalPdf({ ...proposalData, documentNumber: proposalNumber }, lead.leadNumber, req);
  }

  const accessKey = crypto.randomUUID();

  const resolvedCurrency = proposalData.quotedCurrency || proposalData.currency || lead.quotedCurrency || inferLeadCurrency(lead, 'INR');
  lead.proposals.push({
    version,
    proposalNumber,
    documentType: docType,
    proposalUrl,
    accessKey,
    quotedAmount: proposalData.quotedAmount,
    quotedCurrency: resolvedCurrency,
    breakdown: proposalData.breakdown,
    validUntil: proposalData.validUntil,
    sentAt: new Date(),
    sentBy,
    status: 'sent',
    message: proposalData.message,
    attachmentName: proposalData.attachmentName,
  });
  lead.activeProposalVersion = version;
  lead.proposalUrl = proposalUrl;
  lead.quotedAmount = proposalData.quotedAmount;
  lead.quotedCurrency = resolvedCurrency;
  lead.quotedAt = new Date();
  lead.quotedBy = sentBy;
  lead.proposalSentAt = new Date();
  lead.proposalExpiresAt = proposalData.validUntil;

  const nextStatus = docType === 'quotation' ? 'quotation_sent' : 'proposal_sent';
  await updateLeadStatus(lead, nextStatus, null, sentBy, agentName);

  leadEmail.sendProposalEmail(lead, {
    documentType: docType,
    proposalNumber,
    proposalUrl: `${config.dashboard.url}/proposal/view/${accessKey}`,
    pdfUrl: _ensurePublicUrl(proposalUrl),
    quotedAmount: proposalData.quotedAmount,
    quotedCurrency: resolvedCurrency,
    validUntil: proposalData.validUntil,
    message: proposalData.message,
    attachmentName: proposalData.attachmentName,
  });
  return lead;
}

export async function resendProposal(leadId, tenantId, messageOverride, sentBy, agentName = '') {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  const RESEND_ALLOWED = ['proposal_sent', 'proposal_viewed', 'proposal_expired', 'quotation_sent'];
  if (!RESEND_ALLOWED.includes(lead.status))
    throw AppError.unprocessable(`Cannot resend proposal from status: ${lead.status}`);
  const activeEntry = lead.proposals[lead.activeProposalVersion - 1];
  if (!activeEntry) throw AppError.badRequest('No active proposal found');
  lead.proposalSentAt = new Date();
  if (activeEntry.status === 'expired') activeEntry.status = 'sent';
  lead.notes.push({ content: `Proposal v${activeEntry.version} resent`, isInternal: true, createdAt: new Date(), createdBy: sentBy });
  await lead.save();
  const trackingUrl = `${config.dashboard.url}/proposal/view/${activeEntry.accessKey}`;
  leadEmail.sendProposalEmail(lead, {
    documentType: activeEntry.documentType || activeEntry.breakdown?.documentType || 'proposal',
    proposalNumber: activeEntry.proposalNumber,
    proposalUrl: trackingUrl,
    pdfUrl: _ensurePublicUrl(activeEntry.proposalUrl),
    quotedAmount: activeEntry.quotedAmount,
    quotedCurrency: activeEntry.quotedCurrency || lead.quotedCurrency || inferLeadCurrency(lead, 'INR'),
    validUntil: activeEntry.validUntil,
    message: messageOverride || activeEntry.message,
    attachmentName: activeEntry.attachmentName,
  });
  return { lead, version: activeEntry.version, proposalNumber: activeEntry.proposalNumber };
}

export async function reviseProposal(leadId, tenantId, data, revisedBy, agentName = '', req = null) {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  const REVISE_ALLOWED = ['proposal_declined', 'proposal_expired', 'proposal_sent', 'proposal_viewed', 'quotation_sent', 'invoice_sent', 'negotiation'];
  if (!REVISE_ALLOWED.includes(lead.status))
    throw AppError.unprocessable(`Cannot revise proposal from status: ${lead.status}`);

  if (lead.proposals[lead.activeProposalVersion - 1])
    lead.proposals[lead.activeProposalVersion - 1].status = 'revised';

  const docType = data.documentType || data.breakdown?.documentType || 'proposal';
  const version = lead.proposals.length + 1;
  const proposalNumber = data.documentNumber || _formatDocNumber(docType, lead.leadNumber, version);

  // Backend Atomic Generation
  let proposalUrl = data.proposalUrl;
  if (!proposalUrl) {
    logger.info('Backend revising proposal PDF atomically', { leadId, docType, proposalNumber });
    proposalUrl = await _generateAndStoreProposalPdf({ ...data, documentNumber: proposalNumber }, lead.leadNumber, req);
  }

  const accessKey = crypto.randomUUID();

  const revisedCurrency = data.quotedCurrency || data.currency || lead.quotedCurrency || inferLeadCurrency(lead, 'INR');
  lead.proposals.push({
    version,
    proposalNumber,
    documentType: docType,
    proposalUrl,
    accessKey,
    quotedAmount: data.quotedAmount,
    quotedCurrency: revisedCurrency,
    breakdown: data.breakdown,
    validUntil: data.validUntil,
    sentAt: new Date(),
    sentBy: revisedBy,
    status: 'sent',
    revisionNote: data.revisionNote,
    message: data.message,
    attachmentName: data.attachmentName,
  });

  lead.activeProposalVersion = version;
  lead.proposalUrl = proposalUrl;
  lead.quotedAmount = data.quotedAmount || lead.quotedAmount;
  lead.quotedCurrency = revisedCurrency;
  lead.quotedAt = new Date();
  lead.proposalSentAt = new Date();
  lead.proposalExpiresAt = data.validUntil;
  lead.proposalRevisionCount = (lead.proposalRevisionCount || 0) + 1;
  lead.status = docType === 'quotation' ? 'quotation_sent' : 'proposal_sent';

  lead.statusHistory.push({ status: 'proposal_revised', pipelineStage: lead.pipelineStage, changedBy: revisedBy, changedAt: new Date(), note: data.revisionNote });
  lead.statusHistory.push({ status: 'proposal_sent', pipelineStage: lead.pipelineStage, changedBy: revisedBy, changedAt: new Date(), note: `Revised version ${version} sent` });

  await lead.save();
  leadEmail.sendProposalEmail(lead, {
    documentType: docType,
    proposalNumber,
    proposalUrl: `${config.dashboard.url}/proposal/view/${accessKey}`,
    pdfUrl: _ensurePublicUrl(proposalUrl),
    quotedAmount: data.quotedAmount,
    quotedCurrency: revisedCurrency,
    validUntil: data.validUntil,
    message: `[Revised] ${data.revisionNote}`,
    attachmentName: data.attachmentName,
  });
  return { lead, version, proposalNumber };
}

export async function acceptProposal(leadId, tenantId, { note } = {}, acceptedBy, agentName = '') {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  const ACCEPT_ALLOWED = ['proposal_sent', 'proposal_viewed', 'quotation_sent', 'invoice_sent', 'negotiation'];
  if (!ACCEPT_ALLOWED.includes(lead.status))
    throw AppError.unprocessable(`Cannot accept proposal from status: ${lead.status}`);
  await updateLeadStatus(lead, 'proposal_accepted', note, acceptedBy, agentName);
  return lead;
}

export async function declineProposal(leadId, tenantId, { declinedReason, note } = {}, declinedBy, agentName = '') {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  const DECLINE_ALLOWED = ['proposal_sent', 'proposal_viewed', 'quotation_sent', 'invoice_sent', 'negotiation'];
  if (!DECLINE_ALLOWED.includes(lead.status))
    throw AppError.unprocessable(`Cannot decline proposal from status: ${lead.status}`);
  lead.proposalDeclinedReason = declinedReason;
  if (lead.proposals[lead.activeProposalVersion - 1])
    lead.proposals[lead.activeProposalVersion - 1].declinedReason = declinedReason;
  await updateLeadStatus(lead, 'proposal_declined', declinedReason, declinedBy, agentName);
  return lead;
}

/** Public read-only proposal metadata for the client review portal */
export async function getPublicProposalInfo(accessKey) {
  const lead = await Lead.findOne({ 'proposals.accessKey': accessKey, isDeleted: false });
  if (!lead) throw AppError.notFound('Proposal not found');
  const entry = lead.proposals.find((p) => p.accessKey === accessKey);
  if (!entry) throw AppError.notFound('Proposal version not found');

  const now = new Date();
  const isExpired = Boolean(
    (entry.status === 'sent' || entry.status === 'viewed') && entry.validUntil && new Date(entry.validUntil) < now
  );
  const canAct =
    !isExpired &&
    ['sent', 'viewed'].includes(entry.status) &&
    ['proposal_sent', 'proposal_viewed', 'quotation_sent', 'invoice_sent', 'negotiation'].includes(lead.status);

  return {
    proposalNumber: entry.proposalNumber,
    documentType: entry.documentType || entry.breakdown?.documentType || 'proposal',
    version: entry.version,
    status: isExpired ? 'expired' : entry.status,
    leadStatus: lead.status,
    canAct,
    isExpired,
    quotedAmount: entry.quotedAmount,
    quotedCurrency: entry.quotedCurrency || lead.quotedCurrency || inferLeadCurrency(lead, 'INR'),
    validUntil: entry.validUntil,
    sentAt: entry.sentAt,
    viewedAt: entry.viewedAt,
    viewCount: entry.viewCount || 0,
    acceptedAt: entry.acceptedAt,
    acceptedSignature: entry.acceptedSignature,
    acceptedConsent: entry.acceptedConsent,
    documentSha256: entry.documentSha256,
    signedPdfUrl: entry.signedPdfUrl,
    declinedReason: entry.declinedReason,
    attachmentName: entry.attachmentName,
    breakdown: entry.breakdown,
    projectName: cleanProjectName(entry.breakdown?.projectName) || leadProjectName(lead),
    projectType: lead.projectType,
    client: {
      firstName: lead.firstName,
      lastName: lead.lastName,
      company: lead.company,
      email: lead.email,
    },
  };
}

/** Public method for client-side acceptance via accessKey */
export async function clientAcceptProposal(accessKey, { ip, userAgent, signatureName = '', consentAccepted = true, req = null } = {}) {
  const cleanSignature = String(signatureName || '').trim();
  if (!cleanSignature) {
    throw AppError.badRequest('Full legal name / electronic signature is required');
  }
  if (consentAccepted === false) {
    throw AppError.badRequest('Electronic signature consent must be accepted before signing');
  }

  const lead = await Lead.findOne({ 'proposals.accessKey': accessKey, isDeleted: false });
  if (!lead) throw AppError.notFound('Proposal not found');

  const entry = lead.proposals.find((p) => p.accessKey === accessKey);
  if (!entry) throw AppError.notFound('Proposal version not found');

  if (!['proposal_sent', 'proposal_viewed', 'quotation_sent', 'invoice_sent', 'negotiation'].includes(lead.status)) {
    throw AppError.unprocessable(`This proposal is no longer in a state that can be accepted (status: ${lead.status}).`);
  }

  // Only the live version can be acted on. A revised/accepted/declined version keeps a valid
  // accessKey (old emails still link to it), so check the version itself, not just the lead.
  if (!['sent', 'viewed'].includes(entry.status)) {
    throw AppError.unprocessable(`This proposal version is no longer active (status: ${entry.status}). Please use the latest link you were sent.`);
  }
  if (entry.validUntil && new Date(entry.validUntil) < new Date()) {
    throw AppError.unprocessable('This proposal has expired. Please request a revised proposal.');
  }

  // Compute cryptographic SHA-256 of the executed PDF (fallback to canonical breakdown digest if unreachable)
  let documentSha256 = '';
  try {
    const fetchUrl = _resolveInternalFileUrl(entry.proposalUrl);
    if (fetchUrl && /^https?:\/\//i.test(fetchUrl)) {
      const pdfRes = await axios.get(fetchUrl, { responseType: 'arraybuffer', timeout: 5000 });
      documentSha256 = crypto.createHash('sha256').update(Buffer.from(pdfRes.data)).digest('hex');
    }
  } catch (err) {
    logger.warn('Could not fetch original proposal PDF for SHA-256 hashing; falling back to canonical payload digest', { error: err.message });
  }
  if (!documentSha256) {
    documentSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify({
        proposalNumber: entry.proposalNumber,
        quotedAmount: entry.quotedAmount,
        quotedCurrency: entry.quotedCurrency,
        breakdown: entry.breakdown || null,
      }))
      .digest('hex');
  }

  const acceptedAt = new Date();
  let signedPdfUrl = '';
  try {
    const docType = entry.documentType || entry.breakdown?.documentType || 'proposal';
    const breakdown = entry.breakdown || {};
    const signedBuffer = await renderPdf({
      ...breakdown,
      documentType: docType,
      documentNumber: entry.proposalNumber,
      client: {
        firstName: lead.firstName,
        lastName: lead.lastName,
        email: lead.email,
        company: lead.company,
        phone: lead.phone,
        address: breakdown.clientAddress,
        gstin: breakdown.clientGstin,
      },
      projectName: cleanProjectName(breakdown.projectName) || leadProjectName(lead, 'Project Proposal'),
      projectType: lead.projectType || 'webapp',
      quotedAmount: entry.quotedAmount,
      currency: entry.quotedCurrency || breakdown.currency || lead.quotedCurrency || inferLeadCurrency(lead, 'INR'),
      validUntil: entry.validUntil,
      signatureCertificate: {
        signerName: cleanSignature,
        signedAt: acceptedAt.toISOString(),
        signerIp: ip || 'unknown',
        documentSha256,
      },
    });
    const signedName = `signed-${docType}-${lead.leadNumber}-v${entry.version}-${Date.now()}.pdf`;
    signedPdfUrl = await uploadFile(signedBuffer, signedName, 'application/pdf', req || { protocol: 'http', get: () => 'localhost' });
  } catch (err) {
    logger.warn('Failed to generate or upload countersigned PDF certificate', { error: err.message });
  }

  // Update entry tracking
  entry.status = 'accepted';
  entry.acceptedAt = acceptedAt;
  entry.acceptedIp = ip;
  entry.acceptedUserAgent = userAgent;
  entry.acceptedSignature = cleanSignature;
  entry.acceptedConsent = true;
  entry.documentSha256 = documentSha256;
  if (signedPdfUrl) entry.signedPdfUrl = signedPdfUrl;
  entry.message = `[Digital Signature] ${cleanSignature} | SHA256:${documentSha256}${entry.message ? ` | ${entry.message}` : ''}`;

  // Update lead status
  await updateLeadStatus(lead, 'proposal_accepted', `Client signed electronically as "${cleanSignature}" (SHA-256: ${documentSha256.slice(0, 12)}..., IP: ${ip})`, null);

  return { lead, proposalNumber: entry.proposalNumber, documentSha256, signedPdfUrl: entry.signedPdfUrl || entry.proposalUrl, acceptedAt };
}

/** Public method for client-side decline / request changes via accessKey */
export async function clientDeclineProposal(accessKey, { ip, declinedReason = '' } = {}) {
  const cleanReason = String(declinedReason || '').trim();
  if (!cleanReason) {
    throw AppError.badRequest('Please provide a reason or change request note.');
  }

  const lead = await Lead.findOne({ 'proposals.accessKey': accessKey, isDeleted: false });
  if (!lead) throw AppError.notFound('Proposal not found');
  const entry = lead.proposals.find((p) => p.accessKey === accessKey);
  if (!entry) throw AppError.notFound('Proposal version not found');

  if (!['proposal_sent', 'proposal_viewed', 'quotation_sent', 'invoice_sent', 'negotiation'].includes(lead.status)) {
    throw AppError.unprocessable(`This proposal cannot be declined in its current state (status: ${lead.status}).`);
  }

  // Only the live version can be acted on. A revised/accepted/declined version keeps a valid
  // accessKey (old emails still link to it), so check the version itself, not just the lead.
  if (!['sent', 'viewed'].includes(entry.status)) {
    throw AppError.unprocessable(`This proposal version is no longer active (status: ${entry.status}). Please use the latest link you were sent.`);
  }

  entry.status = 'declined';
  entry.declinedReason = cleanReason;
  lead.proposalDeclinedReason = cleanReason;

  await updateLeadStatus(lead, 'proposal_declined', `Client requested changes / declined via secure link (IP: ${ip}): ${cleanReason}`, null);
  return { lead, proposalNumber: entry.proposalNumber };
}

/** Persist and email a formal Tax Invoice / Invoice for a lead */
export async function sendInvoice(leadId, tenantId, invoiceData, sentBy, agentName = '', req = null) {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  if (['archived', 'disqualified', 'spam'].includes(lead.status)) {
    throw AppError.unprocessable(`Cannot issue invoice from status: ${lead.status}`);
  }

  const version = (lead.invoices?.length || 0) + 1;
  const invoiceNumber = invoiceData.invoiceNumber || _formatDocNumber('invoice', lead.leadNumber, version);

  let invoiceUrl = invoiceData.invoiceUrl;
  if (!invoiceUrl) {
    invoiceUrl = await _generateAndStoreProposalPdf(
      { ...invoiceData, documentType: 'invoice', documentNumber: invoiceNumber },
      lead.leadNumber,
      req,
    );
  }

  const invCurrency = invoiceData.quotedCurrency || lead.quotedCurrency || inferLeadCurrency(lead, 'INR');
  lead.invoices.push({
    version,
    invoiceNumber,
    invoiceUrl,
    quotedAmount: invoiceData.quotedAmount,
    quotedCurrency: invCurrency,
    invoiceStatus: invoiceData.invoiceStatus || 'Unpaid',
    dueDate: invoiceData.validUntil,
    sentAt: new Date(),
    sentBy,
    message: invoiceData.message,
    attachmentName: invoiceData.attachmentName,
    breakdown: invoiceData.breakdown,
  });
  lead.invoiceUrl = invoiceUrl;
  lead.invoiceNumber = invoiceNumber;
  lead.invoiceSentAt = new Date();

  if (isValidTransition(lead.status, 'invoice_sent')) {
    await updateLeadStatus(lead, 'invoice_sent', `Invoice ${invoiceNumber} issued (${invCurrency} ${invoiceData.quotedAmount ?? 0})`, sentBy, agentName);
  } else {
    lead.notes.push({
      content: `Invoice ${invoiceNumber} issued (${invCurrency} ${invoiceData.quotedAmount ?? 0})`,
      isInternal: true,
      createdAt: new Date(),
      createdBy: sentBy,
    });
    await lead.save();
  }

  const publicInvoiceUrl = _ensurePublicUrl(invoiceUrl);
  leadEmail.sendProposalEmail(lead, {
    documentType: 'invoice',
    proposalNumber: invoiceNumber,
    proposalUrl: publicInvoiceUrl,
    pdfUrl: publicInvoiceUrl,
    quotedAmount: invoiceData.quotedAmount,
    quotedCurrency: invCurrency,
    validUntil: invoiceData.validUntil,
    message: invoiceData.message || `Please find your formal invoice ${invoiceNumber} attached for review.`,
    attachmentName: invoiceData.attachmentName,
  });

  return { lead, version, invoiceNumber, invoiceUrl: publicInvoiceUrl };
}

export async function trackProposalView(accessKey) {
  const lead = await Lead.findOne({ 'proposals.accessKey': accessKey });
  if (!lead) throw AppError.notFound('Proposal not found');
  const entry = lead.proposals.find((p) => p.accessKey === accessKey);

  if (!entry) throw AppError.notFound('Proposal version not found');
  if (!entry.viewedAt) entry.viewedAt = new Date();
  entry.viewCount = (entry.viewCount || 0) + 1;
  if (!lead.proposalViewedAt) lead.proposalViewedAt = new Date();
  // Opening a superseded link must not flip the lead to "viewed".
  if (lead.status === 'proposal_sent' && ['sent', 'viewed'].includes(entry.status)) {
    lead.status = 'proposal_viewed';
    lead.statusHistory.push({ status: 'proposal_viewed', changedBy: null, changedAt: new Date(), note: 'Auto-tracked via secure view link' });
  }
  await lead.save();
  const targetUrl = entry.signedPdfUrl || entry.proposalUrl;
  return {
    lead,
    proposalUrl: targetUrl,
    internalProposalUrl: _resolveInternalFileUrl(targetUrl),
    attachmentName: entry.attachmentName,
  };
}

// ─── Contract Operations ──────────────────────────────────────────────────────

export async function sendContract(leadId, tenantId, { contractUrl, message, attachmentName, ...rest } = {}, sentBy, agentName = '', req = null) {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  const hasAcceptedProposal = Array.isArray(lead.proposals) && lead.proposals.some((p) => p.status === 'accepted');
  const CONTRACT_ALLOWED = ['proposal_accepted', 'negotiation', 'quotation_sent'];
  if (!CONTRACT_ALLOWED.includes(lead.status) && !(lead.status === 'invoice_sent' && hasAcceptedProposal))
    throw AppError.unprocessable(`Cannot send contract from status: ${lead.status}`);
  let finalContractUrl = contractUrl;
  if (!finalContractUrl) {
    const activeProposal = lead.proposals?.[Math.max(0, (lead.activeProposalVersion || 1) - 1)] || {};
    const contractNum = _formatDocNumber('contract', lead.leadNumber, 1);
    finalContractUrl = await _generateAndStoreProposalPdf(
      {
        ...(activeProposal.breakdown || {}),
        ...rest,
        documentType: 'contract',
        documentNumber: contractNum,
        client: {
          firstName: lead.firstName,
          lastName: lead.lastName,
          email: lead.email,
          company: lead.company,
          phone: lead.phone,
        },
        projectName: cleanProjectName(activeProposal.breakdown?.projectName) || leadProjectName(lead),
        quotedAmount: activeProposal.quotedAmount ?? lead.quotedAmount,
        quotedCurrency: activeProposal.quotedCurrency || lead.quotedCurrency || inferLeadCurrency(lead, 'INR'),
      },
      lead.leadNumber,
      req,
    );
  }
  lead.contractUrl = _ensurePublicUrl(finalContractUrl);
  lead.contractSentBy = sentBy;
  await updateLeadStatus(lead, 'contract_sent', message, sentBy, agentName);
  return lead;
}

export async function signContract(leadId, tenantId, { note, signedDate } = {}, signedBy, agentName = '') {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  if (lead.status !== 'contract_sent')
    throw AppError.unprocessable(`Cannot sign contract from status: ${lead.status}`);
  lead.contractSignedAt = signedDate ? new Date(signedDate) : new Date();
  lead.contractNote = note;
  // Sign contract first (updates to contract_signed)
  await updateLeadStatus(lead, 'contract_signed', note, signedBy, agentName);
  // Then mark as won (updates to won, sending the Win notification)
  await updateLeadStatus(lead, 'won', note, signedBy, agentName);
  return lead;
}

// ─── Deal Outcomes ────────────────────────────────────────────────────────────

export async function markWon(leadId, tenantId, { note, closedRevenue } = {}, closedBy, agentName = '') {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  const WON_ALLOWED = ['proposal_accepted', 'contract_signed', 'negotiation'];
  if (!WON_ALLOWED.includes(lead.status))
    throw AppError.unprocessable(`Cannot mark won from status: ${lead.status}`);
  if (closedRevenue !== undefined) lead.quotedAmount = closedRevenue;
  await updateLeadStatus(lead, 'won', note, closedBy, agentName);
  return lead;
}

export async function markLost(leadId, tenantId, { lostReason, note } = {}, closedBy, agentName = '') {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  const TERMINAL = ['won', 'archived', 'disqualified'];
  if (TERMINAL.includes(lead.status))
    throw AppError.unprocessable(`Cannot mark lost from status: ${lead.status}`);
  await updateLeadStatus(lead, 'lost', lostReason || note, closedBy, agentName);
  return lead;
}

export async function putOnHold(leadId, tenantId, { onHoldReason, resumeDate } = {}, updatedBy) {
  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: false });
  if (!lead) throw AppError.notFound('Lead not found');
  if (resumeDate) lead.resumeDate = new Date(resumeDate);
  if (onHoldReason) lead.onHoldReason = onHoldReason;
  await updateLeadStatus(lead, 'on_hold', onHoldReason, updatedBy);
  return lead;
}

export async function reopenLead(leadId, tenantId, { note } = {}, updatedBy) {
  const lead = await Lead.findOne({ _id: leadId, tenantId });
  if (!lead) throw AppError.notFound('Lead not found');
  const REOPEN_ALLOWED = ['on_hold', 'lost'];
  if (!REOPEN_ALLOWED.includes(lead.status))
    throw AppError.unprocessable(`Use admin endpoint for reopening from status: ${lead.status}`);
  lead.reopenedAt = new Date();
  lead.reopenNote = note;
  lead.isDeleted = false;
  lead.deletedAt = null;
  await updateLeadStatus(lead, 'new', note, updatedBy);
  return lead;
}

export async function forceReopenAdmin(leadId, tenantId, { note } = {}, updatedBy) {
  const lead = await Lead.findOne({ _id: leadId, tenantId });
  if (!lead) throw AppError.notFound('Lead not found');
  lead.reopenedAt = new Date();
  lead.reopenNote = note;
  lead.status = 'new';
  lead.isDeleted = false;
  lead.deletedAt = null;
  lead.disqualifiedAt = null;
  lead.statusHistory.push({ status: 'new', changedBy: updatedBy, changedAt: new Date(), note: `Force-reopened by admin: ${note}` });
  await lead.save();
  return lead;
}

export async function expireProposal(lead) {
  const entry = lead.proposals[lead.activeProposalVersion - 1];
  const reviewUrl = `${DASH}/dashboard/requests/detail/?id=${lead._id}`;
  lead.status = 'proposal_expired';
  if (entry) entry.status = 'expired';
  lead.statusHistory.push({ status: 'proposal_expired', changedAt: new Date(), note: 'Auto-expired by scheduler' });
  await lead.save();
  leadEmail.sendProposalExpired(lead, { proposalNumber: entry?.proposalNumber || '', expiredAt: new Date(), reviewUrl });
  return lead;
}

export async function toggleSpam(leadId, tenantId, updatedBy) {
  const lead = await Lead.findOne({ _id: leadId, tenantId });
  if (!lead) throw AppError.notFound('Lead not found');
  lead.isSpam = !lead.isSpam;
  lead.updatedBy = updatedBy;
  await lead.save();
  return lead;
}

/**
 * Cross-service account-deletion cascade: called by IAM when a staff IAM
 * user is archived or hard-deleted. Previously nothing here reacted at all
 * — a lead stayed assigned to a now-archived account forever, and the daily
 * follow-up-reminder scheduler (leadSchedulerService.runFollowUpReminders)
 * kept emailing on that account's behalf indefinitely since its query only
 * excludes leads where assignedTo doesn't exist.
 *
 * Unassigns rather than reassigns — picking a new owner is a business
 * decision this service has no basis to make; clearing assignedTo just
 * stops the stale automation and leaves the lead visible to whoever
 * re-triages unassigned leads.
 */
export async function unassignLeadsForStaff(iamUserId) {
  const result = await Lead.updateMany(
    { assignedTo: iamUserId },
    { $unset: { assignedTo: '' } },
  );
  return { unassignedCount: result.modifiedCount ?? result.nModified ?? 0 };
}

/**
 * Client self-service: returns only non-deleted leads belonging to the caller's
 * verified email address within the tenant, stripping internal staff-only fields.
 */
export async function getMyLeads(tenantId, email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return [];

  const leads = await Lead.find({
    tenantId,
    isDeleted: false,
    emailHash: blindIndex(normalized),
  }).sort({ createdAt: -1 });

  return leads.map((lead) => {
    const customFields = lead.customFields instanceof Map
      ? Object.fromEntries(lead.customFields.entries())
      : (lead.customFields || {});
    const proposals = Array.isArray(lead.proposals)
      ? lead.proposals.map((p) => ({
          version: p.version,
          proposalNumber: p.proposalNumber,
          proposalUrl: p.proposalUrl,
          accessKey: p.accessKey,
          quotedAmount: p.quotedAmount,
          quotedCurrency: p.quotedCurrency,
          validUntil: p.validUntil,
          sentAt: p.sentAt,
          status: p.status,
          viewCount: p.viewCount,
          message: p.message,
        }))
      : [];

    return {
      id: String(lead._id),
      leadNumberFormatted: lead.leadNumberFormatted,
      firstName: lead.firstName,
      lastName: lead.lastName,
      company: lead.company,
      subject: lead.subject,
      message: lead.message,
      projectType: lead.projectType,
      budget: lead.budget,
      requestedBudgetAmount: lead.requestedBudgetAmount,
      timeline: lead.timeline,
      status: lead.status,
      pipelineStage: lead.pipelineStage,
      proposals,
      activeProposalVersion: lead.activeProposalVersion,
      contractUrl: lead.contractUrl,
      contractSentAt: lead.contractSentAt,
      contractSignedAt: lead.contractSignedAt,
      customFields: {
        services: Array.isArray(customFields.services) ? customFields.services : [],
        attachments: Array.isArray(customFields.attachments) ? customFields.attachments : [],
      },
      createdAt: lead.createdAt,
      updatedAt: lead.updatedAt,
    };
  });
}
