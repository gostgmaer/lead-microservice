import { test } from 'node:test';
import assert from 'node:assert/strict';

// Configure before the module is first imported (it resolves its URL at load time).
process.env.IAM_INTROSPECTION_API_KEY = 'test-key';
process.env.AUTH_SERVICE_URL = 'http://iam.test';
process.env.IAM_INTROSPECTION_CACHE_TTL_MS = '1'; // force a refetch on every call

const okBody = (active) => ({ ok: true, json: async () => ({ data: { active, roles: ['admin'], permissions: ['lead:update'] } }) });

test('IAM outage is reported as unavailable, not as a revoked session', async () => {
  const { getSessionContext } = await import('../src/utils/iamIntrospection.js');
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error('The operation was aborted due to timeout'); };
    const ctx = await getSessionContext('never-seen-session');
    assert.deepEqual(ctx, { unavailable: true });
  } finally { globalThis.fetch = realFetch; }
});

test('a recently confirmed session survives a short IAM outage (stale-while-error)', async () => {
  const { getSessionContext } = await import('../src/utils/iamIntrospection.js');
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => okBody(true);
    const first = await getSessionContext('s-stale');
    assert.equal(first.active, true);
    await new Promise((r) => setTimeout(r, 5)); // let the 1 ms TTL lapse
    globalThis.fetch = async () => { throw new Error('connect ECONNREFUSED'); };
    const second = await getSessionContext('s-stale');
    assert.equal(second.active, true);
    assert.deepEqual(second.permissions, ['lead:update']);
  } finally { globalThis.fetch = realFetch; }
});

test('an authoritatively inactive session is still rejected', async () => {
  const { getSessionContext } = await import('../src/utils/iamIntrospection.js');
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => okBody(false);
    assert.equal(await getSessionContext('s-revoked'), null);
  } finally { globalThis.fetch = realFetch; }
});
