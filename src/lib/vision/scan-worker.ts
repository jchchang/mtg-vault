/** Reads cards off the main thread, so the camera picture and the buttons never stutter. See scanner.ts. */
import type { FromWorker, ToWorker } from './scanner';
import { type Eyes, openEyes, readCard } from './read';

let eyes: Eyes | null = null;
const send = (m: FromWorker, move: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, move);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    if (m.t === 'open') {
      eyes = openEyes(m.nets, m.table);
      return send({ t: 'open' });
    }
    if (!eyes) throw new Error('not ready');
    const t0 = performance.now();
    const read = readCard(eyes, { w: m.w, h: m.h, ch: 4, d: new Uint8ClampedArray(m.px) }, m.opts);
    // the pixels go back too: the next picture is written into the same memory
    send({ t: 'read', id: m.id, read, ms: performance.now() - t0, px: m.px }, [m.px]);
  } catch (err) {
    send({ t: 'error', id: m.t === 'read' ? m.id : null, message: err instanceof Error ? err.message : String(err) });
  }
};
