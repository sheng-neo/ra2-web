/**
 * R6 铺面招牌：记录 → 走廊上的商户（规格 §1.3 第 3–8、12 步；探针 build_pois.py 的移植，判定规则按规格收紧）。
 *
 * 1. 门牌地名册：（走廊街, 门牌号）→ 楼。只收点位落在楼轮廓里的港府记录（区间按同奇偶展开）；港府没有的号再用
 *    「同一栋轮廓里 ≥ 2 条互不叠点、不取整的 Overture 记录一致」补（探针的做法）。
 * 2. 落楼：港府记录按点位（点位准到楼），地址在地名册里指向另一栋时改按地址；Overture 记录只按地址（D-1，绝不按点位）。
 * 3. 错位：叠点（0.5 m 内 ≥ 3 个）、取整坐标、地址写的是别处的 Overture 记录，地址落不了楼就丢。
 * 4. 同一栋楼里名字相近的记录并成一个商户，逐字段记出处（中文名、英文名、楼层、类别各取自哪条记录）。
 * 5. 判定（见 decide）：楼层只看地址（D-5），电车一侧的铺只收地址点名电车街的（D-6），侧街的铺要楼有朝那条街的转角回墙（D-7）。
 * 这里不产生任何输出文件；名称只留在内存里的 Poi 上，由 stages/shops.ts 交给 pack 写进副文件。
 */
import type { Building, SensitiveZone } from '@central/data';
import { SERIES_NAMES } from '../redlines';
import {
  CORRIDOR_STREETS, FAR_PLACES, IN_MALL, IN_MTR, addressBuildingNames, addressNamesRoad, floorClass, hasOtherStreet,
  nameSim, otherNumberedStreets, parseFloors, parseShopNo, parseStreets, shopBlocks, streetNumbers, zhKey, type AddrStreet, type Cat, type FloorClass, type FloorToken, type StreetCode,
} from './shop-names';
import { GOV_SRC, SHOP_SRC_ORDER, recordSignText, type ShopRecord, type ShopSrc } from './shop-records';
import { Track, normOuterM, pointInRingM, ringDistM, segPoint, type KitWall, type Segment } from './shop-walls';

/** 候选：离电车轨这么近的记录（m）。 */
export const CAND_TRACK_M = 45;
/** 港府记录的点落在所有轮廓外时，吸附到这个距离内最近的楼（m）。 */
export const NEAR_BLDG_M = 8;
/** 点离所配的墙 ≤ 它时，沿墙位置才有意义（m）。 */
export const FACADE_PREC_M = 6;
/** 楼名比较的范围（m）：商户名等于或包含这个范围内任何一栋楼在地址里出现过的楼名 → 当作楼名丢掉。 */
export const BUILDING_NAME_M = 100;

export type Decision =
  | 'gf_shop' | 'gf_likely' | 'gf_shop_side_street' | 'upper_or_basement' | 'other_street' | 'unknown_floor' | 'building_name' | 'misplaced'
  | 'closed' | 'stale' | 'no_name' | 'series_name' | 'atm';

/**
 * 每个路段上算「电车街」的街（D-6：地址点名它们之一，铺才在电车一侧；干诺道中、新街市街只在西港城环线上）。
 * 路段是按最近轨点的 x 划的，与街名的分界不完全重合，所以相邻路段的街也收（德辅道中的门牌一直排到西港城，在 DW 段里）。
 */
export const TRAM_STREETS: Record<Segment, ReadonlySet<StreetCode>> = {
  DW: new Set<StreetCode>(['DVRW', 'DVRC']),
  W: new Set<StreetCode>(['DVRC', 'DVRW', 'MORR', 'CRC', 'NMKT']),
  SW: new Set<StreetCode>(['DVRC']),
  C1: new Set<StreetCode>(['DVRC']),
  C2: new Set<StreetCode>(['DVRC', 'QWAY']),
  A: new Set<StreetCode>(['QWAY', 'HENN']),
  E: new Set<StreetCode>(['HENN', 'JOHN', 'QWAY']),
};

/** 百货公司里常见的专柜类别。 */
const COUNTER_CATS: ReadonlySet<Cat> = new Set<Cat>(['pharmacy_cosmetics', 'fashion', 'jewellery_watch', 'other_shop', 'beauty', 'optical']);

export interface NameRef {
  src: ShopSrc;
  id: string;
}

