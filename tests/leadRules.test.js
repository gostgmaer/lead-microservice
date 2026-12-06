import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VALID_TRANSITIONS, isValidTransition, derivePriority, submissionFingerprint,
  followUpBucket, nextPendingDue, validateQualification,
} from '../src/utils/leadRules.js';

test('new leads can move to reviewing, and reviewing onward', () => {
  assert.ok(isValidTransition('new', 'reviewing'));
  assert.ok(isValidTransition('reviewing', 'qualified'));
  assert.ok(isValidTransition('reviewing', 'contacted'));
  assert.ok(isValidTransition('on_hold', 'reviewing'));
});

test('invalid transitions are rejected and terminal states stay terminal', () => {
  assert.equal(isValidTransition('new', 'won'), false);
  assert.equal(isValidTransition('reviewing', 'proposal_accepted'), false);
  assert.deepEqual(VALID_TRANSITIONS.archived, []);
  assert.deepEqual(VALID_TRANSITIONS.disqualified, []);
  assert.equal(isValidTransition('won', 'new'), false);
});

test('every transition target is itself a known status', () => {
  const known = new Set(Object.keys(VALID_TRANSITIONS));
  for (const [from, targets] of Object.entries(VALID_TRANSITIONS)) {
    for (const t of targets) assert.ok(known.has(t), `${from} -> ${t} targets an unknown status`);
  }
});

test('priority is derived from budget and timeline', () => {
  assert.equal(derivePriority({ budget: 'over-1500k' }), 'urgent');
  assert.equal(derivePriority({ budget: '150k-500k' }), 'high');
  assert.equal(derivePriority({ timeline: 'asap' }), 'high');
  assert.equal(derivePriority({ budget: 'under-50k' }), 'low');
  assert.equal(derivePriority({ budget: 'not-sure' }), 'medium');
  assert.equal(derivePriority({}), 'medium');
});

