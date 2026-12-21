import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildProposalPdfBuffer } from '../src/utils/proposalPdf.js';

/**
 * Document quality gate: renders every document type across the pricing scenarios, extracts the PDF text
 * and asserts what a client would notice if it were wrong (maths, labels, leftovers, pagination).
 * Needs `pdftotext` (poppler); skipped where it is not installed.
 */
const hasPdftotext = spawnSync('pdftotext', ['-v']).error === undefined;
const skip = hasPdftotext ? false : 'pdftotext (poppler) not installed';

const TYPES = {
  proposal: /PROPOSAL|Proposal/,
  quotation: /QUOTATION/,
  invoice: /INVOICE/,
  contract: /SERVICE AGREEMENT/,
};

// Sections and clauses a client expects to find. If a refactor drops one, this fails.
const CLAUSES = [
  /About this agreement/, /Our commitments to you/, /Paying safely/, /If we are late/, /Handover and leaving/, /What we can and cannot promise/, /What we will deliver/, /Fees, payment and tax/, /Timeline and what we need from you/,
  /Review, acceptance and revisions/, /Changes to the scope/, /Warranty and support/, /Ownership and intellectual property/,
  /Third-party services/, /Confidentiality/, /Data protection and security/, /Using your name publicly/, /Ending the engagement/,
  /Limits on liability/, /Responsibility for content/, /Events outside our control/, /Notices/, /Disagreements and governing law/, /General/,
  // Protections for the client...
  /A fixed price/, /refund/i, /source code/, /confirm our bank details/, /never change our bank details by email alone/,
  /never ask for your passwords/, /We will not lock, disable or withhold/, /You may leave at any time/,
  // ...and for EasyDev.
  /pause work until it is received/, /treat it as accepted/, /cannot promise business results/, /authorised to bind/,
  /Neither side is liable to the other for indirect/, /This cap does not reduce any refund/,
  /Digital Personal Data Protection Act/, /Information Technology Act, 2000/, /Mediation Act/, /courts at Mumbai/,
];
const REQUIRED = {
  proposal: [
    /A Note From Us/, /The Deal in Plain Words/, /What you can count on from us/, /What we ask of you/, /What protects both of us/, /Who you are dealing with/, /What We Will Build/, /How the Work Will Run/, /Development Investment/, /Launch & Setup/,
    /Optional Care/, /Investment Summary/, /What We Need From You/, /What Is Not Included/, /After Launch/, /Terms of the Agreement/,
    /Next Steps/, /Acceptance/, /valid until/, ...CLAUSES,
  ],
  contract: [/SERVICE AGREEMENT/, /1\. The Project/, /2\. Price/, /3\. The Deal in Plain Words/, /4\. Terms of the Agreement/, /Signatures/, /What you can count on from us/, /Who you are dealing with/, ...CLAUSES],
  quotation: [/Stay safe/, /confirm our bank details/, /Key Terms/, /Not Included/, /How to Accept/, /Valid Until/, /Acceptance/],
  invoice: [/Stay safe/, /never change our bank details by email alone/, /How to Pay/, /Payment Due Date|Due:/i, /Billed To/i],
};