/** 一个走廊商户（合并后的记录组）。名称只在内存里。 */
export interface Poi {
  /** 稳定键：组里排最前的记录（来源顺序、记录号）。 */
  key: string;
  zh: string | null;
  en: string | null;
  zhFrom: NameRef | null;
  enFrom: NameRef | null;
  /** 中文名借自同一快照里英文名与类别相同的另一条记录（连锁店的另一间分店）。 */
  zhBorrowed: boolean;
  cat: Cat;
  catFrom: NameRef;
  floor: FloorClass;
  floors: FloorToken[];
  floorFrom: NameRef | null;
  decision: Decision;
  /** 丢弃 / 降级的原因（统计与日志用）。 */
  why: string;
  segment: Segment;
  bi: number;
  building: string;
  /** 所配的 kit 墙（walls 的下标）与沿墙位置；侧街铺是那面回墙。 */
  wall: number;
  sAlong: number;
  posPrecision: 'frontage' | 'building';
  /** 0–1：港府记录 1，其余取 Overture 置信度；铺位不够时先丢低的。 */
  confidence: number;
  sources: ShopSrc[];
  /** 组里有金管局柜员机记录（给银行加一间柜员机间）。 */
  hasAtm: boolean;
  /** 地址点名了所在路段的电车街（D-6）。 */
  onTram: boolean;
  records: { src: ShopSrc; id: string; floor: FloorClass; how: 'inside' | 'near' | 'address' | null }[];
}

export interface PoiStats {
  input: Record<string, number>;
  gazetteer: { government: number; withOvertureMajority: number };
  relocated: number;
  candidates: number;
  corridorRecords: number;
  pois: number;
  decisions: Record<string, number>;
  decisionsBySegment: Record<string, Record<string, number>>;
  /** gf_* 判定按来源：只有港府、只有 Overture、两者都有。 */
  namedBySource: { csdiOnly: number; overtureOnly: number; both: number };
  zhBorrowed: number;
  zhSimplifiedDropped: number;
}

interface Cand extends ShopRecord {
  floors: Set<FloorToken>;
  fclass: FloorClass;
  inMtr: boolean;
  inMall: boolean;
  streets: AddrStreet[];
  bi: number;
  how: 'inside' | 'near' | 'address' | null;
  relocated: boolean;
  flags: Set<string>;
  wall: number;
  sAlong: number;
  dist: number;
  posPrecision: 'frontage' | 'building';
}

class UnionFind {
  private readonly p: number[];
  constructor(n: number) {
    this.p = Array.from({ length: n }, (_, i) => i);
  }
  find(i: number): number {
    while (this.p[i] !== i) {
      this.p[i] = this.p[this.p[i]!]!;
      i = this.p[i]!;
    }
    return i;
  }
  union(a: number, b: number): void {
    const x = this.find(a);
    const y = this.find(b);
    if (x !== y) this.p[Math.max(x, y)] = Math.min(x, y);
  }
}

const SERIES_RX = SERIES_NAMES.map((g) => new RegExp(`(?<![a-z])${g.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`));
/** 名称里有游戏系列名（整词，大小写不敏感）。 */
export function seriesHit(s: string): boolean {
  const l = s.toLowerCase();
  return SERIES_RX.some((rx) => rx.test(l));
}

const BUILDING_END = /(大廈|大樓|中心|商場|廣場|商業大廈|building|bldg\.?|centre|center|tower|house|mall|plaza|arcade|mansion)$/i;
const STREET_SUFFIX = /(道|街|里|巷|徑|臺|台|坊|路|梯|road|street|lane|terrace|path|steps|drive|avenue)$/i;
/** 名称本身就是楼 / 商场名（去掉括号后以楼宇词结尾）。 */
export function buildingLike(s: string | null | undefined): boolean {
  const t = (s ?? '').replace(/[(（][^)）]*[)）]/g, '').trim();
  return !!t && BUILDING_END.test(t) && !STREET_SUFFIX.test(t);
}

const normName = (s: string): string => s.toLowerCase().replace(/[(（][^)）]*[)）]/g, ' ').replace(/[^a-z0-9㐀-鿿]+/g, ' ').trim();

export interface PoiInput {
  buildings: readonly Building[];
  sensitive: readonly SensitiveZone[];
  walls: readonly KitWall[];
  track: Track;
  records: readonly ShopRecord[];
  /** 快照日期 YYYY-MM-DD（牌照到期日早于它的算过期）。 */
  snapshotDate: string;
}

