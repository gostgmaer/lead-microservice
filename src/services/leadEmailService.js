/**
 * Lead Email Service
 *
 * RULES:
 * 1. This is the ONLY file that calls POST {EMAIL_SERVICE_URL}/send-email for lead templates.
 * 2. All functions return a Promise — callers MUST NOT await them (fire-and-forget).
 * 3. _dispatch logs errors internally — callers do not need to handle errors.
 */
import { randomUUID } from 'node:crypto';
import { apiCall } from '../lib/axiosCall.js';
import logger from '../utils/logger.js';
import { config } from '../config/index.js';
import Lead from '../models/Lead.js';
import {
  LEAD_RECEIVED, LEAD_ADMIN_NOTIFICATION, LEAD_CONTACT_REPLY, LEAD_STATUS_CHANGED,
  LEAD_FOLLOW_UP_REMINDER, PROJECT_PROPOSAL_EMAIL, LEAD_PROPOSAL_ACCEPTED,
  LEAD_ADMIN_PROPOSAL_ACCEPTED, LEAD_PROPOSAL_DECLINED_ACK, LEAD_ADMIN_PROPOSAL_DECLINED,
  LEAD_PROPOSAL_EXPIRING, LEAD_PROPOSAL_EXPIRED, LEAD_CONTRACT_SENT, LEAD_CONTRACT_SIGNED,
  LEAD_WON_NOTIFICATION, LEAD_LOST_NOTIFICATION,
} from '../email/leadEmailTemplate.js';
import { leadProjectName } from '../utils/projectName.js';

const URL   = config.email.serviceUrl;
const KEY   = config.email.apiKey;
const ADMIN = config.email.adminEmail;
// Optional address shown to customers in the acknowledgement email. Unset = the line is omitted.
const PUBLIC_CONTACT = (process.env.PUBLIC_CONTACT_EMAIL || '').trim();
const DASH  = config.dashboard.url;
const BRAND_NAME = (process.env.AGENCY_NAME || process.env.BRAND_NAME || 'EasyDev').trim();
const APP_NAME = BRAND_NAME;

