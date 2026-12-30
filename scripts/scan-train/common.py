"""Shared by the training scripts: card pictures, camera effects, network blocks, the training loop."""
import json
import os
import time

import cv2
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import DataLoader, IterableDataset, get_worker_info

cv2.setNumThreads(0)
CARD_W, CARD_H = 63.0, 88.0  # millimetres


# ---------- pictures ----------

class Pack:
    """The pictures of one kind as download.mjs left them."""

    def __init__(self, work, kind):
        self.path = f'{work}/{kind}/pack.bin'
        with open(f'{work}/{kind}/index.jsonl') as f:
            self.at = {i: (o, n) for i, o, n in map(json.loads, f)}
        self.file = None  # opened in the process that reads

    def __getitem__(self, key):
        if self.file is None:
            self.file = open(self.path, 'rb')
        offset, size = self.at[key]
        self.file.seek(offset)
        return cv2.imdecode(np.frombuffer(self.file.read(size), np.uint8), cv2.IMREAD_COLOR)

    def upright(self, key):
        im = self[key]
        return cv2.rotate(im, cv2.ROTATE_90_CLOCKWISE) if im.shape[1] > im.shape[0] else im


def load(work, name):
    with open(f'{work}/{name}.json') as f:
        return json.load(f)


def mm_to_pixels(im):
    h, w = im.shape[:2]
    return np.float32([[w / CARD_W, 0, 0], [0, h / CARD_H, 0], [0, 0, 1]])


