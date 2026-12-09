import mongoose from 'mongoose';
import Counter from './Counter.js';
import { encrypt, decrypt, blindIndex } from '../utils/encryption.js';
import {
  derivePriority, ACTIVITY_LIMIT, buildSearchConditions, QUALIFICATION_OUTCOMES, SUITABILITY, FEASIBILITY, DECISION_MAKER,
} from '../utils/leadRules.js';

// ─── Enum constants ───────────────────────────────────────────────────────────

export const STATUS_ENUM = [
  'new', 'reviewing', 'contacted', 'qualified', 'disqualified',
  'proposal_draft', 'proposal_sent', 'proposal_viewed',
  'proposal_accepted', 'proposal_declined', 'proposal_revised',
  'proposal_expired', 'quotation_sent', 'invoice_sent', 'negotiation', 'contract_sent', 'contract_signed',
  'won', 'lost', 'on_hold', 'archived',
];

export const PRIORITY_ENUM = ['low', 'medium', 'high', 'urgent'];
// Real ₹ ranges matching the marketing intake form's budget picker (see
// UI/easydev/lib/contact-data.ts BUDGET_RANGES) — previously this enum used
// a much smaller, unrelated scale (under-5k..over-100k) that the frontend's
// mapBudget() silently collapsed real ₹50k-1.5L+ selections into, understating
// customer budgets by ~10x in scoring, priority, and every display of `budget`.
export const BUDGET_ENUM = ['under-50k', '50k-150k', '150k-500k', '500k-1500k', 'over-1500k', 'not-sure'];
export const TIMELINE_ENUM = ['asap', '1-month', '2-3months', '3-6months', '6months+', 'flexible'];
export const PROJECT_TYPE_ENUM = [
  'website', 'webapp', 'mobile', 'ecommerce', 'redesign', 'maintenance', 'consulting', 'other',
  // Agency service lines (added with the agency-site lead capture).
  'ai_automation', 'ai_agents', 'api_integration', 'dedicated_development',
];
export const SOURCE_ENUM = ['website', 'referral', 'social', 'email', 'api', 'import', 'manual', 'other'];
export const CATEGORY_ENUM = ['General Inquiry', 'Technical Support', 'Sales', 'Partnership', 'Feedback', 'Career', 'Other'];
export const CONTACT_METHOD_ENUM = ['email', 'phone', 'whatsapp', 'any'];
// Which brand/site the lead came in through, so kishor (portfolio) vs easydev
// (agency site) inquiries can be distinguished, filtered and reported on.
export const BRAND_ENUM = ['easydev', 'kishor'];

// ─── Sub-schemas ─────────────────────────────────────────────────────────────

const proposalSchema = new mongoose.Schema({
  version:         { type: Number, required: true },
  proposalNumber:  { type: String },
  documentType:    { type: String, enum: ['proposal', 'quotation', 'invoice', 'contract'], default: 'proposal' },
  proposalUrl:     { type: String, required: true },
  signedPdfUrl:    { type: String },
  documentSha256:  { type: String },
  accessKey:       { type: String, unique: true, sparse: true }, // Secure unguessable token for public viewing
  quotedAmount:    { type: Number },
  quotedCurrency:  { type: String, default: 'USD' },
  // Itemized price breakdown (development line items, launch cost, hosting/
  // maintenance figures, term, discount, GST) used to render the PDF at send
  // time. Previously this was transient — only quotedAmount was persisted, so
  // the breakdown could never be shown again in the UI or proposal history.
  // Mixed because the shape is frontend-editable and varies by document type
  // (proposal/contract vs quotation/invoice) — same pattern as customFields.
  breakdown:       { type: mongoose.Schema.Types.Mixed },
  validUntil:      { type: Date },
  sentAt:          { type: Date },
  sentBy:          { type: String },
  viewedAt:        { type: Date },
  viewCount:       { type: Number, default: 0 },
  status:          { type: String, enum: ['draft', 'sent', 'viewed', 'accepted', 'declined', 'revised', 'expired'], default: 'draft' },
  declinedReason:  { type: String },
  revisionNote:    { type: String },
  message:         { type: String },
  attachmentName:  { type: String },
  acceptedAt:        { type: Date },
  acceptedIp:        { type: String },
  acceptedUserAgent: { type: String },
  acceptedSignature: { type: String },
  acceptedConsent:   { type: Boolean, default: false },
  createdAt:       { type: Date, default: Date.now },
}, { _id: true });

