"""把一张街拍照片做成铺面条目：裁正 →（白天照片）转夜景 → 深度 → 分层浮雕 → 写进 photos.json。

用法（在装了 onnxruntime / numpy / Pillow 的 venv 里，python -I）：
  street_photo_add.py --photo P --quad x0,y0,x1,y1,x2,y2,x3,y3 --a ax,ay --b bx,by --height H
      --name NAME --credit "..." --model model.onnx --out-dir client/public/city/street [--day] [--work DIR]
- quad：照片像素坐标，左上、右上、右下、左下；a → b：从街上看的左 → 右（模拟坐标，米）。
- --day：白天照片，先做夜景化（未发光的面压暗偏冷，灯箱、店内灯、彩色招牌保留并加光晕）。
"""
import argparse, json, os, subprocess, sys
import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))


def day_to_night(im: Image.Image) -> Image.Image:
    a = np.asarray(im.convert('RGB'), np.float32) / 255
    lin = a ** 2.2
    y = (lin * [0.2126, 0.7152, 0.0722]).sum(2)
    sat = a.max(2) - a.min(2)
    m = np.clip((y - 0.45) / 0.25, 0, 1)
    m = np.maximum(m, np.clip((sat - 0.45) / 0.2, 0, 1) * np.clip((y - 0.15) / 0.15, 0, 1))
    m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3)), np.float32) / 255
    out = lin * 0.10 * np.array([0.75, 0.85, 1.15]) * (1 - m[..., None]) + lin * 1.15 * m[..., None]
    glow = np.asarray(Image.fromarray((np.clip(out * m[..., None], 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(18)), np.float32) / 255
    out = np.clip(out + glow * 0.5, 0, 1) ** (1 / 2.2)
    return Image.fromarray((out * 255).astype(np.uint8))


def main() -> None:
    ap = argparse.ArgumentParser()
    for k in ('photo', 'quad', 'a', 'b', 'name', 'credit', 'model', 'out-dir'):
        ap.add_argument('--' + k, required=True)
    ap.add_argument('--height', type=float, required=True)
    ap.add_argument('--day', action='store_true')
    ap.add_argument('--work', default='.')
    g = ap.parse_args()
    q = [float(v) for v in g.quad.split(',')]
    ax, ay = [float(v) for v in g.a.split(',')]
    bx, by = [float(v) for v in g.b.split(',')]
    width_m = float(np.hypot(bx - ax, by - ay))
    w = int(min(2048, max(256, round(width_m * 170))))
    h = int(max(64, round(w * g.height / width_m)))
    im = Image.open(g.photo).convert('RGB')
    # PIL 的 QUAD 顺序：左上、左下、右下、右上
    rect = im.transform((w, h), Image.QUAD, (q[0], q[1], q[6], q[7], q[4], q[5], q[2], q[3]), Image.BICUBIC)
    if g.day:
        rect = day_to_night(rect)
    out_dir = getattr(g, 'out_dir')
    name = 'sp-' + g.name
    rect.save(os.path.join(out_dir, name + '.webp'), quality=86, method=6)
    png = os.path.join(g.work, name + '.png'); rect.save(png)
    dep = os.path.join(g.work, 'd-' + g.name)
    subprocess.run([sys.executable, '-I', os.path.join(HERE, 'street_photo_depth.py'), g.model, png, dep], check=True)
    gw = int(min(200, max(40, round(width_m * 13))))
    subprocess.run([sys.executable, '-I', os.path.join(HERE, 'street_photo_relief.py'), dep + '.npy', os.path.join(out_dir, name + '.d.png'), str(gw), str(width_m), str(g.height)], check=True)
    pj = os.path.join(out_dir, 'photos.json')
    d = json.load(open(pj, encoding='utf-8'))
    d['photos'] = [p for p in d['photos'] if p['file'] != name + '.webp']
    d['photos'].append({'file': name + '.webp', 'a': [round(ax, 2), round(ay, 2)], 'b': [round(bx, 2), round(by, 2)], 'h': round(g.height, 2), 'credit': g.credit, 'depth': name + '.d.png'})
    d['photos'].sort(key=lambda p: p['file'])
    json.dump(d, open(pj, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print('added', name, (w, h), 'width_m', round(width_m, 2))


main()