function extract(buf) {
  const dir = mkdtempSync(path.join(tmpdir(), 'pdfq-'));
  try {
    const file = path.join(dir, 'd.pdf');
    writeFileSync(file, buf);
    const text = execFileSync('pdftotext', ['-enc', 'UTF-8', file, '-'], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    return { text, pages: text.split('\f').length - 1 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const inr = (n) => Number(n).toLocaleString('en-IN');
const usd = (n) => Number(n).toLocaleString('en-US');
const sum = (items) => items.reduce((s, i) => s + (i.qty ?? 1) * i.amount, 0);

const dev = [
  { component: 'Website design', description: '5 responsive pages', qty: 1, amount: 30000 },
  { component: 'Online booking', description: 'Appointment calendar and reminders', qty: 2, amount: 12500 },
];
const launch = [{ item: 'Deployment and handover', amount: 8000 }];

const SCENARIOS = [
  {
    name: 'INR with GST and discount',
    input: { currency: 'INR', development: { items: dev }, launch: { items: launch }, discount: 3000, gstRate: 18 },
    expectTotal: () => { const t = sum(dev) + 8000 - 3000; return t + Math.round((t * 18) / 100); },
    fmt: inr,
    gst: true,
  },
  {
    name: 'INR without GST',
    input: { currency: 'INR', development: { items: dev }, launch: { items: launch } },
    expectTotal: () => sum(dev) + 8000,
    fmt: inr,
    gst: false,
  },
  {
    name: 'USD export',
    input: { currency: 'USD', development: { items: [{ component: 'Web app', description: 'Dashboard', qty: 1, amount: 2400 }] }, launch: { total: 0 } },
    expectTotal: () => 2400,
    fmt: usd,
    gst: false,
    symbol: '$',
  },
  {
    name: 'amount-only quote adds nothing',
    input: { currency: 'INR', quotedAmount: 155000 },
    expectTotal: () => 155000,
    fmt: inr,
    gst: false,
  },
];

for (const [type, label] of Object.entries(TYPES)) {
  for (const sc of SCENARIOS) {
    test(`${type} / ${sc.name}`, { skip }, async () => {
      const buf = await buildProposalPdfBuffer({
        documentType: type,
        clientName: 'Anita Sharma',
        company: 'Sharma Dental Care',
        email: 'anita@sharmadental.example',
        projectName: 'Clinic Website and Booking',
        projectType: 'website',
        validUntil: '2099-01-31',
        ...sc.input,
      });
      assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
      const { text, pages } = extract(buf);

      assert.ok(pages >= 1 && pages <= { proposal: 12, contract: 7, quotation: 5, invoice: 4 }[type], `unexpected page count ${pages}`);
      assert.match(text, label, 'document title/label missing');
      assert.ok(text.includes('Sharma Dental Care'), 'client company missing');
      assert.ok(text.includes('Clinic Website and Booking') || text.includes('Clinic Website'), 'project name missing');
      assert.ok(text.includes('EasyDev'), 'agency name missing');

      // Nothing a client should never see.
      assert.doesNotMatch(text, /\bundefined\b|\bNaN\b|\bnull\b|\[object|\{\{|\}\}|Infinity/, 'leftover placeholder text');

      // The grand total, computed independently here, must be in the document.
      const total = sc.fmt(sc.expectTotal());
      assert.ok(text.includes(total), `grand total ${total} not found`);
      if (sc.symbol) assert.ok(text.includes(sc.symbol), 'currency symbol missing');

      // Tax wording must agree with the tax actually charged.
      if (sc.gst) {
        assert.doesNotMatch(text, /Not GST-registered|Not registered under GST|No GST charged/, 'says "no GST" while charging GST');
        assert.match(text, /18%/, 'GST rate not shown');
      }

      // Plain language, nothing that sounds invented or like jargon.
      assert.doesNotMatch(text, /\bTCO\b|Statutory GST|VERIFIED|Master Service Agreement|MSA DRAFT|IN WITNESS WHEREOF|Honest Safeguards/, 'jargon or unverifiable wording');

      // Required content per document type.
      for (const rx of REQUIRED[type]) assert.match(text, rx, `missing required content: ${rx}`);

      // Page numbering is consistent: last page says "Page N of N".
      const m = [...text.matchAll(/Page (\d+) of (\d+)/g)];
      if (m.length) {
        const last = m[m.length - 1];
        assert.equal(last[1], last[2], 'final page number does not equal page count');
        // The proposal's cover page is deliberately unnumbered, so its footer counts one page fewer than the file.
        const expected = type === 'proposal' ? pages - 1 : pages;
        assert.equal(Number(last[2]), expected, 'page count in footer disagrees with the file');
      }

      // Signature block on the documents a client signs or acts on.
      if (type === 'contract' || type === 'quotation') assert.match(text, /Signature/i, 'signature block missing');

      // No made-up bank details: payment details must come from configuration, never from the template.
      if (type === 'invoice') assert.doesNotMatch(text, /(account|a\/c)\s*(no|number)\.?\s*[:#]?\s*\d{6,}/i, 'invented bank account number');
    });
  }
}

test('a 40-line invoice paginates and keeps its total on the last page', { skip }, async () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ component: `Module ${i + 1}`, description: 'Scope item with a longer description to wrap the table row', qty: 1, amount: 1000 }));
  const buf = await buildProposalPdfBuffer({ documentType: 'invoice', clientName: 'Bulk Client', projectName: 'Large project', currency: 'INR', development: { items }, launch: { total: 0 } });
  const { text, pages } = extract(buf);
  assert.ok(pages >= 2 && pages <= 6, `pages=${pages}`);
  assert.ok(text.includes('Module 40'), 'last line item missing');
  assert.ok(text.includes(inr(40000)), 'grand total missing');
  assert.doesNotMatch(text, /\bundefined\b|\bNaN\b/);
});

test('Indic and very long client names render without placeholders or broken glyphs', { skip }, async () => {
  const names = ['अनीता शर्मा', 'অনিতা শর্মা', 'અનિતા શર્મા', 'அனிதா சர்மா', 'A'.repeat(90)];
  for (const clientName of names) {
    const buf = await buildProposalPdfBuffer({ documentType: 'quotation', clientName, company: clientName, projectName: 'Test', currency: 'INR', quotedAmount: 50000 });
    const { text, pages } = extract(buf);
    assert.ok(pages >= 1 && pages <= 4);
    assert.doesNotMatch(text, /\bundefined\b|\bNaN\b/);
    assert.ok(text.includes(inr(50000)));
    // Names must come out as text (not U+FFFD replacement characters / missing-glyph boxes).
    assert.doesNotMatch(text, /\uFFFD/, `replacement characters for ${clientName.slice(0, 6)}`);
    // Extraction returns shaped glyphs in visual order, so compare the script, not the exact string.
    if (!/^A+$/.test(clientName)) assert.match(text, /[\u0900-\u0DFF]{3,}/, `no ${clientName.slice(0, 4)} glyphs in the document`);
  }
});

test('a stated valid-until date prints exactly as given, whatever time of day the document is made', { skip }, async () => {
  for (const issue of ['2026-12-21T00:30:00.000Z', '2026-12-21T12:00:00.000Z', '2026-12-21T23:50:00.000Z']) {
    for (const type of ['proposal', 'quotation']) {
      const buf = await buildProposalPdfBuffer({
        documentType: type, clientName: 'Date Check', projectName: 'Dates', currency: 'INR', quotedAmount: 50000,
        issueDate: issue, validUntil: '2027-01-31',
      });
      const { text } = extract(buf);
      assert.match(text, /Jan 31, 2027/, `${type} issued ${issue} should be valid until Jan 31, 2027`);
      assert.doesNotMatch(text, /Feb 1, 2027|Jan 30, 2027/, `${type} valid-until drifted (issued ${issue})`);
    }
  }
});

test('dates are printed in India time, not server (UTC) time', { skip }, async () => {
  // 20:00 UTC on 20 Dec is 01:30 IST on 21 Dec: an Indian business expects to see 21 Dec.
  const buf = await buildProposalPdfBuffer({ documentType: 'invoice', clientName: 'Zone Check', projectName: 'Zones', currency: 'INR', quotedAmount: 1000, issueDate: '2026-12-20T20:00:00.000Z', dueDate: '2027-01-04T20:00:00.000Z' });
  const { text } = extract(buf);
  assert.match(text, /Dec 21, 2026/);
  assert.match(text, /Jan 5, 2027/);
  assert.doesNotMatch(text, /Dec 20, 2026/);
});

test('AI projects carry the human-review clause; other projects do not', { skip }, async () => {
  const mk = (projectType) => buildProposalPdfBuffer({ documentType: 'contract', clientName: 'Ai Check', projectName: 'AI', projectType, currency: 'INR', quotedAmount: 90000 });
  const ai = extract(await mk('ai_agents')).text;
  const web = extract(await mk('website')).text;
  assert.match(ai, /AI output can be wrong/);
  assert.doesNotMatch(web, /AI output can be wrong/);
});

test('"Who you are dealing with" shows only details that are really configured', { skip }, async () => {
  const { text } = extract(await buildProposalPdfBuffer({ documentType: 'proposal', clientName: 'Who Check', projectName: 'Who', currency: 'INR', quotedAmount: 50000 }));
  assert.match(text, /contact@easydev\.in/);
  assert.match(text, /Kishor Sarkar/);
  // GSTIN/PAN come from configuration; the template must never print a made-up one.
  if (!process.env.AGENCY_GSTIN) assert.doesNotMatch(text, /GSTIN:\s*\d{2}[A-Z]{5}/);
  if (!process.env.AGENCY_PAN) assert.doesNotMatch(text, /PAN:\s*[A-Z]{5}\d{4}[A-Z]/);
});
