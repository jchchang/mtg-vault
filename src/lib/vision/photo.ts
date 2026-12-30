/** Reads a photo of one card. There is only this one picture, so everything is tried on it: also on its side, also the words. */
import type { CardRead, ReadOptions } from './read';
import { grab, type Shot } from './scanner';
import type { Words } from './session';
import { type Found, foundIn } from './tracker';

/** quarter turns clockwise */
export type PhotoTurn = 0 | 1 | 3;

export async function readPhoto(
  scanner: { read(p: Shot, o?: ReadOptions): Promise<CardRead> },
  shot: (turn: PhotoTurn) => Shot,
  wide: boolean,
  words: (strip: Uint8Array) => Promise<Words | null>,
): Promise<Found | null> {
  const unclear: { turn: PhotoTurn; read: CardRead }[] = [];
  for (const turn of wide ? ([0, 1, 3] as const) : ([0] as const)) {
    const read = await scanner.read(shot(turn), { title: true });
    if (read.by) return foundIn(read);
    if (read.title) unclear.push({ turn, read });
  }
  unclear.sort((a, b) => b.read.best!.sim - a.read.best!.sim);
  for (const { turn, read } of unclear) {
    const w = await words(read.title!);
    if (w) return foundIn(await scanner.read(shot(turn), { name: w.name }));
  }
  return null;
}

/** finer than a camera picture: the card may be small in a photo, and it is read only once */
const MAX_W = 2000;

/** A photo file as pictures for readPhoto. */
export async function openPhoto(file: Blob): Promise<{ wide: boolean; shot: (turn: PhotoTurn) => Shot; close: () => void }> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode(); // drawn upright: browsers apply the photo's own rotation
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("This picture can't be opened");
  }
  const { naturalWidth: w, naturalHeight: h } = img;
  const canvas = document.createElement('canvas');
  const shot = (turn: PhotoTurn): Shot => {
    const [tw, th] = turn ? [h, w] : [w, h];
    const scale = Math.min(1, MAX_W / tw, MAX_W / 0.6 / th);
    if (!turn) return grab(img, { x: 0, y: 0, w, h, scale });
    canvas.width = Math.round(tw * scale);
    canvas.height = Math.round(th * scale);
    const g = canvas.getContext('2d')!;
    g.translate(canvas.width / 2, canvas.height / 2);
    g.rotate((turn * Math.PI) / 2);
    g.drawImage(img, (-w * scale) / 2, (-h * scale) / 2, w * scale, h * scale);
    return grab(canvas, { x: 0, y: 0, w: canvas.width, h: canvas.height, scale: 1 });
  };
  return { wide: w > h * 1.15, shot, close: () => URL.revokeObjectURL(url) };
}
