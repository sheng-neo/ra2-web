/**
 * R6 铺面招牌：读原始快照（data-raw/shops，已由 00-snapshot 校验 sha256）→ 统一的记录。
 *
 * - 港府 CSDI 名册（GeoJSON，EPSG:2326）：点位直接减原点，不做投影；
 * - Overture places（GeoParquet，WGS84）：经 01-project 的 proj4。Overture 的点位只用来判「叠点 / 取整」与比对，
 *   铺位落在哪栋楼一律由地址（门牌地名册）决定（规格 D-1）。
 * 每条记录保留各语言的原始名称字段（rawZh / rawEn）：招牌上的字 = signText(field, 原始字段)，出处核对（D7-3）按它逐字比。
 */
import { gunzipSync } from 'node:zlib';
import { parquetReadObjects } from 'hyparquet';
import { ORIGIN } from '../config';
import { toGrid } from './project';
import { CJK, categoryFromName, categoryOf, isPlaceholderName, signText, splitName, type Cat } from './shop-names';

/** 来源代号（shop-signs.json 的 zhFrom / enFrom.src 与 meta.shops.sources 用它）。 */
export const SHOP_SOURCES = {
  fehd_rl: { file: 'csdi/fehd_rcd_1630036390312_58893.geojson.gz', dept: 'FEHD' },
  fehd_fl: { file: 'csdi/fehd_rcd_1630036111498_75446.geojson.gz', dept: 'FEHD' },
  fehd_ll: { file: 'csdi/fehd_rcd_1695972959083_79626.geojson.gz', dept: 'FEHD' },
  hkma_branch: { file: 'csdi/hkma_rcd_1703644450700_16953.geojson.gz', dept: 'HKMA' },
  hkma_atm: { file: 'csdi/hkma_rcd_1703649275628_92556.geojson.gz', dept: 'HKMA' },
  dh_asp: { file: 'csdi/dh_rcd_1670482195182_20237.geojson.gz', dept: 'DH' },
  had_hotel: { file: 'csdi/had_rcd_1639475170528_37262.geojson.gz', dept: 'HAD' },
  overture: { file: 'overture/place.parquet', dept: 'Overture' },
} as const;
export type ShopSrc = keyof typeof SHOP_SOURCES;
export const SHOP_SRC_ORDER: readonly ShopSrc[] = ['fehd_rl', 'fehd_fl', 'fehd_ll', 'hkma_branch', 'hkma_atm', 'dh_asp', 'had_hotel', 'overture'];
export const GOV_SRC: ReadonlySet<ShopSrc> = new Set<ShopSrc>(['fehd_rl', 'fehd_fl', 'fehd_ll', 'hkma_branch', 'hkma_atm', 'dh_asp', 'had_hotel']);

/** Overture 行里可以当名称来源的许可（D-2：Foursquare 的 Apache-2.0 行永不取名）。 */
const NAME_LICENSES: ReadonlySet<string> = new Set(['CDLA-Permissive-2.0', 'CDLA-PERMISSIVE-2.0', 'CC0-1.0', 'CC0']);

export interface ShopRecord {
  src: ShopSrc;
  /** 来源里的记录号（牌照号 / OBJECTID / Overture id）。 */
  id: string;
  /** 模拟坐标（米，x 东 y 北）。 */
  x: number;
  y: number;
  /** 原始名称字段（招牌字的出处；没有时 null）。 */
  rawZh: string | null;
  rawEn: string | null;
  /** 比对用的名称（按文字拆过；不是招牌字）。 */
  zh: string | null;
  en: string | null;
  cat: Cat;
  addr: string | null;
  addrZh: string | null;
  /** 食环署牌照到期日 YYYY-MM-DD。 */
  expiry?: string;
  /** 可否取名：Overture 行按许可（D-2）；名称就是场所 / 楼名、或酒牌上的持牌公司名的记录不可。 */
  nameOk?: boolean;
  /** Overture：置信度、营业状态、数据集、最近更新日、点位取整 / 叠点。 */
  confidence?: number | null;
  status?: string | null;
  datasets?: string[];
  updated?: string | null;
  coarse?: boolean;
  stacked?: boolean;
}

/** 出处索引：`${src}:${id}` → 原始名称字段与可否取名（pack 的 D7-3 核对用；含快照里的全部记录）。 */
export type SnapshotIndex = ReadonlyMap<string, { zh: string | null; en: string | null; nameOk: boolean; datasets?: readonly string[] }>;

export const recordKey = (src: string, id: string): string => `${src}:${id}`;

interface Feature {
  geometry: { coordinates: [number, number] };
  properties: Record<string, string | number | null>;
}

function features(files: ReadonlyMap<string, Uint8Array>, src: ShopSrc): Feature[] {
  const gz = files.get(SHOP_SOURCES[src].file);
  if (!gz) throw new Error(`铺面快照缺少 ${SHOP_SOURCES[src].file}`);
  return (JSON.parse(gunzipSync(gz).toString('utf8')) as { features: Feature[] }).features;
}

const str = (v: string | number | null | undefined): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s : null;
};

