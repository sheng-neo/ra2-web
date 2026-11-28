/**
 * R6 招牌文字：字形清单 → 排字（笔位）、字符清单、图集校验、副文件的出处与红线核对（D7-3）。名称全是虚构的。
 */
import { gzipSync } from 'node:zlib';
import { SIGN_WORDS, type ShopSignsFile } from '@central/data';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../geo/hash';
import { serializeShopSigns, shopSignsFileName } from './pack';
import { recordKey, snapshotIndex, type ShopRecord, type SnapshotIndex } from './shop-records';
import { rec } from './shop-fixture';
import type { ShopName } from './shops';
import {
  BASE_CHARS, GLYPH_MANIFEST_FILE, buildShopSigns, glyphRequest, layoutLine, neededChars, readGlyphManifest, verifyGlyphFiles, type GlyphManifest,
} from './sign-text';

/** 假的字形清单：每个字符一个 10 × 10 的格，汉字前进 1000、空格 250、其余 600。 */
function manifestFor(chars: string): GlyphManifest {
  const glyphs = [...chars].map((c, i) => {
    const cp = c.codePointAt(0)!;
    return c === ' ' ? [cp, 0, 0, 0, 0, 0, 0, 0, 0, 250] : [cp, 0, i % 4, (i % 50) * 12, Math.floor(i / 50) * 12, 10, 10, -100, 900, cp > 0x2e80 ? 1000 : 600];
  });
  return {
    format: 'central-sign-glyphs', version: 1,
    atlas: {
      file: 'glyphs-00000000.webp', low: 'glyphs-low-00000000.webp', w: 1024, h: 512, em: 48, spread: 6, font: 'TestFont',
      metrics: { ascent: 1160, descent: -288, cap: 733, cjkTop: 880, cjkBottom: -120 }, sha256: { file: sha256Hex('hi'), low: sha256Hex('lo') }, bytes: { file: 2, low: 2 },
    },
    glyphs,
  };
}

const cafe = rec('fehd_rl', 0, 0, '甲乙茶餐廳', 'ALPHA BETA CAFE LIMITED', 'G/F, 10 DES VOEUX ROAD CENTRAL');
const bank = rec('hkma_branch', 0, 0, '滙豐銀行有限公司', 'HSBC Bank Limited', '10 Des Voeux Road Central', 'bank');
const place = rec('overture', 0, 0, '丙丁', 'Gamma Delta', 'G/F, 10 Des Voeux Rd Central', 'fashion');
const four = rec('overture', 0, 0, null, 'Epsilon Mart', 'G/F, 10 Des Voeux Rd Central', 'convenience', { nameOk: false, datasets: ['Foursquare'] });
const RECORDS: ShopRecord[] = [cafe, bank, place, four];
const INDEX: SnapshotIndex = snapshotIndex(RECORDS);
const NAMES: ShopName[] = [
  { zh: '甲乙茶餐廳', en: 'ALPHA BETA CAFE', zhFrom: { src: 'fehd_rl', id: cafe.id }, enFrom: { src: 'fehd_rl', id: cafe.id } },
  { zh: '滙豐銀行', en: 'HSBC Bank', zhFrom: { src: 'hkma_branch', id: bank.id }, enFrom: { src: 'hkma_branch', id: bank.id } },
  { en: 'Gamma Delta', enFrom: { src: 'overture', id: place.id } },
];
const SOURCES = ['fehd_rl', 'hkma_branch', 'overture'];
const doc = (): ShopSignsFile => buildShopSigns(NAMES, manifestFor(neededChars(NAMES)));

