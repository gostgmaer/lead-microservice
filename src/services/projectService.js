import Project from '../models/Project.js';
import Lead from '../models/Lead.js';
import AppError from '../utils/appError.js';
import { blindIndex } from '../utils/encryption.js';
import { escapeRegex } from '../utils/leadRules.js';
import {
  canAccessProjects,
  computeProjectProgress,
  sanitizeProjectForClient,
} from '../utils/projectRules.js';
import { createNotification } from './notificationService.js';
import * as leadEmail from './leadEmailService.js';
import { leadProjectName } from '../utils/projectName.js';

function isStaffReader(user) {
  return canAccessProjects({
    kind: 'read',
    permissions: user?.permissions || [],
    roles: user?.roles || (user?.role ? [user.role] : []),
  });
}

export async function getProjectStats(tenantId) {
  const rows = await Project.aggregate([
    { $match: { tenantId, isDeleted: { $ne: true } } },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
        avgProgress: { $avg: '$progress' },
      },
    },
  ]);

  const byStatus = Object.fromEntries(rows.map((r) => [r._id, r.count]));
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  const weightedProgress = rows.reduce((sum, r) => sum + r.count * (r.avgProgress || 0), 0);

  return {
    total,
    planning: byStatus.planning || 0,
    inProgress: byStatus.in_progress || 0,
    review: byStatus.review || 0,
    completed: byStatus.completed || 0,
    onHold: byStatus.on_hold || 0,
    cancelled: byStatus.cancelled || 0,
    averageProgress: total > 0 ? Math.round(weightedProgress / total) : 0,
  };
}