const FL_CAT: Record<string, Cat> = {
  'Fresh Provision Shop Licence': 'supermarket',
  'Bakery Licence': 'cafe_bakery',
  'Siu Mei and Lo Mei Shop Licence': 'food_shop',
  'Frozen Confection Factory Licence': 'cafe_bakery',
  'Food Factory Licence': 'food_shop',
};

function make(src: ShopSrc, id: string, e: number, n: number, rawZh: string | null, rawEn: string | null, cat: Cat, addr: string | null, addrZh: string | null): ShopRecord {
  let zh = rawZh && CJK.test(rawZh) ? splitName(rawZh).zh || null : null;
  let en = rawEn ? (src === 'overture' ? splitName(rawEn).en : rawEn.replace(/\s+/g, ' ').trim()) || null : null;
  if (src === 'dh_asp' && en) en = en.replace(/\s+O\/B\s+.*$/i, '');
  if (zh && isPlaceholderName(zh)) zh = null;
  if (en && isPlaceholderName(en)) en = null;
  if (en && CJK.test(en) && !/[A-Za-z]/.test(en)) en = null;
  // 名称就是地址里的场所名（「中環街市 / CENTRAL MARKET」名下的摊档牌照、以楼名登记的记录）：不是店名
  const venue = nameIsVenue(en, addr) || nameIsVenue(zh, addrZh) || nameIsVenue(zh, addr);
  // 酒牌名册里以公司名登记的（… LIMITED）是持牌公司，不是招牌
  const company = src === 'fehd_ll' && !!en && /\b(?:limited|ltd\.?|company)$/i.test(en);
  if (venue) [zh, en] = [null, null];
  return { src, id, x: e - ORIGIN.e, y: n - ORIGIN.n, rawZh, rawEn, zh, en, cat: categoryFromName(zh, en, cat), addr, addrZh, nameOk: !venue && !company };
}

/** 名称在自己的地址里作为独立的一段出现（场所 / 楼名）。 */
export function nameIsVenue(name: string | null, addr: string | null): boolean {
  if (!name || !addr) return false;
  const k = name.toLowerCase().replace(/[^a-z0-9㐀-鿿]+/g, ' ').trim();
  if (k.length < 4 && !CJK.test(k)) return false;
  if (CJK.test(k)) return k.length >= 3 && addr.replace(/\s+/g, '').includes(k.replace(/\s+/g, ''));
  return addr.split(/[,;，；]/).some((seg) => seg.toLowerCase().replace(/[^a-z0-9㐀-鿿]+/g, ' ').trim() === k);
}

/** 读 7 个港府名册。 */
export function readCsdi(files: ReadonlyMap<string, Uint8Array>): ShopRecord[] {
  const out: ShopRecord[] = [];
  for (const f of features(files, 'fehd_rl')) {
    const p = f.properties;
    const [e, n] = f.geometry.coordinates;
    const r = make('fehd_rl', String(p.SEARCH02_EN), e, n, str(p.NSEARCH03_TC), str(p.NSEARCH03_EN), String(p.NAME_EN ?? '').startsWith('General') ? 'restaurant' : 'cafe_bakery', str(p.ADDRESS_EN), str(p.ADDRESS_TC));
    out.push({ ...r, expiry: str(p.NSEARCH05_EN) ?? undefined, updated: str(p.LASTUPDATE) });
  }
  for (const f of features(files, 'fehd_fl')) {
    const p = f.properties;
    const [e, n] = f.geometry.coordinates;
    const r = make('fehd_fl', String(p.SEARCH02_EN), e, n, str(p.NSEARCH03_TC), str(p.NSEARCH03_EN), FL_CAT[String(p.NAME_EN)] ?? 'food_shop', str(p.ADDRESS_EN), str(p.ADDRESS_TC));
    out.push({ ...r, expiry: str(p.NSEARCH05_EN) ?? undefined, updated: str(p.LASTUPDATE) });
  }
  for (const f of features(files, 'fehd_ll')) {
    const p = f.properties;
    const [e, n] = f.geometry.coordinates;
    const en = str(p.NSEARCH01_EN);
    const r = make('fehd_ll', String(p.NSEARCH02_EN), e, n, str(p.NSEARCH01_TC), en, /\bbar\b|pub|lounge|club|wine/i.test(en ?? '') ? 'bar' : 'restaurant', str(p.ADDRESS_EN), str(p.ADDRESS_TC));
    out.push({ ...r, expiry: str(p.NSEARCH03_EN) ?? undefined, updated: str(p.LASTUPDATE) });
  }
  for (const src of ['hkma_branch', 'hkma_atm'] as const) {
    for (const f of features(files, src)) {
      const p = f.properties;
      const [e, n] = f.geometry.coordinates;
      out.push(make(src, String(p.OBJECTID), e, n, str(p.BankName_TC), str(p.BankName_EN), src === 'hkma_atm' ? 'atm' : 'bank', str(p.Address_EN), str(p.Address_TC)));
    }
  }
  for (const f of features(files, 'dh_asp')) {
    const p = f.properties;
    const [e, n] = f.geometry.coordinates;
    out.push(make('dh_asp', String(p.OBJECTID), e, n, str(p.NameTC), str(p.NameEN), 'pharmacy_cosmetics', str(p.AddressEN), null));
  }
  for (const f of features(files, 'had_hotel')) {
    const p = f.properties;
    const [e, n] = f.geometry.coordinates;
    out.push(make('had_hotel', String(p.OBJECTID), e, n, str(p.NAME_TC), str(p.NAME_EN), 'hotel', str(p.ADDRESS_EN), str(p.ADDRESS_TC)));
  }
  return out;
}

