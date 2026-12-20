import { body, query, validationResult } from 'express-validator';
import { sendError } from '../utils/responseHelper.js';
import { STATUS_ENUM, BUDGET_ENUM, TIMELINE_ENUM, PROJECT_TYPE_ENUM, CONTACT_METHOD_ENUM, BRAND_ENUM, PRIORITY_ENUM } from '../models/Lead.js';

// gmail_remove_subaddress/gmail_remove_dots default to true, which would
// silently collapse kishor+124@gmail.com to kishor@gmail.com — breaking the
// +tag convention used for dev/staging test signups (same options already
// used by user-authentication-microservice's validators).
const EMAIL_NORMALIZE_OPTIONS = {
  gmail_remove_subaddress: false,
  gmail_remove_dots: false,
  gmail_convert_googlemaildotcom: false,
};

// Document links are emailed to clients and opened from the portal: outside local dev they must be https.
export const documentUrlOptions = () => ({
  require_protocol: true,
  protocols: process.env.NODE_ENV === 'production' ? ['https'] : ['http', 'https'],
});

export const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return sendError(res, {
      message: 'Validation failed',
      statusCode: 422,
      details: errors.array().map((e) => ({ field: e.path, message: e.msg })),
      code: 'VALIDATION_ERROR',
    });
  }
  next();
};

export const validateSubmitLead = [
  body('firstName').trim().notEmpty().withMessage('First name is required'),
  body('lastName').trim().notEmpty().withMessage('Last name is required'),
  body('email').trim().isEmail().normalizeEmail(EMAIL_NORMALIZE_OPTIONS).withMessage('Valid email is required'),
  body('subject').trim().notEmpty().isLength({ max: 200 }).withMessage('Subject is required (max 200 chars)'),
  body('message').trim().notEmpty().isLength({ max: 5000 }).withMessage('Message is required (max 5000 chars)'),
  body('phone').optional().trim(),
  // VALIDATION FIX: Add .notEmpty() to enforce GDPR consent
  // Previously, falsy values could bypass the custom validator
  body('gdprConsent')
    .notEmpty().withMessage('GDPR consent is required')
    .custom((v) => v === true || v === 'true')
    .withMessage('GDPR consent must be explicitly accepted (true)'),
  body('budget').optional().isIn(BUDGET_ENUM).withMessage('Invalid budget value'),
  body('requestedBudgetAmount').optional().isFloat({ min: 0 }).withMessage('Invalid budget amount'),
  body('timeline').optional().isIn(TIMELINE_ENUM).withMessage('Invalid timeline value'),
  body('projectType').optional().isIn(PROJECT_TYPE_ENUM).withMessage('Invalid project type'),
  body('category').optional().isIn(['General Inquiry', 'Technical Support', 'Sales', 'Partnership', 'Feedback', 'Career', 'Other']),
  body('preferredContactMethod').optional().isIn(CONTACT_METHOD_ENUM),
  body('website').optional().isURL({ require_protocol: false }).withMessage('Invalid website URL'),
  body('brand').optional().isIn(BRAND_ENUM).withMessage('Invalid brand value'),
  body('quotedCurrency').optional().isLength({ min: 3, max: 3 }).isAlpha().withMessage('quotedCurrency must be a 3-letter currency code'),
  body('country').optional().isString().isLength({ max: 100 }),
  body('timezone').optional().isString().isLength({ max: 100 }),
  body('customFields').optional().isObject(),
  body('referralSource').optional().isString().isLength({ max: 200 }).withMessage('referralSource must be up to 200 characters'),
  body('landingPage').optional().isString().isLength({ max: 500 }),
  body('referrer').optional().isString().isLength({ max: 500 }),
  handleValidationErrors,
];

export const validateBulkUpdate = [
  body('ids').isArray({ min: 1 }).withMessage('ids must be a non-empty array'),
  body('ids.*').isMongoId().withMessage('Each id must be a valid MongoId'),
  body('status').optional().isIn(STATUS_ENUM).withMessage('Invalid status value'),
  body('assignedTo').optional().isMongoId().withMessage('assignedTo must be a valid MongoId'),
  handleValidationErrors,
];

export const validateAddNote = [
  body('content').trim().notEmpty().isLength({ max: 2000 }).withMessage('Note content is required (max 2000 chars)'),
  body('isInternal').optional().isBoolean(),
  handleValidationErrors,
];

export const validateContactLead = [
  body('subject').trim().notEmpty().isLength({ max: 200 }).withMessage('Subject is required (max 200 chars)'),
  body('message').trim().notEmpty().isLength({ max: 5000 }).withMessage('Message is required (max 5000 chars)'),
  handleValidationErrors,
];

// A proposal that is already expired when it is sent can never be accepted.
const notInPast = (value) => {
  const d = value instanceof Date ? value : new Date(value);
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  if (d < startOfToday) throw new Error('validUntil must not be in the past');
  return true;
};

