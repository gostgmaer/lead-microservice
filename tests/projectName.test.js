import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanProjectName, leadProjectName } from '../src/utils/projectName.js';

test('the contact form prefix never reaches a client', () => {
  assert.equal(cleanProjectName('Project enquiry: Website development'), 'Website development');
  assert.equal(leadProjectName({ subject: 'Project enquiry: Website development' }), 'Website development');
});

test('the name on the latest document wins, then the lead, then the fallback', () => {
  const proposals = [{ breakdown: { projectName: 'Old' } }, { breakdown: { projectName: 'Salon booking website' } }, {}];
  assert.equal(leadProjectName({ subject: 'x', proposals }), 'Salon booking website');
  assert.equal(leadProjectName({ projectName: 'Named', subject: 'x' }), 'Named');
  assert.equal(leadProjectName({}, 'Acme Project'), 'Acme Project');
});
