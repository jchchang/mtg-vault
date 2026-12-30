import { describe, expect, it } from 'vitest';
import type { CardRead } from './read';
import { type FromWorker, frameArea, onView, Scanner, type ToWorker, unzip } from './scanner';

/** a worker that answers like the real one, but only when told to */
class FakeWorker {
  sent: ToWorker[] = [];
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  closed = false;
  postMessage(m: ToWorker) {
    this.sent.push(m);
  }
  terminate() {
    this.closed = true;
  }
  answer(m: FromWorker) {
    this.onmessage?.({ data: m } as MessageEvent<FromWorker>);
  }
}
const read: CardRead = { sure: 0, card: null, best: null, by: null, versions: [], finish: null, printed: null };
const picture = () => ({ w: 2, h: 2, px: new ArrayBuffer(16) });

describe('the scanner’s background worker', () => {
  it('opens, then answers each picture with its read', async () => {
    const w = new FakeWorker();
    const opening = Scanner.open(w as never, new ArrayBuffer(1), new ArrayBuffer(2));
    expect(w.sent[0].t).toBe('open');
    w.answer({ t: 'open' });
    const s = await opening;
    const a = s.read(picture());
    const b = s.read(picture(), { title: true });
    const [, ra, rb] = w.sent as Extract<ToWorker, { t: 'read' }>[];
    expect(rb.opts).toEqual({ title: true });
    w.answer({ t: 'read', id: rb.id, read: { ...read, sure: 0.2 }, ms: 5, px: rb.px });
    w.answer({ t: 'read', id: ra.id, read: { ...read, sure: 0.1 }, ms: 5, px: ra.px });
    expect((await a).sure).toBe(0.1);
    expect((await b).sure).toBe(0.2);
    s.close();
    expect(w.closed).toBe(true);
  });

  it('a failed read or a crashed worker rejects instead of hanging', async () => {
    const w = new FakeWorker();
    const opening = Scanner.open(w as never, new ArrayBuffer(1), new ArrayBuffer(2));
    w.answer({ t: 'open' });
    const s = await opening;
    const a = s.read(picture());
    w.answer({ t: 'error', id: (w.sent[1] as { id: number }).id, message: 'bad picture' });
    await expect(a).rejects.toThrow('bad picture');
    const b = s.read(picture());
    w.onerror?.({ message: 'out of memory' } as ErrorEvent);
    await expect(b).rejects.toThrow(/out of memory/);
    await expect(s.read(picture())).rejects.toThrow(/out of memory/); // and later ones too, at once
    const w2 = new FakeWorker();
    const broken = Scanner.open(w2 as never, new ArrayBuffer(1), new ArrayBuffer(2));
    w2.answer({ t: 'error', id: null, message: 'scan.bin is damaged' });
    await expect(broken).rejects.toThrow(/damaged/);
    expect(w2.closed).toBe(true);
  });

  it('unpacks the table; a file that arrives unpacked is taken as it is', async () => {
    const plain = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7) % 256);
    const zipped = await new Response(new Blob([plain]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    expect(zipped.byteLength).toBeLessThan(5000);
    expect(new Uint8Array(await unzip(zipped))).toEqual(plain);
    expect(new Uint8Array(await unzip(plain.buffer))).toEqual(plain);
  });
});

describe('which part of the camera picture is read', () => {
  it('phone: the visible part, a little higher than the box shows, so a card at the edge is still whole', () => {
    expect(frameArea({ w: 402, h: 490 }, { w: 1080, h: 1920 })).toEqual({ x: 0, y: 240, w: 1080, h: 1440, scale: 1 });
  });
  it('computer: the part of the wide picture that the box shows', () => {
    const a = frameArea({ w: 400, h: 500 }, { w: 1280, h: 720 });
    expect([a.x, a.y, a.w, a.h].map(Math.round)).toEqual([352, 0, 576, 720]);
  });
  it('the found card’s corners are drawn where the camera box shows them', () => {
    const view = { w: 540, h: 720 };
    const src = { w: 1080, h: 1920 };
    const a = frameArea(view, src); // the middle 1080 × 1440 of the picture = the whole box, at half size
    expect(onView([0, 0, 1080, 0, 1080, 1440, 0, 1440], a, view, src)).toEqual([0, 0, 540, 0, 540, 720, 0, 720]);
    // a box that shows less than what is read, of a picture that was reduced for reading
    const low = { w: 540, h: 600 };
    const fine = { w: 2160, h: 3840 };
    const b = frameArea(low, fine);
    expect(onView([600, 800], b, low, fine).map(Math.round)).toEqual([270, 300]); // the middle stays the middle
    expect(onView([0, 0], b, low, fine).map(Math.round)).toEqual([0, -60]);
  });
  it('a very fine picture is reduced', () => {
    const a = frameArea({ w: 402, h: 490 }, { w: 2160, h: 3840 });
    expect(a.w * a.scale).toBeCloseTo(1200);
    expect(a.h / a.w).toBeCloseTo(4 / 3);
  });
});