// tenantId comes from the lead itself (guaranteed present now that
// TENANCY_ENABLED is on) rather than a static default — every caller below
// already has the lead object in scope.
//
// `opts.lead` + `opts.kind` turn on delivery tracking for enquiry emails: one retry,
// and an `emailLog` entry on the lead recording sent/failed. A failure is only ever
// logged and recorded; it never throws, so the stored lead is never lost.
const MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = Number(process.env.LEAD_EMAIL_RETRY_DELAY_MS || 2000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function _recordDelivery(lead, kind, ok, attempts, error) {
  try {
    await Lead.updateOne(
      { _id: lead._id },
      { $push: { emailLog: { kind, status: ok ? 'sent' : 'failed', attempts, error: ok ? undefined : String(error || 'unknown error').slice(0, 300), lastAttemptAt: new Date() } } },
    );
  } catch (err) {
    logger.error(`[leadEmail] could not record delivery status for ${kind}: ${err.message}`);
  }
}

// Scenario-specific sender identities mapped uniformly by purpose so
// notification-service stamps the appropriate EasyDev sender for each flow.
export const EMAIL_SCENARIO_SENDER = {
  [LEAD_RECEIVED]: 'contact',
  [LEAD_CONTACT_REPLY]: 'contact',
  [PROJECT_PROPOSAL_EMAIL]: 'contact',
  [LEAD_CONTRACT_SENT]: 'contact',
  [LEAD_PROPOSAL_DECLINED_ACK]: 'contact',
  [LEAD_STATUS_CHANGED]: 'updates',
  PROJECT_CREATED: 'updates',
  PROJECT_UPDATE: 'updates',
  MILESTONE_COMPLETED: 'updates',
  [LEAD_ADMIN_NOTIFICATION]: 'notifications',
  [LEAD_FOLLOW_UP_REMINDER]: 'notifications',
  [LEAD_ADMIN_PROPOSAL_ACCEPTED]: 'notifications',
  [LEAD_ADMIN_PROPOSAL_DECLINED]: 'notifications',
  [LEAD_PROPOSAL_EXPIRING]: 'notifications',
  [LEAD_PROPOSAL_EXPIRED]: 'notifications',
  [LEAD_WON_NOTIFICATION]: 'notifications',
  [LEAD_LOST_NOTIFICATION]: 'notifications',
  [LEAD_PROPOSAL_ACCEPTED]: 'noreply',
  [LEAD_CONTRACT_SIGNED]: 'noreply',
};

export function resolveSenderForScenario(template, opts = {}) {
  const senders = config.email.senders || {};
  const channel = opts.senderChannel || EMAIL_SCENARIO_SENDER[template] || 'noreply';
  const preset = senders[channel] || senders.noreply || {};
  const from = (opts.from || preset.from || '').trim();
  const fromName = (opts.fromName || preset.fromName || APP_NAME).trim();
  const contactFrom = (senders.contact?.from || '').trim();
  // Customer-facing update & noreply emails direct replies to contact@easydev.in unless overridden.
  const defaultReplyTo = channel === 'notifications' ? '' : contactFrom;
  const replyTo = (opts.replyTo !== undefined ? opts.replyTo : defaultReplyTo || '').trim();
  return { channel, ...(from ? { from } : {}), ...(fromName ? { fromName } : {}), ...(replyTo ? { replyTo } : {}) };
}

async function _dispatch(to, template, data, tenantId, opts = {}) {
  const { lead, kind } = opts;
  const tracked = !!(lead && kind);
  const resolvedTenant = tenantId || config.tenant.defaultTenantId || '';
  const sender = resolveSenderForScenario(template, opts);
  // Include the lead number: a repeat customer's second enquiry is a different email and
  // must not be treated as a duplicate of their first.
  // Everything else gets its own key per send, otherwise the email service drops it as a
  // duplicate of any earlier email of that type to the same person (a revised proposal, a
  // second invoice, the next project update). Scheduled jobs pass `dedupeKey` because they
  // look at the same lead again on every run and must email only once per event.
  const eventKey = opts.dedupeKey || (lead?.leadNumber ? String(lead.leadNumber) : randomUUID());
  const idempotencyKey = `${template.toLowerCase()}-${resolvedTenant}-${to}-${eventKey}`;
  const maxAttempts = tracked ? MAX_ATTEMPTS : 1;
  let attempts = 0;
  let ok = false;
  let lastError = '';

  while (attempts < maxAttempts && !ok) {
    attempts += 1;
    logger.info(`[leadEmail] Dispatching ${template} to ${to} via ${sender.from || 'default'} (attempt ${attempts})`, { idempotencyKey });
    try {
      const result = await apiCall(
        `${URL}/email/send`,
        {
          method: 'POST',
          data: {
            to,
            template,
            data,
            ...(sender.from ? { from: sender.from } : {}),
            ...(sender.fromName ? { fromName: sender.fromName } : {}),
            ...(sender.replyTo ? { replyTo: sender.replyTo } : {}),
          },
        },
        {
          headers: {
            'Content-Type': 'application/json',
            ...(KEY ? { 'x-api-key': KEY } : {}),
            'x-tenant-id': resolvedTenant,
            'x-app-name': APP_NAME,
            'x-app-url': DASH,
            'x-path': '/dashboard',
            'x-idempotency-key': idempotencyKey,
            ...(sender.from ? { 'x-from-email': sender.from } : {}),
            ...(sender.fromName ? { 'x-from-name': sender.fromName } : {}),
            ...(sender.replyTo ? { 'x-reply-to': sender.replyTo } : {}),
          },
        },
      );
      if (result?.error) {
        lastError = result.message || 'email service rejected the request';
        logger.warn(`[leadEmail] ${template} → ${to} failed: ${lastError}`);
      } else {
        ok = true;
        logger.info(`[leadEmail] ${template} successfully handed off to email service for ${to}`);
      }
    } catch (err) {
      lastError = err.message;
      logger.error(`[leadEmail] ${template} → ${to} threw: ${err.message}`);
    }
    if (!ok && attempts < maxAttempts) await sleep(RETRY_DELAY_MS);
  }

  if (tracked) await _recordDelivery(lead, kind, ok, attempts, lastError);
  return ok;
}

// ─── Inbound / Submission ─────────────────────────────────────────────────────

export function sendLeadReceived(lead) {
  return _dispatch(lead.email, LEAD_RECEIVED, {
    firstName: lead.firstName, lastName: lead.lastName,
    leadNumber: lead.leadNumberFormatted, subject: lead.subject,
    projectType: lead.projectType || 'other', budget: lead.budget, timeline: lead.timeline,
    ...(PUBLIC_CONTACT ? { supportEmail: PUBLIC_CONTACT } : {}),
  }, lead.tenantId, { lead, kind: 'customer_acknowledgement' });
}

export function sendAdminLeadNotification(lead) {
  return _dispatch(ADMIN, LEAD_ADMIN_NOTIFICATION, {
    leadNumber: lead.leadNumberFormatted,
    firstName: lead.firstName, lastName: lead.lastName,
    email: lead.email, phone: lead.phone, company: lead.company,
    country: lead.country, website: lead.website, referralSource: lead.referralSource, landingPage: lead.landingPage,
    subject: lead.subject, message: lead.message,
    projectType: lead.projectType || 'other', budget: lead.budget, timeline: lead.timeline,
    source: lead.source, priority: lead.priority, score: lead.score,
    ipAddress: lead.ipAddress, submittedAt: lead.createdAt,
    reviewUrl: `${DASH}/dashboard/requests/detail/?id=${lead._id}`,
  }, lead.tenantId, { lead, kind: 'admin_notification', replyTo: lead.email });
}

// ─── Communication ────────────────────────────────────────────────────────────

export function sendContactReply(lead, { subject, message, agentName, agentEmail, agentTitle }) {
  return _dispatch(lead.email, LEAD_CONTACT_REPLY, {
    firstName: lead.firstName, lastName: lead.lastName,
    leadNumber: lead.leadNumberFormatted, subject, message,
    agentName, agentEmail, agentTitle,
  }, lead.tenantId, { ...(agentEmail ? { replyTo: agentEmail } : {}) });
}

export function sendStatusChanged(lead, { oldStatus, newStatus, note, agentName, ctaUrl }) {
  return _dispatch(lead.email, LEAD_STATUS_CHANGED, {
    firstName: lead.firstName, lastName: lead.lastName,
    leadNumber: lead.leadNumberFormatted, oldStatus, newStatus, note, agentName, ctaUrl,
  }, lead.tenantId);
}

export function sendFollowUpReminder(agentEmail, lead, agent, { followUpDate, daysSinceLastContact, notes, reviewUrl }) {
  return _dispatch(agentEmail, LEAD_FOLLOW_UP_REMINDER, {
    agentName: agent?.firstName || agentEmail,
    leadNumber: lead.leadNumberFormatted,
    leadFirstName: lead.firstName, leadLastName: lead.lastName,
    leadEmail: lead.email, leadCompany: lead.company,
    priority: lead.priority, followUpDate, daysSinceLastContact, notes, reviewUrl,
  }, lead.tenantId, { dedupeKey: `${lead._id}-${followUpDate ? new Date(followUpDate).toISOString() : 'due'}` });
}

// ─── Proposal Lifecycle ───────────────────────────────────────────────────────

export function sendProposalEmail(lead, { documentType = 'proposal', proposalNumber, proposalUrl, pdfUrl, quotedAmount, quotedCurrency, validUntil, message, attachmentName }) {
  const senders = config.email.senders || {};
  const contactEmail = PUBLIC_CONTACT || senders.contact?.from || '';
  const formattedValidUntil = validUntil
    ? (() => {
        const d = new Date(validUntil);
        return Number.isNaN(d.getTime())
          ? String(validUntil)
          : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
      })()
    : 'N/A';
  return _dispatch(lead.email, PROJECT_PROPOSAL_EMAIL, {
    documentType,
    clientName: `${lead.firstName} ${lead.lastName}`,
    projectName: leadProjectName(lead), proposalUrl, pdfUrl, proposalNumber,
    issueDate: new Date().toLocaleDateString(),
    validUntil: formattedValidUntil,
    companyName: APP_NAME,
    ...(contactEmail ? { contactEmail } : {}),
    quotedAmount, quotedCurrency: quotedCurrency || lead.quotedCurrency || 'INR', message, attachmentName,
  }, lead.tenantId);
}

export function sendProposalAccepted(lead, agentName) {
  return _dispatch(lead.email, LEAD_PROPOSAL_ACCEPTED, {
    firstName: lead.firstName, leadNumber: lead.leadNumberFormatted,
    projectName: leadProjectName(lead),
    quotedAmount: lead.quotedAmount ?? 0,
    quotedCurrency: lead.quotedCurrency || 'INR',
    agentName: agentName || `${APP_NAME} Team`,
    companyName: APP_NAME,
  }, lead.tenantId);
}

export function sendAdminProposalAccepted(lead, reviewUrl) {
  return _dispatch(ADMIN, LEAD_ADMIN_PROPOSAL_ACCEPTED, {
    leadNumber: lead.leadNumberFormatted,
    firstName: lead.firstName, lastName: lead.lastName,
    email: lead.email, company: lead.company,
    projectName: leadProjectName(lead), quotedAmount: lead.quotedAmount ?? 0, reviewUrl,
  }, lead.tenantId);
}

export function sendProposalDeclinedAck(lead, agentName) {
  return _dispatch(lead.email, LEAD_PROPOSAL_DECLINED_ACK, {
    firstName: lead.firstName, leadNumber: lead.leadNumberFormatted,
    projectName: leadProjectName(lead),
    agentName: agentName || `${APP_NAME} Team`,
    supportEmail: PUBLIC_CONTACT || ADMIN,
    companyName: APP_NAME,
  }, lead.tenantId);
}

export function sendAdminProposalDeclined(lead, { declinedReason, reviewUrl }) {
  return _dispatch(ADMIN, LEAD_ADMIN_PROPOSAL_DECLINED, {
    leadNumber: lead.leadNumberFormatted,
    firstName: lead.firstName, lastName: lead.lastName,
    email: lead.email, company: lead.company, declinedReason, reviewUrl,
  }, lead.tenantId);
}

export function sendProposalExpiringSoon(lead, { proposalNumber, validUntil, daysRemaining, reviewUrl }) {
  return _dispatch(ADMIN, LEAD_PROPOSAL_EXPIRING, {
    leadNumber: lead.leadNumberFormatted,
    firstName: lead.firstName, lastName: lead.lastName,
    email: lead.email, proposalNumber, validUntil, daysRemaining, reviewUrl,
  }, lead.tenantId, { dedupeKey: `${lead._id}-${proposalNumber}-${validUntil ? new Date(validUntil).toISOString() : ''}` });
}

export function sendProposalExpired(lead, { proposalNumber, expiredAt, reviewUrl }) {
  return _dispatch(ADMIN, LEAD_PROPOSAL_EXPIRED, {
    leadNumber: lead.leadNumberFormatted,
    firstName: lead.firstName, lastName: lead.lastName,
    email: lead.email, proposalNumber, expiredAt, reviewUrl,
  }, lead.tenantId);
}

// ─── Contract Lifecycle ───────────────────────────────────────────────────────

export function sendContractEmail(lead, { contractUrl, message, agentName }) {
  return _dispatch(lead.email, LEAD_CONTRACT_SENT, {
    firstName: lead.firstName, leadNumber: lead.leadNumberFormatted,
    projectName: leadProjectName(lead), contractUrl, message, agentName,
  }, lead.tenantId);
}

export function sendContractSigned(lead, agentName) {
  return Promise.all([
    _dispatch(lead.email, LEAD_CONTRACT_SIGNED, {
      firstName: lead.firstName, leadNumber: lead.leadNumberFormatted,
      projectName: leadProjectName(lead), contractSignedAt: lead.contractSignedAt, agentName,
    }, lead.tenantId, { senderChannel: 'noreply' }),
    _dispatch(ADMIN, LEAD_CONTRACT_SIGNED, {
      firstName: lead.firstName, leadNumber: lead.leadNumberFormatted,
      projectName: leadProjectName(lead), contractSignedAt: lead.contractSignedAt, agentName,
    }, lead.tenantId, { senderChannel: 'notifications' })
  ]);
}

// ─── Deal Outcome ─────────────────────────────────────────────────────────────

export function sendWonNotification(lead, { agentName, reviewUrl }) {
  return _dispatch(ADMIN, LEAD_WON_NOTIFICATION, {
    leadNumber: lead.leadNumberFormatted,
    firstName: lead.firstName, lastName: lead.lastName,
    email: lead.email, company: lead.company, projectName: leadProjectName(lead),
    quotedAmount: lead.quotedAmount, quotedCurrency: lead.quotedCurrency,
    closedAt: new Date(), agentName, reviewUrl,
  }, lead.tenantId);
}

export function sendLostNotification(lead, { lostReason, agentName, reviewUrl }) {
  return _dispatch(ADMIN, LEAD_LOST_NOTIFICATION, {
    leadNumber: lead.leadNumberFormatted,
    firstName: lead.firstName, lastName: lead.lastName,
    email: lead.email, company: lead.company, lostReason, agentName, reviewUrl,
  }, lead.tenantId);
}

// ─── Project Lifecycle ────────────────────────────────────────────────────────

export function sendProjectCreated(project) {
  if (!project?.clientEmail) return Promise.resolve(false);
  return _dispatch(project.clientEmail, 'PROJECT_CREATED', {
    clientName: project.clientName,
    projectTitle: project.title,
    projectNumber: project.projectNumberFormatted,
    projectUrl: `${DASH}/dashboard/projects/detail/?id=${project._id}`,
  }, project.tenantId);
}

export function sendProjectUpdate(project, update) {
  if (!project?.clientEmail) return Promise.resolve(false);
  return _dispatch(project.clientEmail, 'PROJECT_UPDATE', {
    clientName: project.clientName,
    projectTitle: project.title,
    projectNumber: project.projectNumberFormatted,
    updateTitle: update.title,
    summary: update.summary,
    projectUrl: `${DASH}/dashboard/projects/detail/?id=${project._id}`,
  }, project.tenantId);
}

export function sendMilestoneCompleted(project, milestone) {
  if (!project?.clientEmail) return Promise.resolve(false);
  return _dispatch(project.clientEmail, 'MILESTONE_COMPLETED', {
    clientName: project.clientName,
    projectTitle: project.title,
    projectNumber: project.projectNumberFormatted,
    milestoneTitle: milestone.title,
    progress: project.progress,
    projectUrl: `${DASH}/dashboard/projects/detail/?id=${project._id}`,
  }, project.tenantId);
}