const invoiceSchema = new mongoose.Schema({
  version:        { type: Number, required: true },
  invoiceNumber:  { type: String, required: true },
  invoiceUrl:     { type: String, required: true },
  quotedAmount:   { type: Number },
  quotedCurrency: { type: String, default: 'USD' },
  invoiceStatus:  { type: String, enum: ['unpaid', 'paid', 'partial', 'Unpaid', 'Paid', 'Partial'], default: 'Unpaid' },
  dueDate:        { type: Date },
  sentAt:         { type: Date, default: Date.now },
  sentBy:         { type: String },
  message:        { type: String },
  attachmentName: { type: String },
  breakdown:      { type: mongoose.Schema.Types.Mixed },
}, { _id: true });

const noteSchema = new mongoose.Schema({
  content:    { type: String, required: true, maxlength: 2000 },
  createdBy:  { type: String },
  createdAt:  { type: Date, default: Date.now },
  isInternal: { type: Boolean, default: false },
}, { _id: true });

const statusHistorySchema = new mongoose.Schema({
  status:        { type: String },
  pipelineStage: { type: String },
  changedBy:     { type: String },
  changedAt:     { type: Date, default: Date.now },
  note:          { type: String },
}, { _id: true });

const attachmentSchema = new mongoose.Schema({
  fileId:     { type: String, required: true },
  filename:   { type: String, required: true },
  url:        { type: String, required: true },
  mimetype:   { type: String },
  size:       { type: Number },
  uploadedAt: { type: Date, default: Date.now },
  uploadedBy: { type: String },
}, { _id: true });

// Scheduled follow-ups (the source of truth; `nextFollowUp` is kept in sync with
// the earliest pending entry so existing dashboards and the scheduler keep working).
const followUpSchema = new mongoose.Schema({
  dueAt:           { type: Date, required: true },
  note:            { type: String, maxlength: 1000 },
  status:          { type: String, enum: ['pending', 'completed'], default: 'pending' },
  completedAt:     { type: Date },
  completedBy:     { type: String },
  completionNote:  { type: String, maxlength: 1000 },
  rescheduleCount: { type: Number, default: 0 },
  createdBy:       { type: String },
  createdAt:       { type: Date, default: Date.now },
}, { _id: true });

// Append-only audit trail of administrative changes (who, what, when). Stores
// short summaries only, never message bodies or contact details.
const activitySchema = new mongoose.Schema({
  type:    { type: String, required: true },
  actor:   { type: String },
  summary: { type: String, maxlength: 300 },
  at:      { type: Date, default: Date.now },
}, { _id: true });

// One entry per outbound lead email, so a failed notification is visible and the
// lead itself is never lost when the email provider is down.
const emailLogSchema = new mongoose.Schema({
  kind:          { type: String, required: true },
  status:        { type: String, enum: ['sent', 'failed'], required: true },
  attempts:      { type: Number, default: 1 },
  error:         { type: String, maxlength: 300 },
  lastAttemptAt: { type: Date, default: Date.now },
}, { _id: true });

// Manual qualification checklist. Recording values never changes `status` by itself.
const qualificationSchema = new mongoose.Schema({
  requirementUnderstood: { type: Boolean },
  budgetSuitability:     { type: String, enum: SUITABILITY },
  feasibility:           { type: String, enum: FEASIBILITY },
  timelineSuitability:   { type: String, enum: SUITABILITY },
  decisionMaker:         { type: String, enum: DECISION_MAKER },
  nextAction:            { type: String, maxlength: 500 },
  outcome:               { type: String, enum: QUALIFICATION_OUTCOMES },
  updatedBy:             { type: String },
  updatedAt:             { type: Date },
}, { _id: false });

// ─── Main schema ──────────────────────────────────────────────────────────────

