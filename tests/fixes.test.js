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

test('proposalPdf avoids uncontrolled page-break overflows and keeps multi-page layouts bounded', async () => {
  const { buildProposalPdfBuffer } = await import('../src/utils/proposalPdf.js');
  const countPages = (buf) => (buf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length;

  const richItems = Array.from({ length: 10 }, (_, idx) => ({
    component: `Engineering Module ${idx + 1}`,
    description: 'End-to-end API, UI workflows, validation rules, RBAC permissions, automated test coverage & deployment',
    amount: 15000 + idx * 1000,
  }));

  for (const dt of ['proposal', 'quotation', 'invoice', 'contract']) {
    const buf = await buildProposalPdfBuffer({
      documentType: dt,
      currency: 'INR',
      gstRate: 18,
      discount: 5000,
      projectTitle: 'Enterprise Multi-Branch Operations, Automated Billing, Role-Based Portals & Analytics Suite',
      projectSummary: 'Long multi-paragraph scope description verifying clean page-break wrapping without cursor teleporting or orphaned section headers.',
      notes: 'Includes CI/CD staging verification, security checks, weekly demos, and structured handover playbooks.',
      client: { firstName: 'Raghav', lastName: 'Rao', company: 'Deccan Precision Pvt. Ltd.', email: 'raghav@deccan.in' },
      development: { items: richItems },
      signatureCertificate: {
        signerName: 'Raghav Rao',
        signedAt: '2026-12-13T12:30:00.000Z',
        signerIp: '103.24.118.42',
        documentSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      },
    });
    assert.equal(buf.subarray(0, 5).toString('utf8'), '%PDF-');
    const pages = countPages(buf);
    // The proposal carries the full terms, so it is the longest document; the bounds catch runaway overflow.
    const maxExpected = { proposal: 12, contract: 7, quotation: 5, invoice: 4 }[dt];
    assert.ok(pages >= 2 && pages <= maxExpected, `${dt} page count (${pages}) should stay bounded (<= ${maxExpected})`);
  }
});

test('proposalPdf prices an amount-only quote at exactly the quoted total', async () => {
  const { normalizeProposalData } = await import('../src/utils/proposalPdf.js');
  for (const currency of ['INR', 'USD']) {
    const d = normalizeProposalData({ documentType: 'quotation', quotedAmount: 5000, quotedCurrency: currency });
    assert.equal(d.developmentTotal, 5000);
    assert.equal(d.launchTotal, 0);
    assert.equal(d.devItems.length, 1);
    assert.equal(d.grandTotal, 5000);
  }
});

test('superseded or already-actioned proposal versions cannot be accepted or declined', async () => {
  const { default: Lead } = await import('../src/models/Lead.js');
  const svc = await import('../src/services/leadService.js');
  const original = Lead.findOne;
  try {
    for (const entryStatus of ['revised', 'accepted', 'declined']) {
      const fake = {
        status: 'proposal_sent',
        proposals: [{ accessKey: 'old-key', status: entryStatus, version: 1, validUntil: null }],
      };
      Lead.findOne = async () => fake;
      await assert.rejects(
        svc.clientAcceptProposal('old-key', { signatureName: 'Client Name', consentAccepted: true }),
        (e) => e.statusCode === 422 && /no longer active/i.test(e.message),
        'accept ' + entryStatus,
      );
      await assert.rejects(
        svc.clientDeclineProposal('old-key', { declinedReason: 'changes' }),
        (e) => e.statusCode === 422 && /no longer active/i.test(e.message),
        'decline ' + entryStatus,
      );
    }
  } finally {
    Lead.findOne = original;
  }
});

test('proposal send/revise validators reject a validUntil in the past', async () => {
  const { validateSendProposal, validateReviseProposal } = await import('../src/validation/leadValidation.js');
  const { validationResult } = await import('express-validator');
  const run = async (chain, validUntil) => {
    const req = { body: { proposalUrl: 'https://example.com/p.pdf', quotedAmount: 1000, revisionNote: 'x', validUntil }, headers: {}, query: {}, params: {} };
    for (const mw of chain.slice(0, -1)) await mw.run(req);
    return validationResult(req).array().map((e) => e.path);
  };
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  for (const chain of [validateSendProposal, validateReviseProposal]) {
    assert.ok((await run(chain, '2020-01-01')).includes('validUntil'));
    assert.ok(!(await run(chain, tomorrow)).includes('validUntil'));
  }
});

// ── PDF/proposal minting routes must be staff-only ──
import { requireStaffWrite } from '../src/middleware/requireStaffWrite.js';

test('upload routes staff guard: rejects anon and customers, allows staff', () => {
  const run = (user) => {
    const res = { code: null, status(c) { this.code = c; return this; }, json() { return this; } };
    let nexted = false;
    requireStaffWrite({ user }, res, () => { nexted = true; });
    return { code: res.code, nexted };
  };
  assert.equal(run(undefined).code, 401);
  assert.deepEqual(run({ permissions: ['lead:create', 'lead:read'], roles: ['member'] }), { code: 403, nexted: false });
  assert.equal(run({ permissions: ['lead:update'], roles: ['admin'] }).nexted, true);
});

test('validateUpdateLead rejects objects and over-long values instead of storing "[object Object]"', async () => {
  const { validateUpdateLead } = await import('../src/validation/leadValidation.js');
  const run = async (body) => {
    const req = { body, headers: {}, get: () => undefined };
    let status = null;
    const res = { status(c) { status = c; return this; }, json() { return this; } };
    for (const mw of validateUpdateLead) {
      let called = false;
      await mw(req, res, () => { called = true; });
      if (!called) break;
    }
    return status;
  };
  assert.equal(await run({ firstName: { a: 1 } }), 422);
  assert.equal(await run({ lastName: 'x'.repeat(500) }), 422);
  assert.equal(await run({ company: ['a'] }), 422);
  assert.equal(await run({ tags: Array(40).fill('t') }), 422);
  assert.equal(await run({ firstName: 'Asha', company: 'Verma Pvt Ltd', tags: ['vip'] }), null);
});

test('assertProposalInputSane blocks zero qty, negative amounts, oversized discount and absurd tax', async () => {
  const { assertProposalInputSane } = await import('../src/utils/proposalInput.js');
  const ok = { development: { items: [{ component: 'A', qty: 2, amount: 500 }] }, discount: 100, gstRate: 18 };
  assert.doesNotThrow(() => assertProposalInputSane(ok));
  assert.throws(() => assertProposalInputSane({ development: { items: [{ qty: 0, amount: 1000 }] } }), /quantity/);
  assert.throws(() => assertProposalInputSane({ development: { items: [{ qty: 1, amount: -5 }] } }), /amount/);
  assert.throws(() => assertProposalInputSane({ development: { items: [{ qty: 1, amount: 100 }] }, discount: 500 }), /Discount/);
  assert.throws(() => assertProposalInputSane({ quotedAmount: 1000, discount: -1 }), /Discount/);
  assert.throws(() => assertProposalInputSane({ quotedAmount: 1000, gstRate: 180 }), /Tax rate/);
});

test('splitRuns routes Indic characters to script runs and keeps Latin/punctuation in the base font', async () => {
  const { splitRuns, hasIndic } = await import('../src/utils/pdfScriptFonts.js');
  assert.equal(hasIndic('Plain Latin, ₹5,000 — ok'), false);
  assert.equal(hasIndic('शर्मा'), true);
  const runs = splitRuns('Ravi शर्मा, রাহুল 5');
  assert.deepEqual(runs.map((r) => r.script), [null, 'devanagari', null, 'bengali', null]);
  assert.equal(runs.map((r) => r.text).join(''), 'Ravi शर्मा, রাহুল 5');
  // ZWJ inside a conjunct must stay with its script run
  assert.equal(splitRuns('क्\u200Dष').length, 1);
});

test('proposalPdf renders Indian-language client names and long Indic notes without throwing or overflowing', async () => {
  const { buildProposalPdfBuffer } = await import('../src/utils/proposalPdf.js');
  const long = 'कृपया ध्यान दें: भुगतान अग्रिम होगा। '.repeat(40);
  for (const documentType of ['proposal', 'quotation', 'invoice', 'contract']) {
    const buf = await buildProposalPdfBuffer({
      documentType, clientName: 'शर्मा लॉजिस्टिक्स', projectName: 'தமிழ் வலைத்தளம் ગુજરાતી', currency: 'INR',
      development: { items: [{ component: 'বাংলা ওয়েবসাইট', description: 'पूरा पोर्टल', qty: 1, amount: 50000 }] }, notes: long,
    });
    assert.equal(buf.subarray(0, 5).toString('utf8'), '%PDF-', documentType);
  }
});

test('pdfRunner renders off the main thread: valid PDFs, event loop stays responsive, previews are cached', async () => {
  const { renderPdf, pdfPoolStats } = await import('../src/utils/pdfRunner.js');
  const payload = (n) => ({ clientName: 'Load ' + n, projectName: 'Pool test', currency: 'INR', quotedAmount: 50000 + n });

  let maxLag = 0;
  let last = Date.now();
  const tick = setInterval(() => { const now = Date.now(); maxLag = Math.max(maxLag, now - last - 20); last = now; }, 20);
  const t0 = Date.now();
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) => renderPdf(payload(i))));
  const elapsed = Date.now() - t0;
  clearInterval(tick);

  for (const buf of results) assert.equal(buf.subarray(0, 5).toString('utf8'), '%PDF-');
  // The main thread must not be blocked for the whole render (inline rendering blocked it ~1s per PDF).
  assert.ok(maxLag < 400, 'event loop lag ' + maxLag + 'ms during ' + elapsed + 'ms of rendering');

  const a = await renderPdf(payload(99), { useCache: true });
  const b = await renderPdf(payload(99), { useCache: true });
  assert.ok(a.equals(b), 'identical preview input is served from cache');
  assert.ok(pdfPoolStats().cached >= 1);
});

test('pdfRunner surfaces render errors with their status code instead of crashing the pool', async () => {
  const { renderPdf } = await import('../src/utils/pdfRunner.js');
  // documentType outside the allowed set must not take the worker down; the next job still works.
  await renderPdf({ clientName: 'x', projectName: 'y', quotedAmount: 1000, documentType: 'nonsense' }).catch(() => {});
  const ok = await renderPdf({ clientName: 'After', projectName: 'Error', quotedAmount: 1000 });
  assert.equal(ok.subarray(0, 5).toString('utf8'), '%PDF-');
});
