/**
 * 02f-sign-text（R6 招牌文字）：上了墙的真名与通用行业字 → 字形下标 + 笔位（SDF 字形图集，离线烘焙）。
 *
 * 输入：fetch/sign_atlas_bake.py 写的 data-raw/signs/glyph-manifest.json.gz（sources.json 校验 sha256）与它列出的两页图集
 * client/public/city/signs/glyphs-*.webp（这里逐个校验 sha256 与字节数，不碰图像、不需要 Python）。
 * 用到的字符在清单里找不到时直接报错（重新运行 `pnpm citymap --sign-glyphs=FILE` 与 sign_atlas_bake.py）。
 * 名称只在这里变成字形下标；排版（缩放、对齐、换行、直排）在客户端按牌面尺寸做（规格 §2.5），这里只给每行的笔位。
 */
import { gunzipSync } from 'node:zlib';
import {
  SHOP_SIGNS_FORMAT, SHOP_SIGNS_VERSION, SIGN_WORDS, type ShopGenericText, type ShopSignsFile, type ShopText, type ShopTextLine,
} from '@central/data';
import { sha256Hex } from '../geo/hash';
import type { ShopName } from './shops';

export const GLYPH_MANIFEST_FILE = 'glyph-manifest.json.gz';
/** 招牌文件目录（相对 city/）。 */
export const SIGNS_OUT_DIR = 'signs';
/** 字符清单（--sign-glyphs）的格式。 */
export const GLYPH_REQUEST_FORMAT = 'central-sign-glyph-request';
/** 图集里总要有的字符：ASCII 可打印字符（门牌数字、英文名）与常用标点。 */
export const BASE_CHARS = `${Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('')}・‧&'()+,-.`;

export interface GlyphManifest {
  format: string;
  version: number;
  atlas: {
    file: string;
    low: string;
    w: number;
    h: number;
    em: number;
    spread: number;
    font: string;
    metrics: { ascent: number; descent: number; cap: number; cjkTop: number; cjkBottom: number };
    sha256: { file: string; low: string };
    bytes: { file: number; low: number };
  };
  /** [码位, 字体面, 通道, x, y, w, h, bearingX, bearingY, advance]。 */
  glyphs: number[][];
}

export function readGlyphManifest(files: ReadonlyMap<string, Uint8Array>): GlyphManifest {
  const gz = files.get(GLYPH_MANIFEST_FILE);
  if (!gz) throw new Error(`缺少 ${GLYPH_MANIFEST_FILE}（运行 fetch/sign_atlas_bake.py）`);
  const doc = JSON.parse(gunzipSync(gz).toString('utf8')) as GlyphManifest;
  if (doc.format !== 'central-sign-glyphs' || doc.version !== 1) throw new Error(`${GLYPH_MANIFEST_FILE}: 格式不符`);
  return doc;
}

/** 校验两页图集：read(name) 返回文件内容（读不到时 null）。不一致时抛错。 */
export function verifyGlyphFiles(doc: GlyphManifest, read: (name: string) => Uint8Array | null): void {
  for (const [name, sha, bytes] of [
    [doc.atlas.file, doc.atlas.sha256.file, doc.atlas.bytes.file],
    [doc.atlas.low, doc.atlas.sha256.low, doc.atlas.bytes.low],
  ] as const) {
    if (!/^glyphs(-low)?-[0-9a-f]{8}\.webp$/.test(name)) throw new Error(`字形图集文件名不合规：${name}`);
    const data = read(name);
    if (!data) throw new Error(`缺少字形图集 ${SIGNS_OUT_DIR}/${name}（重新运行 fetch/sign_atlas_bake.py）`);
    if (data.byteLength !== bytes || sha256Hex(data) !== sha) throw new Error(`字形图集 ${SIGNS_OUT_DIR}/${name} 与清单不符（sha256 / 字节数）：重新运行 fetch/sign_atlas_bake.py`);
  }
}

/** 需要的字符（排序、去重）：上墙的店名、全部通用字、基本字符。 */
export function neededChars(names: readonly ShopName[]): string {
  const set = new Set<string>(BASE_CHARS);
  for (const w of SIGN_WORDS) for (const c of w) set.add(c);
  for (const n of names) for (const c of `${n.zh ?? ''}${n.en ?? ''}`) set.add(c);
  return [...set].sort((a, b) => a.codePointAt(0)! - b.codePointAt(0)!).join('');
}

