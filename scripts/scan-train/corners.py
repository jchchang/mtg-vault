"""
The corner finder (src/lib/vision/corners.ts): a picture of 96 x 128 pixels in, the card's four corners out.

    python corners.py <workDir> find [minutes]     finds the card anywhere in the camera's view
    python corners.py <workDir> fine [minutes]     corrects the corners on the straightened card (starts from `find`)
"""
import os
import sys

import cv2
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from common import Block, Pack, conv, exposure, glare, load, rainbow, train, uneven_light

W, H, GRID_W, GRID_H = 96, 128, 12, 16


class CornerNet(nn.Module):
    """Every cell of a 12 x 16 grid says where it thinks the corners are, and how much its word counts for each."""

    def __init__(self):
        super().__init__()
        self.stem = conv(3, 16, 3, 2)
        self.low = nn.Sequential(Block(16, 24, 3, 2), Block(24, 24), Block(24, 48, 3, 2), Block(48, 48, 5), Block(48, 48, 5), Block(48, 48, 5))
        self.deep = nn.Sequential(Block(48, 96, 3, 2), Block(96, 96, 5), Block(96, 96, 5), Block(96, 96, 5))
        self.up = conv(96, 48, 1)
        self.mix = nn.Sequential(Block(48, 48, 5), Block(48, 48, 5))
        self.head = nn.Conv2d(48, 12, 1)
        self.has = nn.Linear(96, 1)
        y, x = torch.meshgrid(torch.arange(GRID_H), torch.arange(GRID_W), indexing='ij')
        self.register_buffer('grid', torch.stack([(x + 0.5) / GRID_W, (y + 0.5) / GRID_H]).float())

    def forward(self, x):
        low = self.low(self.stem(x))
        deep = self.deep(low)
        y = self.head(self.mix(low + F.interpolate(self.up(deep), scale_factor=2, mode='nearest')))
        votes = y[:, :8].view(-1, 4, 2, GRID_H, GRID_W) * 0.5 + self.grid
        weight = F.softmax(y[:, 8:].flatten(2), -1).view(-1, 4, 1, GRID_H, GRID_W)
        return (votes * weight).sum((-1, -2)), self.has(deep.mean((2, 3)))[:, 0], votes, weight


def prepare(u):
    return (u.float() - 118.0) / 64.0


# ---------- made-up camera views ----------

CW, CH, EDGE = 146, 204, 24  # a card's picture, and the room around it for a sleeve; larger pictures are dressed alike


def rounded(h, w, radius):
    m = np.zeros((h, w), np.uint8)
    cv2.rectangle(m, (radius, 0), (w - radius - 1, h - 1), 255, -1)
    cv2.rectangle(m, (0, radius), (w - 1, h - radius - 1), 255, -1)
    for x, y in ((radius, radius), (w - radius - 1, radius), (radius, h - radius - 1), (w - radius - 1, h - radius - 1)):
        cv2.circle(m, (x, y), radius, 255, -1)
    return m > 0


