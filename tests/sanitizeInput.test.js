import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeInput } from '../src/middleware/validation.js';

test('a body with a "hasOwnProperty" key is sanitised, not a crash', () => {
	const req = { body: JSON.parse('{"hasOwnProperty":"x","name":"Asha"}'), query: {}, params: {} };
	let error = 'next not called';
	sanitizeInput(req, {}, (e) => { error = e; });
	assert.equal(error, undefined);
	assert.equal(req.body.name, 'Asha');
});