const leadSchema = new mongoose.Schema(
  {
    tenantId:   { type: String, required: true, trim: true, index: true },
    leadNumber: { type: Number },
    externalId: { type: String },

    firstName: { type: String, required: true, trim: true },
    lastName:  { type: String, required: true, trim: true },
    email:     { type: String, required: true, lowercase: true, trim: true, get: decrypt, set: encrypt },
    phone:     { type: String, trim: true, get: decrypt, set: encrypt },
    // Blind index of the email for exact-match search (the email itself is encrypted).
    emailHash: { type: String, select: false },
    company:   { type: String, trim: true },
    jobTitle:  { type: String },
    website:   { type: String },
    linkedIn:  { type: String },
    country:   { type: String },
    city:      { type: String },
    timezone:  { type: String },

    status:                 { type: String, enum: STATUS_ENUM, default: 'new', index: true },
    pipelineStage:          { type: String, default: 'New' },
    priority:               { type: String, enum: PRIORITY_ENUM, default: 'medium' },
    score:                  { type: Number, default: 0, min: 0, max: 100 },
    qualifiedAt:            { type: Date },
    disqualifiedAt:         { type: Date },
    disqualificationReason: { type: String },
    onHoldAt:               { type: Date },
    onHoldReason:           { type: String },
    resumeDate:             { type: Date },
    reopenedAt:             { type: Date },
    reopenNote:             { type: String },

    subject:      { type: String, required: true, trim: true },
    message:      { type: String, required: true, maxlength: 5000, get: decrypt, set: encrypt },
    projectType:  { type: String, enum: PROJECT_TYPE_ENUM },
    budget:       { type: String, enum: BUDGET_ENUM },
    // Exact price the requester entered on the intake form, distinct from the
    // bucketed `budget` range enum above — feeds the Price Breakdown modal's
    // starting amount so staff aren't guessing from a range.
    requestedBudgetAmount: { type: Number, min: 0 },
    timeline:     { type: String, enum: TIMELINE_ENUM },
    requirements: { type: [String] },
    category:     { type: String, enum: CATEGORY_ENUM },

    attachments: { type: [attachmentSchema], default: [] },

    assignedTo: { type: String, ref: 'User' },
    assignedAt: { type: Date },
    ownedBy:    { type: String },

    notes:           { type: [noteSchema], default: [] },
    statusHistory:   { type: [statusHistorySchema], default: [] },
    lastContactedAt: { type: Date },
    nextFollowUp:    { type: Date },
    followUpCount:   { type: Number, default: 0 },

    proposals:              { type: [proposalSchema], default: [] },
    activeProposalVersion:  { type: Number, default: 0 },
    proposalUrl:            { type: String },
    quotedAmount:           { type: Number },
    quotedCurrency:         { type: String, default: 'USD' },
    quotedAt:               { type: Date },
    quotedBy:               { type: String },
    proposalSentAt:         { type: Date },
    proposalViewedAt:       { type: Date },
    proposalAcceptedAt:     { type: Date },
    proposalDeclinedAt:     { type: Date },
    proposalDeclinedReason: { type: String },
    proposalExpiresAt:      { type: Date },
    proposalRevisionCount:  { type: Number, default: 0 },

    contractUrl:      { type: String },
    contractSentAt:   { type: Date },
    contractSentBy:   { type: String },
    contractSignedAt: { type: Date },
    contractNote:     { type: String },

    invoices:         { type: [invoiceSchema], default: [] },
    invoiceUrl:       { type: String },
    invoiceNumber:    { type: String },
    invoiceSentAt:    { type: Date },

    source:      { type: String, enum: SOURCE_ENUM, default: 'website' },
    // Brand/site of origin — defaults to easydev; portfolio submissions set 'kishor'.
    brand:       { type: String, enum: BRAND_ENUM, default: 'easydev', index: true },
    medium:      { type: String },
    campaign:    { type: String },
    referrer:    { type: String },
    utmSource:   { type: String },
    utmMedium:   { type: String },
    utmCampaign: { type: String },
    utmContent:  { type: String },
    utmTerm:     { type: String },
    landingPage: { type: String },
    // Free-text "how did you hear about us" answer from the enquiry form.
    referralSource: { type: String, maxlength: 200 },

    gdprConsent:            { type: Boolean, default: false },
    gdprConsentAt:          { type: Date },
    gdprVersion:            { type: String },
    marketingConsent:       { type: Boolean, default: false },
    preferredContactMethod: { type: String, enum: CONTACT_METHOD_ENUM, default: 'email' },
    preferredContactTime:   { type: String },

    customFields: { type: Map, of: mongoose.Schema.Types.Mixed },

    qualification: { type: qualificationSchema },
    followUps:     { type: [followUpSchema], default: [] },
    activity:      { type: [activitySchema], default: [] },
    emailLog:      { type: [emailLogSchema], default: [] },
    // Hash of email + message + project type; used to ignore accidental double submissions.
    submissionFingerprint: { type: String },
    tags:         { type: [String], index: true },
    labels:       { type: [String] },
    siteKey:      { type: String },

    ipAddress: { type: String },
    userAgent: { type: String },
    isSpam:    { type: Boolean, default: false, index: true },
    spamScore: { type: Number },

    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date },
    deletedBy: { type: String },

    createdBy: { type: String },
    updatedBy: { type: String },
  },
  { timestamps: true, toJSON: { virtuals: true, getters: true }, toObject: { virtuals: true, getters: true } },
);

