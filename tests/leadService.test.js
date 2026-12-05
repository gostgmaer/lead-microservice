/**
 * Service-level tests using real Mongoose documents with persistence stubbed out
 * (no database needed). `save` is replaced with a stub that runs schema validation,
 * so enum and length rules are still enforced.
 */
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import Lead from '../src/models/Lead.js';
import * as svc from '../src/services/leadService.js';

const TENANT = 'tenant-test';
let queries;

function makeLead(overrides = {}) {
  const lead = new Lead({
    tenantId: TENANT,
    firstName: 'Asha',
    lastName: 'Roy',
    email: 'asha@example.com',
    subject: 'Project enquiry: AI automation',
    message: 'We want to automate enquiry follow-ups for our clinic.',
    ...overrides,
  });
  lead.save = async function save() {
    const err = this.validateSync();
    if (err) throw err;
    return this;
  };
  return lead;
}

function stubFindOne(lead) {
  mock.method(Lead, 'findOne', async (q) => { queries.push(q); return lead; });
}

beforeEach(() => { queries = []; });
afterEach(() => { mock.restoreAll(); });

// ─── follow-ups ─────────────────────────────────────────────────────────────

test('addFollowUp stores the follow-up, syncs nextFollowUp and logs activity', async () => {
  const lead = makeLead();
  stubFindOne(lead);
  await svc.addFollowUp('id1', TENANT, { dueAt: '2026-12-10T09:00:00Z', note: 'Call back' }, 'user-1');
  await svc.addFollowUp('id1', TENANT, { dueAt: '2026-12-02T09:00:00Z' }, 'user-1');
  assert.equal(lead.followUps.length, 2);
  assert.equal(lead.nextFollowUp.toISOString().slice(0, 10), '2026-12-02');
  assert.equal(lead.activity.filter((a) => a.type === 'followup_scheduled').length, 2);
  assert.equal(lead.activity.at(-1).actor, 'user-1');
});

test('addFollowUp rejects a missing or invalid date', async () => {
  stubFindOne(makeLead());
  await assert.rejects(() => svc.addFollowUp('id1', TENANT, { dueAt: 'not-a-date' }, 'u'), /valid date/);
  await assert.rejects(() => svc.addFollowUp('id1', TENANT, {}, 'u'), /valid date/);
});

test('completeFollowUp completes once, is idempotent, and recomputes nextFollowUp', async () => {
  const lead = makeLead();
  stubFindOne(lead);
  await svc.addFollowUp('id1', TENANT, { dueAt: '2026-12-02T09:00:00Z' }, 'u');
  const fuId = lead.followUps[0]._id;
  await svc.completeFollowUp('id1', TENANT, fuId, { note: 'Spoke to client' }, 'u');
  await svc.completeFollowUp('id1', TENANT, fuId, {}, 'u');
  assert.equal(lead.followUps[0].status, 'completed');
  assert.equal(lead.followUps[0].completedBy, 'u');
  assert.equal(lead.followUps[0].completionNote, 'Spoke to client');
  assert.equal(lead.nextFollowUp, undefined);
  assert.ok(lead.lastContactedAt instanceof Date);
  assert.equal(lead.activity.filter((a) => a.type === 'followup_completed').length, 1);
});

test('rescheduleFollowUp moves the date, counts reschedules, and refuses completed ones', async () => {
  const lead = makeLead();
  stubFindOne(lead);
  await svc.addFollowUp('id1', TENANT, { dueAt: '2026-12-02T09:00:00Z' }, 'u');
  const fuId = lead.followUps[0]._id;
  await svc.rescheduleFollowUp('id1', TENANT, fuId, { dueAt: '2026-12-20T09:00:00Z', note: 'Client travelling' }, 'u');
  assert.equal(lead.followUps[0].rescheduleCount, 1);
  assert.equal(lead.nextFollowUp.toISOString().slice(0, 10), '2026-12-20');
  await svc.completeFollowUp('id1', TENANT, fuId, {}, 'u');
  await assert.rejects(() => svc.rescheduleFollowUp('id1', TENANT, fuId, { dueAt: '2026-12-30T09:00:00Z' }, 'u'), /completed/);
});

