// Runs inside a worker thread: renders one PDF per message so CPU-heavy pdfkit work never blocks the
// main event loop (which serves every other request and the IAM session checks).
import { parentPort } from 'node:worker_threads';
import { buildProposalPdfBuffer } from './proposalPdf.js';

parentPort.on('message', async ({ id, payload }) => {
  try {
    const buf = await buildProposalPdfBuffer(payload);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    parentPort.postMessage({ id, ok: true, buffer: ab }, [ab]);
  } catch (err) {
    parentPort.postMessage({ id, ok: false, error: { message: err?.message || 'PDF render failed', statusCode: err?.statusCode, name: err?.name } });
  }
});
