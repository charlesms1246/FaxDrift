"""
Trains the Lossy Fax autoencoder: a 64x64 sketch to 1,024 bits and back.

usage: python -I train.py DATA_DIR OUT_DIR
DATA_DIR holds Quick, Draw! simplified .ndjson files (Google, CC BY 4.0).
The rasteriser must stay identical to the one in shared/src/lossy.ts.
"""
import base64, glob, json, os, sys
import numpy as np
import torch
from torch import nn
import torch.nn.functional as F

SIZE = 64
HALF_WIDTH = 1.3


def raster(strokes, scale, dx=0.0, dy=0.0):
    """Ink is max over segments of clamp(HALF_WIDTH - distance to the segment, 0, 1)."""
    img = np.zeros((SIZE, SIZE), np.float32)
    for points in strokes:
        pts = [(x * scale + dx, y * scale + dy) for x, y in points]
        for i in range(len(pts)):
            (ax, ay), (bx, by) = pts[max(0, i - 1)], pts[i]
            x0, x1 = max(0, int(min(ax, bx) - 2)), min(SIZE, int(max(ax, bx) + 3))
            y0, y1 = max(0, int(min(ay, by) - 2)), min(SIZE, int(max(ay, by) + 3))
            if x0 >= x1 or y0 >= y1:
                continue
            px = np.arange(x0, x1, dtype=np.float32) + 0.5
            py = (np.arange(y0, y1, dtype=np.float32) + 0.5)[:, None]
            vx, vy = bx - ax, by - ay
            length = vx * vx + vy * vy
            t = np.clip(((px - ax) * vx + (py - ay) * vy) / length, 0, 1) if length else 0
            ink = np.clip(HALF_WIDTH - np.hypot(px - ax - t * vx, py - ay - t * vy), 0, 1)
            np.maximum(img[y0:y1, x0:x1], ink, out=img[y0:y1, x0:x1])
    return img


def load(folder):
    rng = np.random.default_rng(1)
    images = []
    for path in sorted(glob.glob(os.path.join(folder, "*.ndjson"))):
        with open(path) as f:
            lines = f.read().split("\n")[:-1]
        for line in lines[:1800]:
            strokes = [list(zip(xs, ys)) for xs, ys in json.loads(line)["drawing"]]
            # players rarely fill the canvas as neatly as the dataset does
            size = rng.uniform(0.6, 1.0)
            slack = SIZE * (1 - size)
            images.append((raster(strokes, size * SIZE / 256, rng.uniform(0, slack), rng.uniform(0, slack)) * 255).astype(np.uint8))
    return np.stack(images)


class Sign(torch.autograd.Function):
    @staticmethod
    def forward(_, x):
        return torch.where(x > 0, 1.0, -1.0)

    @staticmethod
    def backward(_, grad):
        return grad


def conv(a, b, kernel=3, stride=1):
    return nn.Conv2d(a, b, kernel, stride, 1)


class Net(nn.Module):
    def __init__(self):
        super().__init__()
        self.enc = nn.ModuleList([conv(1, 32, 4, 2), conv(32, 64, 4, 2), conv(64, 128, 4, 2), conv(128, 128), conv(128, 16)])
        self.norm = nn.BatchNorm2d(16, affine=False)
        self.dec = nn.ModuleList([conv(16, 128), conv(128, 128), conv(128, 64), conv(64, 32), conv(32, 16), conv(16, 1)])

    def encode(self, x):
        for layer in self.enc[:-1]:
            x = F.relu(layer(x))
        return self.enc[-1](x)

    def decode(self, z):
        z = F.relu(self.dec[0](z))
        z = F.relu(self.dec[1](z))
        for layer in self.dec[2:5]:
            z = F.relu(layer(F.interpolate(z, scale_factor=2, mode="nearest")))
        return self.dec[5](z)

    def forward(self, x):
        return self.decode(Sign.apply(torch.tanh(self.norm(self.encode(x)))))