export async function listProjects(tenantId, { page = 1, limit = 20, status, leadId, q } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const filter = { tenantId, isDeleted: { $ne: true } };

  if (status && status !== 'all') filter.status = status;
  if (leadId) filter.leadId = leadId;
  if (q && String(q).trim()) {
    const clean = String(q).trim().slice(0, 100);
    const rx = { $regex: escapeRegex(clean), $options: 'i' };
    const or = [{ title: rx }, { clientName: rx }, { clientCompany: rx }, { leadNumber: rx }];
    if (clean.includes('@')) or.push({ clientEmailHash: blindIndex(clean) });
    filter.$or = or;
  }

  const [docs, total] = await Promise.all([
    Project.find(filter)
      .sort({ updatedAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit),
    Project.countDocuments(filter),
  ]);

  const pages = Math.max(1, Math.ceil(total / safeLimit));
  return {
    docs,
    total,
    page: safePage,
    limit: safeLimit,
    pages,
    hasNext: safePage < pages,
    hasPrev: safePage > 1,
  };
}

export async function listMyProjects(tenantId, user) {
  const email = String(user?.email || '').trim().toLowerCase();
  if (!email) return [];
  const docs = await Project.find({
    tenantId,
    isDeleted: { $ne: true },
    clientEmailHash: blindIndex(email),
  }).sort({ updatedAt: -1 });
  return docs.map(sanitizeProjectForClient);
}

export async function getProjectById(projectId, tenantId, user) {
  const project = await Project.findOne({ _id: projectId, tenantId, isDeleted: { $ne: true } });
  if (!project) throw AppError.notFound('Project not found');

  if (isStaffReader(user)) {
    return project;
  }

  const userEmail = String(user?.email || '').trim().toLowerCase();
  if (!userEmail || !project.clientEmailHash || project.clientEmailHash !== blindIndex(userEmail)) {
    throw AppError.forbidden('You do not have access to this project.');
  }
  return sanitizeProjectForClient(project);
}

export async function createProject(tenantId, data, user) {
  const payload = {
    tenantId,
    title: data.title,
    description: data.description,
    clientName: data.clientName,
    clientEmail: data.clientEmail,
    clientCompany: data.clientCompany,
    projectType: data.projectType || 'other',
    status: data.status || 'planning',
    progress: data.progress ?? 0,
    startDate: data.startDate,
    targetEndDate: data.targetEndDate,
    budgetAmount: data.budgetAmount,
    currency: data.currency || 'INR',
    repoUrl: data.repoUrl,
    stagingUrl: data.stagingUrl,
    liveUrl: data.liveUrl,
    milestones: Array.isArray(data.milestones) ? data.milestones : [],
    attachments: Array.isArray(data.attachments) ? data.attachments : [],
    createdBy: user?.id,
    updatedBy: user?.id,
  };

  let linkedLead = null;
  if (data.leadId) {
    linkedLead = await Lead.findOne({ _id: data.leadId, tenantId, isDeleted: { $ne: true } });
    if (!linkedLead) throw AppError.notFound('Linked lead not found');
    payload.leadId = linkedLead._id;
    payload.leadNumber = linkedLead.leadNumberFormatted;
    payload.clientName = payload.clientName || `${linkedLead.firstName} ${linkedLead.lastName}`.trim();
    payload.clientEmail = payload.clientEmail || linkedLead.email;
    payload.clientCompany = payload.clientCompany || linkedLead.company;
    payload.projectType = data.projectType || linkedLead.projectType || 'other';
  }

  const project = await Project.create(payload);

  if (linkedLead) {
    linkedLead.logActivity('project_created', user?.id, `Project ${project.projectNumberFormatted} created`);
    await linkedLead.save();
  }

  // Notify staff + client (fire-and-forget)
  void createNotification({
    tenantId,
    audience: 'staff',
    type: 'project_created',
    title: `Project created: ${project.title}`,
    message: `${project.projectNumberFormatted} for ${project.clientName} is now in ${project.status.replace('_', ' ')}.`,
    link: `/dashboard/projects/detail/?id=${project._id}`,
    entityType: 'project',
    entityId: project._id,
  });

  if (project.clientEmail) {
    void createNotification({
      tenantId,
      audience: 'user',
      recipientEmail: project.clientEmail,
      type: 'project_created',
      title: `Your project "${project.title}" has started`,
      message: `We have set up ${project.projectNumberFormatted} so you can track milestones, deliverables, and updates.`,
      link: `/dashboard/projects/detail/?id=${project._id}`,
      entityType: 'project',
      entityId: project._id,
    });
    void leadEmail.sendProjectCreated(project);
  }

  return project;
}

export async function createProjectFromLead(leadId, tenantId, overrides = {}, user) {
  const existing = await Project.findOne({ leadId, tenantId, isDeleted: { $ne: true } });
  if (existing) {
    return { project: existing, alreadyExisted: true };
  }

  const lead = await Lead.findOne({ _id: leadId, tenantId, isDeleted: { $ne: true } });
  if (!lead) throw AppError.notFound('Lead not found');

  const rawAttachments = lead.customFields?.get?.('attachments') ?? lead.customFields?.attachments;
  const leadAttachments = Array.isArray(rawAttachments)
    ? rawAttachments.map((att) => ({
        fileId: String(att.id || att.fileId || att.filename),
        filename: String(att.filename || 'attachment'),
        url: String(att.url),
        mimetype: att.mimeType || att.mimetype,
        size: att.size,
      }))
    : [];

  const project = await createProject(
    tenantId,
    {
      leadId: lead._id,
      title: overrides.title || leadProjectName(lead, `${lead.company || lead.firstName} Project`),
      description: overrides.description || lead.message,
      clientName: `${lead.firstName} ${lead.lastName}`.trim(),
      clientEmail: lead.email,
      clientCompany: lead.company,
      projectType: lead.projectType || 'other',
      status: overrides.status || 'planning',
      budgetAmount: overrides.budgetAmount ?? lead.requestedBudgetAmount ?? lead.quotedAmount,
      currency: overrides.currency || lead.quotedCurrency || 'INR',
      startDate: overrides.startDate || new Date(),
      targetEndDate: overrides.targetEndDate,
      attachments: leadAttachments,
      milestones: overrides.milestones || [
        { title: 'Discovery & Requirements', status: 'in_progress', order: 1, deliverables: ['Scope sign-off'] },
        { title: 'Architecture & Implementation', status: 'pending', order: 2, deliverables: ['Core build & staging preview'] },
        { title: 'QA, Handover & Launch', status: 'pending', order: 3, deliverables: ['Production deployment & documentation'] },
      ],
    },
    user,
  );

  return { project, alreadyExisted: false };
}

export async function updateProject(projectId, tenantId, patch, user) {
  const project = await Project.findOne({ _id: projectId, tenantId, isDeleted: { $ne: true } });
  if (!project) throw AppError.notFound('Project not found');

  const prevStatus = project.status;
  const editable = [
    'title', 'description', 'clientName', 'clientEmail', 'clientCompany',
    'projectType', 'status', 'progress', 'startDate', 'targetEndDate',
    'budgetAmount', 'currency', 'repoUrl', 'stagingUrl', 'liveUrl',
  ];
  for (const key of editable) {
    if (patch[key] !== undefined) project[key] = patch[key];
  }
  project.updatedBy = user?.id;
  await project.save();

  if (patch.status && patch.status !== prevStatus && project.clientEmail) {
    void createNotification({
      tenantId,
      audience: 'user',
      recipientEmail: project.clientEmail,
      type: 'project_update',
      title: `Project status updated: ${project.title}`,
      message: `${project.projectNumberFormatted} moved from ${prevStatus.replace('_', ' ')} to ${project.status.replace('_', ' ')}.`,
      link: `/dashboard/projects/detail/?id=${project._id}`,
      entityType: 'project',
      entityId: project._id,
    });
  }

  return project;
}

export async function deleteProject(projectId, tenantId, user) {
  const project = await Project.findOne({ _id: projectId, tenantId, isDeleted: { $ne: true } });
  if (!project) throw AppError.notFound('Project not found');
  project.isDeleted = true;
  project.deletedAt = new Date();
  project.deletedBy = user?.id;
  await project.save();
  return project;
}

export async function addMilestone(projectId, tenantId, data, user) {
  const project = await Project.findOne({ _id: projectId, tenantId, isDeleted: { $ne: true } });
  if (!project) throw AppError.notFound('Project not found');

  project.milestones.push({
    title: data.title,
    description: data.description,
    status: data.status || 'pending',
    dueDate: data.dueDate,
    completedAt: data.status === 'completed' ? new Date() : undefined,
    deliverables: Array.isArray(data.deliverables) ? data.deliverables : [],
    order: data.order ?? project.milestones.length + 1,
  });
  project.progress = computeProjectProgress(project.milestones, project.progress);
  project.updatedBy = user?.id;
  await project.save();
  return project;
}

export async function updateMilestone(projectId, milestoneId, tenantId, patch, user) {
  const project = await Project.findOne({ _id: projectId, tenantId, isDeleted: { $ne: true } });
  if (!project) throw AppError.notFound('Project not found');

  const milestone = project.milestones.id(milestoneId);
  if (!milestone) throw AppError.notFound('Milestone not found');

  const prevStatus = milestone.status;
  if (patch.title !== undefined) milestone.title = patch.title;
  if (patch.description !== undefined) milestone.description = patch.description;
  if (patch.status !== undefined) {
    milestone.status = patch.status;
    if (patch.status === 'completed' && !milestone.completedAt) {
      milestone.completedAt = new Date();
    } else if (patch.status !== 'completed') {
      milestone.completedAt = undefined;
    }
  }
  if (patch.dueDate !== undefined) milestone.dueDate = patch.dueDate;
  if (Array.isArray(patch.deliverables)) milestone.deliverables = patch.deliverables;
  if (patch.order !== undefined) milestone.order = patch.order;

  project.progress = computeProjectProgress(project.milestones, project.progress);
  project.updatedBy = user?.id;
  await project.save();

  if (milestone.status === 'completed' && prevStatus !== 'completed' && project.clientEmail) {
    void createNotification({
      tenantId,
      audience: 'user',
      recipientEmail: project.clientEmail,
      type: 'milestone_completed',
      title: `Milestone completed: ${milestone.title}`,
      message: `${project.title} is now ${project.progress}% complete.`,
      link: `/dashboard/projects/detail/?id=${project._id}`,
      entityType: 'project',
      entityId: project._id,
    });
    void leadEmail.sendMilestoneCompleted(project, milestone);
  }

  return project;
}

export async function deleteMilestone(projectId, milestoneId, tenantId, user) {
  const project = await Project.findOne({ _id: projectId, tenantId, isDeleted: { $ne: true } });
  if (!project) throw AppError.notFound('Project not found');

  const milestone = project.milestones.id(milestoneId);
  if (!milestone) throw AppError.notFound('Milestone not found');
  milestone.deleteOne();
  project.progress = computeProjectProgress(project.milestones, project.progress);
  project.updatedBy = user?.id;
  await project.save();
  return project;
}

export async function addProjectUpdate(projectId, tenantId, data, user) {
  const project = await Project.findOne({ _id: projectId, tenantId, isDeleted: { $ne: true } });
  if (!project) throw AppError.notFound('Project not found');

  const visibility = data.visibility === 'internal' ? 'internal' : 'client';
  const entry = {
    title: data.title,
    summary: data.summary,
    author: user?.email || user?.id || 'EasyDev Team',
    authorRole: user?.role || 'staff',
    visibility,
    attachments: Array.isArray(data.attachments) ? data.attachments : [],
    createdAt: new Date(),
  };
  project.updates.unshift(entry);
  project.updatedBy = user?.id;
  await project.save();

  if (visibility === 'client' && project.clientEmail) {
    void createNotification({
      tenantId,
      audience: 'user',
      recipientEmail: project.clientEmail,
      type: 'project_update',
      title: `New update on ${project.title}: ${data.title}`,
      message: data.summary.slice(0, 240),
      link: `/dashboard/projects/detail/?id=${project._id}`,
      entityType: 'project',
      entityId: project._id,
    });
    void leadEmail.sendProjectUpdate(project, entry);
  }

  return project;
}

export async function addProjectAttachments(projectId, tenantId, attachments, user) {
  const project = await Project.findOne({ _id: projectId, tenantId, isDeleted: { $ne: true } });
  if (!project) throw AppError.notFound('Project not found');

  const items = (Array.isArray(attachments) ? attachments : []).map((a) => ({
    fileId: String(a.fileId || a.id || a.filename),
    filename: String(a.filename || a.originalName || 'file'),
    url: String(a.url || a.publicUrl),
    mimetype: a.mimetype || a.mimeType,
    size: a.size,
    uploadedBy: user?.email || user?.id,
    uploadedAt: new Date(),
  }));

  project.attachments.push(...items);
  project.updatedBy = user?.id;
  await project.save();

  if (items.length > 0 && project.clientEmail) {
    void createNotification({
      tenantId,
      audience: 'user',
      recipientEmail: project.clientEmail,
      type: 'file_uploaded',
      title: `New file${items.length > 1 ? 's' : ''} added to ${project.title}`,
      message: items.map((i) => i.filename).join(', ').slice(0, 240),
      link: `/dashboard/projects/detail/?id=${project._id}`,
      entityType: 'project',
      entityId: project._id,
    });
  }

  return project;
}
