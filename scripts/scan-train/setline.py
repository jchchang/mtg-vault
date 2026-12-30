"""
The set line reader (src/lib/vision/setline.ts): 12 x 5.25 mm of the card's bottom left corner as 128 x 56 grey pixels in;
for both lines and 64 steps from left to right, which sign is there, out.

    python setline.py <workDir> [minutes]

Learns from pictures of real cards, whose text is known from Scryfall's data, and from lines drawn with a similar font
(Montserrat, SIL Open Font License: put Montserrat[wght].ttf from Google Fonts into the work folder), where even the place
of every sign is known. That makes it learn much faster.
"""
import os
import sys

import cv2
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image, ImageDraw, ImageFont

from common import Block, Pack, conv, cut, even, exposure, glare, jpeg, load, mm_to_pixels, shaken, train, uneven_light

W, H, STEPS = 128, 56, 64
PX = W / 12.0  # pixels per millimetre
AREA = (2.2, 80.8, 14.2, 80.8 + H / PX)
SIGNS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ.*@'  # . the dot (normal), * the star (foil), @ the mark of The List
NUMBER = {c: i + 1 for i, c in enumerate(SIGNS)}  # 0 = nothing
RARITY = dict(common='C', uncommon='U', rare='R', mythic='M', special='S', bonus='B', token='T')
# sets whose cards show something else than Scryfall's set code and number
ODD = {'unk', 'unf', 'past', 'phtr', 'ph17', 'ph18', 'ph19', 'ph20', 'ph21', 'ph22', 'ph23', 'da1'}


class LineNet(nn.Module):
    def __init__(self, signs=len(SIGNS) + 1):
        super().__init__()
        self.body = nn.Sequential(conv(1, 20, 3, 2), Block(20, 32), Block(32, 48, 3, (2, 1)), Block(48, 48, 5), Block(48, 48, 5), Block(48, 72, 3, (2, 1)), Block(72, 72, 5), Block(72, 72, 5))
        self.lines = nn.ModuleList(
            nn.Sequential(nn.Conv2d(72, 72, (7, 1), groups=72, bias=False), nn.BatchNorm2d(72), nn.ReLU(), conv(72, 72, 1), Block(72, 72, (1, 7)), Block(72, 72, (1, 7)), nn.Conv2d(72, signs, 1)) for _ in range(2)
        )

    def forward(self, x):
        y = self.body(x)
        return [line(y)[:, :, 0].permute(2, 0, 1) for line in self.lines]  # steps x pictures x signs


def printed(c):
    """The two lines of a card, or None when they aren't certain."""
    if c['released'] < '2014-07-18' or c['frame'] != '2015' or c['set'] in ODD:
        return None
    code, cn, mark, rarity = c['set'], c['cn'], '', RARITY.get(c['rarity'], '')
    if code == 'plst':
        if '-' not in cn:
            return None
        code, cn = cn.rsplit('-', 1)
        mark = '@'
    elif len(code) == 4 and code[0] == 'p':  # promos carry the plain set's code and number: PBLB 1s is BLB 1
        if cn[-1] not in 'ps':
            return None
        code, cn = code[1:], cn[:-1]
    if c['set_type'] == 'token':
        if len(code) != 4 or 'Emblem' in c['type']:
            return None
        code, rarity = code[1:], 'T'
    if not cn.isdigit():
        return None
    number = f'{rarity}{int(cn):04d}' if c['released'] >= '2023-04-01' and not mark else f'{mark}{int(cn):03d}{rarity}'
    return number, f"{code.upper()}{'.' if 'nonfoil' in c['finishes'] else '*'}EN"


