// Bounded worker-thread pool for PDF rendering.
//
// Why: pdfkit rendering is ~1-1.5 s of synchronous CPU. Run on the main thread, eight concurrent
// previews took 12 s to drain AND starved the event loop, so unrelated requests (including the IAM
// session check) timed out. Here renders run in a small pool, excess work queues up to a limit, and
// beyond that callers get a retryable 503 instead of dragging the whole service down.
import { Worker } from 'node:worker_threads';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildProposalPdfBuffer } from './proposalPdf.js';

const WORKER_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pdfWorker.js');
// Default to ONE worker: containers are often CPU-capped well below os.cpus(), where extra workers only
// thrash. One worker still keeps rendering off the main thread. Raise PDF_WORKERS on bigger hosts.
const POOL_SIZE = Math.max(1, Math.min(Number(process.env.PDF_WORKERS) || 1, Math.max(1, os.cpus().length)));
// Keep the queue short: a request that waits longer than the gateway timeout is dropped without a
// response, so it is better to reject early with a retryable 503.
const MAX_QUEUE = Number(process.env.PDF_MAX_QUEUE) || 6;
const JOB_TIMEOUT_MS = Number(process.env.PDF_JOB_TIMEOUT_MS) || 30000;
const CACHE_TTL_MS = 2 * 60 * 1000;
const CACHE_MAX = 30;

function httpError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

class PdfPool {
  constructor(size) {
    this.size = size;
    this.idle = [];
    this.queue = [];
    this.nextId = 1;
    this.broken = false;
  }

  _spawn() {
    const worker = new Worker(WORKER_FILE);
    worker.on('error', () => {});
    worker.unref(); // idle workers must not keep the process alive; _run() refs while busy
    return worker;
  }

  _acquire() {
    if (this.idle.length) return this.idle.pop();
    return this._spawn();
  }

  _release(worker) {
    const next = this.queue.shift();
    if (next) this._run(worker, next);
    else this.idle.push(worker);
  }

  get busy() {
    return this._busy || 0;
  }

  submit(payload) {
    return new Promise((resolve, reject) => {
      const job = { payload, resolve, reject };
      if ((this._busy || 0) < this.size) {
        this._run(this._acquire(), job);
      } else if (this.queue.length >= MAX_QUEUE) {
        const err = httpError('Document generation is busy. Please retry in a few seconds.', 503);
        err.retryAfter = 5;
        reject(err);
      } else {
        this.queue.push(job);
      }
    });
  }

  _run(worker, job) {
    this._busy = (this._busy || 0) + 1;
    worker.ref();
    const id = this.nextId++;
    let done = false;
    const finish = (fn, value, recycle) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
      this._busy -= 1;
      if (recycle) {
        worker.terminate().catch(() => {});
        const next = this.queue.shift();
        if (next) this._run(this._spawn(), next);
      } else {
        worker.unref();
        this._release(worker);
      }
      fn(value);
    };
    const onMessage = (msg) => {
      if (msg.id !== id) return;
      if (msg.ok) finish(job.resolve, Buffer.from(msg.buffer), false);
      else {
        const err = httpError(msg.error.message, msg.error.statusCode);
        err.name = msg.error.name || err.name;
        finish(job.reject, err, false);
      }
    };
    const onError = (e) => finish(job.reject, httpError(`PDF worker failed: ${e.message}`, 500), true);
    const onExit = () => finish(job.reject, httpError('PDF worker exited unexpectedly', 500), true);
    const timer = setTimeout(() => finish(job.reject, httpError('Document generation timed out.', 504), true), JOB_TIMEOUT_MS);
    worker.on('message', onMessage);
    worker.on('error', onError);
    worker.on('exit', onExit);
    worker.postMessage({ id, payload: job.payload });
  }
}

let pool = null;
const cache = new Map(); // key -> { at, buf }

function cacheKey(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/**
 * Renders a document PDF off the main thread. `useCache` is for previews: the same unchanged form
 * is re-previewed repeatedly, and identical input always yields the identical document.
 * (Issue dates are part of the payload/default, so entries expire after two minutes.)
 */
export async function renderPdf(payload, { useCache = false } = {}) {
  if (process.env.PDF_WORKERS === '0') return buildProposalPdfBuffer(payload); // escape hatch / tests
  let key;
  if (useCache) {
    key = cacheKey(payload);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return Buffer.from(hit.buf);
  }
  pool = pool || new PdfPool(POOL_SIZE);
  const buf = await pool.submit(payload);
  if (useCache) {
    cache.set(key, { at: Date.now(), buf });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }
  return buf;
}

export function pdfPoolStats() {
  return { workers: POOL_SIZE, busy: pool?._busy || 0, queued: pool?.queue.length || 0, cached: cache.size };
}
