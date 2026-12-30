/** The picture service for buildScanTable (scan-table.mjs): fetches and reads card pictures on all processors at once. */
import { createHash } from 'node:crypto';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { readNets } from '../../src/lib/vision/nn.ts';

const BATCH = 60;

/** A name for the networks that make the table's numbers: with other networks (or another way to use them) all pictures are read anew. */
export function netsName(netsFile) {
  const nets = readNets(netsFile);
  const h = createHash('sha1');
  for (const name of ['print', 'print.weight', 'sym']) for (const layer of nets[name]) for (const v of Object.values(layer)) h.update(ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : JSON.stringify(v));
  return `1-${h.digest('hex').slice(0, 12)}`;
}

/** `atOnce`: requests at the same time per processor (Scryfall's picture servers have no rate limit, unlike its API). */
export function pictureService({ netsFile, userAgent, threads = os.availableParallelism(), atOnce = 16, log = console.log }) {
  return async function compute(kind, urls) {
    const out = new Array(urls.length).fill(null);
    let next = 0;
    let done = 0;
    let said = Date.now();
    const work = (worker) =>
      new Promise((resolve, reject) => {
        const give = () => {
          if (next >= urls.length) return resolve();
          worker.postMessage({ kind, from: next, urls: urls.slice(next, next + BATCH) });
          next += BATCH;
        };
        worker.on('message', ({ from, out: part }) => {
          part.forEach((v, i) => (out[from + i] = v));
          done += part.length;
          if (Date.now() - said > 15_000) {
            said = Date.now();
            log(`  ${kind}s: ${done} of ${urls.length} pictures`);
          }
          give();
        });
        worker.on('error', reject);
        give();
      });
    const workers = Array.from({ length: Math.min(threads, Math.ceil(urls.length / BATCH)) }, () => new Worker(new URL('./scan-picture-worker.mjs', import.meta.url), { workerData: { netsFile, userAgent, atOnce } }));
    try {
      await Promise.all(workers.map(work));
    } finally {
      await Promise.all(workers.map((w) => w.terminate()));
    }
    return out;
  };
}