class Scenes:
    """Cards lying or held in front of a camera. Sizes and blurs are meant for a view 192 pixels wide; others scale them."""

    def __init__(self, work):
        self.thumbs = Pack(work, 'thumbs')
        self.scenery = Pack(work, 'scenery')
        tested = set(load(work, 'thumbs-test'))
        self.cards = [k for k in self.thumbs.at if int(k) not in tested]
        self.places = list(self.scenery.at)

    def card(self, r):
        while True:
            im = self.thumbs.upright(self.cards[r.integers(len(self.cards))])
            if im is not None:
                return cv2.resize(im, (CW, CH)) if im.shape[:2] != (CH, CW) else im

    def background(self, r, w, h):
        kind = r.random()
        if kind < 0.62:  # a photo, a playmat, other cards' art
            im = self.scenery[self.places[r.integers(len(self.places))]] if kind < 0.38 else self.card(r)[24:112, 10:136]
            s = max(h / im.shape[0], w / im.shape[1]) * r.uniform(1, 2.2)
            im = cv2.resize(im, None, fx=s, fy=s, interpolation=cv2.INTER_LINEAR)
            y, x = r.integers(0, im.shape[0] - h + 1), r.integers(0, im.shape[1] - w + 1)
            b = im[y:y + h, x:x + w].astype(np.float32) * r.uniform(0.3, 1.1)
            return np.clip(cv2.GaussianBlur(b, (0, 0), r.uniform(0.3, 5)) if r.random() < 0.4 else b, 0, 255)
        if kind < 0.88:  # a table: one colour, stains and grain
            colour = r.uniform(5, 240, 3) if r.random() < 0.4 else np.ones(3) * r.uniform(5, 245) + r.normal(0, 9, 3)
            stains = cv2.resize(r.normal(0, 1, (r.integers(2, 9), r.integers(2, 9))).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
            grain = cv2.resize(r.normal(0, 1, (h // r.integers(1, 5), r.integers(2, 30))).astype(np.float32), (w, h))
            if r.random() < 0.5:
                grain = cv2.rotate(cv2.resize(grain, (h, w)), cv2.ROTATE_90_CLOCKWISE)
            return np.clip(colour.astype(np.float32) + (stains * r.uniform(0, 22) + grain * r.uniform(0, 12))[..., None], 0, 255)
        b = np.zeros((h, w, 3), np.float32) + r.uniform(0, 200, 3).astype(np.float32)  # a room: soft shapes
        for _ in range(r.integers(2, 10)):
            p, size = r.integers(-40, [w, h], 2), r.integers(10, 150, 2)
            cv2.rectangle(b, tuple(map(int, p)), tuple(map(int, p + size)), r.uniform(0, 255, 3).tolist(), -1)
        return np.clip(cv2.GaussianBlur(b, (0, 0), r.uniform(0.5, 7)), 0, 255)

    def dressed(self, r, im):
        """The card, perhaps a foil, perhaps in a sleeve or a hard case, with room around it: its picture and how opaque it is."""
        h, w = im.shape[:2]
        k = w / CW
        edge = round(EDGE * k)
        c = im.astype(np.float32)
        room = np.zeros((h + 2 * edge, w + 2 * edge, 3), np.float32)
        opaque = np.zeros(room.shape[:2], np.float32)
        if r.random() < 0.2:
            c = rainbow(r, c, (3, 10), (8, 45))
        kind = r.random()
        if kind < 0.4:  # sleeve
            gx, gy = (int(v * k) for v in r.uniform(2, 9, 2))
            m = rounded(h + 2 * gy, w + 2 * gx, round(3 * k))
            y, x = edge - gy + round(k * r.integers(-1, 2)), edge - gx + round(k * r.integers(-1, 2))
            s = np.s_[y:y + m.shape[0], x:x + m.shape[1]]
            room[s][m] = r.uniform(0, 255, 3) if r.random() < 0.5 else r.uniform(0, 250)
            opaque[s][m] = 1 if r.random() < 0.75 else r.uniform(0.15, 0.6)
        elif kind < 0.47:  # hard case
            g = int(r.uniform(12, 22) * k)
            s = np.s_[edge - g:edge + h + g, edge - g:edge + w + g]
            room[s], opaque[s] = r.uniform(150, 255), r.uniform(0.08, 0.35)
            for a, v in ((room, (255, 255, 255)), (opaque, 0.7)):
                cv2.rectangle(a, (edge - g, edge - g), (edge + w + g - 1, edge + h + g - 1), v, max(1, round(k)))
        m = rounded(h, w, round(7 * k))
        s = np.s_[edge:edge + h, edge:edge + w]
        room[s][m], opaque[s][m] = c[m], 1
        if kind < 0.47:
            room = room * r.uniform(0.82, 1) + r.uniform(0, 26)
        return room, opaque

    def put(self, r, view, card, corners):
        """The card on the view, with its shadow."""
        h, w = view.shape[:2]
        k = w / (2 * W)
        room, opaque = self.dressed(r, card)
        ch, cw = card.shape[:2]
        e = (room.shape[1] - cw) // 2
        m = cv2.getPerspectiveTransform(np.float32([[e, e], [e + cw, e], [e + cw, e + ch], [e, e + ch]]), corners.astype(np.float32))
        picture = cv2.warpPerspective(room * opaque[..., None], m, (w, h), flags=cv2.INTER_LINEAR)
        a = cv2.warpPerspective(opaque, m, (w, h), flags=cv2.INTER_LINEAR)
        if r.random() < 0.7:
            shadow = cv2.GaussianBlur(np.roll(a, (round(k * r.integers(-3, 6)), round(k * r.integers(-4, 5))), (0, 1)), (0, 0), k * r.uniform(1, 6))
            view = view * (1 - r.uniform(0.1, 0.6) * shadow)[..., None]
        return view * (1 - a[..., None]) + picture

    def fingers(self, r, view, corners, card_w):
        h, w = view.shape[:2]
        k = w / (2 * W)
        for _ in range(r.integers(1, 5)):
            e = r.integers(0, 4)
            z = corners[e] + (corners[(e + 1) % 4] - corners[e]) * r.uniform(0.05, 0.95)
            out = z - corners.mean(0)
            a = np.arctan2(out[1], out[0]) + r.normal(0, 0.5)
            out = np.array([np.cos(a), np.sin(a)])
            skin = np.float32([[120, 150, 205], [95, 130, 190], [70, 95, 150], [50, 70, 110], [30, 30, 30]][r.integers(5)]) * r.uniform(0.6, 1.15)
            m = np.zeros((h, w), np.uint8)
            cv2.line(m, tuple(map(int, z - out * r.uniform(0, 0.14) * card_w)), tuple(map(int, z + out * w)), 255, max(2, int(r.uniform(0.1, 0.22) * card_w)))
            m = cv2.GaussianBlur(m, (0, 0), k * r.uniform(0.5, 1.6)).astype(np.float32)[..., None] / 255
            view = view * (1 - m) + skin * m
        return view

    def view(self, r, close):
        """One picture, its corners (0..1) and whether there is a card. `close`: as `fine` sees it, nearly straightened."""
        w, h = 2 * W, 2 * H
        f = self.background(r, w, h)
        has = r.random() > 0.06
        if close:
            card_w, turn, tilt = r.uniform(0.70, 0.90) * w, 1.3, 1.5
            centre = [w / 2 + r.normal(0, 0.02) * w, h / 2 + r.normal(0, 0.02) * h]
        else:
            card_w, (turn, tilt) = r.uniform(0.34, 0.97) * w, (5.5, 7) if r.random() < 0.85 else (13, 11)
            centre = [w / 2 + r.normal(0, 0.07) * w, h / 2 + r.normal(0, 0.07) * h]
        if r.random() < 0.22:  # other cards lying around
            for _ in range(r.integers(1, 5)):
                a, far = r.uniform(0, 6.28), r.uniform(0.8, 1.5) * card_w
                f = self.put(r, f, self.card(r), pose(r, card_w * r.uniform(0.85, 1.1), centre[0] + far * np.cos(a), centre[1] + far * 1.3 * np.sin(a), 14, 4, w))
        q = pose(r, card_w, *centre, turn, tilt, w)
        if close:
            q = q + r.normal(0, 0.012 * w, (4, 2))
        if has:
            card = self.card(r)
            f = self.put(r, f, card[::-1, ::-1].copy() if r.random() < 0.08 else card, q)
            if r.random() < 0.5:
                f = self.fingers(r, f, q, card_w)
        f = uneven_light(r, f, 0.45)
        for _ in range(r.integers(1, 4) if r.random() < 0.35 else 0):
            f = glare(r, f, (0.03, 0.22), (40, 340))
        if r.random() < 0.8:
            f = cv2.GaussianBlur(f, (0, 0), r.uniform(0.2, 1.9))
        f = exposure(r, cv2.resize(f, (W, H), interpolation=cv2.INTER_AREA), (0.35, 1.4), (0.5, 5), colour=0.2)
        return f[..., ::-1].copy(), (q / [w, h]).astype(np.float32), has


def pose(r, card_w, x, y, turn, tilt, view_w):
    """The corners of a card turned and tilted in front of a phone's camera."""
    focal = 1.186 * view_w
    a = np.deg2rad([r.normal(0, tilt), r.normal(0, tilt), r.normal(0, turn)])
    m = cv2.Rodrigues(np.array([0, 0, a[2]]))[0] @ cv2.Rodrigues(np.array([0, a[1], 0]))[0] @ cv2.Rodrigues(np.array([a[0], 0, 0]))[0]
    p = np.array([[-31.5, -44, 0], [31.5, -44, 0], [31.5, 44, 0], [-31.5, 44, 0]]) @ m.T + [0, 0, focal * 63 / card_w]
    return p[:, :2] / p[:, 2:] * focal + [x, y]


def main(work, name, minutes):
    scenes = Scenes(work)
    close = 1.0 if name == 'fine' else 0.42
    net = CornerNet()
    if name == 'fine':
        net.load_state_dict(torch.load(f'{work}/nets/find.pt'))
    net = net.to(memory_format=torch.channels_last)
    errors = []

    def make(r, _):
        x = [scenes.view(r, r.random() < close) for _ in range(64)]
        return torch.from_numpy(np.stack([v[0] for v in x])).permute(0, 3, 1, 2), torch.from_numpy(np.stack([v[1] for v in x])), torch.tensor([float(v[2]) for v in x])

    def loss_of(batches, _):
        x = prepare(torch.cat([b[0] for b in batches])).contiguous(memory_format=torch.channels_last)
        want, has = torch.cat([b[1] for b in batches]), torch.cat([b[2] for b in batches])
        got, sure, votes, weight = net(x)
        across = torch.tensor([0.75, 1.0]) / 0.75  # both directions in picture widths
        card_w = torch.linalg.vector_norm((want[:, 1] - want[:, 0]) * across, dim=1).clamp(min=0.2)
        k = has / card_w
        error = torch.linalg.vector_norm((got - want) * across, dim=2) * k[:, None]
        far = torch.linalg.vector_norm((votes - want[..., None, None]) * across[None, None, :, None, None], dim=2) * k[:, None, None, None]
        errors.append(error.detach().mean(1)[has > 0].median().item())
        return torch.sqrt(error ** 2 + 1e-5).mean() * 2 + (far * weight[:, :, 0]).sum((-1, -2)).mean() + 0.03 * far.mean() + 0.1 * F.binary_cross_entropy_with_logits(sure, has)

    train(net, make, loss_of, minutes, 4e-3 if name == 'find' else 2e-3, f'{work}/nets/{name}.pt', report=lambda: f'corners off by {100 * np.mean(errors[-250:]):.2f}% of the card width (median)')


if __name__ == '__main__':
    work, name = sys.argv[1:3]
    os.makedirs(f'{work}/nets', exist_ok=True)
    main(work, name, float(sys.argv[3]) if len(sys.argv) > 3 else 35)
