/**
 * 02e-shops（R6 电车走廊数据驱动铺面，负责人 D7）：港府 CSDI 名册 + Overture places → Building.shops（无名称）与招牌真名。
 *
 * 输入是 data-raw/shops 的快照（fetch/shops_fetch.py 写；00-snapshot 逐个校验 sha256）。全程离线、确定性：
 *   shop-records（读入）→ shop-walls（kit 墙）→ shop-pois（落楼、合并、判定）→ D7 红线筛名 → shop-bays（铺位、夜间状态、招牌）。
 * 名称不进 central.json：这里只把「哪条名字放上了墙」连同出处交给 build.ts，由 stages/sign-text.ts 排字、pack.ts 写进副文件
 * city/signs/shop-signs-<sha8>.json（写之前再逐条核对出处与红线）。
 */
import type { Building, LandmarkPlacement, Rail, Road, SensitiveZone, TerrainGrid } from '@central/data';
import { shopSignHit } from '../redlines';
import { buildBays, type BayStats } from './shop-bays';
import { buildPois, type Poi, type PoiStats } from './shop-pois';
import { GOV_SRC, SHOP_SRC_ORDER, readCsdi, readPlaces, recordKey, snapshotIndex, type ShopRecord, type ShopSrc, type SnapshotIndex } from './shop-records';
import { Track, kitWalls, type KitWall, type KitWallStats } from './shop-walls';
import type { Snapshot } from './snapshot';

/** 快照目录（相对 data-raw/）。 */
export const SHOPS_DIR = 'shops';

/** 放上墙的一条真名（排字前）：字段与出处。 */
export interface ShopName {
  zh?: string;
  en?: string;
  zhFrom?: { src: ShopSrc; id: string };
  enFrom?: { src: ShopSrc; id: string };
}

export interface ShopsStats {
  walls: KitWallStats;
  pois: PoiStats;
  bays: BayStats;
  /** 放上墙的真名：条数、有中文 / 有英文 / 中文是借来的、被 D7 红线丢掉的字段与整条、放不下的。 */
  texts: number;
  textsZh: number;
  textsEn: number;
  zhBorrowed: number;
  redlineFields: number;
  redlineDropped: number;
  /** 被丢掉的商户按原因计数（判定 + 红线 + 没有铺位）。 */
  dropped: Record<string, number>;
  /** 放上墙的名字按出处：只有港府、只有 Overture、两者都有。 */
  placedBySource: { csdiOnly: number; overtureOnly: number; both: number };
}

export interface ShopsBuild {
  /** 带 Building.shops 的楼（没有 kit 墙的楼原样）。 */
  buildings: Building[];
  /** texts[i]：Building.shops.s 里文字号 i 对应的真名。 */
  names: ShopName[];
  index: SnapshotIndex;
  stats: ShopsStats;
  /** 调试 / 复核用（不进任何产物）：kit 墙、全部商户与没放上的。 */
  debug: { walls: KitWall[]; pois: Poi[]; records: ShopRecord[]; placed: number[]; dropped: { poi: number; why: string }[] };
}

export interface ShopsInput {
  buildings: readonly Building[];
  rails: readonly Rail[];
  roads: readonly Road[];
  landmarks: readonly Pick<LandmarkPlacement, 'footprint' | 'id'>[];
  sensitive: readonly SensitiveZone[];
  /** terrain.bin 的网格（kit 墙按客户端的地面高程与画法挑）。 */
  terrain: TerrainGrid;
}

/** 快照日期：全部文件 fetched 里最晚的一天（牌照到期日早于它的算过期）。 */
export function snapshotDate(snapshot: Snapshot): string {
  return snapshot.manifest.files.map((f) => f.fetched).sort().pop() ?? '';
}