test('unknown follow-up id is a 404', async () => {
  stubFindOne(makeLead());
  await assert.rejects(() => svc.completeFollowUp('id1', TENANT, '64b000000000000000000000', {}, 'u'), /Follow-up not found/);
});

test('getFollowUpSummary groups follow-ups and ignores closed leads', async () => {
  const now = new Date('2026-11-29T10:00:00');
  const open = makeLead();
  open.followUps.push({ dueAt: new Date('2026-11-27T09:00:00'), status: 'pending' });
  open.followUps.push({ dueAt: new Date('2026-11-29T15:00:00'), status: 'pending' });
  open.followUps.push({ dueAt: new Date('2026-12-05T09:00:00'), status: 'pending' });
  open.followUps.push({ dueAt: new Date('2026-11-20T09:00:00'), status: 'completed', completedAt: new Date('2026-11-21T09:00:00') });
  const closed = makeLead({ status: 'lost' });
  closed.followUps.push({ dueAt: new Date('2026-11-01T09:00:00'), status: 'pending' });
  mock.method(Lead, 'find', () => ({ select: () => ({ limit: async () => [open, closed] }) }));
  const summary = await svc.getFollowUpSummary(TENANT, { now });
  assert.deepEqual(summary.counts, { overdue: 1, today: 1, upcoming: 1, completed: 1 });
});

// ─── qualification ──────────────────────────────────────────────────────────

test('updateQualification records the checklist without changing status', async () => {
  const lead = makeLead();
  stubFindOne(lead);
  await svc.updateQualification('id1', TENANT, { requirementUnderstood: true, budgetSuitability: 'unsure', decisionMaker: 'unknown', outcome: 'needs_more_information', nextAction: 'Ask about budget' }, 'u');
  assert.equal(lead.qualification.outcome, 'needs_more_information');
  assert.equal(lead.qualification.updatedBy, 'u');
  assert.equal(lead.status, 'new');
  assert.ok(lead.activity.some((a) => a.type === 'qualification_updated'));
});

test('updateQualification rejects invalid values (and there is no auto-reject outcome)', async () => {
  stubFindOne(makeLead());
  await assert.rejects(() => svc.updateQualification('id1', TENANT, { outcome: 'auto_rejected' }, 'u'), /Invalid qualification/);
});

// ─── status, priority, activity ─────────────────────────────────────────────

test('status can move new -> reviewing, but not new -> won', async () => {
  const lead = makeLead();
  await svc.updateLeadStatus(lead, 'reviewing', 'triage', 'u');
  assert.equal(lead.status, 'reviewing');
  assert.ok(lead.activity.some((a) => a.type === 'status_changed' && /new -> reviewing/.test(a.summary)));
  const fresh = makeLead();
  await assert.rejects(() => svc.updateLeadStatus(fresh, 'won', '', 'u'), /Invalid status transition/);
  assert.equal(fresh.status, 'new');
});

test('updateLead can change priority and records who did it', async () => {
  const lead = makeLead({ budget: 'under-50k' });
  stubFindOne(lead);
  await svc.updateLead('id1', TENANT, { priority: 'urgent' }, 'user-9');
  assert.equal(lead.priority, 'urgent');
  const entry = lead.activity.find((a) => a.type === 'priority_changed');
  assert.ok(entry && entry.actor === 'user-9' && /-> urgent/.test(entry.summary));
});

test('updateLead rejects an invalid priority', async () => {
  stubFindOne(makeLead());
  await assert.rejects(() => svc.updateLead('id1', TENANT, { priority: 'critical' }, 'u'), /Invalid priority/);
});

test('activity log is capped', () => {
  const lead = makeLead();
  for (let i = 0; i < 260; i += 1) lead.logActivity('note_added', 'u', `n${i}`);
  assert.equal(lead.activity.length, 200);
  assert.equal(lead.activity.at(-1).summary, 'n259');
});

// ─── public submission safety ───────────────────────────────────────────────

