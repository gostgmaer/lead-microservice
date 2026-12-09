/**
 * Proposal Controller
 * Handles: send, resend, revise, accept, decline, history, view tracking, expiring
 */
import axios from 'axios';
import * as leadService from '../../services/leadService.js';
import Lead from '../../models/Lead.js';
import { catchAsync } from '../../middleware/errorHandler.js';
import { sendSuccess, sendCreated } from '../../utils/responseHelper.js';
import { runProposalExpiryCheck } from '../../services/leadSchedulerService.js';
import logger from '../../utils/logger.js';

// POST /api/leads/:id/proposal
export const sendProposal = catchAsync(async (req, res) => {
  const agentName = req.user.name || req.user.email;
  const lead = await leadService.sendProposal(req.params.id, req.tenantId, req.body, req.user.id, agentName, req);
  const activeEntry = lead.proposals[lead.activeProposalVersion - 1];
  return sendCreated(res, { data: { version: activeEntry.version, proposalNumber: activeEntry.proposalNumber }, message: 'Proposal sent' });
});

// POST /api/leads/:id/proposal/resend
export const resendProposal = catchAsync(async (req, res) => {
  const { message: messageOverride } = req.body;
  const agentName = req.user.name || req.user.email;
  const { version, proposalNumber } = await leadService.resendProposal(req.params.id, req.tenantId, messageOverride, req.user.id, agentName);
  return sendSuccess(res, { data: { version, proposalNumber }, message: 'Proposal resent' });
});

// POST /api/leads/:id/proposal/revise
export const reviseProposal = catchAsync(async (req, res) => {
  const agentName = req.user.name || req.user.email;
  const { version, proposalNumber } = await leadService.reviseProposal(req.params.id, req.tenantId, req.body, req.user.id, agentName, req);
  return sendSuccess(res, { data: { version, proposalNumber }, message: 'Proposal revised and sent' });
});

// PATCH /api/leads/:id/proposal/accept
export const acceptProposal = catchAsync(async (req, res) => {
  const agentName = req.user.name || req.user.email;
  const lead = await leadService.acceptProposal(req.params.id, req.tenantId, { note: req.body.note }, req.user.id, agentName);
  return sendSuccess(res, { data: { nextStep: `Send contract via POST /api/leads/${lead._id}/contract` }, message: 'Proposal accepted' });
});

// PATCH /api/leads/:id/proposal/decline
export const declineProposal = catchAsync(async (req, res) => {
  const { declinedReason, note } = req.body;
  const agentName = req.user.name || req.user.email;
  await leadService.declineProposal(req.params.id, req.tenantId, { declinedReason, note }, req.user.id, agentName);
  return sendSuccess(res, { data: { nextStep: `Consider revising — POST /api/leads/${req.params.id}/proposal/revise` }, message: 'Proposal declined' });
});

// GET /api/leads/:id/proposal/history
export const getProposalHistory = catchAsync(async (req, res) => {
  const lead = await leadService.getLeadById(req.params.id, req.tenantId);
  const now = new Date();
  const proposals = lead.proposals
    .sort((a, b) => a.version - b.version)
    .map((p) => ({
      ...p.toObject(),
      isActive: p.version === lead.activeProposalVersion,
      isExpired: (p.status === 'sent' || p.status === 'viewed') && p.validUntil && new Date(p.validUntil) < now,
    }));
  return sendSuccess(res, { data: { proposals, activeVersion: lead.activeProposalVersion, totalVersions: lead.proposals.length }, message: 'Proposal history' });
});

// GET /api/leads/:id/proposal/:version
export const getProposalVersion = catchAsync(async (req, res) => {
  const lead = await leadService.getLeadById(req.params.id, req.tenantId);
  const entry = lead.proposals.find((p) => p.version === parseInt(req.params.version));
  if (!entry) return res.status(404).json({ success: false, message: 'Proposal version not found' });
  return sendSuccess(res, { data: entry, message: 'Proposal version' });
});

// GET /api/leads/proposal/info/:accessKey — public read-only summary + status
export const getPublicProposalInfoByKey = catchAsync(async (req, res) => {
  const data = await leadService.getPublicProposalInfo(req.params.accessKey);
  return sendSuccess(res, { data, message: 'Proposal details' });
});