test('fingerprint ignores case and whitespace but not content', () => {
  const a = submissionFingerprint({ email: 'A@x.com', message: 'Need  a  site', projectType: 'website' });
  const b = submissionFingerprint({ email: 'a@x.com ', message: ' need a site', projectType: 'Website' });
  const c = submissionFingerprint({ email: 'a@x.com', message: 'Need an app', projectType: 'website' });
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('follow-ups are bucketed relative to today', () => {
  const now = new Date('2026-11-29T10:00:00');
  assert.equal(followUpBucket({ status: 'pending', dueAt: '2026-11-28T09:00:00' }, now), 'overdue');
  assert.equal(followUpBucket({ status: 'pending', dueAt: '2026-11-29T08:00:00' }, now), 'today');
  assert.equal(followUpBucket({ status: 'pending', dueAt: '2026-11-29T23:00:00' }, now), 'today');
  assert.equal(followUpBucket({ status: 'pending', dueAt: '2026-12-01T09:00:00' }, now), 'upcoming');
  assert.equal(followUpBucket({ status: 'completed', dueAt: '2026-11-01T09:00:00' }, now), 'completed');
});

test('nextPendingDue returns the earliest pending follow-up or null', () => {
  const list = [
    { status: 'completed', dueAt: '2026-11-01' },
    { status: 'pending', dueAt: '2026-12-10' },
    { status: 'pending', dueAt: '2026-12-02' },
  ];
  assert.equal(nextPendingDue(list).toISOString().slice(0, 10), '2026-12-02');
  assert.equal(nextPendingDue([{ status: 'completed', dueAt: '2026-11-01' }]), null);
  assert.equal(nextPendingDue([]), null);
});

test('qualification validation accepts valid and rejects invalid values', () => {
  assert.deepEqual(validateQualification({ requirementUnderstood: true, budgetSuitability: 'unsure', feasibility: 'feasible', decisionMaker: 'unknown', outcome: 'needs_more_information', nextAction: 'Call on Monday' }), []);
  const errs = validateQualification({ outcome: 'auto_rejected', budgetSuitability: 'cheap', requirementUnderstood: 'yes' });
  assert.equal(errs.length, 3);
});

import { buildSearchConditions, escapeRegex } from '../src/utils/leadRules.js';
import { blindIndex } from '../src/utils/encryption.js';

test('blind index is deterministic, case-insensitive and does not reveal the value', () => {
  const a = blindIndex('Asha@Example.com ');
  assert.equal(a, blindIndex('asha@example.com'));
  assert.notEqual(a, blindIndex('other@example.com'));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.ok(!a.includes('asha'));
  assert.equal(blindIndex(''), undefined);
});

test('search escapes regex input so it cannot be abused', () => {
  assert.equal(escapeRegex('a.*(b)+'), String.raw`a\.\*\(b\)\+`);
  const conds = buildSearchConditions('(a+)+$');
  assert.equal(conds[0].firstName.$regex, String.raw`\(a\+\)\+\$`);
  // the escaped pattern matches the literal text only
  assert.ok(new RegExp(conds[0].firstName.$regex, 'i').test('x(a+)+$y'));
  assert.ok(!new RegExp(conds[0].firstName.$regex, 'i').test('aaaa'));
});

test('search recognises lead numbers, full names and emails', () => {
  const byNumber = buildSearchConditions('EASY-2026-29-00012');
  assert.ok(byNumber.some((c) => c.leadNumber === 12));
  assert.ok(buildSearchConditions('L-7').some((c) => c.leadNumber === 7));
  const byName = buildSearchConditions('Asha Roy');
  assert.ok(byName.some((c) => c.firstName && c.lastName));
  const byMultiWord = buildSearchConditions('QA Full E2E 1796565569608');
  assert.ok(byMultiWord.some((c) => c.firstName?.$regex === 'QA' && c.lastName?.$regex === 'Full E2E 1796565569608'));
  const byEmail = buildSearchConditions('Asha@Example.com', { emailHashOf: blindIndex });
  assert.ok(byEmail.some((c) => c.emailHash === blindIndex('asha@example.com')));
  assert.equal(buildSearchConditions('   '), null);
  assert.equal(buildSearchConditions(undefined), null);
});

import { canAccessLeads, leadAccessKind } from '../src/utils/leadRules.js';

test('access kind follows the HTTP method', () => {
  assert.equal(leadAccessKind('get'), 'read');
  assert.equal(leadAccessKind('HEAD'), 'read');
  assert.equal(leadAccessKind('DELETE'), 'delete');
  assert.equal(leadAccessKind('PATCH'), 'write');
  assert.equal(leadAccessKind('POST'), 'write');
});

test('permissions are authoritative when supplied', () => {
  assert.equal(canAccessLeads({ kind: 'read', permissions: ['lead:read_all'], roles: ['viewer'] }), true);
  assert.equal(canAccessLeads({ kind: 'write', permissions: ['lead:read_all'], roles: ['tenant_admin'] }), false);
  assert.equal(canAccessLeads({ kind: 'delete', permissions: ['lead:manage'], roles: [] }), true);
  // a customer's self-service permissions never open the admin API, whatever role string they carry
  assert.equal(canAccessLeads({ kind: 'read', permissions: ['lead:create', 'lead:read'], roles: ['tenant_admin'] }), false);
});

test('role fallback applies only when no permissions were supplied', () => {
  assert.equal(canAccessLeads({ kind: 'delete', permissions: [], roles: ['tenant_admin'] }), true);
  assert.equal(canAccessLeads({ kind: 'write', permissions: [], roles: ['admin'] }), true);
  assert.equal(canAccessLeads({ kind: 'read', permissions: [], roles: ['viewer'] }), true);
  assert.equal(canAccessLeads({ kind: 'write', permissions: [], roles: ['viewer'] }), false);
  for (const role of ['member', 'customer', 'service_account', 'unknown']) {
    for (const kind of ['read', 'write', 'delete']) assert.equal(canAccessLeads({ kind, permissions: [], roles: [role] }), false, `${role} ${kind}`);
  }
  assert.equal(canAccessLeads({ kind: 'read', permissions: [], roles: [] }), false);
});
