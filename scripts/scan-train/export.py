"""
The trained networks as one file for the app, with 8-bit weights (format: src/lib/vision/nn.ts):

    python export.py <workDir> src/assets/scan-nets.bin

Networks that aren't in <workDir>/nets stay as they are in the file, so one can be trained alone. After that: npm test,
measure.mjs, and the next data build reads all card pictures anew if the fingerprint or the symbol network changed.
"""
import json
import os
import sys

import numpy as np
import torch
import torch.nn as nn

from common import Block
from corners import CornerNet
from setline import LineNet
from symbol import stamp_net, symbol_net

work, out = sys.argv[1:3]
layers, data = {}, bytearray()
old, old_data = {}, b''
if os.path.exists(out):
    with open(out, 'rb') as f:
        size = int.from_bytes(f.read(8)[4:], 'little')
        old, old_data = json.loads(f.read(size)), f.read()


def place(numbers):
    """Appends the numbers of one layer; returns where they are."""
    data.extend(b'\0' * (-len(data) % 4))
    data.extend(numbers)
    return len(data) - len(numbers)


def merged(conv, norm):
    """A convolution and the normalisation after it as one convolution."""
    w = conv.weight.detach().clone()
    b = torch.zeros(w.shape[0]) if conv.bias is None else conv.bias.detach().clone()
    if norm is not None:
        g = norm.weight.detach() / torch.sqrt(norm.running_var + norm.eps)
        w, b = w * g[:, None, None, None], (b - norm.running_mean) * g + norm.bias.detach()
    return w, b


def steps(m):
    """Nested modules -> a flat list of (convolution, normalisation, relu) and 'push' / 'add' around a residual block."""
    if isinstance(m, nn.Conv2d):
        return [(m, None, False)]
    if isinstance(m, Block):
        inside = steps(m.depth) + steps(m.point)
        return ['push', *inside, 'add'] if m.residual else inside
    parts, result = list(m), []
    while parts:
        first = parts.pop(0)
        if isinstance(first, nn.Conv2d) and parts and isinstance(parts[0], nn.BatchNorm2d):
            norm = parts.pop(0)
            relu = bool(parts) and isinstance(parts[0], nn.ReLU)
            if relu:
                parts.pop(0)
            result.append((first, norm, relu))
        else:
            result += steps(first)
    return result


def add(name, *modules):
    layers[name] = []
    for s in sum((steps(m) for m in modules), []):
        if isinstance(s, str):
            layers[name].append({'t': s})
            continue
        conv, norm, relu = s
        w, b = merged(conv, norm)
        flat = w.reshape(w.shape[0], -1).numpy()
        scale = np.maximum(np.abs(flat).max(1), 1e-8) / 127
        q = np.round(flat / scale[:, None]).astype(np.int8)
        at = place(scale.astype('<f4').tobytes() + b.numpy().astype('<f4').tobytes() + q.tobytes())
        layers[name].append(dict(t='conv', i=conv.in_channels, o=conv.out_channels, k=list(conv.kernel_size), s=list(conv.stride), p=list(conv.padding), dw=int(conv.groups > 1), relu=int(relu), n=q.size, at=at))


def trained(file, prefix):
    """Whether this one was trained; if not, its layers are taken over from the file."""
    if os.path.exists(f'{work}/nets/{file}'):
        return True
    names = [k for k in old if k.startswith(prefix)]
    if not names:
        raise SystemExit(f'{file} is neither in {work}/nets nor in {out}')
    print(f'{file}: not in {work}/nets, kept as it is')
    for name in names:
        layers[name] = [dict(l, at=place(old_data[l['at']:l['at'] + 8 * l['o'] + l['n']])) if l['t'] == 'conv' else l for l in old[name]]
    return False


def loaded(net, name):
    net.load_state_dict(torch.load(f'{work}/nets/{name}.pt'))
    return net.eval()


def matrix(w, b):
    """A plain matrix as a 1 x 1 convolution."""
    c = nn.Conv2d(w.shape[1], w.shape[0], 1)
    c.weight.data = torch.tensor(np.asarray(w, np.float32))[:, :, None, None]
    c.bias.data = torch.tensor(np.asarray(b, np.float32))
    return c


for name in ('find', 'fine'):
    if trained(f'{name}.pt', f'{name}.'):
        n = loaded(CornerNet(), name)
        add(f'{name}.low', n.stem, n.low)
        add(f'{name}.deep', n.deep)
        add(f'{name}.up', n.up)
        add(f'{name}.out', n.mix, n.head)
        add(f'{name}.has', matrix(n.has.weight.detach().numpy(), n.has.bias.detach().numpy()))
if trained('line.pt', 'line.'):
    n = loaded(LineNet(), 'line')
    add('line.body', n.body)
    add('line.top', n.lines[0])
    add('line.bottom', n.lines[1])
for name, net, file in (('sym', symbol_net(), 'symbol'), ('stamp', stamp_net(), 'stamp')):
    if trained(f'{file}.pt', name):
        n = loaded(net, file)
        add(name, n.body, n.whole, n.out)
if trained('print.npz', 'print'):
    # the fingerprint: its numbers in steps of the table's 4-bit values, and how much each counts in a comparison
    z = np.load(f'{work}/nets/print.npz')
    step = 7 / 2.2 / z['sd']
    add('print', matrix((z['V'] * step).T, -(z['mu'] @ z['V']) * step))
    add('print.weight', matrix(np.ones((len(step), 1)), (z['sd'] / z['sd'][0]) ** 2))

head = json.dumps(layers, separators=(',', ':')).encode()
head += b' ' * (-len(head) % 4)
with open(out, 'wb') as f:
    f.write(np.array([0x314E564D, len(head)], '<u4').tobytes() + head + bytes(data))
print(out, 8 + len(head) + len(data), 'bytes')