export async function buildShops(snapshot: Snapshot, input: ShopsInput): Promise<ShopsBuild> {
  const records = [...readCsdi(snapshot.files), ...(await readPlaces(snapshot.files))];
  const index = snapshotIndex(records);
  const { walls, stats: wallStats, groundDm, canopies } = kitWalls(input);
  const { pois, stats: poiStats } = buildPois({
    buildings: input.buildings, sensitive: input.sensitive, walls, track: new Track(input.rails), records, snapshotDate: snapshotDate(snapshot),
  });
  // D7 红线：逐字段筛；命中的字段丢掉（不改写），两个字段都没了的商户不上墙
  let redlineFields = 0;
  let redlineDropped = 0;
  const dropped: Record<string, number> = {};
  const bump = (k: string): void => {
    dropped[k] = (dropped[k] ?? 0) + 1;
  };
  const screened = pois.map((p): Poi => {
    const usable = p.decision === 'gf_shop' || p.decision === 'gf_likely' || p.decision === 'gf_shop_side_street' || p.decision === 'upper_or_basement';
    if (!usable) return p;
    let q = p;
    if (q.zh && shopSignHit(q.zh)) {
      q = { ...q, zh: null, zhFrom: null };
      redlineFields++;
    }
    if (q.en && shopSignHit(q.en)) {
      q = { ...q, en: null, enFrom: null };
      redlineFields++;
    }
    if (!q.zh && !q.en) {
      if (p.decision !== 'upper_or_basement') {
        redlineDropped++;
        bump('redline');
      }
      return { ...q, decision: 'no_name', why: 'red line' };
    }
    return q;
  });
  for (const p of screened) {
    if (p.decision === 'gf_shop' || p.decision === 'gf_likely' || p.decision === 'gf_shop_side_street') continue;
    if (p.why === 'red line') continue;
    bump(p.decision === 'unknown_floor' && p.why ? `unknown_floor:${p.why}` : p.decision);
  }
  const bays = buildBays({ buildings: input.buildings, walls, groundDm, canopies, pois: screened });
  for (const d of bays.dropped) bump(`no_bay:${d.why}`);
  const names = bays.texts.map((t): ShopName => {
    const p = screened[t.poi]!;
    return {
      ...(p.zh && p.zhFrom ? { zh: p.zh, zhFrom: { src: p.zhFrom.src, id: p.zhFrom.id } } : {}),
      ...(p.en && p.enFrom ? { en: p.en, enFrom: { src: p.enFrom.src, id: p.enFrom.id } } : {}),
    };
  });
  const placed = bays.texts.map((t) => t.poi);
  const placedBySource = { csdiOnly: 0, overtureOnly: 0, both: 0 };
  for (const pi of placed) {
    const p = screened[pi]!;
    const gov = p.sources.some((s) => GOV_SRC.has(s));
    const ov = p.sources.includes('overture');
    if (gov && ov) placedBySource.both++;
    else if (gov) placedBySource.csdiOnly++;
    else placedBySource.overtureOnly++;
  }
  const buildings = input.buildings.map((b): Building => {
    const s = bays.shops.get(b.id);
    return s ? { ...b, shops: s } : b;
  });
  return {
    buildings,
    names,
    index,
    stats: {
      walls: wallStats,
      pois: poiStats,
      bays: bays.stats,
      texts: names.length,
      textsZh: names.filter((n) => n.zh).length,
      textsEn: names.filter((n) => n.en).length,
      zhBorrowed: placed.filter((pi) => screened[pi]!.zhBorrowed && screened[pi]!.zh).length,
      redlineFields,
      redlineDropped,
      dropped: Object.fromEntries(Object.entries(dropped).sort(([a], [b]) => (a < b ? -1 : 1))),
      placedBySource,
    },
    debug: { walls, pois: screened, records, placed, dropped: bays.dropped },
  };
}

/** 用到的来源记录集 id（按固定顺序）。 */
export function sourcesUsed(names: readonly ShopName[]): ShopSrc[] {
  const used = new Set<ShopSrc>();
  for (const n of names) {
    if (n.zhFrom) used.add(n.zhFrom.src);
    if (n.enFrom) used.add(n.enFrom.src);
  }
  return SHOP_SRC_ORDER.filter((s) => used.has(s));
}

/** 取名的 Overture 行的数据集（署名文件按它列出）。 */
export function overtureDatasetsUsed(names: readonly ShopName[], index: SnapshotIndex): string[] {
  const out = new Set<string>();
  for (const n of names) {
    for (const ref of [n.zhFrom, n.enFrom]) {
      if (ref?.src !== 'overture') continue;
      for (const d of index.get(recordKey(ref.src, ref.id))?.datasets ?? []) out.add(d);
    }
  }
  return [...out].sort();
}
