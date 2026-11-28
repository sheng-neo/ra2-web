"""离线烘焙 R6 招牌字形图集（SDF，规格 §3.3）。不联网。

输入：
    --glyphs FILE    `pnpm citymap --sign-glyphs=FILE` 写的字符清单（上了墙的店名、通用行业字、ASCII、常用标点；
                     只有字符与出处记录号，没有店名）
    --font-src DIR   解开的字体包目录（`apt-get download fonts-noto-cjk` 后 `dpkg-deb -x` 到一个新目录；不安装、不进仓库）
    --deb FILE       （可选）下载的 .deb，记它的 sha256
输出：
    client/public/city/signs/glyphs-<sha8>.webp      1024 × 512 RGBA8 无损 WebP：4 个通道各是一页 8 位 SDF（128 = 轮廓，内部为正）
    client/public/city/signs/glyphs-low-<sha8>.webp  半分辨率（LOW 档）
    data-raw/signs/glyph-manifest.json.gz            每个字形的码位、通道、矩形、bearing、advance，字体与工具版本，输出文件的 sha256
    data-raw/signs/sources.json                      快照清单（管线按它校验 manifest）+ 字体的出处与许可原文
字体：Noto Sans CJK HK Bold（SIL Open Font License 1.1）。仓库里没有字体文件，产物里只有渲染出来的字形图；
许可声明（包里的 copyright 文件、字体 name 表）逐字记在 sources.json。

做法：每个字形用 FreeType 按 4×（em 192 px）渲染成二值掩膜，scipy 的精确欧氏距离变换求内外距离，4×4 取平均降到 em 48 px、
四周留 6 px 的距离边，量化成 8 位；按高度排序后逐通道排架装进 1024 × 512 的四个通道（单元对齐到偶数像素，LOW 页 2×2 平均）。
装不下时改用 em 40 px 重试，仍装不下报错。字体里没有的字符直接报错，列出字符与用到它的记录号（规格 §3.2）。

用法（Python 3.11+、numpy、Pillow、scipy、fontTools；`python -I`）：
    python -I central/citymap/fetch/sign_atlas_bake.py --glyphs /tmp/sign-glyphs.json --font-src /tmp/font-x [--deb FILE]
确定性：同一份清单、同一个字体文件、同样版本的 Pillow / FreeType / libwebp / numpy / scipy 下逐字节相同（版本记在 manifest）。
"""

import argparse
import gzip
import hashlib
import json
import pathlib
import re
import sys

import numpy as np
import PIL
import scipy
from fontTools.ttLib import TTCollection
from PIL import Image, ImageDraw, ImageFont, features
from scipy import ndimage

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_DIR = ROOT.parent / "client" / "public" / "city" / "signs"
RAW_DIR = ROOT / "data-raw" / "signs"
MANIFEST = "glyph-manifest.json.gz"
PAGE_W, PAGE_H = 1024, 512
SUPER = 4
FONT_FILE = "usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
FONT_FAMILY, FONT_STYLE = "Noto Sans CJK HK", "Bold"
FONT_ID = "NotoSansCJKhk-Bold"
COPYRIGHT_FILE = "usr/share/doc/fonts-noto-cjk/copyright"
PACKAGE = "fonts-noto-cjk"
FETCHED = "2026-11-28"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def face_index(path: pathlib.Path) -> int:
    for i in range(64):
        try:
            f = ImageFont.truetype(str(path), 48, index=i)
        except OSError:
            break
        if f.getname() == (FONT_FAMILY, FONT_STYLE):
            return i
    raise SystemExit(f"{path} 里找不到 {FONT_FAMILY} {FONT_STYLE}")


