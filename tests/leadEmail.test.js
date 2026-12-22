/**
 * Email delivery tracking against a local stand-in for the email microservice.
 * Runs in its own process (node --test isolates files), so env set here applies
 * before the config module is loaded.
 */
import http from 'node:http';
import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

let server;
let behaviour; // (attempt) => HTTP status
let requests;
let Lead;
let email;

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      requests.push({ url: req.url, key: req.headers['x-idempotency-key'], body });
      const status = behaviour(requests.length);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(status < 400 ? { success: true } : { success: false, message: 'provider down' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.NO_PROXY = [process.env.NO_PROXY, '127.0.0.1', 'localhost'].filter(Boolean).join(',');
  process.env.EMAIL_SERVICE_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.ADMIN_EMAIL = 'admin@test.example';
  process.env.LEAD_EMAIL_RETRY_DELAY_MS = '5';
  Lead = (await import('../src/models/Lead.js')).default;
  email = await import('../src/services/leadEmailService.js');
});

after(async () => { await new Promise((r) => server.close(r)); });

let logged;
beforeEach(() => {
  requests = [];
  logged = [];
  mock.restoreAll();
  mock.method(Lead, 'updateOne', async (filter, update) => { logged.push({ filter, entry: update.$push.emailLog }); return {}; });
});

function makeLead(n = 7) {
  const lead = new Lead({ tenantId: 't1', firstName: 'Asha', lastName: 'Roy', email: 'asha@example.com', subject: 'Enquiry', message: 'We need help with automation please.' });
  lead.leadNumber = n;
  return lead;
}

test('successful send is recorded as sent after one attempt', async () => {
  behaviour = () => 200;
  await email.sendLeadReceived(makeLead());
  assert.equal(requests.length, 1);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].entry.kind, 'customer_acknowledgement');
  assert.equal(logged[0].entry.status, 'sent');
  assert.equal(logged[0].entry.attempts, 1);
});

test('a transient provider failure is retried once and then recorded as sent', async () => {
  behaviour = (attempt) => (attempt === 1 ? 503 : 200);
  await email.sendAdminLeadNotification(makeLead());
  assert.equal(requests.length, 2);
  assert.equal(logged[0].entry.kind, 'admin_notification');
  assert.equal(logged[0].entry.status, 'sent');
  assert.equal(logged[0].entry.attempts, 2);
});

test('persistent failure is recorded as failed, never throws, and never touches the lead itself', async () => {
  behaviour = () => 500;
  const lead = makeLead();
  await assert.doesNotReject(() => email.sendLeadReceived(lead));
  assert.equal(requests.length, 2); // original attempt + one retry
  assert.equal(logged[0].entry.status, 'failed');
  assert.equal(logged[0].entry.attempts, 2);
  assert.ok(logged[0].entry.error.length > 0);
  assert.equal(lead.status, 'new');
});

test('idempotency key is unique per enquiry, so a repeat customer still gets an acknowledgement', async () => {
  behaviour = () => 200;
  await email.sendLeadReceived(makeLead(7));
  await email.sendLeadReceived(makeLead(8));
  assert.notEqual(requests[0].key, requests[1].key);
  assert.match(requests[0].key, /-7$/);
  assert.match(requests[1].key, /-8$/);
});

test('routes sender identity per scenario (contact, updates, notifications, noreply)', async () => {
  behaviour = () => 200;
  const lead = makeLead(9);
  await email.sendLeadReceived(lead);
  await email.sendAdminLeadNotification(lead);
  await email.sendProjectUpdate({ _id: 'p1', title: 'Portal', clientEmail: 'asha@example.com', clientName: 'Asha', projectNumberFormatted: 'PRJ-1', tenantId: 't1' }, { title: 'Done', summary: 'Shipped' });
  await email.sendProposalAccepted(lead, 'Agent');

  const sent = requests.map((r) => JSON.parse(r.body));
  assert.equal(sent[0].from, 'contact@easydev.in');
  assert.equal(sent[0].replyTo, 'contact@easydev.in');
  assert.equal(sent[1].from, 'notifications@easydev.in');
  assert.equal(sent[1].replyTo, 'asha@example.com');
  assert.equal(sent[2].from, 'updates@easydev.in');
  assert.equal(sent[2].replyTo, 'contact@easydev.in');
  assert.equal(sent[3].from, 'noreply@easydev.in');
  assert.equal(sent[3].replyTo, 'contact@easydev.in');
});

test('repeat emails of one type to one client are not dropped as duplicates', async () => {
  behaviour = () => 200;
  const lead = makeLead();
  const doc = { documentType: 'invoice', proposalNumber: 'INV-1', proposalUrl: 'https://x.example/a.pdf' };
  await email.sendProposalEmail(lead, doc);
  await email.sendProposalEmail(lead, { ...doc, proposalNumber: 'INV-2' });
  assert.notEqual(requests[0].key, requests[1].key);
});

test('scheduled alerts use one key per event, so a daily job does not email daily', async () => {
  behaviour = () => 200;
  const alert = { proposalNumber: 'P-1', validUntil: new Date('2027-01-01'), daysRemaining: 3, reviewUrl: 'x' };
  await email.sendProposalExpiringSoon(makeLead(), alert);
  const lead = makeLead();
  requests = [];
  await email.sendProposalExpiringSoon(lead, alert);
  await email.sendProposalExpiringSoon(lead, { ...alert, daysRemaining: 2 });
  await email.sendProposalExpiringSoon(lead, { ...alert, proposalNumber: 'P-2' });
  assert.equal(requests[0].key, requests[1].key);
  assert.notEqual(requests[1].key, requests[2].key);
});