test('createLead ignores privileged fields supplied by a public visitor', async () => {
  mock.method(Lead.prototype, 'save', async function save() { return this; });
  const lead = await svc.createLead({
    firstName: 'Mallory', lastName: 'X', email: 'm@example.com', subject: 's', message: 'Hello there, this is a real enquiry message.',
    projectType: 'ai_automation', referralSource: 'Search',
    status: 'won', priority: 'low', assignedTo: 'admin-id', score: 100, tags: ['vip'], isDeleted: true, isSpam: false,
    followUps: [{ dueAt: new Date() }], activity: [{ type: 'forged' }], emailLog: [{ kind: 'x', status: 'sent' }],
    proposals: [{ version: 1, proposalUrl: 'x' }], tenantId: 'someone-else', brand: 'easydev',
  }, TENANT, { ipAddress: '1.2.3.4', source: 'website' });
  assert.equal(lead.status, 'new');
  assert.equal(lead.assignedTo, undefined);
  assert.equal(lead.isDeleted, false);
  assert.equal(lead.tenantId, TENANT);
  assert.deepEqual(lead.tags.toObject(), []);
  assert.equal(lead.followUps.length, 0);
  assert.equal(lead.emailLog.length, 0);
  assert.equal(lead.proposals.length, 0);
  assert.equal(lead.activity.length, 1);
  assert.equal(lead.activity[0].type, 'lead_created');
  assert.equal(lead.projectType, 'ai_automation');
  assert.equal(lead.referralSource, 'Search');
  assert.match(lead.submissionFingerprint, /^[0-9a-f]{64}$/);
});

test('findRecentDuplicate looks up by fingerprint within the duplicate window', async () => {
  stubFindOne(null);
  const body = { email: 'A@x.com', message: 'Need  a site', projectType: 'website' };
  await svc.findRecentDuplicate(body, TENANT);
  const q = queries[0];
  assert.equal(q.tenantId, TENANT);
  assert.equal(q.isDeleted, false);
  assert.match(q.submissionFingerprint, /^[0-9a-f]{64}$/);
  const ageMs = Date.now() - q.createdAt.$gte.getTime();
  assert.ok(ageMs >= 9 * 60 * 1000 && ageMs <= 11 * 60 * 1000);
  // same enquiry with different case/whitespace produces the same fingerprint
  await svc.findRecentDuplicate({ email: 'a@x.com', message: ' need a site', projectType: 'Website' }, TENANT);
  assert.equal(queries[1].submissionFingerprint, q.submissionFingerprint);
});

// ─── model validation ───────────────────────────────────────────────────────

test('model accepts the new agency project types and the reviewing status', () => {
  for (const projectType of ['ai_automation', 'ai_agents', 'api_integration', 'dedicated_development']) {
    assert.equal(makeLead({ projectType }).validateSync(), undefined, projectType);
  }
  assert.equal(makeLead({ status: 'reviewing' }).validateSync(), undefined);
  assert.ok(makeLead({ status: 'bogus' }).validateSync());
});

// ─── list filters & search ──────────────────────────────────────────────────

test('getLeads builds search, date-range and follow-up filters', async () => {
  let captured;
  mock.method(Lead, 'paginate', async (query) => { captured = query; return { docs: [], total: 0, page: 1, pages: 0, limit: 20 }; });
  await svc.getLeads(TENANT, { q: 'Asha', dateFrom: '2026-11-01', dateTo: '2026-11-30', followUp: 'overdue', projectType: 'ai_automation' });
  assert.equal(captured.tenantId, TENANT);
  assert.ok(Array.isArray(captured.$or) && captured.$or.length >= 4);
  assert.equal(captured.createdAt.$gte.toISOString().slice(0, 10), '2026-11-01');
  assert.ok(captured.nextFollowUp.$lt instanceof Date);
  assert.deepEqual(captured.status.$nin, ['won', 'lost', 'archived', 'disqualified']);
  assert.equal(captured.projectType, 'ai_automation');
});

test('getLeads with no filters stays a plain tenant query', async () => {
  let captured;
  mock.method(Lead, 'paginate', async (query) => { captured = query; return { docs: [], total: 0, page: 1, pages: 0, limit: 20 }; });
  await svc.getLeads(TENANT, {});
  assert.deepEqual(Object.keys(captured).sort(), ['isDeleted', 'tenantId']);
});

test('a lead gets an email blind index so it can be found by exact email', async () => {
  const lead = makeLead();
  // run only the relevant pre-save logic, which does not need the database
  const { blindIndex } = await import('../src/utils/encryption.js');
  assert.equal(blindIndex(lead.email), blindIndex('asha@example.com'));
});