interface OvtPlace {
  id: string;
  geometry: { type: string; coordinates: number[] };
  names?: { primary?: string | null } | null;
  basic_category?: string | null;
  taxonomy?: { primary?: string | null; hierarchy?: string[] | null } | null;
  confidence?: number | null;
  addresses?: ({ freeform?: string | null } | null)[] | null;
  sources?: { dataset?: string | null; license?: string | null; update_time?: string | null }[] | null;
  operating_status?: string | null;
}

/** 叠点半径（m）与个数（规格 §1.3-4：0.5 m 内 ≥ 3 个）。 */
export const STACK_RADIUS_M = 0.5;
export const STACK_MIN = 3;

/** 读 Overture places。 */
export async function readPlaces(files: ReadonlyMap<string, Uint8Array>): Promise<ShopRecord[]> {
  const bytes = files.get(SHOP_SOURCES.overture.file);
  if (!bytes) throw new Error(`铺面快照缺少 ${SHOP_SOURCES.overture.file}`);
  const file = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const rows = (await parquetReadObjects({
    file,
    columns: ['id', 'geometry', 'names', 'basic_category', 'taxonomy', 'confidence', 'addresses', 'sources', 'operating_status'],
  })) as unknown as OvtPlace[];
  const out: ShopRecord[] = [];
  for (const r of rows) {
    if (r.geometry.type !== 'Point') continue;
    const [lon, lat] = r.geometry.coordinates as [number, number];
    const [e, n] = toGrid(lon, lat);
    const name = str(r.names?.primary);
    const tax = r.taxonomy ?? {};
    const addr = (r.addresses ?? []).map((a) => a?.freeform).filter((a): a is string => !!a).join('; ') || null;
    const srcs = (r.sources ?? []).filter((s) => s.dataset && s.dataset !== 'Overture');
    const rec = make('overture', r.id, e, n, name, name, categoryOf(tax.primary, r.basic_category, (tax.hierarchy ?? []).join(' ')), addr, null);
    out.push({
      ...rec,
      confidence: r.confidence ?? null,
      status: r.operating_status ?? null,
      datasets: [...new Set(srcs.map((s) => s.dataset!))].sort(),
      updated: srcs.map((s) => (s.update_time ?? '').slice(0, 10)).sort().pop() || null,
      coarse: Math.round(lon * 1e4) / 1e4 === lon && Math.round(lat * 1e4) / 1e4 === lat,
      nameOk: rec.nameOk !== false && srcs.length > 0 && srcs.every((s) => NAME_LICENSES.has(s.license ?? '')),
    });
  }
  // 叠点：0.5 m 内 ≥ 3 个 Overture 点（格网 0.5 m，查 3×3 邻格）
  const cell = STACK_RADIUS_M;
  const grid = new Map<string, number[]>();
  out.forEach((p, i) => {
    const k = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`;
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  });
  out.forEach((p) => {
    const gx = Math.floor(p.x / cell);
    const gy = Math.floor(p.y / cell);
    let n = 0;
    for (let i = gx - 1; i <= gx + 1; i++) {
      for (let j = gy - 1; j <= gy + 1; j++) {
        for (const q of grid.get(`${i},${j}`) ?? []) if (Math.hypot(out[q]!.x - p.x, out[q]!.y - p.y) <= STACK_RADIUS_M) n++;
      }
    }
    p.stacked = n >= STACK_MIN;
  });
  return out;
}

/** 全部记录的出处索引。 */
export function snapshotIndex(records: readonly ShopRecord[]): SnapshotIndex {
  const m = new Map<string, { zh: string | null; en: string | null; nameOk: boolean; datasets?: readonly string[] }>();
  for (const r of records) {
    const k = recordKey(r.src, r.id);
    // 同一来源里记录号重复（同一牌照号两行）时，名称不同的那个号不能当出处
    const prev = m.get(k);
    if (prev && (prev.zh !== r.rawZh || prev.en !== r.rawEn)) m.set(k, { zh: null, en: null, nameOk: false });
    else m.set(k, { zh: r.rawZh, en: r.rawEn, nameOk: r.nameOk !== false, ...(r.datasets ? { datasets: r.datasets } : {}) });
  }
  return m;
}

/** 一条记录某个字段的招牌字（没有、或该来源不能取名时空串）。 */
export function recordSignText(r: Pick<ShopRecord, 'src' | 'rawZh' | 'rawEn' | 'nameOk'>, field: 'zh' | 'en'): string {
  if (r.nameOk === false) return '';
  const raw = field === 'zh' ? r.rawZh : r.rawEn;
  return raw ? signText(field, raw) : '';
}