// ─── Indexes ──────────────────────────────────────────────────────────────────
leadSchema.index({ tenantId: 1, email: 1 });
leadSchema.index({ tenantId: 1, emailHash: 1 });
leadSchema.index({ tenantId: 1, status: 1 });
// SCHEMA FIX: Add compound index for proposal expiry sweep queries
// Allows efficient filtering of leads with expired proposals
leadSchema.index({ tenantId: 1, status: 1, proposalExpiresAt: 1 });
leadSchema.index({ tenantId: 1, createdAt: -1 });
leadSchema.index({ tenantId: 1, isDeleted: 1 });
leadSchema.index({ tenantId: 1, proposalExpiresAt: 1 });
leadSchema.index({ tenantId: 1, nextFollowUp: 1 });
leadSchema.index({ tenantId: 1, submissionFingerprint: 1, createdAt: -1 });
leadSchema.index({ tenantId: 1, 'followUps.status': 1, 'followUps.dueAt': 1 });
leadSchema.index({ tenantId: 1, resumeDate: 1 });
leadSchema.index({ tenantId: 1, assignedTo: 1 });
leadSchema.index({ tenantId: 1, score: -1 });
leadSchema.index({ tenantId: 1, leadNumber: 1 }, { unique: true });
leadSchema.index(
  { firstName: 'text', lastName: 'text', email: 'text', company: 'text', subject: 'text' },
  { name: 'lead_text_search' }
);

// ─── Format Helper ────────────────────────────────────────────────────────────
export function formatLeadNumber(leadNumber, createdAt) {
  const date = createdAt ? new Date(createdAt) : new Date();
  const yyyy = date.getFullYear();
  const dd = String(date.getDate()).padStart(2, '0');
  const num = String(leadNumber).padStart(5, '0');
  return `EASY-${yyyy}-${dd}-${num}`;
}

// ─── Virtuals ─────────────────────────────────────────────────────────────────
leadSchema.virtual('leadNumberFormatted').get(function () {
  return formatLeadNumber(this.leadNumber, this.createdAt);
});
leadSchema.virtual('fullName').get(function () {
  return `${this.firstName} ${this.lastName}`;
});

// ─── Pre-save hook ────────────────────────────────────────────────────────────
leadSchema.pre('save', async function (next) {
  if (this.isNew) {
    this.leadNumber = await Counter.nextSequence(`lead_${this.tenantId}`);
  }
  // Suggested priority is derived ONCE, when the lead is created. It used to be
  // recomputed on every save, which silently overwrote any priority a team member set.
  if (this.isNew || this.isModified('email')) {
    this.emailHash = blindIndex(this.email);
  }
  if (this.isNew) {
    this.priority = derivePriority({ budget: this.budget, timeline: this.timeline });
  }
  this.score = Lead.computeLeadScore(this);
  next();
});

