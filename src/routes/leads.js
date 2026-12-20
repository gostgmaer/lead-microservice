/**
 * Lead Routes
 *
 * CRITICAL — Route declaration order:
 * All static path segments (/stats, /export, /search, etc.) MUST be declared BEFORE /:id
 * to prevent Express from treating them as ID lookups.
 *
 * Mounted at: /api/leads
 */
import { Router } from 'express';
import { canAccessLeads, leadAccessKind, LEAD_PERMISSIONS } from '../utils/leadRules.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { leadActivityLogger } from '../middleware/leadActivityLogger.js';
import { sanitizeInput } from '../middleware/leadSanitization.js';
import { leadRateLimit } from '../middleware/leadRateLimit.js';
import { setTenantFromUser, requireTenantHeader } from '../middleware/tenantMiddleware.js';
import { csvUpload, handleUploadErrors } from '../middleware/leadUpload.js';

import * as ctrl from '../controllers/leads/controller.js';
import * as proposalCtrl from '../controllers/leads/proposalController.js';
import * as contractCtrl from '../controllers/leads/contractController.js';
import * as attachCtrl from '../controllers/leads/attachmentController.js';
import * as importExportCtrl from '../controllers/leads/importExportController.js';

import {
  validateSubmitLead, validateBulkUpdate, validateAddNote, validateContactLead,
  validateSendProposal, validateReviseProposal, validateDeclineProposal,
  validateSendInvoice, validateClientAcceptProposal, validateClientDeclineProposal,
  validateSendContract, validateMarkLost, validateHoldLead, validateReopenLead,
  validateStatusTransition, validateUpdateLead, validateSignContract,
  validateMarkWon, validateListQuery, validateAddAttachment,
  validateAddFollowUp, validateCompleteFollowUp, validateQualificationUpdate,
} from '../validation/leadValidation.js';

const router = Router();

// ─── Rate limiters ────────────────────────────────────────────────────────────
const leadSubmitLimiter = leadRateLimit({ maxAttempts: 10, windowMs: 15 * 60 * 1000, action: 'lead_submit' });
// Authenticated staff action: limit per signed-in user (a whole sales team often shares one office IP).
const leadContactLimiter = leadRateLimit({
  maxAttempts: 30,
  windowMs: 60 * 60 * 1000,
  action: 'lead_contact',
  keyGenerator: (req) => `rl:lead_contact:${req.user?.id ?? req.user?.userId ?? req.user?.sub ?? req.ip}`,
});

// ─── Global middleware ────────────────────────────────────────────────────────
router.use(sanitizeInput);
router.use(leadActivityLogger({ skipSuccessfulGET: true }));

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC ROUTES (no auth)
// ─────────────────────────────────────────────────────────────────────────────

router.get('/health', ctrl.healthCheck);
router.post('/submit', leadSubmitLimiter, requireTenantHeader, validateSubmitLead, ctrl.submitLead);

// Proposal view tracking — PUBLIC (called from email link)
// MUST be declared before router.use(authenticate) below
// NOTE: the accessKey is the only access grant for these two routes; there is
// deliberately no by-id/by-version public route (that variant was removed —
// it looked up leads with no tenant scoping and no access-key check, letting
// anyone who guessed a Mongo ObjectId view another tenant's proposal).
router.get('/proposal/info/:accessKey', proposalCtrl.getPublicProposalInfoByKey);
router.get('/proposal/view/:accessKey', proposalCtrl.trackProposalViewByKey);
router.patch('/proposal/accept/:accessKey', validateClientAcceptProposal, proposalCtrl.clientAcceptProposal);
router.patch('/proposal/decline/:accessKey', validateClientDeclineProposal, proposalCtrl.clientDeclineProposal);

// ─────────────────────────────────────────────────────────────────────────────
// AUTHENTICATED ROUTES
// ─────────────────────────────────────────────────────────────────────────────

router.use(authenticate, setTenantFromUser);

// Client self-service route: strictly scoped to the caller's own email inside
// the tenant (never exposes other customers' leads or internal notes).
router.get('/mine', ctrl.listMyLeads);

// ─── Staff-only access control ──────────────────────────────────────────────
// Everything below this line exposes private enquiries. A valid login is NOT enough: customer
// accounts live in the same tenant and hold only `lead:create` / `lead:read` for self-service,
// and this service does not scope results per customer, so they must never reach these
// handlers. Reads need `lead:read_all`, writes `lead:update`, deletes `lead:delete`
// (`lead:manage` grants all three). Enforced here for every route so a new route cannot be
// added without a check.
const leadGuard = (kind) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Access denied. Authentication required' });
  if (canAccessLeads({ kind, permissions: req.user.permissions, roles: req.user.roles })) return next();
  return res.status(403).json({ success: false, message: `Access denied. Required permission: ${LEAD_PERMISSIONS[kind].join(' or ')}` });
};
const guardDelete = leadGuard('delete');
router.use((req, res, next) => leadGuard(leadAccessKind(req.method))(req, res, next));