// GET /api/leads/proposal/view/:accessKey — public, secure tracking
export const trackProposalViewByKey = catchAsync(async (req, res) => {
  const { proposalUrl, internalProposalUrl, attachmentName } = await leadService.trackProposalView(req.params.accessKey);
  try {
    const upstream = await axios.get(internalProposalUrl || proposalUrl, { responseType: 'stream', timeout: 15000 });
    const safeName = String(attachmentName || 'proposal.pdf').replace(/[\r\n"\\]/g, '_');
    res.setHeader('Content-Type', upstream.headers['content-type'] || 'application/pdf');
    if (upstream.headers['content-length']) {
      res.setHeader('Content-Length', upstream.headers['content-length']);
    }
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'no-store');
    upstream.data.pipe(res);
  } catch (err) {
    logger.warn('Failed to stream proposal PDF directly, falling back to redirect', { error: err.message });
    return res.redirect(302, proposalUrl);
  }
});

// PATCH /api/leads/proposal/accept/:accessKey — public, client-side acceptance
export const clientAcceptProposal = catchAsync(async (req, res) => {
  const { signatureName, consentAccepted } = req.body;
  const result = await leadService.clientAcceptProposal(req.params.accessKey, {
    ip: req.ip,
    userAgent: req.headers['user-agent'],
    signatureName,
    consentAccepted,
    req,
  });
  return sendSuccess(res, {
    data: {
      proposalNumber: result.proposalNumber,
      documentSha256: result.documentSha256,
      signedPdfUrl: result.signedPdfUrl,
      acceptedAt: result.acceptedAt,
    },
    message: `Proposal ${result.proposalNumber} has been successfully accepted. We will contact you shortly.`,
  });
});

// PATCH /api/leads/proposal/decline/:accessKey — public, client-side decline / request changes
export const clientDeclineProposal = catchAsync(async (req, res) => {
  const { declinedReason } = req.body;
  const { proposalNumber } = await leadService.clientDeclineProposal(req.params.accessKey, {
    ip: req.ip,
    declinedReason,
  });
  return sendSuccess(res, {
    data: { proposalNumber },
    message: `Feedback for ${proposalNumber} recorded. Our team will follow up shortly.`,
  });
});

// POST /api/leads/:id/invoice — CRM staff send & persist formal Tax Invoice
export const sendInvoice = catchAsync(async (req, res) => {
  const agentName = req.user.name || req.user.email;
  const { version, invoiceNumber, invoiceUrl } = await leadService.sendInvoice(
    req.params.id,
    req.tenantId,
    req.body,
    req.user.id,
    agentName,
    req,
  );
  return sendCreated(res, { data: { version, invoiceNumber, invoiceUrl }, message: `Invoice ${invoiceNumber} sent` });
});

// GET /api/leads/proposals/stats
export const getProposalStats = catchAsync(async (req, res) => {
  const stats = await Lead.getProposalFunnelStats(req.tenantId);
  return sendSuccess(res, { data: stats, message: 'Proposal funnel stats' });
});

// GET /api/leads/proposals/expiring
export const getExpiringProposals = catchAsync(async (req, res) => {
  const days = parseInt(req.query.days) || 7;
  const now = new Date();
  const cutoff = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const leads = await Lead.find({
    tenantId: req.tenantId,
    isDeleted: false,
    status: { $in: ['proposal_sent', 'proposal_viewed'] },
    proposalExpiresAt: { $gte: now, $lte: cutoff },
  }).select('leadNumber firstName email proposals activeProposalVersion proposalExpiresAt');
  return sendSuccess(res, {
    data: leads.map((l) => ({
      leadId: l._id,
      leadNumber: l.leadNumberFormatted,
      firstName: l.firstName,
      email: l.email,
      validUntil: l.proposalExpiresAt,
      daysRemaining: Math.ceil((new Date(l.proposalExpiresAt) - now) / 86400000),
    })),
    message: `Proposals expiring in next ${days} days`,
  });
});

// POST /api/leads/proposals/expire-check  (admin — manual trigger)
export const manualExpireCheck = catchAsync(async (req, res) => {
  runProposalExpiryCheck(); // fire-and-forget
  return sendSuccess(res, { message: 'Expiry check triggered' });
});