// ─── Instance Methods ──────────────────────────────────────────────────────
/** Appends an audit entry (capped). Call before save(); never pass message bodies or contact details. */
leadSchema.methods.logActivity = function (type, actor, summary) {
  this.activity.push({ type, actor: actor ? String(actor) : undefined, summary: summary ? String(summary).slice(0, 300) : undefined, at: new Date() });
  if (this.activity.length > ACTIVITY_LIMIT) this.activity = this.activity.slice(-ACTIVITY_LIMIT);
};

// ─── Static Methods ───────────────────────────────────────────────────────────

leadSchema.statics.computeLeadScore = function (lead) {
  let score = 0;
  const budgetMap = { 'over-1500k': 30, '500k-1500k': 25, '150k-500k': 18, '50k-150k': 12 };
  score += budgetMap[lead.budget] ?? 2;
  const timelineMap = { asap: 20, '1-month': 16, '2-3months': 12, '3-6months': 8 };
  score += timelineMap[lead.timeline] ?? 3;
  if (lead.phone) score += 8;
  if (lead.company) score += 8;
  if (lead.projectType) score += 5;
  if (lead.requirements && lead.requirements.length > 0) score += 5;
  if (lead.website) score += 3;
  if (lead.linkedIn) score += 2;
  if (lead.attachments && lead.attachments.length > 0) score += 10;
  if (lead.followUpCount >= 2) score += 5;
  if (lead.marketingConsent === true) score += 4;
  return Math.min(100, score);
};

leadSchema.statics.paginate = async function (query = {}, { page = 1, limit = 20, sort = { createdAt: -1 }, populate = [] } = {}) {
  const skip = (page - 1) * limit;
  const [docs, total] = await Promise.all([
    this.find(query).sort(sort).skip(skip).limit(limit).populate(populate),
    this.countDocuments(query),
  ]);
  const pages = Math.ceil(total / limit);
  return { docs, total, page, pages, limit, hasNext: page < pages, hasPrev: page > 1 };
};

leadSchema.statics.searchLeads = async function ({ tenantId, q, status, priority, source, tags, dateFrom, dateTo, assignedTo } = {}) {
  const query = { tenantId, isDeleted: false };
  if (status) query.status = status;
  if (priority) query.priority = priority;
  if (source) query.source = source;
  if (assignedTo) query.assignedTo = assignedTo;
  if (tags && tags.length) query.tags = { $in: Array.isArray(tags) ? tags : tags.split(',') };
  if (dateFrom || dateTo) {
    query.createdAt = {};
    if (dateFrom) query.createdAt.$gte = new Date(dateFrom);
    if (dateTo) query.createdAt.$lte = new Date(dateTo);
  }
  const searchConditions = buildSearchConditions(q, { emailHashOf: blindIndex });
  if (searchConditions) query.$or = searchConditions;
  return this.find(query).sort({ createdAt: -1 }).limit(200);
};

