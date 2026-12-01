"""街拍照片铺面的浮雕：单目深度图 → 分层的高度图（8 位灰度 PNG）。

用法：python -I street_photo_relief.py <depth.npy> <out.png> <格宽> <照片宽度米> <照片高度米>
- depth.npy：Depth Anything V2 的相对深度（1 = 近），由 street_photo_depth.py 生成；
- 输出每格一个值：0 = 凹进 1.5 m，255 = 凸出 0.6 m（墙面 = 0 m）。
做法：稳健拟合墙平面并减掉 → 按分位数定标到米 → 一维聚类成几层（层内是平的，层间在客户端用竖直台阶连接，
不再把贴图沿斜面拉开）→ 多数滤波去碎块 → 把像路人的小块凸起压回墙面。结果是确定的（没有随机数）。
"""
import sys
from collections import deque
import numpy as np
from PIL import Image

LEVELS = 6
LO_M, HI_M = -1.5, 0.6


def detrend(d: np.ndarray) -> np.ndarray:
    h, w = d.shape
    yy, xx = np.mgrid[0:h, 0:w]
    a = np.c_[xx.ravel() / w, yy.ravel() / h, np.ones(h * w)]
    v = d.ravel()
    keep = np.ones(v.size, bool)
    for _ in range(4):
        c, *_ = np.linalg.lstsq(a[keep], v[keep], rcond=None)
        r = np.abs(v - a @ c)
        keep = r < np.percentile(r, 60)
    return (v - a @ c).reshape(h, w)


def kmeans1d(x: np.ndarray, k: int) -> np.ndarray:
    c = np.percentile(x, np.linspace(2, 98, k))
    for _ in range(30):
        lab = np.abs(x[:, None] - c[None, :]).argmin(1)
        n = np.array([x[lab == i].mean() if np.any(lab == i) else c[i] for i in range(k)])
        if np.allclose(n, c, atol=1e-4):
            break
        c = n
    return c


def majority(lab: np.ndarray, k: int, rounds: int) -> np.ndarray:
    for _ in range(rounds):
        p = np.pad(lab, 1, mode='edge')
        votes = np.zeros((k,) + lab.shape, np.int16)
        for dy in range(3):
            for dx in range(3):
                s = p[dy:dy + lab.shape[0], dx:dx + lab.shape[1]]
                for i in range(k):
                    votes[i] += s == i
        lab = votes.argmax(0)
    return lab


def components(q: np.ndarray):
    """同一层的四连通块：[(层值, 格子列表)]。"""
    h, w = q.shape
    seen = np.zeros(q.shape, bool)
    out = []
    for y0 in range(h):
        for x0 in range(w):
            if seen[y0, x0]:
                continue
            v = q[y0, x0]
            dq = deque([(y0, x0)]); seen[y0, x0] = True; cells = []
            while dq:
                y, x = dq.popleft(); cells.append((y, x))
                for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                    if 0 <= ny < h and 0 <= nx < w and not seen[ny, nx] and q[ny, nx] == v:
                        seen[ny, nx] = True; dq.append((ny, nx))
            out.append((v, cells))
    return out


def merge_small(q: np.ndarray, cell_m: float) -> np.ndarray:
    """碎块（< 0.6 m²）和像路人、车顶的小块并进周围最多的那一层。"""
    h, w = q.shape
    q = q.copy()
    for _ in range(3):
        for v, cells in sorted(components(q), key=lambda c: len(c[1])):
            ys = [c[0] for c in cells]; xs = [c[1] for c in cells]
            area = len(cells) * cell_m * cell_m
            bh = (max(ys) - min(ys) + 1) * cell_m; bw = (max(xs) - min(xs) + 1) * cell_m
            bottom = (h - 1 - max(ys)) * cell_m
            person = bh < 2.3 and bw < 1.6 and bottom < 1.0 and area < 3.0
            low = bottom < cell_m and bh < 1.1 and v > q[max(0, min(ys) - 1), xs[0]]
            if not (area < 0.6 or person or low):
                continue
            votes = {}
            for y, x in cells:
                for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                    if 0 <= ny < h and 0 <= nx < w and q[ny, nx] != v:
                        votes[q[ny, nx]] = votes.get(q[ny, nx], 0) + 1
            if votes:
                t = max(votes.items(), key=lambda kv: (kv[1], -abs(kv[0])))[0]
                for y, x in cells:
                    q[y, x] = t
    return q


def rectify(q: np.ndarray) -> np.ndarray:
    """铺面的构件多是矩形：一块占了外接矩形 65 % 以上，就把它补成整个矩形（大块先画，小块盖在上面）。"""
    out = q.copy()
    for v, cells in sorted(components(q), key=lambda c: -len(c[1])):
        ys = [c[0] for c in cells]; xs = [c[1] for c in cells]
        y0, y1, x0, x1 = min(ys), max(ys), min(xs), max(xs)
        if len(cells) >= 0.65 * (y1 - y0 + 1) * (x1 - x0 + 1):
            out[y0:y1 + 1, x0:x1 + 1] = v
        else:
            for y, x in cells:
                out[y, x] = v
    return out


def main() -> None:
    npy, out, gw, width_m, height_m = sys.argv[1], sys.argv[2], int(sys.argv[3]), float(sys.argv[4]), float(sys.argv[5])
    r = detrend(np.load(npy).astype(np.float64))
    m = np.clip(r * (1.2 / max(1e-6, -np.percentile(r, 1))), LO_M, HI_M)
    gh = max(2, round(gw * height_m / width_m))
    g = np.asarray(Image.fromarray(m.astype(np.float32)).resize((gw, gh), Image.BOX), np.float64)
    c = kmeans1d(g.ravel(), LEVELS)
    c[np.abs(c) < 0.12] = 0.0  # 离墙面很近的层并进墙面
    c[np.abs(c).argmin()] = 0.0
    lab = np.abs(g[:, :, None] - c[None, None, :]).argmin(2)
    lab = majority(lab, LEVELS, 2)
    q = rectify(merge_small(c[lab], width_m / gw))
    q = merge_small(q, width_m / gw)
    Image.fromarray(np.round((q - LO_M) / (HI_M - LO_M) * 255).astype(np.uint8)).save(out, optimize=True)
    print(out, (gw, gh), 'levels (m):', np.round(np.sort(c), 2).tolist())


main()
