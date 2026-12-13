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

test('proposalPdf generates valid PDFs with dynamic project profiles, currency words, tax logic, and ESIGN audit certificate', async () => {
  const {
    buildProposalPdfBuffer,
    normalizeProposalData,
    amountInWords,
    getProjectProfile,
  } = await import('../src/utils/proposalPdf.js');

  const profile = getProjectProfile('ai_agents');
  assert.match(profile.subtitle, /AI Agent Systems/i);
  assert.ok(Array.isArray(profile.overviewIncludes) && profile.overviewIncludes.length > 0);

  assert.match(amountInWords(150000, 'USD'), /One Hundred Fifty Thousand US Dollars Only/i);
  assert.match(amountInWords(150000, 'INR'), /One Lakh Fifty Thousand Rupees Only/i);

  const normalizedInv = normalizeProposalData({
    documentType: 'invoice',
    projectName: 'Autonomous Agent Suite',
    projectType: 'ai_agents',
    currency: 'USD',
    development: { items: [{ component: 'Agent Core', amount: 12000 }] },
    launch: { total: 500 },
    discount: 500,
    // Omit gstRate — must default to 0 (no silent tax override)
  });
  assert.equal(normalizedInv.gstRate, 0);
  assert.equal(normalizedInv.gstAmount, 0);
  assert.equal(normalizedInv.grandTotal, 12000);
  assert.equal(normalizedInv.currency, 'USD');

  const baseBuf = await buildProposalPdfBuffer({
    documentType: 'proposal',
    documentNumber: 'P-00013-v1',
    projectName: 'Autonomous Agent Suite',
    projectType: 'ai_agents',
    currency: 'USD',
    timeline: '6–8 Weeks',
    client: { firstName: 'Jane', lastName: 'Doe', company: 'Acme AI', email: 'jane@acme.ai' },
    development: { items: [{ component: 'Orchestration Engine', amount: 25000 }] },
    launch: { total: 1000 },
  });
  assert.ok(Buffer.isBuffer(baseBuf) && baseBuf.subarray(0, 5).toString('utf8') === '%PDF-');

  const signedBuf = await buildProposalPdfBuffer({
    documentType: 'proposal',
    documentNumber: 'P-00013-v1',
    projectName: 'Autonomous Agent Suite',
    projectType: 'ai_agents',
    currency: 'USD',
    client: { firstName: 'Jane', lastName: 'Doe', company: 'Acme AI', email: 'jane@acme.ai' },
    development: { items: [{ component: 'Orchestration Engine', amount: 25000 }] },
    launch: { total: 1000 },
    signatureCertificate: {
      signerName: 'Jane Doe',
      signedAt: '2026-12-09T08:00:00.000Z',
      signerIp: '203.0.113.10',
      documentSha256: 'a'.repeat(64),
    },
  });
  assert.ok(signedBuf.length > baseBuf.length, 'Signed countersigned PDF should include the ESIGN Audit Certificate page');

  // Verify flat alias + breakdown flattening + exact milestone calculations
  const flatNormalized = normalizeProposalData({
    documentType: 'quotation',
    currency: 'INR',
    discountAmount: 5000,
    taxRate: 18,
    breakdown: {
      development: { items: [{ component: 'Backend API', amount: 100000 }] },
      launch: { total: 5000 },
      payment: { advancePct: 40, designPct: 30, launchPct: 30 },
    },
  });
  assert.equal(flatNormalized.oneTimeSubtotal, 105000);
  assert.equal(flatNormalized.taxable, 100000);
  assert.equal(flatNormalized.gstAmount, 18000);
  assert.equal(flatNormalized.grandTotal, 118000);
  assert.equal(
    flatNormalized.milestones.advanceAmount + flatNormalized.milestones.designAmount + flatNormalized.milestones.launchAmount,
    118000,
  );

  // Verify microservice APP_NAME never leaks as client-facing agency name
  const prevAppName = process.env.APP_NAME;
  const prevAgencyName = process.env.AGENCY_NAME;
  process.env.APP_NAME = 'lead-microservice';
  delete process.env.AGENCY_NAME;
  const freshMod = await import(`../src/utils/proposalPdf.js?brand=${Date.now()}`);
  const cleanBrand = freshMod.normalizeProposalData({});
  assert.equal(cleanBrand.agency.name, 'EasyDev');
  if (prevAppName !== undefined) process.env.APP_NAME = prevAppName; else delete process.env.APP_NAME;
  if (prevAgencyName !== undefined) process.env.AGENCY_NAME = prevAgencyName;

  // Verify all 4 document types render cleanly into valid %PDF- buffers
  for (const dt of ['proposal', 'quotation', 'invoice', 'contract']) {
    const out = await buildProposalPdfBuffer({
      documentType: dt,
      currency: 'INR',
      gstRate: 18,
      discount: 2000,
      development: { items: [{ component: 'Platform Core', amount: 100000 }] },
      launch: { total: 10000 },
      hosting: { monthly: 5000 },
    });
    assert.ok(Buffer.isBuffer(out) && out.subarray(0, 5).toString('utf8') === '%PDF-', `${dt} must render a valid PDF`);
  }

  // Verify India -> INR vs outside India -> USD inference & USD calculator/PDF baseline scaling
  const { inferLeadCurrency } = await import('../src/utils/leadRules.js');
  assert.equal(inferLeadCurrency({ country: 'India', phone: '+919820155440' }), 'INR');
  assert.equal(inferLeadCurrency({ country: 'United States', phone: '+14155550192' }), 'USD');
  assert.equal(inferLeadCurrency({ phone: '+91 98111 22334' }), 'INR');
  assert.equal(inferLeadCurrency({ phone: '+44 20 7946 0958' }), 'USD');
  assert.equal(inferLeadCurrency({ timezone: 'Asia/Kolkata' }), 'INR');
  assert.equal(inferLeadCurrency({ timezone: 'America/New_York' }), 'USD');

  const usdDefaults = normalizeProposalData({
    documentType: 'proposal',
    currency: 'USD',
    development: { items: [{ component: 'SaaS Portal', amount: 3000 }] },
  });
  assert.equal(usdDefaults.launchTotal, 250);
  assert.equal(usdDefaults.hostingMonthly, 49);
});