describe('字符清单与排字', () => {
  it('需要的字符 = 基本字符 + 全部通用字 + 上墙的店名；清单里只有字符与出处记录号，没有店名', () => {
    const chars = neededChars(NAMES);
    for (const c of `${BASE_CHARS}${SIGN_WORDS.join('')}甲乙茶餐廳滙豐銀行`) expect(chars.includes(c), c).toBe(true);
    expect([...chars]).toEqual([...new Set(chars)].sort((a, b) => a.codePointAt(0)! - b.codePointAt(0)!));
    const req = glyphRequest(NAMES);
    expect(req.format).toBe('central-sign-glyph-request');
    expect(req.users['U+7532']).toEqual([`fehd_rl:${cafe.id}`]);
    const text = JSON.stringify(req);
    for (const n of NAMES) for (const v of [n.zh, n.en]) if (v) expect(text.includes(v), v).toBe(false);
  });

  it('一行字 → 字形下标与笔位；空格只前进；英文行记可换行的位置', () => {
    const m = manifestFor('AB 甲乙');
    const of = new Map(m.glyphs.map((g, i) => [g[0]!, i]));
    expect(layoutLine('甲乙', 'zh', of, m.glyphs, 'x')).toEqual({ face: 0, role: 'zh', glyphs: [[3, 0], [4, 1000]], width: 2000 });
    expect(layoutLine('AB BA', 'en', of, m.glyphs, 'x')).toEqual({ face: 0, role: 'en', glyphs: [[0, 0], [1, 600], [1, 1450], [0, 2050]], width: 2650, breaks: [2] });
  });

  it('图集里没有的字形是构建错误，报错里写明字符与出处', () => {
    const m = manifestFor('甲');
    const of = new Map(m.glyphs.map((g, i) => [g[0]!, i]));
    expect(() => layoutLine('甲乙', 'zh', of, m.glyphs, 'fehd_rl:123')).toThrow(/缺少「乙」.*U\+4E59.*fehd_rl:123.*sign_atlas_bake/s);
    expect(() => buildShopSigns(NAMES, manifestFor(BASE_CHARS))).toThrow(/招牌字形图集缺少/);
  });

  it('副文件：texts 与 names 一一对应，generic 与白名单下标相同', () => {
    const d = doc();
    expect(d.texts.map((t) => [t.zh, t.en])).toEqual(NAMES.map((n) => [n.zh, n.en]));
    expect(d.texts[0]!.lines.map((l) => l.role)).toEqual(['zh', 'en']);
    expect(d.texts[2]!.lines.map((l) => l.role)).toEqual(['en']);
    expect(d.generic.map((g) => g.word)).toEqual([...SIGN_WORDS]);
    for (const t of [...d.texts, ...d.generic]) for (const l of t.lines) for (const [gi] of l.glyphs) expect(d.glyphs[gi]![5]).toBeGreaterThan(0);
  });
});

describe('字形清单与图集的校验', () => {
  it('清单格式不符、缺文件、sha256 或字节数不符都报错（提示重跑烘焙）', () => {
    const m = manifestFor('甲');
    const files = new Map([[GLYPH_MANIFEST_FILE, new Uint8Array(gzipSync(JSON.stringify(m)))]]);
    expect(readGlyphManifest(files).atlas.file).toBe('glyphs-00000000.webp');
    expect(() => readGlyphManifest(new Map())).toThrow(/sign_atlas_bake/);
    expect(() => readGlyphManifest(new Map([[GLYPH_MANIFEST_FILE, new Uint8Array(gzipSync(JSON.stringify({ ...m, version: 2 })))]]))).toThrow(/格式不符/);
    const good = (name: string): Uint8Array => new TextEncoder().encode(name.includes('low') ? 'lo' : 'hi');
    expect(() => verifyGlyphFiles(m, good)).not.toThrow();
    expect(() => verifyGlyphFiles(m, () => null)).toThrow(/缺少字形图集/);
    expect(() => verifyGlyphFiles(m, () => new TextEncoder().encode('xx'))).toThrow(/与清单不符/);
    expect(() => verifyGlyphFiles({ ...m, atlas: { ...m.atlas, file: '../x.webp' } }, good)).toThrow(/不合规/);
  });
});

