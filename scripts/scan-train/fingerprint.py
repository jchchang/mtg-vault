"""
The fingerprint (src/lib/vision/fingerprint.ts): the straightened card, 40 x 56 pixels, as 96 numbers.

    python fingerprint.py <workDir>

No neural network: the picture's even light is taken out, a cosine transform splits it into coarse and fine patterns, and
one matrix picks the 96 directions that differ most between cards and least between good and bad pictures of the same card
(linear discriminant analysis). Takes about two minutes.
"""
import os
import sys
from multiprocessing import Pool

import cv2
import numpy as np
import scipy.linalg
from scipy.fft import dctn

from common import Pack, exposure, load, rainbow, uneven_light

W, H, NUMBERS, COPIES = 40, 56, 96, 4
work = sys.argv[1]


def low_patterns(n):
    """Which patterns of the transform count: the coarse ones, without the average (0, 0)."""
    return np.array([(i, j) for i in range(2 * n) for j in range(n) if i / 1.4 + j <= n and (i or j)])


BRIGHT, COLOUR = low_patterns(20), low_patterns(11)


def features(pictures):
    """The same as in fingerprint() of the app."""
    x = pictures.astype(np.float32) / 255
    b, g, r = x[..., 0], x[..., 1], x[..., 2]
    y = 0.299 * r + 0.587 * g + 0.114 * b
    z = np.stack([y, b - y, r - y], -1)
    z = (z - z.mean((1, 2), keepdims=True)) / (z.std((1, 2), keepdims=True) + 1e-3)
    d = dctn(z, axes=(1, 2), norm='ortho') / 40
    return np.concatenate([d[:, BRIGHT[:, 0], BRIGHT[:, 1], 0], d[:, COLOUR[:, 0], COLOUR[:, 1], 1], d[:, COLOUR[:, 0], COLOUR[:, 1], 2]], 1)


def seen_badly(r, im):
    """The card's picture as a camera and slightly wrong corners would give it."""
    bad = r.choice([0.5, 1, 1.6])
    f = im.astype(np.float32)
    h, w = f.shape[:2]
    if r.random() < 0.22:
        f = rainbow(r, f, (3, 9), (8, 36))
    if r.random() < 0.4:  # a sleeve
        f = f * r.uniform(0.85, 0.98) + r.uniform(2, 20)
    e = r.choice([0.004, 0.012, 0.022]) * w
    q = np.float32([[0, 0], [w, 0], [w, h], [0, h]]) + (r.normal(0, e, (4, 2)) + r.normal(0, e * 0.6, 2)).astype(np.float32)
    w, h = 3 * W, 3 * H
    f = cv2.warpPerspective(f, cv2.getPerspectiveTransform(q, np.float32([[0, 0], [w, 0], [w, h], [0, h]])), (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    for _ in range(r.integers(0, 4) if r.random() < 0.5 * bad else 0):  # a finger
        px, py = [(r.choice([0, w]), r.uniform(0, h)), (r.uniform(0, w), h)][r.integers(2)]
        m = np.exp(-np.maximum(0, np.hypot(x - px, (y - py) * r.uniform(0.4, 1)) - r.uniform(0.03, 0.13) * w) / 2)[..., None]
        f = f * (1 - m) + r.uniform(30, 220, 3).astype(np.float32) * m
    for _ in range(r.integers(1, 3) if r.random() < 0.45 * bad else 0):  # glare
        cx, cy = r.uniform(0, 1, 2) * [w, h]
        sx, sy = r.uniform(0.05, 0.22, 2) * w
        f = f + (r.uniform(50, 330) * np.exp(-(((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2) / 2))[..., None]
    f = cv2.GaussianBlur(np.clip(uneven_light(r, f, 0.28 * bad), 0, 255), (0, 0), r.uniform(0.2, 0.9) * bad)
    return exposure(r, cv2.resize(f, (W, H), interpolation=cv2.INTER_AREA), (0.45 if bad > 1 else 0.7, 1.3), (1.5, 1.5))


pack = Pack(work, 'thumbs')


def clean(keys):
    return features(np.stack([cv2.resize(pack.upright(k), (W, H), interpolation=cv2.INTER_AREA) for k in keys]))


def bad(keys):
    out = []
    for k in keys:
        r = np.random.default_rng(int(k))
        im = pack.upright(k)
        out += [seen_badly(r, im) for _ in range(COPIES)]
    return features(np.stack(out))


if __name__ == '__main__':
    keys = sorted(pack.at, key=int)
    tested = set(load(work, 'thumbs-test'))
    chosen = [k for k in np.random.default_rng(5).permutation(keys) if int(k) not in tested][:46000]
    parts = lambda x: [x[i:i + 200] for i in range(0, len(x), 200)]
    with Pool(max(1, os.cpu_count() * 2 // 3)) as pool:
        good = np.concatenate(pool.map(clean, parts(keys)))
        seen = np.concatenate(pool.map(bad, parts(chosen)))
    row = {k: i for i, k in enumerate(keys)}
    error = seen - np.repeat(good[[row[k] for k in chosen]], COPIES, 0)
    within = error.T @ error / len(error)
    mean = good.mean(0)
    between = (good - mean).T @ (good - mean) / len(good)
    worth, v = scipy.linalg.eigh(between, within + 1e-4 * np.trace(within) / len(within) * np.eye(len(within)))
    v = v[:, np.argsort(-worth)[:NUMBERS]].astype(np.float32)
    os.makedirs(f'{work}/nets', exist_ok=True)
    np.savez(f'{work}/nets/print.npz', V=v, mu=mean, sd=((good - mean) @ v).std(0))
    print(good.shape[1], 'patterns ->', NUMBERS, 'numbers, learned from', len(seen), 'pictures')