def render(font, ch: str, em: int, spread: int):
    """一个字形的 SDF 单元（uint8，偶数宽高）与 (左缘 px, 上缘在基线之上 px)，按墨迹的外包框取；没有墨迹的字符返回 None。"""
    # 画在一张宽裕的画布上（原点在 (ox, oy)），再按墨迹外包框取单元：不依赖 Pillow getbbox 把前进宽也算进去的口径
    pad = (spread + 2) * SUPER
    ox = oy = 2 * em * SUPER
    size = 4 * em * SUPER
    img = Image.new("L", (size, size), 0)
    ImageDraw.Draw(img).text((ox, oy), ch, font=font, fill=255, anchor="ls")
    full = np.asarray(img) >= 128
    ys, xs = np.nonzero(full)
    if len(xs) == 0:
        return None
    l4, r4, t4, b4 = int(xs.min()) - ox, int(xs.max()) + 1 - ox, int(ys.min()) - oy, int(ys.max()) + 1 - oy
    left = l4 // SUPER - spread
    right = -(-r4 // SUPER) + spread
    top = -(t4 // SUPER) + spread          # 基线之上（y 向上为正）
    bottom = -(-b4 // SUPER) + spread      # 基线之下（y 向下为正）
    w, h = right - left, top + bottom
    w += w & 1
    h += h & 1
    x0, y0 = ox + left * SUPER, oy - top * SUPER
    if x0 < 0 or y0 < 0 or x0 + w * SUPER > size or y0 + h * SUPER > size or pad > 2 * em * SUPER:
        raise SystemExit(f"字形 U+{ord(ch):04X} 超出画布")
    mask = full[y0:y0 + h * SUPER, x0:x0 + w * SUPER]
    inside = ndimage.distance_transform_edt(mask)
    outside = ndimage.distance_transform_edt(~mask)
    signed = np.where(mask, inside - 0.5, -(outside - 0.5)) / SUPER
    cell = signed.reshape(h, SUPER, w, SUPER).mean(axis=(1, 3))
    q = np.clip(np.rint(128 + cell / spread * 127), 0, 255).astype(np.uint8)
    return q, left, top


class Shelves:
    """逐通道的排架装箱（单元之间留 2 px，坐标都是偶数）。"""

    def __init__(self):
        self.ch, self.x, self.y, self.row = 0, 0, 0, 0

    def place(self, w: int, h: int):
        while self.ch < 4:
            if self.x + w > PAGE_W:
                self.x, self.y, self.row = 0, self.y + self.row + 2, 0
            if self.y + h <= PAGE_H:
                pos = (self.ch, self.x, self.y)
                self.x += w + 2
                self.row = max(self.row, h)
                return pos
            self.ch, self.x, self.y, self.row = self.ch + 1, 0, 0, 0
        return None


def bake(font_path: pathlib.Path, index: int, chars: str, em: int, spread: int):
    font = ImageFont.truetype(str(font_path), em * SUPER, index=index)
    cells = []
    for ch in chars:
        adv = font.getlength(ch) / SUPER
        r = render(font, ch, em, spread)
        cells.append((ch, r, adv))
    order = sorted(range(len(cells)), key=lambda i: (-(cells[i][1][0].shape[0] if cells[i][1] else 0), ord(cells[i][0])))
    page = np.zeros((PAGE_H, PAGE_W, 4), np.uint8)
    shelves = Shelves()
    rect = {}
    for i in order:
        ch, r, _ = cells[i]
        if r is None:
            continue
        q, _, _ = r
        pos = shelves.place(q.shape[1], q.shape[0])
        if pos is None:
            return None
        c, x, y = pos
        page[y:y + q.shape[0], x:x + q.shape[1], c] = q
        rect[ch] = (c, x, y, q.shape[1], q.shape[0])
    unit = 1000 / em
    glyphs = []
    for ch, r, adv in cells:
        if r is None:
            glyphs.append([ord(ch), 0, 0, 0, 0, 0, 0, 0, 0, round(adv * unit)])
        else:
            c, x, y, w, h = rect[ch]
            glyphs.append([ord(ch), 0, c, x, y, w, h, round(r[1] * unit), round(r[2] * unit), round(adv * unit)])
    return page, glyphs


def webp(arr: np.ndarray) -> bytes:
    import io
    buf = io.BytesIO()
    Image.fromarray(arr, "RGBA").save(buf, "WEBP", lossless=True, exact=True, quality=100, method=6)
    return buf.getvalue()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--glyphs", required=True)
    ap.add_argument("--font-src", required=True)
    ap.add_argument("--deb")
    ap.add_argument("--out-dir", default=str(OUT_DIR))
    ap.add_argument("--raw-dir", default=str(RAW_DIR))
    a = ap.parse_args()
    req = json.loads(pathlib.Path(a.glyphs).read_text(encoding="utf8"))
    if req.get("format") != "central-sign-glyph-request" or req.get("version") != 1:
        raise SystemExit("--glyphs: 格式不符")
    chars = "".join(sorted(set(req["chars"])))
    src = pathlib.Path(a.font_src)
    font_path = src / FONT_FILE
    font_bytes = font_path.read_bytes()
    index = face_index(font_path)
    tt = TTCollection(str(font_path), lazy=True).fonts[index]
    cmap = tt["cmap"].getBestCmap()
    missing = [c for c in chars if ord(c) not in cmap]
    if missing:
        users = req.get("users", {})
        lines = [f"  U+{ord(c):04X} {c}  用到它的记录：{', '.join(users.get(f'U+{ord(c):04X}', [])) or '—'}" for c in missing]
        raise SystemExit(f"{FONT_FAMILY} {FONT_STYLE} 没有这些字符（换同一字族的后备字面，或在管线里去掉这些店名）：\n" + "\n".join(lines))
    names = {n.nameID: str(n) for n in tt["name"].names if n.platformID == 3 and n.langID == 0x409}
    os2, hhea = tt["OS/2"], tt["hhea"]
    upm = tt["head"].unitsPerEm
    metrics = {"ascent": round(hhea.ascent * 1000 / upm), "descent": round(hhea.descent * 1000 / upm),
               "cap": round(os2.sCapHeight * 1000 / upm), "cjkTop": round(os2.sTypoAscender * 1000 / upm),
               "cjkBottom": round(os2.sTypoDescender * 1000 / upm)}
    for em, spread in ((48, 6), (40, 6)):
        out = bake(font_path, index, chars, em, spread)
        if out is not None:
            break
        print(f"em {em}: 一页装不下 {len(chars)} 个字形，改小重试", flush=True)
    else:
        raise SystemExit(f"{len(chars)} 个字形在 em 40 下也装不进 {PAGE_W}×{PAGE_H}×4：先减字符")
    page, glyphs = out
    low = np.rint(page.reshape(PAGE_H // 2, 2, PAGE_W // 2, 2, 4).astype(np.float64).mean(axis=(1, 3))).astype(np.uint8)
    hi_bytes, lo_bytes = webp(page), webp(low)
    # 无损往返核对（exact=True：alpha 为 0 的像素的 RGB 也要保住——alpha 通道本身就是一页字形）
    import io
    if not np.array_equal(np.asarray(Image.open(io.BytesIO(hi_bytes)).convert("RGBA")), page):
        raise SystemExit("WebP 往返不无损")
    hi_name = f"glyphs-{sha256(hi_bytes)[:8]}.webp"
    lo_name = f"glyphs-low-{sha256(lo_bytes)[:8]}.webp"
    out_dir = pathlib.Path(a.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob("glyphs-*.webp"):
        old.unlink()
    (out_dir / hi_name).write_bytes(hi_bytes)
    (out_dir / lo_name).write_bytes(lo_bytes)
    cr = (src / COPYRIGHT_FILE).read_text(encoding="utf8")
    lic = re.search(r"^Files: \*\n(Copyright: .*\n(?: .*\n)*)License: (\S+)", cr, re.M)
    if not lic or lic.group(2) != "SIL-1.1" or "SIL OPEN FONT LICENSE Version 1.1" not in cr:
        raise SystemExit("字体包的 copyright 文件不是 SIL OFL 1.1：不要用这个包")
    if "SIL Open Font License, Version 1.1" not in names.get(13, ""):
        raise SystemExit("字体 name 表的许可说明不是 SIL OFL 1.1")
    rfn = re.search(r"^.*with Reserved Font Name.*$", cr, re.M)
    font_info = {
        "id": FONT_ID, "family": FONT_FAMILY, "style": FONT_STYLE, "version": names.get(5), "package": PACKAGE,
        "packageVersion": re.search(r"\(([^)]+)\)", gzip.open(src / "usr/share/doc/fonts-noto-cjk/changelog.Debian.gz", "rt").readline()).group(1),
        "packageSource": "Ubuntu 24.04 (noble) archive, apt-get download (not installed)",
        "debSha256": sha256(pathlib.Path(a.deb).read_bytes()) if a.deb else None,
        "file": FONT_FILE, "fileSha256": sha256(font_bytes), "fileBytes": len(font_bytes), "faceIndex": index,
        "license": "OFL-1.1",
        "licenseEvidence": {
            "packageCopyrightFile": COPYRIGHT_FILE,
            "packageCopyrightStatement": lic.group(0).strip(),
            "fontCopyright": names.get(0), "fontTrademark": names.get(7), "fontLicenseDescription": names.get(13),
            "fontLicenseUrl": names.get(14),
            "reservedFontName": rfn.group(0).strip() if rfn else
            "none declared: the package's copyright statement carries no 'with Reserved Font Name' clause; the OFL text only defines the term",
        },
        "note": "The font file is not committed and not shipped; only glyph shapes rendered from it are (the OFL places no conditions on documents or images made with the font).",
    }
    manifest = {
        "format": "central-sign-glyphs", "version": 1,
        "atlas": {"file": hi_name, "low": lo_name, "w": PAGE_W, "h": PAGE_H, "em": em, "spread": spread, "font": FONT_ID,
                  "metrics": metrics, "sha256": {"file": sha256(hi_bytes), "low": sha256(lo_bytes)},
                  "bytes": {"file": len(hi_bytes), "low": len(lo_bytes)}},
        "request": {"chars": len(chars), "sha256": sha256(chars.encode("utf8"))},
        "tools": {"python": sys.version.split()[0], "pillow": PIL.__version__, "freetype": features.version("freetype2"),
                  "libwebp": features.version("webp"), "numpy": np.__version__, "scipy": scipy.__version__},
        "font": {k: font_info[k] for k in ("id", "family", "style", "version", "fileSha256", "faceIndex", "license")},
        "glyphs": glyphs,
    }
    raw = pathlib.Path(a.raw_dir)
    raw.mkdir(parents=True, exist_ok=True)
    data = gzip.compress(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf8"), 9, mtime=0)
    (raw / MANIFEST).write_bytes(data)
    sources = {
        "dataset": "R6 sign glyph atlas (SDF) rendered from Noto Sans CJK HK Bold",
        "release": font_info["packageVersion"],
        "attribution": ["Sign lettering: rendered from Noto Sans CJK (SIL Open Font License 1.1)"],
        "notes": ("glyph-manifest.json.gz is written by fetch/sign_atlas_bake.py; the atlas pages it lists are in "
                  "client/public/city/signs/ and are verified by sha256. No font file is committed or shipped."),
        "font": font_info,
        "files": [{"file": MANIFEST, "layer": "signs/glyphs", "licenses": ["OFL-1.1 (font); rendered glyph images"],
                   "sha256": sha256(data), "bytes": len(data), "rows": len(glyphs), "fetched": FETCHED}],
    }
    (raw / "sources.json").write_text(json.dumps(sources, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    used = [sum(1 for g in glyphs if g[5] and g[2] == c) for c in range(4)]
    print(f"glyphs {len(glyphs)} (per channel {used}), em {em}, spread {spread}; {hi_name} {len(hi_bytes)} B, {lo_name} {len(lo_bytes)} B; "
          f"manifest {len(data)} B", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