export function buildPois(input: PoiInput): { pois: Poi[]; stats: PoiStats } {
  const { buildings, walls, track, records } = input;
  const rings = buildings.map((b) => normOuterM(b.footprint.outer));
  const cents = rings.map((r) => {
    if (!r) return [NaN, NaN] as const;
    let x = 0;
    let y = 0;
    const n = r.length >> 1;
    for (let i = 0; i < n; i++) {
      x += r[i * 2]!;
      y += r[i * 2 + 1]!;
    }
    return [x / n, y / n] as const;
  });
  // 楼的格网索引（外包框，50 m 格）
  const CELL = 50;
  const bgrid = new Map<string, number[]>();
  rings.forEach((r, bi) => {
    if (!r) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < r.length; i += 2) {
      minX = Math.min(minX, r[i]!);
      maxX = Math.max(maxX, r[i]!);
      minY = Math.min(minY, r[i + 1]!);
      maxY = Math.max(maxY, r[i + 1]!);
    }
    for (let gx = Math.floor((minX - NEAR_BLDG_M) / CELL); gx <= Math.floor((maxX + NEAR_BLDG_M) / CELL); gx++) {
      for (let gy = Math.floor((minY - NEAR_BLDG_M) / CELL); gy <= Math.floor((maxY + NEAR_BLDG_M) / CELL); gy++) {
        const k = `${gx},${gy}`;
        (bgrid.get(k) ?? bgrid.set(k, []).get(k)!).push(bi);
      }
    }
  });
  const wallsOf = new Map<number, number[]>();
  walls.forEach((w, wi) => (wallsOf.get(w.bi) ?? wallsOf.set(w.bi, []).get(w.bi)!).push(wi));
  /** 有朝轨墙的楼（走廊楼）。 */
  const isKit = (bi: number): boolean => (wallsOf.get(bi) ?? []).some((wi) => !walls[wi]!.corner);
  /**
   * 点所在的楼：地政总署的轮廓会重叠（裙楼与塔楼各一个），所以返回全部包含它的楼（d = 0）；
   * 都不包含时返回 NEAR_BLDG_M 内最近的一栋（d > 0）；都没有时空。
   */
  const buildingsAt = (x: number, y: number): { all: number[]; d: number } => {
    const hit: number[] = [];
    let best = { bi: -1, d: Infinity };
    for (const bi of bgrid.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
      const r = rings[bi]!;
      if (pointInRingM(r, x, y)) hit.push(bi);
      else if (!hit.length) {
        const d = ringDistM(r, x, y);
        if (d < best.d) best = { bi, d };
      }
    }
    if (hit.length) return { all: hit, d: 0 };
    return best.bi >= 0 && best.d <= NEAR_BLDG_M ? { all: [best.bi], d: best.d } : { all: [], d: Infinity };
  };
  /** 几栋候选里挑一栋：走廊楼优先，再取质心离 (x, y) 最近的（并列按下标）。 */
  const pickBuilding = (cands: Iterable<number>, x: number, y: number): number => {
    let best = -1;
    let bk = Infinity;
    for (const bi of [...cands].sort((a, b) => a - b)) {
      const k = (isKit(bi) ? 0 : 1e6) + Math.hypot(cents[bi]![0] - x, cents[bi]![1] - y);
      if (k < bk) {
        bk = k;
        best = bi;
      }
    }
    return best;
  };

  const stats: PoiStats = {
    input: {}, gazetteer: { government: 0, withOvertureMajority: 0 }, relocated: 0, candidates: 0, corridorRecords: 0, pois: 0, decisions: {},
    decisionsBySegment: {}, namedBySource: { csdiOnly: 0, overtureOnly: 0, both: 0 }, zhBorrowed: 0, zhSimplifiedDropped: 0,
  };
  for (const r of records) stats.input[r.src] = (stats.input[r.src] ?? 0) + 1;

  // ---- 1. 门牌地名册
  const streetsOf = (r: ShopRecord): AddrStreet[] => [...parseStreets(r.addr), ...parseStreets(r.addrZh)];
  const gaz = new Map<string, Map<number, number>>();
  const ovGaz = new Map<string, Map<number, number>>();
  const inside = new Map<ShopRecord, { bi: number; d: number }>();
  const allStreets = new Map<ShopRecord, AddrStreet[]>();
  for (const r of records) {
    const st = streetsOf(r);
    allStreets.set(r, st);
    const at = buildingsAt(r.x, r.y);
    inside.set(r, { bi: pickBuilding(at.all, r.x, r.y), d: at.d });
    if (r.src === 'overture' && (r.stacked || r.coarse)) continue;
    if (!at.all.length || at.d > 0) continue;
    const keys = new Set<string>();
    for (const s of st) if (CORRIDOR_STREETS.has(s.code)) for (const n of streetNumbers(s)) keys.add(`${s.code} ${n}`);
    for (const k of keys) {
      for (const bi of at.all) {
        if (r.src === 'overture') {
          const m = ovGaz.get(k) ?? ovGaz.set(k, new Map()).get(k)!;
          m.set(bi, (m.get(bi) ?? 0) + 1);
        } else {
          const m = gaz.get(k) ?? gaz.set(k, new Map()).get(k)!;
          m.set(bi, (m.get(bi) ?? 0) + 1);
        }
      }
    }
  }
  stats.gazetteer.government = gaz.size;
  for (const [k, m] of [...ovGaz].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (gaz.has(k)) continue;
    const top = Math.max(...m.values());
    if (top >= 2) gaz.set(k, new Map([...m].filter(([, n]) => n === top)));
  }
  stats.gazetteer.withOvertureMajority = gaz.size;
  /** 门牌键（走廊街 + 号，区间展开）。 */
  const streetKeys = (streets: readonly AddrStreet[]): string[] => {
    const out = new Set<string>();
    for (const s of streets) if (CORRIDOR_STREETS.has(s.code)) for (const n of streetNumbers(s)) out.add(`${s.code} ${n}`);
    return [...out];
  };
  const keysOf = (r: ShopRecord): string[] => streetKeys(allStreets.get(r)!);
  /**
   * 地址在地名册里指向的楼；没有时 −1。一个号对着几栋（轮廓重叠、点位落到邻楼）时取支持的记录最多的；
   * 仍并列时港府记录取离自己点位最近的走廊楼，Overture 记录（点位不可信）取下标最小的走廊楼。
   */
  const addressBuilding = (r: ShopRecord): number => {
    const votes = new Map<number, number>();
    for (const k of keysOf(r)) for (const [bi, n] of gaz.get(k) ?? []) votes.set(bi, (votes.get(bi) ?? 0) + n);
    if (!votes.size) return -1;
    const top = Math.max(...votes.values());
    const tied = [...votes].filter(([, n]) => n === top).map(([bi]) => bi);
    if (r.src !== 'overture') return pickBuilding(tied, r.x, r.y);
    const kit = tied.filter(isKit).sort((a, b) => a - b);
    return kit[0] ?? Math.min(...tied);
  };

  // ---- 2. 候选与落楼
  const zoneRings = input.sensitive.map((z) => normOuterM(z.area.outer)).filter((r): r is number[] => !!r);
  const cands: Cand[] = [];
  for (const r of records) {
    const ab = addressBuilding(r);
    if (!(track.nearest(r.x, r.y).d <= CAND_TRACK_M || wallsOf.has(ab))) continue;
    stats.candidates++;
    const floors = new Set<FloorToken>([...parseFloors(r.addr), ...parseFloors(r.addrZh)]);
    let fclass = floorClass(floors);
    const inMtr = [r.addr, r.addrZh, r.en].some((a) => !!a && IN_MTR.test(a));
    const inMall = [r.addr, r.addrZh].some((a) => !!a && IN_MALL.test(a));
    if (inMtr) fclass = 'below';
    const at = inside.get(r)!;
    let bi = -1;
    let how: Cand['how'] = null;
    // 点位所在的楼：港府记录准到楼；Overture 的点位只用来归组、作旁证（铺位落在哪栋楼只认地址，见判定）
    if (at.bi >= 0 && at.d === 0) [bi, how] = [at.bi, 'inside'];
    else if (at.bi >= 0 && at.d <= NEAR_BLDG_M) [bi, how] = [at.bi, 'near'];
    let relocated = false;
    if (ab >= 0 && ab !== bi) {
      relocated = true;
      [bi, how] = [ab, 'address'];
    } else if (ab >= 0 && r.src === 'overture') how = 'address';
    if (relocated) stats.relocated++;
    const streets = allStreets.get(r)!;
    const flags = new Set<string>();
    if (r.src === 'overture') {
      if (r.addr && FAR_PLACES.test(r.addr)) flags.add('address_elsewhere');
      if (r.stacked) flags.add('stacked_point');
      if (r.coarse) flags.add('coarse_coords');
      if (r.status && r.status !== 'open') flags.add('status_closed');
      if (r.confidence !== null && r.confidence !== undefined && r.confidence < 0.5) flags.add('low_confidence');
      if (r.datasets?.length === 1 && r.datasets[0] === 'meta') flags.add('meta_only');
      if (r.updated && !(r.datasets?.length === 1 && r.datasets[0] === 'meta') && r.updated < '2024-01-01') flags.add('stale_source');
      if (how !== 'address') flags.add('no_address_building');
    } else if (r.expiry && r.expiry < input.snapshotDate) flags.add('licence_expired');
    if (streets.length ? !streets.some((s) => CORRIDOR_STREETS.has(s.code)) : hasOtherStreet(r.addr) || hasOtherStreet(r.addrZh)) {
      flags.add('address_not_on_tram_street');
    }
    if (zoneRings.some((z) => pointInRingM(z, r.x, r.y))) flags.add('in_sensitive_zone');
    cands.push({ ...r, floors, fclass, inMtr, inMall, streets, bi, how, relocated, flags, wall: -1, sAlong: 0, dist: 0, posPrecision: 'building' });
  }

  // ---- 3. 配到所在楼朝轨的墙（转角回墙不参与：侧街铺在判定时另配）
  const corridor: Cand[] = [];
  for (const c of cands) {
    const ws = (wallsOf.get(c.bi) ?? []).filter((wi) => !walls[wi]!.corner);
    if (!ws.length || c.flags.has('in_sensitive_zone')) continue;
    let best = { wi: -1, d: Infinity, s: 0 };
    // 按地址落楼的记录、以及所有 Overture 记录没有可信的点位：放在最长的那面墙中点
    if (c.how === 'address' || c.src === 'overture') {
      const wi = [...ws].sort((a, b) => walls[b]!.s1 - walls[b]!.s0 - (walls[a]!.s1 - walls[a]!.s0) || a - b)[0]!;
      best = { wi, d: 0, s: (walls[wi]!.s0 + walls[wi]!.s1) / 2 };
    } else {
      for (const wi of ws) {
        const w = walls[wi]!;
        const h = segPoint(c.x, c.y, w.ax + w.tx * w.s0, w.ay + w.ty * w.s0, w.ax + w.tx * w.s1, w.ay + w.ty * w.s1);
        if (h.d < best.d) best = { wi, d: h.d, s: w.s0 + h.t * (w.s1 - w.s0) };
      }
    }
    c.wall = best.wi;
    c.sAlong = best.s;
    c.dist = best.d;
    c.posPrecision = c.how !== 'address' && c.src !== 'overture' && best.d <= FACADE_PREC_M ? 'frontage' : 'building';
    corridor.push(c);
  }
  stats.corridorRecords = corridor.length;

  // ---- 4. 合并
  const keys = corridor.map((c) => ({ zh: zhKey(c.zh), en: c.en }));
  const uf = new UnionFind(corridor.length);
  const sameShop = (p: number, q: number): void => {
    const a = corridor[p]!;
    const b = corridor[q]!;
    if (a.src === 'hkma_atm' && b.src === 'hkma_atm') {
      if (a.zh === b.zh && a.bi === b.bi) uf.union(p, q);
      return;
    }
    // 金管局的银行记录只与银行 / 写字楼类的记录并（「某某银行」不并进同名的茶餐厅）
    const bankish = (c: Cand): boolean => c.cat === 'bank' || c.cat === 'atm' || c.cat === 'office' || c.cat === 'other';
    const hk = (c: Cand): boolean => c.src === 'hkma_branch' || c.src === 'hkma_atm';
    if ((hk(a) && !bankish(b)) || (hk(b) && !bankish(a))) return;
    if (nameSim({ zh: keys[p]!.zh, en: a.en }, { zh: keys[q]!.zh, en: b.en }) >= 0.5) uf.union(p, q);
  };
  // 同一栋楼里、或门牌相同（同一个地址落在相邻两个轮廓上）的记录之间比名字
  const buckets = new Map<string, number[]>();
  corridor.forEach((c, i) => {
    for (const k of [`b${c.bi}`, ...streetKeys(c.streets)]) (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(i);
  });
  for (const idx of buckets.values()) {
    for (let p = 0; p < idx.length; p++) for (let q = p + 1; q < idx.length; q++) sameShop(idx[p]!, idx[q]!);
  }
  const groups = new Map<number, Cand[]>();
  corridor.forEach((c, i) => (groups.get(uf.find(i)) ?? groups.set(uf.find(i), []).get(uf.find(i))!).push(c));

  // ---- 中文名借用表：同一快照里（全部记录）英文招牌字 + 类别相同、且有繁中招牌字的记录
  const borrow = new Map<string, { zh: string; from: NameRef; keys: Set<string> }>();
  const srcRank = (s: ShopSrc): number => SHOP_SRC_ORDER.indexOf(s);
  for (const r of [...records].sort((a, b) => srcRank(a.src) - srcRank(b.src) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const en = recordSignText(r, 'en');
    const zh = recordSignText(r, 'zh');
    if (!en || !zh) continue;
    const k = `${en.toLowerCase()}|${r.cat}`;
    const prev = borrow.get(k);
    if (prev) prev.keys.add(zhKey(zh));
    else borrow.set(k, { zh, from: { src: r.src, id: r.id }, keys: new Set([zhKey(zh)]) });
  }

  // ---- 楼名表：每栋楼地址里出现过的楼名（比较用）
  const bnames = new Map<number, Set<string>>();
  for (const c of cands) {
    if (c.bi < 0) continue;
    for (const a of [c.addr, c.addrZh]) {
      for (const n of addressBuildingNames(a)) (bnames.get(c.bi) ?? bnames.set(c.bi, new Set()).get(c.bi)!).add(normName(n));
    }
  }
  const namesNear = (bi: number): string[] => {
    const out = new Set<string>();
    for (const [oi, set] of bnames) {
      if (oi === bi || Math.hypot(cents[oi]![0] - cents[bi]![0], cents[oi]![1] - cents[bi]![1]) <= BUILDING_NAME_M) for (const n of set) out.add(n);
    }
    return [...out].filter((n) => n.length >= (/[㐀-鿿]/.test(n) ? 3 : 6));
  };

  // ---- 5. 逐组定名、判定
  const pois: Poi[] = [];
  const ordered = [...groups.values()].map((g) => [...g].sort((a, b) => srcRank(a.src) - srcRank(b.src) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
  ordered.sort((a, b) => (a[0]!.src + a[0]!.id < b[0]!.src + b[0]!.id ? -1 : 1));
  // 同一间铺（门牌 + 铺号相同）上名字不同的几组：只留最可靠的一组——有效的食肆 / 食物牌照、金管局、衞生署、民政署记录 3，
  // 只有酒牌 2，只有 Overture 1（前后两任租户、或牌照名与招牌名不同；不把两组的名字拼在一起）
  const rankOf = (g: readonly Cand[]): number =>
    g.some((c) => GOV_SRC.has(c.src) && c.src !== 'fehd_ll' && !c.flags.has('licence_expired')) ? 3 : g.some((c) => GOV_SRC.has(c.src)) ? 2 : 1;
  const premiseKeys = (g: readonly Cand[]): string[] => {
    const out = new Set<string>();
    for (const c of g) {
      const shop = parseShopNo(c.addr) ?? parseShopNo(c.addrZh);
      if (shop) for (const k of streetKeys(c.streets)) out.add(`${k}|${shop}`);
    }
    return [...out];
  };
  const premiseTop = new Map<string, number>();
  for (const g of ordered) for (const k of premiseKeys(g)) premiseTop.set(k, Math.max(premiseTop.get(k) ?? 0, rankOf(g)));
  // 通街 / 多门牌的楼：港府记录的地址同时写了电车街与别的街时，铺面朝哪边无从判断（D-6 的反面）。
  // 这样的记录、以及同一栋楼里铺号同「区」（C1、C2…）的记录，都不放到电车一侧。
  const multiStreet = (c: Cand, seg: Segment): boolean => GOV_SRC.has(c.src) && otherNumberedStreets(c.addr, TRAM_STREETS[seg]).length > 0;
  const mainSeg = (bi: number): Segment | null => {
    const wi = (wallsOf.get(bi) ?? []).find((k) => !walls[k]!.corner);
    return wi === undefined ? null : walls[wi]!.segment;
  };
  const ambiguousBlocks = new Map<number, Set<string>>();
  for (const c of corridor) {
    const seg = mainSeg(c.bi);
    if (!seg || c.fclass !== 'G' || !multiStreet(c, seg)) continue;
    const set = ambiguousBlocks.get(c.bi) ?? ambiguousBlocks.set(c.bi, new Set()).get(c.bi)!;
    for (const b of shopBlocks(parseShopNo(c.addr))) set.add(b);
  }
  // 百货公司所在的楼：楼里只有 Overture 记录的化妆品 / 时装 / 珠宝「地下」商户是店内专柜，不是街铺
  const deptStore = new Set<number>();
  for (const g of ordered) if (g.some((c) => c.cat === 'dept_store')) for (const c of g) deptStore.add(c.bi);
  for (const g of ordered) {
    const gov = g.filter((c) => GOV_SRC.has(c.src));
    const ov = g.filter((c) => c.src === 'overture').sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0) || (a.id < b.id ? -1 : 1));
    const ovNamed = ov.filter((c) => c.nameOk);
    const hkma = g.find((c) => c.src === 'hkma_branch') ?? g.find((c) => c.src === 'hkma_atm');
    const first = <T,>(list: readonly Cand[], f: (c: Cand) => T | null | ''): { v: T; c: Cand } | null => {
      for (const c of list) {
        const v = f(c);
        if (v) return { v, c };
      }
      return null;
    };
    // 名称：银行一律用金管局的行名；否则先找一条同时有中英文招牌字的记录（港府在前，再 Overture 按置信度），两个字段取自同一条——
    // 不把一条记录的中文名和另一条的英文名拼在一起；没有这样的记录时，中文取港府的繁中字段再 Overture，英文取 Overture 再港府。
    const both = hkma ? null : first([...gov, ...ovNamed], (c) => (recordSignText(c, 'zh') && recordSignText(c, 'en') ? c : null));
    let zhPick = hkma
      ? first([hkma], (c) => recordSignText(c, 'zh'))
      : both
        ? first([both.c], (c) => recordSignText(c, 'zh'))
        : (first(gov, (c) => recordSignText(c, 'zh')) ?? first(ovNamed, (c) => recordSignText(c, 'zh')));
    const enPick = hkma
      ? first([hkma], (c) => recordSignText(c, 'en'))
      : both
        ? first([both.c], (c) => recordSignText(c, 'en'))
        : (first(ovNamed, (c) => recordSignText(c, 'en')) ?? first(gov, (c) => recordSignText(c, 'en')));
    if (!zhPick && g.some((c) => c.rawZh && c.zh && !recordSignText(c, 'zh') && (c.src !== 'overture' || c.nameOk))) stats.zhSimplifiedDropped++;
    const cats = new Map<Cat, number>();
    for (const c of g) cats.set(c.cat, (cats.get(c.cat) ?? 0) + 1);
    const topCat = [...cats].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]![0];
    const hkmaBranch = g.find((c) => c.src === 'hkma_branch');
    const cat: Cat = hkmaBranch ? 'bank' : g.some((c) => c.src === 'fehd_rl') && (topCat === 'other' || topCat === 'office') ? 'restaurant' : topCat;
    const catFromC = hkmaBranch ?? g.find((c) => c.cat === cat) ?? g[0]!;
    let zhBorrowed = false;
    if (!zhPick && enPick) {
      const b = borrow.get(`${enPick.v.toLowerCase()}|${cat}`);
      if (b && b.keys.size === 1) {
        zhPick = { v: b.zh, c: { src: b.from.src, id: b.from.id } as Cand };
        zhBorrowed = true;
      }
    }
    // 楼层：港府地址优先
    const fl = (list: readonly Cand[]): Cand[] => list.filter((c) => c.fclass !== 'unknown');
    const fsrc = fl(gov).length ? fl(gov) : fl(ov);
    const gRec = fsrc.find((c) => c.fclass === 'G');
    const fclass: FloorClass = gRec ? 'G' : (fsrc[0]?.fclass ?? 'unknown');
    const floorFrom = gRec ?? fsrc[0] ?? null;
    const flagAny = (f: string): boolean => g.some((c) => c.flags.has(f));
    const best = [...g].sort(
      (a, b) =>
        Number(a.posPrecision !== 'frontage') - Number(b.posPrecision !== 'frontage') || Number(!GOV_SRC.has(a.src)) - Number(!GOV_SRC.has(b.src)) ||
        a.dist - b.dist || srcRank(a.src) - srcRank(b.src) || (a.id < b.id ? -1 : 1),
    )[0]!;
    const w = walls[best.wall]!;
    const conf = ov.length ? Math.max(...ov.map((c) => c.confidence ?? 0)) : null;
    // 不同出处的个数：港府算一个，Overture 按数据集（Foursquare 只作旁证，D-2）
    const origins = new Set<string>();
    if (gov.length) origins.add('gov');
    for (const c of ov) for (const d of c.datasets ?? []) origins.add(d);
    const closed = flagAny('status_closed');
    const stale =
      (gov.length > 0 && gov.every((c) => c.flags.has('licence_expired')) && !ov.length) ||
      (gov.length > 0 && gov.every((c) => c.flags.has('licence_expired')) && ov.every((c) => c.flags.has('stale_source') || c.flags.has('low_confidence'))) ||
      (!gov.length && ov.length > 0 && ov.every((c) => c.flags.has('stale_source'))) ||
      (!gov.length && origins.size === 1 && origins.has('meta') && (conf ?? 0) < 0.5);
    // 错位：没有港府记录，且每条都是「地址在别处」或「叠点 / 取整而地址落不了楼」
    const misplaced =
      !gov.length &&
      g.every((c) => c.flags.has('address_elsewhere') || ((c.flags.has('stacked_point') || c.flags.has('coarse_coords')) && c.how !== 'address'));
    const nameAll = g.map((c) => `${c.rawZh ?? ''} ${c.rawEn ?? ''}`).join(' ');
    const names = [zhPick?.v, enPick?.v].filter((n): n is string => !!n);
    const near = namesNear(best.bi);
    const ownAddr = g.map((c) => `${c.addr ?? ''} ${c.addrZh ?? ''}`).join(' ').toLowerCase();
    const STRICT_END = /(大廈|大樓|商場|廣場|building|bldg\.?|tower|house|mansion|arcade|mall|plaza)$/i;
    const isBuildingName = names.some((n) => {
      const k = normName(n);
      if (!k) return false;
      // 规格：等于或包含 100 m 内某栋楼（含本楼）在地址里出现过的楼名
      if (near.some((bn) => k === bn || k.includes(bn))) return true;
      // 探针：名称本身像楼名，且出现在自己的地址里或以明确的楼宇词结尾（没有港府记录时）
      return !gov.length && buildingLike(n) && (ownAddr.includes(n.toLowerCase()) || STRICT_END.test(n.trim()));
    });
    const inMallOrMtr = g.some((c) => c.inMtr) || (fsrc.length ? fsrc : g).some((c) => c.inMall);
    // D-6 / D-7：地址点名的街
    const tram = TRAM_STREETS[w.segment];
    const onTram = g.some((c) => c.streets.some((s) => tram.has(s.code)));
    let decision: Decision;
    let why = '';
    let wallIdx = best.wall;
    let sAlong = best.sAlong;
    let posPrecision = best.posPrecision;
    // 判定顺序与探针相同：系列名 → 无名 → 结业 → 错位 → 别的街（非地下）→ 楼上 / 地库 / 商场 / 港铁 → 柜员机 → 楼层未知 → 地下
    const otherStreet = g.every((c) => c.flags.has('address_not_on_tram_street'));
    const counter = !gov.length && cat !== 'dept_store' && deptStore.has(best.bi) && COUNTER_CATS.has(cat);
    const outranked = premiseKeys(g).some((k) => premiseTop.get(k)! > rankOf(g));
    if (seriesHit(nameAll)) decision = 'series_name';
    else if (!names.length) [decision, why] = ['no_name', 'no usable name field'];
    else if (closed) decision = 'closed';
    else if (misplaced) decision = 'misplaced';
    else if (otherStreet && fclass !== 'G') [decision, why] = ['other_street', 'address not on a tram street'];
    else if (inMallOrMtr || fclass === 'upper' || fclass === 'below') [decision, why] = ['upper_or_basement', inMallOrMtr ? 'mall or MTR' : fclass];
    else if (counter && fclass === 'G') [decision, why] = ['upper_or_basement', 'counter inside a department store'];
    else if ((cat === 'gov_civic' || cat === 'religious') && fclass === 'G') [decision, why] = ['unknown_floor', 'not a shop'];
    else if (outranked && fclass === 'G') [decision, why] = ['unknown_floor', 'same premises as a better-documented shop'];
    else if (cat === 'atm' && fclass !== 'G') decision = 'atm';
    else if (fclass === 'unknown') {
      // 楼层未知：只有金管局分行（官方名册、地址点名电车街）算「大概在地下」；其余一律不当铺面（D-5）
      if (hkmaBranch && onTram) decision = 'gf_likely';
      else [decision, why] = hkmaBranch ? ['other_street', 'bank branch, address not on a tram street'] : ['unknown_floor', ''];
    } else if (stale) decision = 'stale';
    else if (
      onTram && !hkmaBranch &&
      g.some((c) => GOV_SRC.has(c.src) && (multiStreet(c, w.segment) || shopBlocks(parseShopNo(c.addr)).some((b) => ambiguousBlocks.get(best.bi)?.has(b))))
    ) {
      [decision, why] = ['other_street', 'address lists another street too (through-block or corner building)'];
    } else if (onTram) {
      // 地下、电车街：港府记录或 ≥ 2 个出处 → 确认；只有 Overture → 置信度 ≥ 0.5、地址能落楼才算「大概」（D-1：位置只认地址）
      const placed = ov.some((c) => c.how === 'address' && !c.flags.has('address_elsewhere'));
      if (gov.length) decision = 'gf_shop';
      else if (!placed) [decision, why] = ['unknown_floor', 'no_gazetteer'];
      else if (origins.size >= 2) decision = 'gf_shop';
      else if ((conf ?? 0) >= 0.5) decision = 'gf_likely';
      else [decision, why] = ['unknown_floor', 'low_confidence'];
    } else {
      // 地下、别的街：楼有朝那条街的转角回墙才放（D-7）；只认港府记录（点位准到楼）
      const ret = (wallsOf.get(best.bi) ?? []).filter((wi) => walls[wi]!.corner && walls[wi]!.road);
      const hit = gov.length
        ? ret.find((wi) => g.some((c) => GOV_SRC.has(c.src) && (addressNamesRoad(c.addr, walls[wi]!.road!) || addressNamesRoad(c.addrZh, walls[wi]!.road!))))
        : undefined;
      if (hit !== undefined) {
        decision = 'gf_shop_side_street';
        wallIdx = hit;
        // 放在回墙靠转角的一端（回墙从边的起点起，或到边的终点止）
        const rw = walls[hit]!;
        sAlong = rw.s0 < rw.len - rw.s1 ? rw.s0 : rw.s1;
        posPrecision = 'building';
      } else [decision, why] = ['other_street', gov.length ? 'no return wall on the street named in the address' : 'address not on a tram street'];
    }
    // 楼名（规格 §1.3-7 第一行）：本来会当铺面或楼层未知的商户，名字等于 / 包含 100 m 内某栋楼的楼名 → 丢
    if ((decision === 'gf_shop' || decision === 'gf_likely' || decision === 'gf_shop_side_street' || decision === 'unknown_floor') && isBuildingName) {
      [decision, why] = ['building_name', ''];
    }
    const refOf = (c: Pick<Cand, 'src' | 'id'>): NameRef => ({ src: c.src, id: c.id });
    pois.push({
      key: `${g[0]!.src}:${g[0]!.id}`,
      zh: zhPick?.v ?? null,
      en: enPick?.v ?? null,
      zhFrom: zhPick ? refOf(zhPick.c) : null,
      enFrom: enPick ? refOf(enPick.c) : null,
      zhBorrowed,
      cat,
      catFrom: refOf(catFromC),
      floor: fclass,
      floors: [...new Set(g.flatMap((c) => [...c.floors]))].sort((a, b) => String(a).localeCompare(String(b))),
      floorFrom: floorFrom ? refOf(floorFrom) : null,
      decision,
      why,
      segment: walls[wallIdx]!.segment,
      bi: best.bi,
      building: buildings[best.bi]!.id,
      wall: wallIdx,
      sAlong,
      posPrecision,
      confidence: gov.length ? 1 : (conf ?? 0),
      sources: [...new Set(g.map((c) => c.src))].sort((a, b) => srcRank(a) - srcRank(b)),
      hasAtm: g.some((c) => c.src === 'hkma_atm'),
      onTram,
      records: g.map((c) => ({ src: c.src, id: c.id, floor: c.fclass, how: c.how })),
    });
  }
  stats.pois = pois.length;
  for (const p of pois) {
    stats.decisions[p.decision] = (stats.decisions[p.decision] ?? 0) + 1;
    const seg = (stats.decisionsBySegment[p.segment] ??= {});
    seg[p.decision] = (seg[p.decision] ?? 0) + 1;
    if (p.decision === 'gf_shop' || p.decision === 'gf_likely') {
      const hasGov = p.sources.some((s) => GOV_SRC.has(s));
      const hasOv = p.sources.includes('overture');
      if (hasGov && hasOv) stats.namedBySource.both++;
      else if (hasGov) stats.namedBySource.csdiOnly++;
      else stats.namedBySource.overtureOnly++;
    }
    if (p.zhBorrowed) stats.zhBorrowed++;
  }
  return { pois, stats };
}