// Stats & analytics (static — before /:id)
router.get('/stats', ctrl.getStats);
router.get('/proposals/stats', proposalCtrl.getProposalStats);
router.get('/proposals/expiring', proposalCtrl.getExpiringProposals);

// Listing & search
router.get('/', validateListQuery, ctrl.listLeads);
router.get('/export', ctrl.exportLeads);
router.get('/search', ctrl.searchLeads);
router.get('/follow-up', ctrl.getFollowUpLeads);
router.get('/follow-ups/summary', ctrl.getFollowUpSummary);

// Bulk operations
router.post('/bulk-update', validateBulkUpdate, ctrl.bulkUpdate);
router.post('/bulk-delete', guardDelete, validateBulkUpdate, ctrl.bulkDelete);

// CSV import
router.post('/import', csvUpload.single('file'), handleUploadErrors, importExportCtrl.importLeads);

// Elevated static routes (before /:id) — permission-based, not role-based.
router.get('/spam', requirePermission('lead:read_all'), ctrl.listSpam);
router.post('/proposals/expire-check', requirePermission('proposal:manage'), proposalCtrl.manualExpireCheck);

// ─────────────────────────────────────────────────────────────────────────────
// PARAM ROUTES — /:id  (after all static routes)
// ─────────────────────────────────────────────────────────────────────────────

// Core CRUD
router.get('/:id', ctrl.getLeadById);
router.patch('/:id', validateUpdateLead, ctrl.updateLead);
router.delete('/:id', ctrl.deleteLead);
router.get('/:id/score', ctrl.getLeadScore);

// Follow-ups and qualification
router.post('/:id/follow-ups', validateAddFollowUp, ctrl.addFollowUp);
router.patch('/:id/follow-ups/:followUpId/complete', validateCompleteFollowUp, ctrl.completeFollowUp);
router.patch('/:id/follow-ups/:followUpId/reschedule', validateAddFollowUp, ctrl.rescheduleFollowUp);
router.patch('/:id/qualification', validateQualificationUpdate, ctrl.updateQualification);

// Notes & communication
router.post('/:id/notes', validateAddNote, ctrl.addNote);
router.post('/:id/contact', leadContactLimiter, validateContactLead, ctrl.contactLead);

// Proposal lifecycle
router.post('/:id/proposal', validateSendProposal, proposalCtrl.sendProposal);
router.post('/:id/proposal/resend', proposalCtrl.resendProposal);
router.post('/:id/proposal/revise', validateReviseProposal, proposalCtrl.reviseProposal);
router.patch('/:id/proposal/accept', proposalCtrl.acceptProposal);
router.patch('/:id/proposal/decline', validateDeclineProposal, proposalCtrl.declineProposal);
router.get('/:id/proposal/history', proposalCtrl.getProposalHistory);
router.get('/:id/proposal/:version', proposalCtrl.getProposalVersion);

// Invoice lifecycle
router.post('/:id/invoice', validateSendInvoice, proposalCtrl.sendInvoice);

// Contract lifecycle
router.post('/:id/contract', validateSendContract, contractCtrl.sendContract);
router.patch('/:id/contract/signed', validateSignContract, contractCtrl.signContract);

// Status management
router.patch('/:id/status', validateStatusTransition, ctrl.updateStatus);
router.patch('/:id/hold', validateHoldLead, ctrl.holdLead);
router.patch('/:id/reopen', validateReopenLead, ctrl.reopenLead);
router.patch('/:id/won', validateMarkWon, ctrl.markWon);
router.patch('/:id/lost', validateMarkLost, ctrl.markLost);

// Attachments
router.post('/:id/attachments', validateAddAttachment, attachCtrl.uploadAttachments);
router.delete('/:id/attachments/:fileId', attachCtrl.deleteAttachment);

// Elevated param routes — permission-based, not role-based.
router.patch('/:id/spam', requirePermission('lead:update'), ctrl.toggleSpam);
router.delete('/:id/hard-delete', requirePermission('lead:delete'), ctrl.hardDelete);
router.patch('/:id/reopen-admin', requirePermission('lead:update'), ctrl.reopenAdmin);

export default router;