/** --sign-glyphs 写的清单：字符，以及每个非 ASCII 字符由哪些记录用到（只有记录号，没有名称）。 */
export function glyphRequest(names: readonly ShopName[]): { format: string; version: number; chars: string; users: Record<string, string[]> } {
  const users = new Map<string, Set<string>>();
  for (const n of names) {
    for (const [text, from] of [[n.zh, n.zhFrom], [n.en, n.enFrom]] as const) {
      if (!text || !from) continue;
      for (const c of text) {
        if (c.codePointAt(0)! < 128) continue;
        const k = `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
        (users.get(k) ?? users.set(k, new Set()).get(k)!).add(`${from.src}:${from.id}`);
      }
    }
  }
  return {
    format: GLYPH_REQUEST_FORMAT,
    version: 1,
    chars: neededChars(names),
    users: Object.fromEntries([...users].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, [...v].sort().slice(0, 4)])),
  };
}

/** 一行字 → 字形下标与笔位（空格只前进笔位）。缺字形时抛错（who = 出处，写进报错）。 */
export function layoutLine(text: string, role: 'zh' | 'en', glyphOf: ReadonlyMap<number, number>, glyphs: readonly number[][], who: string): ShopTextLine {
  const out: [number, number][] = [];
  const breaks: number[] = [];
  let pen = 0;
  let prevSpace = false;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const gi = glyphOf.get(cp);
    if (gi === undefined) {
      throw new Error(`招牌字形图集缺少「${ch}」（U+${cp.toString(16).toUpperCase()}，${who}）：重新运行 pnpm citymap --sign-glyphs=FILE 与 fetch/sign_atlas_bake.py`);
    }
    const g = glyphs[gi]!;
    if (g[5]! > 0) {
      if (role === 'en' && prevSpace && out.length) breaks.push(out.length);
      out.push([gi, pen]);
    }
    prevSpace = ch === ' ';
    pen += g[9]!;
  }
  return { face: 0, role, glyphs: out, width: pen, ...(breaks.length ? { breaks } : {}) };
}

/** 招牌文字副文件的内容（names[i] ↔ texts[i]；generic[k] ↔ SIGN_WORDS[k]）。 */
export function buildShopSigns(names: readonly ShopName[], manifest: GlyphManifest): ShopSignsFile {
  const glyphOf = new Map<number, number>();
  manifest.glyphs.forEach((g, i) => {
    if (g[1] === 0) glyphOf.set(g[0]!, i);
  });
  const texts = names.map((n): ShopText => {
    const lines: ShopTextLine[] = [];
    if (n.zh) lines.push(layoutLine(n.zh, 'zh', glyphOf, manifest.glyphs, `${n.zhFrom?.src}:${n.zhFrom?.id}`));
    if (n.en) lines.push(layoutLine(n.en, 'en', glyphOf, manifest.glyphs, `${n.enFrom?.src}:${n.enFrom?.id}`));
    return {
      ...(n.zh ? { zh: n.zh } : {}),
      ...(n.en ? { en: n.en } : {}),
      ...(n.zh && n.zhFrom ? { zhFrom: { src: n.zhFrom.src, id: n.zhFrom.id } } : {}),
      ...(n.en && n.enFrom ? { enFrom: { src: n.enFrom.src, id: n.enFrom.id } } : {}),
      lines,
    };
  });
  const generic = SIGN_WORDS.map((word): ShopGenericText => ({ word, lines: [layoutLine(word, 'zh', glyphOf, manifest.glyphs, `通用字 ${word}`)] }));
  const a = manifest.atlas;
  return {
    format: SHOP_SIGNS_FORMAT,
    version: SHOP_SIGNS_VERSION,
    atlas: { file: a.file, low: a.low, w: a.w, h: a.h, em: a.em, spread: a.spread, font: a.font, metrics: { ...a.metrics } },
    glyphs: manifest.glyphs.map((g) => [...g]),
    texts,
    generic,
  };
}