def main():
    data_dir, out = sys.argv[1], sys.argv[2]
    torch.manual_seed(1)
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    cache = os.path.join(out, "images.npy")
    if os.path.exists(cache):
        images = np.load(cache, allow_pickle=False)
    else:
        images = load(data_dir)
        np.save(cache, images)
    np.random.default_rng(2).shuffle(images)
    held, train = images[:2000], torch.from_numpy(images[2000:])
    print(len(train), "training drawings", flush=True)

    net = Net().to(device)
    epochs, batch = 18, 256
    opt = torch.optim.Adam(net.parameters(), 2e-3)
    schedule = torch.optim.lr_scheduler.OneCycleLR(opt, 3e-3, epochs=epochs, steps_per_epoch=len(train) // batch)
    weight = torch.tensor(2.0, device=device)
    test = torch.from_numpy(held).to(device).float().unsqueeze(1) / 255
    for epoch in range(epochs):
        net.train()
        order = torch.randperm(len(train))
        for i in range(len(train) // batch):
            x = train[order[i * batch:(i + 1) * batch]].to(device).float().unsqueeze(1) / 255
            loss = F.binary_cross_entropy_with_logits(net(x), x, pos_weight=weight)
            opt.zero_grad()
            loss.backward()
            opt.step()
            schedule.step()
        net.eval()
        with torch.no_grad():
            y = torch.sigmoid(net(test[:512]))
            a, b = y > 0.5, test[:512] > 0.5
            iou = ((a & b).sum((1, 2, 3)) / (a | b).sum((1, 2, 3)).clamp(min=1)).mean().item()
        print(f"epoch {epoch + 1} loss {loss.item():.4f} held-out ink overlap {iou:.3f}", flush=True)

    # Folding the final normalisation away leaves "bit = encoder output above its running mean".
    threshold = net.norm.running_mean.cpu().numpy().astype(np.float32)
    layers, blob = [], bytearray()
    for name, group in (("enc", net.enc), ("dec", net.dec)):
        for layer in group:
            w = layer.weight.detach().cpu().numpy().astype(np.float32)
            bias = layer.bias.detach().cpu().numpy().astype(np.float32)
            scale = float(np.abs(w).max() / 127)
            q = np.round(w / scale).astype(np.int8)
            layer.weight.data = torch.from_numpy(q.astype(np.float32) * scale).to(device)
            layers.append({"part": name, "out": w.shape[0], "in": w.shape[1], "kernel": w.shape[2], "scale": scale})
            blob += q.tobytes() + bias.tobytes()
    header = json.dumps({"layers": layers, "threshold": [float(t) for t in threshold]})
    with open(os.path.join(out, "lossy-weights.ts"), "w") as f:
        f.write("// Generated by services/ml/train.py. Do not edit.\n")
        f.write(f"export const HEADER = {header};\n")
        f.write(f'export const WEIGHTS = "{base64.b64encode(bytes(blob)).decode()}";\n')

    # A reference pair for checking the TypeScript port, and pictures to judge by eye.
    net.eval()
    with torch.no_grad():
        x = test[:12]
        bits = (net.encode(x) > torch.from_numpy(threshold).to(device)[None, :, None, None])
        y = torch.sigmoid(net.decode(bits.float() * 2 - 1))
    np.save(os.path.join(out, "sample.npy"), np.concatenate([x.cpu().numpy()[:, 0], y.cpu().numpy()[:, 0]]))
    with open(os.path.join(out, "reference.json"), "w") as f:
        json.dump({
            "image": [int(v) for v in (x[0, 0].cpu().numpy() * 255).round().ravel()],
            "bits": [int(v) for v in bits[0].cpu().numpy().ravel()],
            "output": [round(float(v), 4) for v in y[0, 0].cpu().numpy().ravel()],
        }, f)
    rows = np.concatenate([np.concatenate(list(t.cpu().numpy()[:, 0]), axis=1) for t in (x, y)], axis=0)
    with open(os.path.join(out, "sample.pgm"), "wb") as f:
        f.write(f"P5 {rows.shape[1]} {rows.shape[0]} 255\n".encode())
        f.write((255 - rows * 255).astype(np.uint8).tobytes())
    print("done", flush=True)


if __name__ == "__main__":
    main()