export const validateSendProposal = [
  body('proposalUrl').trim().notEmpty().isURL(documentUrlOptions()).withMessage('Valid proposal URL is required'),
  body('quotedAmount').optional().isFloat({ min: 0 }).withMessage('quotedAmount must be a positive number'),
  body('quotedCurrency').optional().isLength({ min: 3, max: 3 }).isAlpha().withMessage('quotedCurrency must be a 3-letter currency code'),
  body('validUntil').optional().isISO8601().toDate().withMessage('validUntil must be a valid date').bail().custom(notInPast),
  body('documentType').optional().isIn(['proposal', 'quotation', 'invoice', 'contract']).withMessage('Invalid documentType'),
  body('message').optional().trim().isLength({ max: 2000 }),
  body('attachmentName').optional().trim().isLength({ max: 200 }),
  body('breakdown').optional().isObject(),
  handleValidationErrors,
];

export const validateReviseProposal = [
  body('proposalUrl').trim().notEmpty().isURL(documentUrlOptions()).withMessage('Valid proposal URL is required'),
  body('revisionNote').trim().notEmpty().isLength({ max: 1000 }).withMessage('Revision note is required (max 1000 chars)'),
  body('quotedAmount').optional().isFloat({ min: 0 }),
  body('quotedCurrency').optional().isLength({ min: 3, max: 3 }).isAlpha(),
  body('validUntil').optional().isISO8601().toDate().bail().custom(notInPast),
  body('documentType').optional().isIn(['proposal', 'quotation', 'invoice', 'contract']).withMessage('Invalid documentType'),
  body('message').optional().trim().isLength({ max: 2000 }),
  body('attachmentName').optional().trim().isLength({ max: 200 }),
  body('breakdown').optional().isObject(),
  handleValidationErrors,
];

export const validateSendInvoice = [
  body('invoiceUrl').trim().notEmpty().isURL(documentUrlOptions()).withMessage('Valid invoice URL is required'),
  body('invoiceNumber').optional().trim().isLength({ max: 60 }),
  body('quotedAmount').optional().isFloat({ min: 0 }),
  body('quotedCurrency').optional().isLength({ min: 3, max: 3 }).isAlpha(),
  body('validUntil').optional().isISO8601().toDate(),
  body('invoiceStatus').optional().isIn(['unpaid', 'paid', 'partial', 'Unpaid', 'Paid', 'Partial']),
  body('message').optional().trim().isLength({ max: 2000 }),
  body('attachmentName').optional().trim().isLength({ max: 200 }),
  body('breakdown').optional().isObject(),
  handleValidationErrors,
];

export const validateClientAcceptProposal = [
  body('signatureName').trim().notEmpty().isLength({ max: 150 }).withMessage('Full legal name / signature is required'),
  body('consentAccepted').optional().isBoolean().withMessage('consentAccepted must be boolean'),
  handleValidationErrors,
];

export const validateClientDeclineProposal = [
  body('declinedReason').trim().notEmpty().isLength({ max: 1000 }).withMessage('Decline reason / requested changes note is required'),
  handleValidationErrors,
];

export const validateDeclineProposal = [
  body('declinedReason').trim().notEmpty().isLength({ max: 1000 }).withMessage('Decline reason is required (max 1000 chars)'),
  body('note').optional().trim().isLength({ max: 2000 }),
  handleValidationErrors,
];

export const validateSendContract = [
  body('contractUrl').trim().notEmpty().isURL(documentUrlOptions()).withMessage('Valid contract URL is required'),
  body('message').optional().trim().isLength({ max: 2000 }),
  body('attachmentName').optional().trim().isLength({ max: 200 }),
  handleValidationErrors,
];

export const validateMarkLost = [
  body('lostReason').trim().notEmpty().isLength({ max: 1000 }).withMessage('Lost reason is required (max 1000 chars)'),
  body('note').optional().trim().isLength({ max: 2000 }),
  handleValidationErrors,
];

export const validateHoldLead = [
  body('onHoldReason').optional().trim().isLength({ max: 1000 }),
  body('resumeDate').optional().isISO8601().toDate().custom((v) => {
    if (v && v <= new Date()) throw new Error('resumeDate must be in the future');
    return true;
  }),
  handleValidationErrors,
];

export const validateReopenLead = [
  body('note').trim().notEmpty().isLength({ max: 1000 }).withMessage('Reopen note is required (max 1000 chars)'),
  handleValidationErrors,
];

export const validateStatusTransition = [
  body('status').trim().notEmpty().isIn(STATUS_ENUM).withMessage('Invalid status value'),
  body('note').optional().trim().isLength({ max: 2000 }),
  handleValidationErrors,
];

