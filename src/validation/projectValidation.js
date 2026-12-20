import { body, query } from 'express-validator';
import { handleValidationErrors } from './leadValidation.js';
import { PROJECT_STATUS_ENUM, MILESTONE_STATUS_ENUM } from '../utils/projectRules.js';

export const validateProjectListQuery = [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 }),
  query('status').optional().isIn(['all', ...PROJECT_STATUS_ENUM]),
  query('leadId').optional().isMongoId(),
  handleValidationErrors,
];

export const validateCreateProject = [
  body('title').trim().notEmpty().withMessage('Project title is required').isLength({ max: 200 }),
  body('description').optional().trim().isLength({ max: 5000 }),
  body('clientName').trim().notEmpty().withMessage('Client name is required').isLength({ max: 200 }),
  body('clientEmail').optional({ values: 'falsy' }).trim().isEmail().withMessage('Valid client email is required'),
  body('clientCompany').optional().trim().isLength({ max: 200 }),
  body('leadId').optional({ values: 'falsy' }).isMongoId().withMessage('Invalid leadId'),
  body('status').optional().isIn(PROJECT_STATUS_ENUM),
  body('progress').optional().isInt({ min: 0, max: 100 }),
  body('budgetAmount').optional().isFloat({ min: 0 }),
  body('currency').optional().trim().isLength({ min: 3, max: 10 }),
  body('startDate').optional({ values: 'falsy' }).isISO8601(),
  body('targetEndDate').optional({ values: 'falsy' }).isISO8601(),
  body('repoUrl').optional({ values: 'falsy' }).trim().isURL(),
  body('stagingUrl').optional({ values: 'falsy' }).trim().isURL(),
  body('liveUrl').optional({ values: 'falsy' }).trim().isURL(),
  handleValidationErrors,
];

export const validateUpdateProject = [
  body('title').optional().trim().notEmpty().isLength({ max: 200 }),
  body('description').optional().trim().isLength({ max: 5000 }),
  body('clientName').optional().trim().notEmpty().isLength({ max: 200 }),
  body('clientEmail').optional({ values: 'falsy' }).trim().isEmail(),
  body('clientCompany').optional().trim().isLength({ max: 200 }),
  body('status').optional().isIn(PROJECT_STATUS_ENUM),
  body('progress').optional().isInt({ min: 0, max: 100 }),
  body('budgetAmount').optional().isFloat({ min: 0 }),
  body('currency').optional().trim().isLength({ min: 3, max: 10 }),
  body('startDate').optional({ values: 'falsy' }).isISO8601(),
  body('targetEndDate').optional({ values: 'falsy' }).isISO8601(),
  body('repoUrl').optional({ values: 'falsy' }).trim().isURL(),
  body('stagingUrl').optional({ values: 'falsy' }).trim().isURL(),
  body('liveUrl').optional({ values: 'falsy' }).trim().isURL(),
  handleValidationErrors,
];

export const validateMilestone = [
  body('title').trim().notEmpty().withMessage('Milestone title is required').isLength({ max: 200 }),
  body('description').optional().trim().isLength({ max: 2000 }),
  body('status').optional().isIn(MILESTONE_STATUS_ENUM),
  body('dueDate').optional({ values: 'falsy' }).isISO8601(),
  body('deliverables').optional().isArray(),
  body('amount').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('amount must be zero or more'),
  handleValidationErrors,
];

export const validateUpdateMilestone = [
  body('title').optional().trim().notEmpty().isLength({ max: 200 }),
  body('description').optional().trim().isLength({ max: 2000 }),
  body('status').optional().isIn(MILESTONE_STATUS_ENUM),
  body('dueDate').optional({ values: 'falsy' }).isISO8601(),
  body('deliverables').optional().isArray(),
  body('amount').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('amount must be zero or more'),
  handleValidationErrors,
];

export const validateProjectUpdate = [
  body('title').trim().notEmpty().withMessage('Update title is required').isLength({ max: 200 }),
  body('summary').trim().notEmpty().withMessage('Update summary is required').isLength({ max: 4000 }),
  body('visibility').optional().isIn(['client', 'internal']),
  body('attachments').optional().isArray(),
  handleValidationErrors,
];

export const validateProjectAttachments = [
  body('attachments').isArray({ min: 1 }).withMessage('At least one attachment is required'),
  handleValidationErrors,
];
