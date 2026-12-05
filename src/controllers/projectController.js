import * as projectService from '../services/projectService.js';
import { catchAsync } from '../middleware/errorHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../utils/responseHelper.js';

export const getStats = catchAsync(async (req, res) => {
  const stats = await projectService.getProjectStats(req.tenantId);
  return sendSuccess(res, { data: stats, message: 'Project stats retrieved' });
});

export const listProjects = catchAsync(async (req, res) => {
  const { page = 1, limit = 20, status, leadId, q } = req.query;
  const result = await projectService.listProjects(req.tenantId, {
    page: parseInt(page, 10),
    limit: parseInt(limit, 10),
    status,
    leadId,
    q,
  });
  return sendPaginated(res, {
    docs: result.docs,
    message: 'Projects retrieved successfully',
    page: result.page,
    pageSize: result.limit,
    totalRecords: result.total,
    totalPages: result.pages,
    hasNext: result.hasNext,
    hasPrev: result.hasPrev,
  });
});

export const listMyProjects = catchAsync(async (req, res) => {
  const projects = await projectService.listMyProjects(req.tenantId, req.user);
  return sendSuccess(res, { data: projects, message: 'Your projects retrieved' });
});

export const getProjectById = catchAsync(async (req, res) => {
  const project = await projectService.getProjectById(req.params.id, req.tenantId, req.user);
  return sendSuccess(res, { data: project, message: 'Project retrieved' });
});

export const createProject = catchAsync(async (req, res) => {
  const project = await projectService.createProject(req.tenantId, req.body, req.user);
  return sendCreated(res, { data: project, message: 'Project created' });
});

export const createFromLead = catchAsync(async (req, res) => {
  const { project, alreadyExisted } = await projectService.createProjectFromLead(
    req.params.leadId,
    req.tenantId,
    req.body || {},
    req.user,
  );
  if (alreadyExisted) {
    return sendSuccess(res, { data: project, message: 'Project already linked to this lead' });
  }
  return sendCreated(res, { data: project, message: 'Project created from lead' });
});

export const updateProject = catchAsync(async (req, res) => {
  const project = await projectService.updateProject(req.params.id, req.tenantId, req.body, req.user);
  return sendSuccess(res, { data: project, message: 'Project updated' });
});

export const deleteProject = catchAsync(async (req, res) => {
  await projectService.deleteProject(req.params.id, req.tenantId, req.user);
  return sendSuccess(res, { message: 'Project deleted' });
});

export const addMilestone = catchAsync(async (req, res) => {
  const project = await projectService.addMilestone(req.params.id, req.tenantId, req.body, req.user);
  return sendCreated(res, { data: project, message: 'Milestone added' });
});

export const updateMilestone = catchAsync(async (req, res) => {
  const project = await projectService.updateMilestone(
    req.params.id,
    req.params.milestoneId,
    req.tenantId,
    req.body,
    req.user,
  );
  return sendSuccess(res, { data: project, message: 'Milestone updated' });
});

export const deleteMilestone = catchAsync(async (req, res) => {
  const project = await projectService.deleteMilestone(
    req.params.id,
    req.params.milestoneId,
    req.tenantId,
    req.user,
  );
  return sendSuccess(res, { data: project, message: 'Milestone deleted' });
});

export const addUpdate = catchAsync(async (req, res) => {
  const project = await projectService.addProjectUpdate(req.params.id, req.tenantId, req.body, req.user);
  return sendCreated(res, { data: project, message: 'Project update posted' });
});

export const addAttachments = catchAsync(async (req, res) => {
  const project = await projectService.addProjectAttachments(
    req.params.id,
    req.tenantId,
    req.body.attachments,
    req.user,
  );
  return sendCreated(res, { data: project, message: 'Attachments added to project' });
});