describe('D7-3：副文件的出处与红线核对', () => {
  it('通过：确定性文本、文件名带内容哈希、d7Exempt = 含企业词的字串数', () => {
    const a = serializeShopSigns(doc(), INDEX, SOURCES);
    const b = serializeShopSigns(doc(), INDEX, SOURCES);
    expect(a.text).toBe(b.text);
    expect(a.d7Exempt).toBe(2);
    expect(shopSignsFileName(a.text)).toMatch(/^shop-signs-[0-9a-f]{8}\.json$/);
    const parsed = JSON.parse(a.text) as ShopSignsFile;
    expect(Object.keys(parsed)).toEqual(['format', 'version', 'atlas', 'glyphs', 'texts', 'generic']);
    expect(parsed.texts[1]).toMatchObject({ zh: '滙豐銀行', en: 'HSBC Bank' });
  });

  const tamper = (f: (d: ShopSignsFile) => void, index: SnapshotIndex = INDEX, sources: readonly string[] = SOURCES) => () => {
    const d = doc();
    f(d);
    return serializeShopSigns(d, index, sources);
  };

  it('字串与出处记录的名称对不上（改过一个字、换了记录、没去后缀）→ 报错', () => {
    expect(tamper((d) => (d.texts[0]!.zh = '甲乙茶餐厅'))).toThrow(/对不上/);
    expect(tamper((d) => (d.texts[0]!.en = 'ALPHA BETA CAFE LIMITED'))).toThrow(/对不上/);
    expect(tamper((d) => (d.texts[0]!.enFrom = { src: 'hkma_branch', id: bank.id }))).toThrow(/对不上/);
    expect(tamper((d) => (d.texts[2]!.en = 'Gamma'))).toThrow(/对不上/);
  });

  it('没有出处、出处不在快照里、来源不在 sources 里、Foursquare 的行 → 报错', () => {
    expect(tamper((d) => delete d.texts[0]!.zhFrom)).toThrow(/没有出处/);
    expect(tamper((d) => (d.texts[0]!.zhFrom = { src: 'fehd_rl', id: 'nope' }))).toThrow(/不在快照里/);
    expect(tamper(() => undefined, INDEX, ['fehd_rl', 'hkma_branch'])).toThrow(/不在 meta\.shops\.sources/);
    expect(tamper((d) => {
      d.texts[2] = { en: 'Epsilon Mart', enFrom: { src: 'overture', id: four.id }, lines: [] };
    })).toThrow(/不可取名/);
    expect(INDEX.get(recordKey('overture', four.id))!.nameOk).toBe(false);
    expect(tamper((d) => {
      d.texts[2] = { lines: [] };
    })).toThrow(/没有名称/);
  });

  it('招牌字段里的楼名、地标真名、游戏系列名，以及名称字段之外的任何红线词 → 报错', () => {
    const withName = (zh: string) => {
      const r = rec('fehd_rl', 0, 0, zh, null, 'G/F, 10 DES VOEUX ROAD CENTRAL');
      const index = snapshotIndex([...RECORDS, r]);
      return tamper((d) => {
        d.texts[0] = { zh, zhFrom: { src: 'fehd_rl', id: r.id }, lines: [] };
      }, index);
    };
    expect(withName('渣打銀行大廈')).toThrow(/红线/);
    expect(withName('滙豐總行大廈')).toThrow(/红线/);
    expect(withName('置地廣場茶座')).toThrow(/红线/);
    expect(withName('甲乙銀行')).not.toThrow();
    // 企业词只在 texts[i].zh / en 里放行：出现在别的字符串里照拦
    expect(tamper((d) => (d.atlas.font = 'HSBC Sans'))).toThrow(/红线/);
    expect(tamper((d) => (d.texts[0]!.zhFrom = { src: 'fehd_rl', id: '中國銀行' }))).toThrow(/不在快照里|红线/);
    expect(tamper((d) => (d.generic[0]!.word = '滙豐'))).toThrow(/通用字/);
    expect(tamper((d) => d.generic.pop())).toThrow(/长度不符/);
  });
});
