"""
Made-up camera pictures of the test cards, to measure the reader on (measure.mjs):

    python frames.py <workDir> [cards]

1080 x 1920 pixels, like a phone's camera, each card in three of them: good (steady, good light), typical, and poor
(small, tilted, dim, blurred, with glare and fingers). frames/truth.json says which card is in which picture, and where.
"""
import json
import os
import sys
from multiprocessing import Pool

import cv2
import numpy as np

from common import Pack, exposure, glare, load, shaken, uneven_light
from corners import Scenes, pose

W, H = 1080, 1920
LEVELS = {
    'good': dict(width=(0.70, 0.82), off=0.01, turn=1, tilt=2.5, fingers=0.2, uneven=0.12, glare=0, blur=(0.5, 1.0), shake=0, light=(0.85, 1.15), noise=(1, 3), jpeg=(85, 94)),
    'typical': dict(width=(0.58, 0.84), off=0.03, turn=2.5, tilt=6, fingers=0.5, uneven=0.25, glare=0.35, blur=(0.7, 1.7), shake=3, light=(0.65, 1.2), noise=(2, 6), jpeg=(75, 92)),
    'poor': dict(width=(0.48, 0.88), off=0.045, turn=5, tilt=10, fingers=0.7, uneven=0.4, glare=0.7, blur=(1.2, 2.8), shake=8, light=(0.45, 1.35), noise=(4, 11), jpeg=(60, 85)),
}
work = sys.argv[1]
scenes, cards = Scenes(work), Pack(work, 'test')


def frame(r, card, p):
    """The picture (not yet as JPEG) and the card's corners in it: top left, top right, bottom right, bottom left."""
    f = cv2.resize(scenes.background(r, W // 4, H // 4), (W, H), interpolation=cv2.INTER_CUBIC)
    card_w = r.uniform(*p['width']) * W
    q = pose(r, card_w, *(np.array([W, H]) / 2 + r.normal(0, p['off'] * W, 2)), p['turn'], p['tilt'], W)
    smaller = card.shape[1] / card_w
    f = scenes.put(r, f, cv2.GaussianBlur(card, (0, 0), 0.45 * smaller) if smaller > 1 else card, q)
    if r.random() < p['fingers']:
        f = scenes.fingers(r, f, q, card_w)
    f = uneven_light(r, f, p['uneven'])
    for _ in range(r.integers(1, 3) if r.random() < p['glare'] else 0):
        f = glare(r, f, (0.03, 0.16), (60, 330))
    f = cv2.GaussianBlur(np.clip(f, 0, 255), (0, 0), r.uniform(*p['blur']))
    if p['shake'] and r.random() < 0.7:
        f = shaken(r, f, p['shake'])
    return exposure(r, f, p['light'], p['noise'], colour=0.12), q


def make(job):
    level, n, card = job
    r = np.random.default_rng([list(LEVELS).index(level), n])
    f, q = frame(r, cards.upright(card['id']), LEVELS[level])
    file = f'{level}-{n:03d}.jpg'
    cv2.imwrite(f'{work}/frames/{file}', f, [cv2.IMWRITE_JPEG_QUALITY, int(r.uniform(*LEVELS[level]['jpeg']))])
    return dict(file=file, level=level, name=card['name'], set=card['set'], cn=card['cn'], corners=q.round(1).ravel().tolist())


if __name__ == '__main__':
    todo = [c for c in load(work, 'test') if c['id'] in cards.at][:int(sys.argv[2]) if len(sys.argv) > 2 else None]
    os.makedirs(f'{work}/frames', exist_ok=True)
    with Pool(max(1, os.cpu_count() * 2 // 3)) as pool:
        truth = pool.map(make, [(level, n, card) for level in LEVELS for n, card in enumerate(todo)], chunksize=2)
    with open(f'{work}/frames/truth.json', 'w') as f:
        json.dump(truth, f)
    print(len(truth), 'pictures')