class Lines:
    def __init__(self, work):
        self.pack = Pack(work, 'detail')
        cards = [c for c in load(work, 'detail') if c['id'] in self.pack.at]
        self.known = [(c, *t) for c in cards if (t := printed(c))]
        self.listed = [x for x in self.known if x[1][0] == '@']
        # older frames have no such lines, but The List's mark may be there
        self.none = [(c, '@' if c['set'] == 'plst' else '', '') for c in cards if c['frame'] in ('1993', '1997', '2003') and (c['set'] == 'plst' or c['released'] < '2014-06-01') and c['layout'] not in ('token', 'emblem')]
        self.marked = [x for x in self.none if x[1]]
        self.codes = [s['code'].upper() for s in load(work, 'sets') if s['released'] >= '2014-07-01' and len(s['code']) == 3]
        self.font = f'{work}/Montserrat[wght].ttf'

    def drawn(self, r):
        """A made-up pair of lines, 6 times as large: picture, pixels per millimetre and margin, the texts, where each sign is."""
        k, margin = 6 * PX, 30
        w, h = int((AREA[2] - AREA[0]) * k) + 60, int((AREA[3] - AREA[1]) * k) + 60
        ink = Image.new('L', (w, h), 0)
        d = ImageDraw.Draw(ink)
        cap = r.uniform(0.94, 1.07) * k  # height of a capital letter
        font = ImageFont.truetype(self.font, int(cap / 0.70))
        font.set_variation_by_axes([r.uniform(420, 620)])
        places = []

        def put(text, x, y, gap):
            """/ hides what follows from the reader (the set's size: "081/337"), up to the next blank; ~ is a wide blank."""
            counts = True
            for c in text:
                counts = False if c == '/' else True if c == ' ' else counts
                if counts and c not in ' ~':
                    places.append([x + cap * (0.15 if c == '.' else 0.40 if c == '*' else 0.33), y + cap / 2])
                if c == '.':
                    d.ellipse([x + cap * 0.02, y + cap * 0.36, x + cap * 0.27, y + cap * 0.61], fill=255)
                    x += cap * 0.30 + gap
                elif c == '*':
                    points = [(cap * 0.42 * (0.4 if i % 2 else 1), i * np.pi / 5) for i in range(10)]
                    d.polygon([(x + cap * 0.40 + q * np.sin(a), y + cap * 0.52 - q * np.cos(a)) for q, a in points], fill=255)
                    x += cap * 0.80 + gap
                elif c in ' ~':
                    x += cap * (0.42 if c == ' ' else r.uniform(0.3, 1.7))
                else:
                    d.text((x, y + cap), c, font=font, fill=255, anchor='ls')
                    x += d.textlength(c, font=font) + gap
            return x

        lower = r.choice([0, 0, r.uniform(-0.2, 0.9)])
        x, gap = margin + (3.8 - AREA[0]) * k, cap * r.uniform(0.04, 0.16)
        y1 = margin + (82.7 + lower - AREA[1]) * k - cap / 2
        y2 = margin + (84.1 + lower + r.uniform(-0.06, 0.08) - AREA[1]) * k - cap / 2
        rarity = 'CURMLSPTB'[min(8, int(r.exponential(1.7)))]
        code = self.codes[r.integers(len(self.codes))] if r.random() < 0.6 else ''.join(SIGNS[r.integers(36)] for _ in range(3 if r.random() < 0.9 else 4))
        n = int(r.integers(1, 420)) if r.random() < 0.8 else int(r.integers(1, 1999))
        kind = r.random()
        if kind < 0.42:
            line, top = f'{rarity} {n:04d}', f'{rarity}{n:04d}'
        elif kind < 0.80:
            line, top = f'{n:03d}/{r.integers(40, 420):03d} {rarity}', f'{n:03d}{rarity}'
        elif kind < 0.95:
            line, top = f'{n:03d}~ {rarity}', f'{n:03d}{rarity}'
        else:
            line = top = f'{n:03d}'
        put(line, x, y1, gap)
        sign = '*' if r.random() < 0.35 else '.'
        language = r.choice(['EN'] * 8 + ['DE', 'FR', 'IT', 'SP', 'ES', 'PT', 'JP', 'JA', 'KR', 'KO', 'RU', 'CS', 'CT', 'PH'])
        blank = ' ' if sign == '.' and r.random() < 0.75 else ''
        end = put(f'{code}{blank}{sign}{blank}{language}', x, y2, gap)
        if r.random() < 0.8:  # the artist's brush and name follow
            d.polygon([(end + cap * 0.8, y2), (end + cap * 2.2, y2 + cap * 0.5), (end + cap * 0.8, y2 + cap)], fill=255)
            d.text((end + cap * 2.4, y2 + cap), ''.join('ABCDEFGHIKLMNOPRSTUVW '[r.integers(21)] for _ in range(12)), font=font, fill=255, anchor='ls')
        a = np.asarray(ink, np.float32) / 255
        if r.random() < 0.15:  # over a painting (borderless cards), with a dark edge
            back = cv2.resize(r.normal(0, 1, (r.integers(3, 9), r.integers(4, 14))).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
            back = np.clip(r.uniform(20, 120) + back * r.uniform(5, 45), 0, 255) * (1 - 0.7 * cv2.GaussianBlur(cv2.dilate(a, np.ones((9, 9))), (0, 0), 6))
            colour = r.uniform(190, 255)
        elif r.random() < 0.12:
            back, colour = np.full((h, w), r.uniform(150, 250), np.float32), r.uniform(5, 50)
        else:
            back, colour = np.full((h, w), r.uniform(4, 40), np.float32), r.uniform(190, 255)
        return back * (1 - a) + colour * a, k, margin, top, f'{code}{sign}{language}', np.float32(places)

    def sample(self, r, hard):
        """A picture as the reader gets it, the two texts, and for drawn ones where the signs are (None otherwise)."""
        places = None
        kind = r.random()
        if kind < 0.58:
            source = self.marked if kind < 0.064 else self.none if kind < 0.16 else self.listed if r.random() < 0.1 else self.known
            c, top, bottom = source[r.integers(len(source))]
            im = self.pack[c['id']]
            grey, matrix = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32), mm_to_pixels(im)
        else:
            grey, k, margin, top, bottom, places = self.drawn(r)
            grey, matrix = grey.astype(np.float32), np.float32([[k, 0, margin - AREA[0] * k], [0, k, margin - AREA[1] * k], [0, 0, 1]])
        # the corners the app works with are a little off
        e = r.choice([0.1, 0.25, 0.45]) * hard
        f, at = cut(grey, matrix, AREA, W, H, r.normal(0, e, 2) + r.normal(0, e * 0.35, (4, 2)))
        if places is not None:
            places = cv2.perspectiveTransform(places[None], cv2.getPerspectiveTransform(at, np.float32([[0, 0], [STEPS, 0], [STEPS, H], [0, H]])))[0]
        f = cv2.GaussianBlur(f, (0, 0), r.uniform(0.2, 1.0) if r.random() < 0.5 else r.uniform(0.6, 2.2) * hard)
        if r.random() < 0.25:
            f = shaken(r, f, 5)
        if r.random() < 0.3:  # a phone sharpens its pictures
            f = np.clip(f + r.uniform(0.3, 1.4) * (f - cv2.GaussianBlur(f, (0, 0), 1.2)), 0, 255)
        f = uneven_light(r, f, 0.4)
        if r.random() < 0.15:
            f = glare(r, f, (0.1, 0.45), (20, 170))
        f = exposure(r, f, (0.3, 1.15), (0.5, 7), lift=45)
        return jpeg(r, f, (45, 95)) if r.random() < 0.5 else f, top, bottom, places


