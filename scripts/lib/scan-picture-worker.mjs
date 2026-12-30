/** Fetches card pictures and turns each into numbers for the scanner's table. Started by scan-pictures.mjs. */
import { parentPort, workerData } from 'node:worker_threads';
import sharp from 'sharp';
import { fingerprint, packFingerprint, printNet } from '../../src/lib/vision/fingerprint.ts';
import { readNets } from '../../src/lib/vision/nn.ts';
import { symbolCode } from '../../src/lib/vision/symbol.ts';

const { netsFile, userAgent, atOnce } = workerData;
const nets = readNets(netsFile);
const print = printNet(nets);
sharp.concurrency(1);

async function fetchPicture(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': userAgent, Accept: 'image/*' }, signal: AbortSignal.timeout(30_000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status === 404 || attempt === 3) return null;
    } catch {
      if (attempt === 3) return null;
    }
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
  }
}

async function numbersOf(kind, url) {
  const file = await fetchPicture(url);
  if (!file) return null;
  try {
    const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width: w, height: h } = info;
    const pic = { w, h, ch: 3, d: data };
    // the whole picture is the card; some are lying on their side
    const card = w > h ? [w, 0, w, h, 0, h, 0, 0] : [0, 0, w, 0, w, h, 0, h];
    return kind === 'print' ? packFingerprint(fingerprint(print, pic, card)) : symbolCode(nets, pic, card);
  } catch (e) {
    console.warn(`  ! ${url}: ${e.message}`);
    return null;
  }
}

parentPort.on('message', async ({ kind, from, urls }) => {
  const out = new Array(urls.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(atOnce, urls.length) }, async () => {
      while (next < urls.length) {
        const i = next++;
        out[i] = await numbersOf(kind, urls[i]);
      }
    }),
  );
  parentPort.postMessage({ from, out });
});