def cut(im, matrix, area, w, h, corners=None, oversample=2):
    """The area (x0, y0, x1, y1 in the units `matrix` maps to pixels) as w x h pixels; `corners` moves its corners a little."""
    x0, y0, x1, y1 = area
    q = np.float32([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) + (0 if corners is None else corners.astype(np.float32))
    s = cv2.perspectiveTransform(q[None], matrix)[0]
    k = np.linalg.norm(s[1] - s[0]) / (w * oversample)
    if k > 1.15:
        im = cv2.GaussianBlur(im, (0, 0), 0.45 * k)
    to = np.float32([[0, 0], [w * oversample, 0], [w * oversample, h * oversample], [0, h * oversample]])
    big = cv2.warpPerspective(im, cv2.getPerspectiveTransform(s, to), (w * oversample, h * oversample), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return cv2.resize(big, (w, h), interpolation=cv2.INTER_AREA), s


def grid(h, w):
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    return x, y


def rainbow(r, f, waves, strength):
    """The sheen of a foil."""
    x, y = grid(*f.shape[:2])
    a = r.uniform(0, 3.1)
    t = (x * np.cos(a) + y * np.sin(a)) / f.shape[1] * r.uniform(*waves) + r.uniform(0, 6)
    return f + np.stack([np.sin(t), np.sin(t + 2.1), np.sin(t + 4.2)], -1) * r.uniform(*strength) * (0.3 + f / 255)


def uneven_light(r, f, most):
    x, y = grid(*f.shape[:2])
    a = r.uniform(0, 6.28)
    g = 1 + r.uniform(0, most) * ((x / f.shape[1] - 0.5) * np.cos(a) + (y / f.shape[0] - 0.5) * np.sin(a)) * 2
    return f * (g[..., None] if f.ndim == 3 else g)


def glare(r, f, size, strength):
    x, y = grid(*f.shape[:2])
    h, w = f.shape[:2]
    sx, sy = r.uniform(*size) * w, r.uniform(*size) * w
    g = r.uniform(*strength) * np.exp(-(((x - r.uniform(0, w)) / sx) ** 2 + ((y - r.uniform(0, h)) / sy) ** 2) / 2)
    return f + (g[..., None] if f.ndim == 3 else g)


def shaken(r, f, most):
    """The hand moved: every point becomes a short line of up to `most` pixels."""
    n, a, size = r.uniform(1.2, most), r.uniform(0, np.pi), 2 * int(most / 2 + 1) + 1
    line = np.zeros((size, size), np.float32)
    ends = [tuple(int(size / 2 + s * v * n / 2) for v in (np.cos(a), np.sin(a))) for s in (-1, 1)]
    cv2.line(line, *ends, 1, 1)
    return cv2.filter2D(f, -1, line / line.sum())


def exposure(r, f, light, noise, lift=0, colour=0.18):
    """Brightness, colour cast, contrast and noise of a camera; gives whole numbers 0..255."""
    if f.ndim == 3:
        f = f * np.float32([r.uniform(1 - colour, 1 + colour), r.uniform(1 - colour / 3, 1 + colour / 3), r.uniform(1 - colour, 1 + colour)])
    f = np.clip(f * r.uniform(*light) + r.uniform(0, lift), 0, 255)
    f = 255 * (f / 255) ** r.uniform(0.75, 1.35)
    return np.clip(f + r.normal(0, r.uniform(*noise), f.shape), 0, 255).astype(np.uint8)


def jpeg(r, f, quality):
    return cv2.imdecode(cv2.imencode('.jpg', f, [cv2.IMWRITE_JPEG_QUALITY, int(r.uniform(*quality))])[1], cv2.IMREAD_UNCHANGED)


# ---------- networks ----------

def conv(i, o, k, stride=1, groups=1):
    pad = k // 2 if isinstance(k, int) else tuple(v // 2 for v in k)
    return nn.Sequential(nn.Conv2d(i, o, k, stride, pad, groups=groups, bias=False), nn.BatchNorm2d(o), nn.ReLU())


class Block(nn.Module):
    """Depthwise + 1x1 convolution; adds its input when the shape stays the same."""

    def __init__(self, i, o, k=3, stride=1):
        super().__init__()
        self.depth, self.point, self.residual = conv(i, i, k, stride, i), conv(i, o, 1), i == o and stride == 1

    def forward(self, x):
        y = self.point(self.depth(x))
        return x + y if self.residual else y


def even(u, floor):
    """Every picture on its own scale: dark..light becomes about -1..1. The app does the same (setline.ts, symbol.ts)."""
    f = u.float()
    dims = tuple(range(1, f.ndim))
    return (f - f.mean(dims, keepdim=True)) / (f.std(dims, keepdim=True) + floor)


# ---------- training ----------

class Endless(IterableDataset):
    """Batches made on all processors; `make(r, share)` gives one, `share` = how far the training is (0..1)."""

    def __init__(self, make, minutes):
        self.make, self.minutes, self.start = make, minutes, time.time()

    def __iter__(self):
        r = np.random.default_rng(int(time.time() * 1000) % 2 ** 31 + get_worker_info().id * 7919)
        torch.set_num_threads(1)
        while True:
            yield self.make(r, min(1, (time.time() - self.start) / 60 / self.minutes))


def train(net, make, loss_of, minutes, rate, out, batches=4, extra=(), report=lambda: '', every=250):
    """Trains for some minutes with a falling learning rate and saves the network."""
    print(sum(p.numel() for p in net.parameters()), 'numbers in the network', flush=True)
    cores = os.cpu_count()
    torch.set_num_threads(max(1, cores // 3))
    opt = torch.optim.AdamW([{'params': net.parameters()}, *({'params': [p], 'weight_decay': 0} for p in extra)], lr=rate, weight_decay=1e-4)
    data = iter(DataLoader(Endless(make, minutes), batch_size=None, num_workers=max(1, cores * 2 // 3), prefetch_factor=2))
    start, step = time.time(), 0
    while (share := (time.time() - start) / 60 / minutes) < 1:
        for g in opt.param_groups:
            g['lr'] = rate * min(1, (step + 1) / 200) * (0.5 * (1 + np.cos(np.pi * share)) + 0.004)
        loss = loss_of([next(data) for _ in range(batches)], share)
        opt.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 3.0)
        opt.step()
        step += 1
        if step % every == 0:
            print(f'{time.time() - start:.0f}s step {step} loss {loss.item():.4f} {report()}', flush=True)
            torch.save(net.state_dict(), out)
    torch.save(net.state_dict(), out)
    print('saved', out)
