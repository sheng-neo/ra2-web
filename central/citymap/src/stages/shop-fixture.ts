/**
 * 测试用的小场景（不是产物）：一条东西向的电车轨、几栋楼、一条有名字的侧街、一个敏感区。店名全是虚构的。
 * 坐标：轨在 y = 0；楼在北侧 y = 10–30 m，南墙朝轨（最近轨点 x 在 −40…320 之间 → 路段 C1，电车街 = 德辅道中）。
 */
import type { Building, Rail, Road, SensitiveZone, TerrainGrid } from '@central/data';
import type { ShopRecord, ShopSrc } from './shop-records';
import { categoryFromName, splitName, type Cat } from './shop-names';

const box = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1].map((v) => v * 10);

export function building(id: string, x0: number, y0: number, x1: number, y1: number, extra: Partial<Building> = {}): Building {
  return { id, src: 'landsd', footprint: { outer: box(x0, y0, x1, y1) }, base: 40, height: 300, heightSource: 'landsd', kind: 'tower', style: 7, storeys: 10, ...extra };
}

/** A：普通楼；B、C：侧街（x = 50）两边的转角楼；D：紧挨敏感区（2 m）；E：银行裙楼（高）；F：A 背后（视线被挡）。 */
export const FIXTURE_BUILDINGS: Building[] = [
  building('aaaaaaaaaa', 0, 10, 20, 30),
  building('bbbbbbbbbb', 24, 10, 44, 30),
  building('cccccccccc', 56, 10, 76, 30),
  building('dddddddddd', 100, 10, 120, 30),
  building('eeeeeeeeee', 150, 10, 190, 30, { height: 1200, storeys: 30 }),
  building('ffffffffff', 0, 60, 20, 80),
];
export const FIXTURE_RAILS: Rail[] = [{ id: 'rail000001', kind: 'tram', pts: [-1000, 0, 3000, 0] }];
export const FIXTURE_ROADS: Road[] = [
  { id: 'road000001', cls: 'tertiary', pts: [500, -400, 500, 1000], oneway: 0, lanes: 2, name: { zh: '測試街', en: 'Test Street' } },
];
export const FIXTURE_ZONES: SensitiveZone[] = [{ id: 'zone000001', kind: 'government', area: { outer: box(122, 0, 140, 40) } }];
/** 平地 4 mPD（5 m 网格，覆盖整个小场景）。 */
export const FIXTURE_TERRAIN: TerrainGrid = { x0: -2000, y0: -1000, cell: 50, nx: 120, ny: 60, heights: new Int16Array(120 * 60).fill(40) };

let seq = 0;
/** 一条记录：raw 名称「中文 / 英文」各自可空；位置（米）；地址（英文）。 */
export function rec(src: ShopSrc, x: number, y: number, zh: string | null, en: string | null, addr: string | null, cat: Cat = 'restaurant', extra: Partial<ShopRecord> = {}): ShopRecord {
  const raw = src === 'overture' ? [zh, en].filter(Boolean).join(' ') || null : null;
  const name = raw ? splitName(raw) : { zh: zh ?? '', en: en ?? '' };
  return {
    src, id: `${src}-${++seq}`, x, y, rawZh: src === 'overture' ? raw : zh, rawEn: src === 'overture' ? raw : en, zh: name.zh || null, en: name.en || null,
    cat: categoryFromName(zh, en, cat), addr, addrZh: null,
    ...(src === 'overture' ? { confidence: 0.9, status: null, datasets: ['meta'], updated: '2026-10-01', coarse: false, stacked: false, nameOk: true } : {}),
    ...extra,
  };
}
