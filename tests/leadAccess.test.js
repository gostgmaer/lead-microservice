/**
 * Access-control tests against the REAL lead router (no database needed: every case below is
 * decided by middleware before any handler touches Mongo).
 */
import http from 'node:http';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const SECRET = 'test-secret-for-access-control-only';
let server;
let base;
let jwt;

const tokens = {};

before(async () => {
  process.env.JWT_SECRET = SECRET;
  delete process.env.JWT_PUBLIC_KEY;
  const express = (await import('express')).default;
  jwt = (await import('jsonwebtoken')).default;
  const mongoose = (await import('mongoose')).default;
  mongoose.set('bufferCommands', false); // fail fast instead of waiting for a database
  const { default: leadRoutes } = await import('../src/routes/leads.js');
  const { errorHandler } = await import('../src/middleware/errorHandler.js');

  const app = express();
  app.use(express.json());
  app.use('/api/leads', leadRoutes);
  app.use(errorHandler);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/api/leads`;

  // Match whatever issuer/audience this environment verifies (set via .env in some setups).
  const { default: config } = await import('../src/config/setting.js');
  const claims = {
    ...(config.auth.jwtIssuer ? { iss: config.auth.jwtIssuer } : {}),
    ...(config.auth.jwtAudience ? { aud: config.auth.jwtAudience } : {}),
  };
  const sign = (role, permissions) => jwt.sign({ sub: `${role}-1`, role, permissions, tenantId: 'tenant-test', ...claims }, SECRET, { algorithm: 'HS256', expiresIn: '5m' });
  // Matches the IAM seed: customers hold lead:create + lead:read only.
  tokens.member = sign('member', ['lead:create', 'lead:read', 'proposal:read']);
  // "viewer" is read-only across the platform.
  tokens.viewer = sign('viewer', ['lead:read', 'lead:read_all']);
  tokens.staff = sign('tenant_admin', ['lead:read_all', 'lead:update', 'lead:delete']);
  // The lean-JWT case: no permissions in the token and IAM introspection not configured.
  tokens.memberNoPerms = sign('member', []);
  tokens.staffNoPerms = sign('tenant_admin', []);
  tokens.viewerNoPerms = sign('viewer', []);
});

after(async () => { await new Promise((r) => server.close(r)); });

async function call(method, path, token, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-tenant-id': 'tenant-test', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  return res.status;
}

const ID = '64b000000000000000000001';
const ADMIN_ROUTES = [
  ['GET', ''], ['GET', '/stats'], ['GET', '/export'], ['GET', '/search?q=a'], ['GET', '/follow-up'], ['GET', '/follow-ups/summary'],
  ['GET', `/${ID}`], ['PATCH', `/${ID}`, { priority: 'low' }], ['DELETE', `/${ID}`],
  ['POST', `/${ID}/notes`, { content: 'x' }], ['POST', `/${ID}/follow-ups`, { dueAt: '2026-12-01T10:00:00Z' }],
  ['PATCH', `/${ID}/follow-ups/${ID}/complete`, {}], ['PATCH', `/${ID}/qualification`, { outcome: 'qualified' }],
  ['PATCH', `/${ID}/status`, { status: 'reviewing' }], ['POST', '/bulk-delete', { ids: [ID] }], ['POST', '/bulk-update', { ids: [ID] }],
];

test('no token: every admin route is 401', async () => {
  for (const [method, path, body] of ADMIN_ROUTES) {
    assert.equal(await call(method, path, null, body), 401, `${method} ${path}`);
  }
});

test('invalid token is 401', async () => {
  assert.equal(await call('GET', '', 'not-a-real-token'), 401);
  const wrongKey = jwt.sign({ sub: 'x', role: 'tenant_admin', permissions: ['lead:read_all'] }, 'another-secret', { algorithm: 'HS256' });
  assert.equal(await call('GET', '', wrongKey), 401);
});

test('a customer (member) account is 403 on every admin route', async () => {
  for (const [method, path, body] of ADMIN_ROUTES) {
    assert.equal(await call(method, path, tokens.member, body), 403, `${method} ${path}`);
  }
});

test('a read-only account can read but never write or delete', async () => {
  for (const [method, path, body] of ADMIN_ROUTES.filter(([m]) => m !== 'GET')) {
    assert.equal(await call(method, path, tokens.viewer, body), 403, `${method} ${path}`);
  }
  // a permitted read passes the guard (it may fail later for lack of a database, but never with 401/403)
  const status = await call('GET', `/${ID}`, tokens.viewer);
  assert.ok(status !== 401 && status !== 403, `read-only GET reached the handler, got ${status}`);
});

test('staff with the right permissions pass the guard for writes and deletes', async () => {
  for (const [method, path, body] of [['PATCH', `/${ID}`, { priority: 'low' }], ['DELETE', `/${ID}`], ['POST', `/${ID}/follow-ups`, { dueAt: '2026-12-01T10:00:00Z' }]]) {
    const status = await call(method, path, tokens.staff, body);
    assert.ok(status !== 401 && status !== 403, `${method} ${path} should reach the handler, got ${status}`);
  }
});

test('the public submit route stays open without a token (and validates input)', async () => {
  const status = await call('POST', '/submit', null, { firstName: '' });
  assert.equal(status, 422);
});

test('lean-JWT mode (no permissions supplied): customers are still denied, staff are not locked out', async () => {
  for (const [method, path, body] of ADMIN_ROUTES) {
    assert.equal(await call(method, path, tokens.memberNoPerms, body), 403, `member ${method} ${path}`);
  }
  for (const [method, path, body] of [['GET', `/${ID}`], ['PATCH', `/${ID}`, { priority: 'low' }], ['DELETE', `/${ID}`]]) {
    const status = await call(method, path, tokens.staffNoPerms, body);
    assert.ok(status !== 401 && status !== 403, `staff ${method} ${path} should reach the handler, got ${status}`);
  }
  // read-only role: may read, may not write or delete
  const read = await call('GET', `/${ID}`, tokens.viewerNoPerms);
  assert.ok(read !== 401 && read !== 403, `viewer read reached the handler, got ${read}`);
  assert.equal(await call('PATCH', `/${ID}`, tokens.viewerNoPerms, { priority: 'low' }), 403);
  assert.equal(await call('DELETE', `/${ID}`, tokens.viewerNoPerms), 403);
});