export const validateUpdateLead = [
  // isString() first: .trim() would otherwise stringify an object to "[object Object]" and store it.
  body('firstName').optional().isString().withMessage('firstName must be text').trim().notEmpty().isLength({ max: 100 }).withMessage('firstName must be 1-100 characters'),
  body('lastName').optional().isString().withMessage('lastName must be text').trim().notEmpty().isLength({ max: 100 }).withMessage('lastName must be 1-100 characters'),
  body('email').optional().isString().trim().isEmail().normalizeEmail(EMAIL_NORMALIZE_OPTIONS),
  body('phone').optional({ nullable: true }).isString().withMessage('phone must be text').trim().isLength({ max: 40 }).withMessage('phone must be up to 40 characters'),
  body('company').optional({ nullable: true }).isString().withMessage('company must be text').trim().isLength({ max: 200 }).withMessage('company must be up to 200 characters'),
  body('jobTitle').optional({ nullable: true }).isString().trim().isLength({ max: 150 }),
  body('city').optional({ nullable: true }).isString().trim().isLength({ max: 120 }),
  body('timezone').optional({ nullable: true }).isString().trim().isLength({ max: 100 }),
  body('linkedIn').optional({ nullable: true }).isString().trim().isLength({ max: 300 }),
  body('subject').optional().isString().trim().isLength({ max: 200 }),
  body('budget').optional().isIn(BUDGET_ENUM),
  body('timeline').optional().isIn(TIMELINE_ENUM),
  body('projectType').optional().isIn(PROJECT_TYPE_ENUM),
  body('requestedBudgetAmount').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('requestedBudgetAmount must be >= 0'),
  body('website').optional({ nullable: true }).isString().trim().isLength({ max: 300 }),
  body('country').optional({ nullable: true }).isString().trim().isLength({ max: 120 }),
  body('preferredContactMethod').optional({ nullable: true }).isIn(['email', 'phone', 'whatsapp', 'any']),
  body('internalNotes').optional({ nullable: true }).isString().isLength({ max: 10000 }),
  body('pipelineStage').optional().trim(),
  body('nextFollowUp').optional().isISO8601().toDate(),
  body('tags').optional().isArray({ max: 30 }).withMessage('tags must be a list of up to 30 items'),
  body('tags.*').optional().isString().trim().isLength({ min: 1, max: 50 }).withMessage('each tag must be 1-50 characters'),
  body('assignedTo').optional().isMongoId(),
  body('priority').optional().isIn(PRIORITY_ENUM).withMessage('Invalid priority'),
  body('referralSource').optional().isString().isLength({ max: 200 }),
  handleValidationErrors,
];

export const validateAddFollowUp = [
  body('dueAt').isISO8601().withMessage('dueAt must be a valid date'),
  body('note').optional({ nullable: true }).isString().isLength({ max: 1000 }).withMessage('note must be up to 1000 characters'),
  handleValidationErrors,
];

export const validateCompleteFollowUp = [
  body('note').optional({ nullable: true }).isString().isLength({ max: 1000 }),
  handleValidationErrors,
];

export const validateQualificationUpdate = [
  body('requirementUnderstood').optional().isBoolean().withMessage('requirementUnderstood must be true or false'),
  body('nextAction').optional().isString().isLength({ max: 500 }),
  handleValidationErrors,
];

export const validateSignContract = [
  body('note').optional().trim().isLength({ max: 2000 }),
  body('signedDate').optional().isISO8601().toDate(),
  handleValidationErrors,
];

export const validateMarkWon = [
  body('note').optional().trim().isLength({ max: 2000 }),
  body('closedRevenue').optional().isFloat({ min: 0 }),
  handleValidationErrors,
];

export const validateAddAttachment = [
  body('attachments').optional().isArray({ min: 1 }).withMessage('attachments must be a non-empty array'),
  body('attachments.*.fileId').if(body('attachments').exists()).notEmpty().withMessage('Each attachment must have a fileId'),
  body('attachments.*.url').if(body('attachments').exists()).notEmpty().isURL().withMessage('Each attachment must have a valid url'),
  body('attachments.*.filename').if(body('attachments').exists()).notEmpty().withMessage('Each attachment must have a filename'),
  body('attachments.*.size').optional().isInt({ min: 0 }),
  body('fileId').if(body('attachments').not().exists()).notEmpty().withMessage('fileId is required'),
  body('url').if(body('attachments').not().exists()).notEmpty().isURL().withMessage('A valid url is required'),
  body('filename').if(body('attachments').not().exists()).notEmpty().withMessage('filename is required'),
  body('size').optional().isInt({ min: 0 }),
  handleValidationErrors,
];

export const validateListQuery = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 200 }).toInt(),
  query('status').optional().isIn(STATUS_ENUM),
  query('priority').optional().isIn(['low', 'medium', 'high', 'urgent']),
  query('q').optional().isString().isLength({ max: 100 }),
  query('dateFrom').optional().isISO8601().withMessage('dateFrom must be a valid date'),
  query('dateTo').optional().isISO8601().withMessage('dateTo must be a valid date'),
  query('followUp').optional().isIn(['overdue', 'today', 'upcoming', 'none']),
  query('projectType').optional().isIn(PROJECT_TYPE_ENUM),
  query('brand').optional().isIn(BRAND_ENUM),
  query('sort').optional().isIn(['createdAt', 'updatedAt', 'score', 'priority']),
  query('order').optional().isIn(['asc', 'desc']),
  handleValidationErrors,
];
