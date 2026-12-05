/**
 * Project Management Routes
 * Mounted at: /api/projects
 */
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { sanitizeInput } from '../middleware/leadSanitization.js';
import { setTenantFromUser } from '../middleware/tenantMiddleware.js';
import { canAccessProjects, projectAccessKind, PROJECT_PERMISSIONS } from '../utils/projectRules.js';
import * as ctrl from '../controllers/projectController.js';
import {
  validateProjectListQuery,
  validateCreateProject,
  validateUpdateProject,
  validateMilestone,
  validateUpdateMilestone,
  validateProjectUpdate,
  validateProjectAttachments,
} from '../validation/projectValidation.js';

const router = Router();

router.use(sanitizeInput);
router.use(authenticate, setTenantFromUser);

// ─── Client self-service routes (must come before staff guard & /:id) ────────
router.get('/mine', ctrl.listMyProjects);

// ─── Staff guard ──────────────────────────────────────────────────────────────
const projectGuard = (kind) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Access denied. Authentication required' });
  }
  if (canAccessProjects({ kind, permissions: req.user.permissions, roles: req.user.roles })) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: `Access denied. Required permission: ${PROJECT_PERMISSIONS[kind].join(' or ')}`,
  });
};

// Static staff routes (before /:id)
router.get('/stats', projectGuard('read'), ctrl.getStats);
router.get('/', projectGuard('read'), validateProjectListQuery, ctrl.listProjects);
router.post('/', projectGuard('write'), validateCreateProject, ctrl.createProject);
router.post('/from-lead/:leadId', projectGuard('write'), ctrl.createFromLead);

// Single project GET allows both staff AND the owning client (enforced inside getProjectById)
router.get('/:id', ctrl.getProjectById);

// Staff mutations on /:id
router.use('/:id', (req, res, next) => projectGuard(projectAccessKind(req.method))(req, res, next));
router.patch('/:id', validateUpdateProject, ctrl.updateProject);
router.delete('/:id', ctrl.deleteProject);

router.post('/:id/milestones', validateMilestone, ctrl.addMilestone);
router.patch('/:id/milestones/:milestoneId', validateUpdateMilestone, ctrl.updateMilestone);
router.delete('/:id/milestones/:milestoneId', ctrl.deleteMilestone);

router.post('/:id/updates', validateProjectUpdate, ctrl.addUpdate);
router.post('/:id/attachments', validateProjectAttachments, ctrl.addAttachments);

export default router;
