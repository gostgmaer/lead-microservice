import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import calculatorRouter from '../src/routes/calculator.js';

test('calculator accepts ai_agents and ai_automation project types without 400 validation error', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/calculator', calculatorRouter);
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const r = await fetch(`${base}/api/calculator/estimate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 150000, projectType: 'ai_agents', complexityLevel: 'standard', currency: 'USD' }),
    });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.success, true);
    assert.equal(body.data.summary.projectType, 'ai_agents');
    assert.equal(body.data.summary.totalProjectCost, 150000);
    assert.ok(Array.isArray(body.data.projectBreakdown.items) && body.data.projectBreakdown.items.length > 0);
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('config.app.env drives NODE_ENV=production errorHandler check', async () => {
  const prev = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const mod = await import(`../src/middleware/errorHandler.js?t=${Date.now()}`);
  process.env.NODE_ENV = prev;

  let statusSent = 0;
  let jsonSent = null;
  const req = { originalUrl: '/api/leads/secret', method: 'GET', ip: '127.0.0.1', get: () => 'test' };
  const res = {
    status(s) { statusSent = s; return this; },
    json(b) { jsonSent = b; return this; },
  };
  mod.errorHandler(new Error('getaddrinfo ENOTFOUND internal.cosmos.azure.com'), req, res, () => {});
  assert.equal(statusSent, 500);
  assert.equal(jsonSent.error.stack, undefined);
  assert.equal(jsonSent.debug, undefined);
  assert.doesNotMatch(jsonSent.message, /internal\.cosmos\.azure\.com/);
});
