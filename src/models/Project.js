import mongoose from 'mongoose';
import Counter from './Counter.js';
import { encrypt, decrypt, blindIndex } from '../utils/encryption.js';
import {
  PROJECT_STATUS_ENUM,
  MILESTONE_STATUS_ENUM,
  computeProjectProgress,
} from '../utils/projectRules.js';

const attachmentSchema = new mongoose.Schema(
  {
    fileId: { type: String, required: true },
    filename: { type: String, required: true },
    url: { type: String, required: true },
    mimetype: { type: String },
    size: { type: Number },
    uploadedAt: { type: Date, default: Date.now },
    uploadedBy: { type: String },
  },
  { _id: true },
);

const milestoneSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 2000 },
    status: { type: String, enum: MILESTONE_STATUS_ENUM, default: 'pending' },
    dueDate: { type: Date },
    completedAt: { type: Date },
    deliverables: { type: [String], default: [] },
    order: { type: Number, default: 0 },
  },
  { _id: true, timestamps: true },
);

const projectUpdateSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    summary: { type: String, required: true, trim: true, maxlength: 4000 },
    author: { type: String },
    authorRole: { type: String },
    visibility: { type: String, enum: ['client', 'internal'], default: 'client' },
    attachments: { type: [attachmentSchema], default: [] },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const projectSchema = new mongoose.Schema(
  {
    tenantId: { type: String, required: true, trim: true, index: true },
    projectNumber: { type: Number },
    leadId: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', index: true },
    leadNumber: { type: String, trim: true },

    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 5000 },

    clientName: { type: String, required: true, trim: true, maxlength: 200 },
    clientEmail: { type: String, lowercase: true, trim: true, get: decrypt, set: encrypt },
    clientEmailHash: { type: String, index: true },
    clientCompany: { type: String, trim: true, maxlength: 200 },

    projectType: { type: String, trim: true, default: 'other' },
    status: { type: String, enum: PROJECT_STATUS_ENUM, default: 'planning', index: true },
    progress: { type: Number, default: 0, min: 0, max: 100 },

    startDate: { type: Date },
    targetEndDate: { type: Date },
    completedAt: { type: Date },

    budgetAmount: { type: Number, min: 0 },
    currency: { type: String, default: 'INR', maxlength: 10 },

    repoUrl: { type: String, trim: true, maxlength: 500 },
    stagingUrl: { type: String, trim: true, maxlength: 500 },
    liveUrl: { type: String, trim: true, maxlength: 500 },

    milestones: { type: [milestoneSchema], default: [] },
    updates: { type: [projectUpdateSchema], default: [] },
    attachments: { type: [attachmentSchema], default: [] },

    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date },
    deletedBy: { type: String },
    createdBy: { type: String },
    updatedBy: { type: String },
  },
  { timestamps: true, toJSON: { virtuals: true, getters: true }, toObject: { virtuals: true, getters: true } },
);

projectSchema.index({ tenantId: 1, clientEmailHash: 1, isDeleted: 1 });
projectSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
projectSchema.index({ tenantId: 1, projectNumber: 1 }, { unique: true });

export function formatProjectNumber(projectNumber, createdAt) {
  const date = createdAt ? new Date(createdAt) : new Date();
  const yyyy = date.getFullYear();
  const num = String(projectNumber || 0).padStart(5, '0');
  return `PROJ-${yyyy}-${num}`;
}

projectSchema.virtual('projectNumberFormatted').get(function () {
  return formatProjectNumber(this.projectNumber, this.createdAt);
});

projectSchema.pre('save', async function (next) {
  if (this.isNew) {
    this.projectNumber = await Counter.nextSequence(`project_${this.tenantId}`);
  }
  if ((this.isNew || this.isModified('clientEmail')) && this.clientEmail) {
    this.clientEmailHash = blindIndex(this.clientEmail);
  }
  if (Array.isArray(this.milestones) && this.milestones.length > 0) {
    this.progress = computeProjectProgress(this.milestones, this.progress);
  }
  if (this.status === 'completed' && !this.completedAt) {
    this.completedAt = new Date();
  }
  next();
});

const Project = mongoose.models.Project || mongoose.model('Project', projectSchema);
export default Project;