leadSchema.statics.getDashboardStats = async function (tenantId, { from, to } = {}) {
  const base = { tenantId, isDeleted: false };
  // Optional submission-date range (inclusive). Metrics are always computed from real records.
  if (from || to) {
    base.createdAt = {};
    if (from) base.createdAt.$gte = new Date(from);
    if (to) base.createdAt.$lte = new Date(to);
  }
  const openStatuses = { $nin: ['won', 'lost', 'archived', 'disqualified'] };
  const awaitingFollowUp = await this.countDocuments({ ...base, nextFollowUp: { $lte: new Date() }, status: openStatuses });
  const [counts, priorityCounts, sourceCounts, projectTypeCounts, tagCounts, aggData] = await Promise.all([
    this.aggregate([{ $match: base }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    this.aggregate([{ $match: base }, { $group: { _id: '$priority', count: { $sum: 1 } } }]),
    this.aggregate([{ $match: base }, { $group: { _id: '$source', count: { $sum: 1 } } }]),
    this.aggregate([{ $match: base }, { $group: { _id: '$projectType', count: { $sum: 1 } } }]),
    this.aggregate([
      { $match: { ...base, tags: { $exists: true, $ne: [] } } },
      { $unwind: '$tags' },
      { $group: { _id: '$tags', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]),
    this.aggregate([
      { $match: base },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          avgScore: { $avg: '$score' },
          avgQuoted: { $avg: '$quotedAmount' },
          totalWonRevenue: { $sum: { $cond: [{ $eq: ['$status', 'won'] }, { $ifNull: ['$quotedAmount', 0] }, 0] } },
        },
      },
    ]),
  ]);

  const statusMap = Object.fromEntries(counts.map((c) => [c._id, c.count]));
  const total = aggData[0]?.total || 0;
  const won = statusMap['won'] || 0;
  const proposalStatuses = ['proposal_draft', 'proposal_sent', 'proposal_viewed', 'proposal_accepted', 'proposal_declined', 'proposal_revised', 'proposal_expired'];
  const inProposalStage = proposalStatuses.reduce((a, s) => a + (statusMap[s] || 0), 0);
  const inContractStage = (statusMap['contract_sent'] || 0) + (statusMap['contract_signed'] || 0);

  return {
    overview: {
      total,
      new: statusMap['new'] || 0,
      reviewing: statusMap['reviewing'] || 0,
      awaitingFollowUp,
      proposalsSent: statusMap['proposal_sent'] || 0,
      negotiation: statusMap['negotiation'] || 0,
      contacted: statusMap['contacted'] || 0,
      qualified: statusMap['qualified'] || 0,
      inProposalStage,
      inContractStage,
      won,
      lost: statusMap['lost'] || 0,
      onHold: statusMap['on_hold'] || 0,
      archived: statusMap['archived'] || 0,
      conversionRate: total ? `${((won / total) * 100).toFixed(2)}%` : '0.00%',
    },
    proposalFunnel: {
      draft: statusMap['proposal_draft'] || 0,
      sent: statusMap['proposal_sent'] || 0,
      viewed: statusMap['proposal_viewed'] || 0,
      accepted: statusMap['proposal_accepted'] || 0,
      declined: statusMap['proposal_declined'] || 0,
      revised: statusMap['proposal_revised'] || 0,
      expired: statusMap['proposal_expired'] || 0,
      viewRate: statusMap['proposal_sent'] ? `${(((statusMap['proposal_viewed'] || 0) / statusMap['proposal_sent']) * 100).toFixed(2)}%` : '0.00%',
      acceptanceRate: inProposalStage ? `${(((statusMap['proposal_accepted'] || 0) / inProposalStage) * 100).toFixed(2)}%` : '0.00%',
      declineRate: inProposalStage ? `${(((statusMap['proposal_declined'] || 0) / inProposalStage) * 100).toFixed(2)}%` : '0.00%',
    },
    byPriority: Object.fromEntries(priorityCounts.map((c) => [c._id, c.count])),
    bySource: Object.fromEntries(sourceCounts.map((c) => [c._id, c.count])),
    byProjectType: Object.fromEntries(projectTypeCounts.map((c) => [c._id, c.count])),
    averageScore: Math.round(aggData[0]?.avgScore || 0),
    averageQuotedAmount: Math.round(aggData[0]?.avgQuoted || 0),
    totalWonRevenue: aggData[0]?.totalWonRevenue || 0,
    topTags: tagCounts.map((c) => ({ tag: c._id, count: c.count })),
  };
};

leadSchema.statics.bulkUpdateStatus = async function (ids, updates, updatedBy) {
  return this.updateMany({ _id: { $in: ids } }, { $set: { ...updates, updatedBy } });
};

leadSchema.statics.countByTenant = function (tenantId) {
  return this.countDocuments({ tenantId, isDeleted: false });
};

leadSchema.statics.findDueForFollowUp = function (tenantId) {
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  return this.find({ tenantId, isDeleted: false, nextFollowUp: { $lte: today }, status: { $nin: ['won', 'lost', 'archived', 'disqualified'] } });
};

leadSchema.statics.findExpiredProposals = function (tenantId) {
  return this.find({
    tenantId,
    isDeleted: false,
    status: { $in: ['proposal_sent', 'proposal_viewed'] },
    proposalExpiresAt: { $lt: new Date() },
  });
};

leadSchema.statics.exportToCSV = async function (tenantId, filters = {}) {
  const leads = await this.find({ tenantId, isDeleted: false, ...filters }).lean();
  return leads.map((l) => ({
    leadNumber: formatLeadNumber(l.leadNumber, l.createdAt),
    firstName: l.firstName, lastName: l.lastName,
    email: l.email, phone: l.phone || '', company: l.company || '',
    jobTitle: l.jobTitle || '', subject: l.subject,
    status: l.status, priority: l.priority, score: l.score,
    budget: l.budget || '', timeline: l.timeline || '', projectType: l.projectType || '',
    source: l.source || '', tags: (l.tags || []).join(';'),
    quotedAmount: l.quotedAmount || '', quotedCurrency: l.quotedCurrency || 'USD',
    pipelineStage: l.pipelineStage || '', createdAt: l.createdAt, updatedAt: l.updatedAt,
  }));
};

leadSchema.statics.getProposalFunnelStats = async function (tenantId) {
  const base = { tenantId, isDeleted: false };
  const now = new Date();
  const [statusCounts, expiringSoon, declineReasons, avgData] = await Promise.all([
    this.aggregate([{ $match: base }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    this.find({ tenantId, isDeleted: false, status: { $in: ['proposal_sent', 'proposal_viewed'] }, proposalExpiresAt: { $gte: now, $lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) } })
      .select('leadNumber firstName email proposalExpiresAt createdAt').lean(),
    this.aggregate([
      { $match: { ...base, proposalDeclinedReason: { $exists: true, $ne: '' } } },
      { $group: { _id: '$proposalDeclinedReason', count: { $sum: 1 } } },
      { $sort: { count: -1 } }, { $limit: 10 },
    ]),
    this.aggregate([
      { $match: { ...base, status: 'proposal_accepted', proposalAcceptedAt: { $exists: true }, proposalSentAt: { $exists: true } } },
      { $group: { _id: null, avgDaysToAccept: { $avg: { $divide: [{ $subtract: ['$proposalAcceptedAt', '$proposalSentAt'] }, 86400000] } }, avgRevisionCount: { $avg: '$proposalRevisionCount' } } },
    ]),
  ]);
  const sm = Object.fromEntries(statusCounts.map((c) => [c._id, c.count]));
  const sent = sm['proposal_sent'] || 0;
  const viewed = sm['proposal_viewed'] || 0;
  const accepted = sm['proposal_accepted'] || 0;
  const declined = sm['proposal_declined'] || 0;
  const expired = sm['proposal_expired'] || 0;
  const totalSent = sent + viewed + accepted + declined + expired;
  return {
    totalProposalsSent: totalSent,
    viewRate: totalSent ? `${((viewed / totalSent) * 100).toFixed(2)}%` : '0.00%',
    acceptanceRate: totalSent ? `${((accepted / totalSent) * 100).toFixed(2)}%` : '0.00%',
    declineRate: totalSent ? `${((declined / totalSent) * 100).toFixed(2)}%` : '0.00%',
    expiryRate: totalSent ? `${((expired / totalSent) * 100).toFixed(2)}%` : '0.00%',
    avgDaysToAccept: Math.round(avgData[0]?.avgDaysToAccept || 0),
    avgRevisionCount: Math.round(avgData[0]?.avgRevisionCount || 0),
    expiringSoon: expiringSoon.map((l) => ({
      leadId: l._id,
      leadNumber: formatLeadNumber(l.leadNumber, l.createdAt),
      firstName: l.firstName, email: l.email, validUntil: l.proposalExpiresAt,
      daysRemaining: Math.ceil((new Date(l.proposalExpiresAt) - now) / 86400000),
    })),
    topDeclineReasons: declineReasons.map((r) => ({ reason: r._id, count: r.count })),
  };
};

const Lead = mongoose.models.Lead || mongoose.model('Lead', leadSchema);
export default Lead;
