import http from 'node:http';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const SECRET = 'test-secret-for-project-access-control';
let server;
let baseProjects;
let baseLeads;
let jwt;
let computeProjectProgress;
let canAccessProjects;
let sanitizeProjectForClient;
let createNotification;
const tokens = {};

before(async () => {
  process.env.JWT_SECRET = SECRET;
  delete process.env.JWT_PUBLIC_KEY;
  const express = (await import('express')).default;
  jwt = (await import('jsonwebtoken')).default;
  const mongoose = (await import('mongoose')).default;
  mongoose.set('bufferCommands', false);

  ({ computeProjectProgress, canAccessProjects, sanitizeProjectForClient } = await import('../src/utils/projectRules.js'));
  ({ createNotification } = await import('../src/services/notificationService.js'));

  const { default: projectRoutes } = await import('../src/routes/projects.js');
  const { default: leadRoutes } = await import('../src/routes/leads.js');
  const { errorHandler } = await import('../src/middleware/errorHandler.js');

  const app = express();
  app.use(express.json());
  app.use('/api/projects', projectRoutes);
  app.use('/api/leads', leadRoutes);
  app.use(errorHandler);

  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  baseProjects = `http://127.0.0.1:${port}/api/projects`;
  baseLeads = `http://127.0.0.1:${port}/api/leads`;

  const { default: config } = await import('../src/config/setting.js');
  const claims = {
    ...(config.auth.jwtIssuer ? { iss: config.auth.jwtIssuer } : {}),
    ...(config.auth.jwtAudience ? { aud: config.auth.jwtAudience } : {}),
  };
  const sign = (role, permissions, email = `${role}@example.com`) =>
    jwt.sign({ sub: `${role}-1`, email, role, permissions, tenantId: 'tenant-test', ...claims }, SECRET, {
      algorithm: 'HS256',
      expiresIn: '5m',
    });

  tokens.member = sign('member', ['lead:create', 'lead:read'], 'client@example.com');
  tokens.viewer = sign('viewer', ['lead:read', 'lead:read_all']);
  tokens.staff = sign('tenant_admin', ['lead:read_all', 'lead:update', 'lead:delete']);
});

after(async () => {
  await new Promise((r) => server.close(r));
});

async function call(url, method = 'GET', token = null, body = null) {
  const res = await fetch(url, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-tenant-id': 'tenant-test',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  return res.status;
}

test('computeProjectProgress computes weighted progress from milestones', () => {
  assert.equal(computeProjectProgress([], 35), 35);
  assert.equal(
    computeProjectProgress([
      { status: 'completed' },
      { status: 'in_progress' },
      { status: 'pending' },
    ]),
    50,
  );
  assert.equal(
    computeProjectProgress([
      { status: 'completed' },
      { status: 'completed' },
    ]),
    100,
  );
});

test('sanitizeProjectForClient strips internal updates', () => {
  const clean = sanitizeProjectForClient({
    _id: 'p1',
    title: 'CRM Build',
    clientName: 'Asha',
    status: 'in_progress',
    progress: 50,
    updates: [
      { title: 'Public update', summary: 'Auth shipped', visibility: 'client' },
      { title: 'Internal note', summary: 'Margin check', visibility: 'internal' },
    ],
  });
  assert.equal(clean.updates.length, 1);
  assert.equal(clean.updates[0].title, 'Public update');
});

test('canAccessProjects allows staff and denies members', () => {
  assert.equal(canAccessProjects({ kind: 'read', permissions: ['lead:read_all'], roles: ['admin'] }), true);
  assert.equal(canAccessProjects({ kind: 'write', permissions: ['lead:read_all'], roles: ['viewer'] }), false);
  assert.equal(canAccessProjects({ kind: 'read', permissions: ['lead:read'], roles: ['member'] }), false);
});

test('project and client-lead routes enforce authentication and RBAC', async () => {
  const ID = '64b000000000000000000001';

  // Unauthenticated -> 401
  assert.equal(await call(`${baseProjects}/mine`), 401);
  assert.equal(await call(`${baseProjects}`), 401);
  assert.equal(await call(`${baseLeads}/mine`), 401);

  // Member cannot access staff project list, stats, or mutations -> 403
  assert.equal(await call(`${baseProjects}`, 'GET', tokens.member), 403);
  assert.equal(await call(`${baseProjects}/stats`, 'GET', tokens.member), 403);
  assert.equal(
    await call(`${baseProjects}`, 'POST', tokens.member, { title: 'Test', clientName: 'Client' }),
    403,
  );
  assert.equal(await call(`${baseProjects}/from-lead/${ID}`, 'POST', tokens.member, {}), 403);
  assert.equal(await call(`${baseProjects}/${ID}`, 'PATCH', tokens.member, { title: 'X' }), 403);
  assert.equal(await call(`${baseProjects}/${ID}`, 'DELETE', tokens.member), 403);

  // Member CAN reach /mine (passes auth/RBAC guard; fails only due to no DB)
  assert.notEqual(await call(`${baseProjects}/mine`, 'GET', tokens.member), 401);
  assert.notEqual(await call(`${baseProjects}/mine`, 'GET', tokens.member), 403);
  assert.notEqual(await call(`${baseLeads}/mine`, 'GET', tokens.member), 401);
  assert.notEqual(await call(`${baseLeads}/mine`, 'GET', tokens.member), 403);
});

test('notificationService exports createNotification helper for central notification-service', () => {
  assert.equal(typeof createNotification, 'function');
});
