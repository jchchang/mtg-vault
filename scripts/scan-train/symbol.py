"""
The two networks of src/lib/vision/symbol.ts, both 48 x 48 pixels in:

    python symbol.py <workDir> symbol [minutes]    the set symbol -> 48 numbers, alike for the same symbol and rarity colour
    python symbol.py <workDir> stamp [minutes]     the corner of the art -> no stamp, planeswalker mark, prerelease date
"""
import os
import sys

import cv2
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from common import Block, Pack, conv, cut, even, exposure, glare, jpeg, load, mm_to_pixels, rainbow, train, uneven_light

SIZE = 48
SYMBOL, STAMP = (52.4, 46.7, 61.4, 55.7), (45.5, 35.5, 60.5, 50.5)
# old core sets have no symbol on their cards
PLAIN = {'lea', 'leb', '2ed', 'ced', 'cei', '3ed', 'sum', 'fbb', '4ed', '4bb', '5ed', 'rqs', 'itp'}
LAYOUTS = {'normal', 'transform', 'adventure', 'modal_dfc', 'meld', 'class', 'mutate', 'leveler', 'case', 'prototype'}


class Small(nn.Module):
    def __init__(self, widths, blocks, out):
        super().__init__()
        a, b, c = widths
        self.body = nn.Sequential(conv(3, a, 3, 2), Block(a, b, 3, 2), *(Block(b, b, 5) for _ in range(blocks)), Block(b, c, 3, 2), *(Block(c, c, 5) for _ in range(blocks)))
        self.whole = nn.Sequential(nn.Conv2d(c, c, 6, groups=c, bias=False), nn.BatchNorm2d(c))
        self.out = nn.Conv2d(c, out, 1)

    def forward(self, x):
        return self.out(self.whole(self.body(x)))[:, :, 0, 0]


def symbol_net():
    return Small((20, 40, 88), 2, 48)


def stamp_net():
    return Small((16, 32, 48), 1, 3)


def symbol_class(c, icons):
    """Symbol and rarity colour of a card; The List keeps the original's."""
    code = c['cn'].rsplit('-', 1)[0].lower() if c['set'] == 'plst' and '-' in c['cn'] else c['set']
    if code in PLAIN:
        return 'none'
    if c['layout'] not in LAYOUTS or c['set_type'] in ('token', 'memorabilia') or 'showcase' in c['effects'] or c['full'] or c['released'] < '1994-01-01':
        return None
    return f"{icons.get(code, code)}:{dict(common='c', uncommon='u', rare='r').get(c['rarity'], 'm')}"


def stamp_class(c):
    """0 none, 1 mark, 2 date; None when it isn't certain (Scryfall's pictures of newer prerelease cards show no date)."""
    if c['set_type'] == 'memorabilia' or c['layout'] in ('split', 'planar', 'token', 'emblem', 'double_faced_token'):
        return None
    if 'stamped' in c['promo']:
        return 1
    if 'datestamped' in c['promo']:
        return 2 if '2008-01-01' < c['released'] < '2021-03-01' else None
    return 0


class Corners:
    """Parts of real card pictures, seen by a bad camera."""

    def __init__(self, work, area, class_of):
        self.pack, self.area = Pack(work, 'detail'), area
        known = [(c['id'], k) for c in load(work, 'detail') if c['id'] in self.pack.at and (k := class_of(c)) is not None]
        self.classes = sorted({k for _, k in known})
        number = {k: i for i, k in enumerate(self.classes)}
        self.cards = [(i, number[k]) for i, k in known]
        self.by_class = [[i for i, k in self.cards if k == n] for n in range(len(self.classes))]

    def sample(self, r, card, off):
        im = self.pack.upright(card).astype(np.float32)
        e = r.choice(off)
        f, _ = cut(im, mm_to_pixels(im), self.area, SIZE, SIZE, r.normal(0, e, 2) + r.normal(0, e * 0.3, (4, 2)))
        if r.random() < 0.2:
            f = rainbow(r, f, (1, 4), (8, 40))
        f = cv2.GaussianBlur(f, (0, 0), r.uniform(0.2, 0.9) if r.random() < 0.55 else r.uniform(0.7, 1.9))
        f = uneven_light(r, f, 0.3)
        if r.random() < 0.12:
            f = glare(r, f, (0.12, 0.5), (30, 200))
        f = exposure(r, f, (0.35, 1.3), (0.5, 7), lift=25)
        return (jpeg(r, f, (50, 92)) if r.random() < 0.4 else f)[..., ::-1].copy()


def batch(x):
    return torch.from_numpy(np.stack([v[0] for v in x])).permute(0, 3, 1, 2), torch.tensor([v[1] for v in x])


def main(work, name, minutes):
    right = []
    report = lambda: f'right: {100 * np.mean(right[-200:]):.0f}%'
    if name == 'stamp':
        data, net = Corners(work, STAMP, stamp_class), stamp_net()

        def make(r, _):
            k = r.choice(3, size=96, p=[0.5, 0.25, 0.25])
            return batch([(data.sample(r, data.by_class[n][r.integers(len(data.by_class[n]))], [0.15, 0.35, 0.6]), n) for n in k])

        def loss_of(batches, _):
            y, want = net(even(torch.cat([b[0] for b in batches]), 6.0)), torch.cat([b[1] for b in batches])
            right.append((y.argmax(1) == want).float().mean().item())
            return F.cross_entropy(y, want, label_smoothing=0.02)

        return train(net, make, loss_of, minutes, 4e-3, f'{work}/nets/stamp.pt', batches=3, report=report)

    icons = {s['code']: s['icon'] for s in load(work, 'sets')}
    data, net = Corners(work, SYMBOL, lambda c: symbol_class(c, icons)), symbol_net()
    print(len(data.cards), 'cards,', len(data.classes), 'symbols by rarity')
    # one direction per class; pictures are pulled to their own, with some distance to the others
    directions = nn.Parameter(F.normalize(torch.randn(len(data.classes), 48), dim=1))

    def make(r, _):
        return batch([(data.sample(r, i, [0.12, 0.3, 0.5]), k) for i, k in (data.cards[r.integers(len(data.cards))] for _ in range(128))])

    def loss_of(batches, share):
        want = torch.cat([b[1] for b in batches])
        s = F.normalize(net(even(torch.cat([b[0] for b in batches]), 6.0)), dim=1) @ F.normalize(directions, dim=1).T
        right.append((s.argmax(1) == want).float().mean().item())
        return F.cross_entropy(20 * (s - 0.2 * min(1, share * 3) * F.one_hot(want, len(data.classes))), want)

    train(net, make, loss_of, minutes, 4e-3, f'{work}/nets/symbol.pt', batches=3, extra=[directions], report=report)


if __name__ == '__main__':
    work, name = sys.argv[1:3]
    os.makedirs(f'{work}/nets', exist_ok=True)
    main(work, name, float(sys.argv[3]) if len(sys.argv) > 3 else 13 if name == 'symbol' else 5)