def spelled(y):
    """The likeliest text of every picture."""
    out = []
    for steps in y.argmax(-1).T.tolist():
        out.append(''.join(SIGNS[v - 1] for v, before in zip(steps, [0] + steps) if v and v != before))
    return out


def main(work, minutes):
    lines = Lines(work)
    print(len(lines.known), 'cards with the lines,', len(lines.none), 'without')
    net = LineNet()
    right = []

    def make(r, share):
        x = [lines.sample(r, min(1, 0.35 + 2.2 * share)) for _ in range(64)]
        steps = np.full((2, len(x), STEPS), -1, np.int64)  # which sign is at which step; -1 = not known or in between
        for n, (_, top, bottom, places) in enumerate(x):
            if places is None:
                continue
            for line, (text, at) in enumerate(((top, places[: len(top)]), (bottom, places[len(top) :]))):
                steps[line, n] = 0
                for c, (px, _) in zip(text, at):
                    i = int(px)
                    for j in (i - 1, i + 1):
                        if 0 <= j < STEPS and steps[line, n, j] <= 0:
                            steps[line, n, j] = -1
                    if 0 <= i < STEPS:
                        steps[line, n, i] = NUMBER[c]
        return torch.from_numpy(np.stack([v[0] for v in x]))[:, None], [v[1] for v in x], [v[2] for v in x], torch.from_numpy(steps)

    def loss_of(batches, share):
        y = net(even(torch.cat([b[0] for b in batches]), 4.0))
        steps = torch.cat([b[3] for b in batches], 1)
        loss = 0
        for line, scores in enumerate(y):
            texts = sum((b[1 + line] for b in batches), [])
            codes = [[NUMBER[c] for c in t] for t in texts]
            loss = loss + max(0.15, 1 - 1.6 * share) * 3 * F.cross_entropy(scores.permute(1, 2, 0), steps[line], ignore_index=-1)
            loss = loss + F.ctc_loss(F.log_softmax(scores, -1), torch.tensor(sum(codes, [])), torch.full((len(texts),), STEPS), torch.tensor([len(c) for c in codes]), zero_infinity=True)
            right.append(np.mean([a == b for a, b in zip(spelled(scores.detach()), texts)]))
        return loss

    train(net, make, loss_of, minutes, 4e-3, f'{work}/nets/line.pt', report=lambda: f'lines read without a mistake: {100 * np.mean(right[-200:]):.0f}%')


if __name__ == '__main__':
    os.makedirs(f'{sys.argv[1]}/nets', exist_ok=True)
    main(sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else 30)
