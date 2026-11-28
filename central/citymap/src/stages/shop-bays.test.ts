/**
 * R6 铺面：铺位、名店的安放与招牌（规格 §1.3 第 9、14 步），用 shop-fixture.ts 的小场景（店名全是虚构的）。
 * 真实数据上的不变量（一间铺一个名字、亮铺比例、通用字不重复……）在 shops.test.ts。
 */
import { SHOP_CLOSE_NEVER, SHOP_WALL_FLAG, ShopBayType, ShopCategory, SignKind, type Building } from '@central/data';
import { describe, expect, it } from 'vitest';
import { buildBays, kitTopOf } from './shop-bays';
import { FIXTURE_BUILDINGS, FIXTURE_RAILS, FIXTURE_ROADS, FIXTURE_TERRAIN, FIXTURE_ZONES, building, rec } from './shop-fixture';
import { buildPois } from './shop-pois';
import type { ShopRecord } from './shop-records';
import { Track, kitWalls } from './shop-walls';

function run(records: ShopRecord[], buildings: Building[] = FIXTURE_BUILDINGS) {
  const { walls, groundDm, canopies } = kitWalls({ buildings, rails: FIXTURE_RAILS, roads: FIXTURE_ROADS, landmarks: [], sensitive: FIXTURE_ZONES, terrain: FIXTURE_TERRAIN });
  const { pois } = buildPois({ buildings, sensitive: FIXTURE_ZONES, walls, track: new Track(FIXTURE_RAILS), records, snapshotDate: '2026-11-28' });
  return { walls, pois, ...buildBays({ buildings, walls, groundDm, canopies, pois }) };
}
const addr = (shop: string, no = 10): string => `SHOP ${shop}, G/F, ${no} DES VOEUX ROAD CENTRAL`;

describe('铺位', () => {
  it('没有照片开口的墙切成合成铺位：老楼 4–6 m、高楼裙楼 8–15 m，之间留 0.3–0.6 m 的墙垛，不出墙', () => {
    const { shops } = run([]);
    const a = shops.get('aaaaaaaaaa')!;
    const main = a.b.filter((y) => y[0] === 0);
    expect(main.length).toBeGreaterThanOrEqual(3);
    for (const y of main) {
      expect(y[2]! - y[1]!).toBeGreaterThanOrEqual(400 - 100);
      expect(y[2]! - y[1]!).toBeLessThanOrEqual(600 + 100);
    }
    for (let i = 1; i < main.length; i++) {
      const gap = main[i]![1]! - main[i - 1]![2]!;
      expect(gap).toBeGreaterThanOrEqual(30);
      expect(gap).toBeLessThanOrEqual(60);
    }
    expect(main[0]![1]!).toBeGreaterThanOrEqual(30);
    expect(main[main.length - 1]![2]!).toBeLessThanOrEqual(2000 - 30);
    const e = shops.get('eeeeeeeeee')!;
    for (const y of e.b) if (y[3] !== ShopBayType.Lobby) expect(y[2]! - y[1]!).toBeGreaterThanOrEqual(100);
    // 高楼裙楼没有名店：靠中间一间大堂（3–6 m），其余实墙 / 卷闸 / 暗
    const lobby = e.b.filter((y) => y[3] === ShopBayType.Lobby);
    expect(lobby).toHaveLength(1);
    expect(lobby[0]![2]! - lobby[0]![1]!).toBeGreaterThanOrEqual(300);
    expect(lobby[0]![2]! - lobby[0]![1]!).toBeLessThanOrEqual(600);
    expect(Math.abs((lobby[0]![1]! + lobby[0]![2]!) / 2 - 2000)).toBeLessThan(800);
    expect(lobby[0]![5]).toBe(SHOP_CLOSE_NEVER);
  });

  it('kit 顶：有雨篷时在最低的雨篷底下 5 cm（最高 6.5 m，不设下限）；没有时 4.2–4.8 m；不高过墙', () => {
    const wall = { heightM: 30, canopyUnderCm: null as number | null };
    expect(kitTopOf(wall, [])).toEqual({ top: 440, canopy: false });
    expect(kitTopOf(wall, [360])).toEqual({ top: 470, canopy: false });
    expect(kitTopOf(wall, [500])).toEqual({ top: 480, canopy: false });
    expect(kitTopOf({ ...wall, canopyUnderCm: 400 }, [360])).toEqual({ top: 395, canopy: true });
    expect(kitTopOf({ ...wall, canopyUnderCm: 900 }, []).top).toBe(650);
    // 很低的雨篷：kit 不顶进雨篷里
    expect(kitTopOf({ ...wall, canopyUnderCm: 231 }, []).top).toBe(226);
    // 矮墙、或街面高度只画到 3.6 m 的墙：kit 顶不高过它
    expect(kitTopOf({ heightM: 3.6, canopyUnderCm: null }, []).top).toBe(360);
    expect(kitTopOf({ heightM: 3.6, canopyUnderCm: 500 }, []).top).toBe(360);
  });

  it('雨篷很低（kit 顶 < 2.6 m）的墙段不安排名店；Building.shops.w 的 kit 顶与雨篷标志跟着墙段走', () => {
    // A 楼整面墙前有一块底离地 2.4 m 的雨篷（顶 6.9 mPD、厚 50 cm）
    const low = { ...FIXTURE_BUILDINGS[0]!, hires: { f: [], c: [[0, 100, 200, 100, 20, 69, 50, 0, 0, 0]] } };
    const r = run([rec('fehd_rl', 10, 12, null, 'NOVEMBER NOODLES', addr('A'))], [low, ...FIXTURE_BUILDINGS.slice(1)]);
    const a = r.shops.get('aaaaaaaaaa')!;
    expect(a.w.map((w) => [w[5], w[6]! & SHOP_WALL_FLAG.canopy])).toEqual([[235, SHOP_WALL_FLAG.canopy]]);
    expect(a.s.some((g) => g[9]! >= 0)).toBe(false);
    expect(r.dropped.map((d) => d.why)).toEqual(['no bay on the wall']);
    for (const g of a.s) expect(g[5]!).toBeLessThan(235);
  });
});

describe('名店的安放', () => {
  it('一间铺一个名字；放不下时把宽铺一分为二，再放不下的丢掉并记数；名字各有一块横招牌', () => {
    const names = ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF', 'HOTEL QUEBEC', 'INDIA', 'JULIETT'];
    const records = names.map((n, i) => rec('fehd_rl', 2 + i * 1.8, 20, null, `${n} NOODLES`, addr(String.fromCharCode(65 + i))));
    const r = run(records);
    const a = r.shops.get('aaaaaaaaaa')!;
    const named = a.s.filter((g) => g[9]! >= 0 && g[0]! >= 0);
    expect(new Set(named.map((g) => g[0])).size).toBe(named.length);
    expect(new Set(named.map((g) => g[9])).size).toBe(named.length);
    expect(named.length + r.dropped.length).toBe(names.length);
    expect(r.dropped.length).toBeGreaterThan(0);
    expect(r.dropped.every((d) => d.why === 'more named shops than bays')).toBe(true);
    expect(r.stats.namedConfirmed).toBe(named.length);
    for (const g of named) {
      const bay = a.b[g[0]!]!;
      expect(bay[9]).toBe(a.s.indexOf(g));
      expect(bay[2]! - bay[1]!).toBeGreaterThanOrEqual(200);
      expect([g[6]!, g[7]!]).toEqual([bay[1]! + 10, bay[2]! - 10]);
      expect(g[5]!).toBeLessThan(a.w[g[11]!]![5]!);
      expect(bay[4]).toBe(ShopCategory.Restaurant);
    }
    expect(r.texts.length).toBe(named.length);
  });

  it('银行的铺面 ≥ 6 m（不够就并相邻的空铺），厅整夜亮；有柜员机记录时分出一间柜员机间', () => {
    const r = run([
      rec('hkma_branch', 10, 20, '甲乙銀行有限公司', 'Alpha Beta Bank Limited', 'G/F, 10 Des Voeux Road Central', 'bank'),
      rec('hkma_atm', 10, 20, '甲乙銀行有限公司', 'Alpha Beta Bank Limited', 'G/F, 10 Des Voeux Road Central', 'atm'),
    ]);
    const a = r.shops.get('aaaaaaaaaa')!;
    const sign = a.s.find((g) => g[9]! >= 0)!;
    const bays = a.b.filter((y) => y[4] === ShopCategory.Bank);
    // 厅 + 柜员机间（连同中间的墙垛）合计 ≥ 6 m
    expect(Math.max(...bays.map((y) => y[2]!)) - Math.min(...bays.map((y) => y[1]!))).toBeGreaterThanOrEqual(600);
    expect(bays.some((y) => y[3] === ShopBayType.LitClosed)).toBe(true);
    expect(bays.some((y) => y[3] === ShopBayType.Atm)).toBe(true);
    expect(bays.every((y) => y[5] === SHOP_CLOSE_NEVER)).toBe(true);
    // 一块招牌横跨银行的几间铺
    expect(a.s.filter((g) => g[9]! >= 0)).toHaveLength(1);
    expect(sign[6]!).toBe(Math.min(...bays.map((y) => y[1]!)) + 10);
    expect(sign[7]!).toBe(Math.max(...bays.map((y) => y[2]!)) - 10);
    expect(r.pois.find((p) => p.cat === 'bank')!.hasAtm).toBe(true);
  });

  it('侧街的铺放在转角回墙上靠转角的一间；判成楼上的商户不占任何铺位', () => {
    const r = run([
      rec('fehd_rl', 34, 20, null, 'KILO GRILL', 'G/F, 5 TEST STREET, CENTRAL'),
      rec('fehd_rl', 10, 20, null, 'LIMA DINING', '2/F, 10 DES VOEUX ROAD CENTRAL'),
      rec('fehd_rl', 10, 20, null, 'MIKE CAFE', addr('A')),
    ]);
    const b = r.shops.get('bbbbbbbbbb')!;
    const sign = b.s.find((g) => g[9]! >= 0)!;
    expect(b.w[sign[11]!]![6]! & SHOP_WALL_FLAG.cornerReturn).toBe(SHOP_WALL_FLAG.cornerReturn);
    expect(b.b[sign[0]!]![1]!).toBeLessThan(400);
    expect(r.stats.namedSideStreet).toBe(1);
    const a = r.shops.get('aaaaaaaaaa')!;
    // 楼上的商户（路段 C1 没有楼上招牌）：没有任何招牌
    expect(a.s.filter((g) => g[9]! >= 0)).toHaveLength(1);
    expect(r.texts).toHaveLength(2);
  });

  it('没有 kit 墙的楼没有 Building.shops；敏感区旁的楼也没有', () => {
    const { shops } = run([]);
    expect([...shops.keys()].sort()).toEqual(['aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc', 'eeeeeeeeee']);
    const tall = building('gggggggggg', 200, 10, 230, 30);
    expect(run([], [...FIXTURE_BUILDINGS, tall]).shops.has('gggggggggg')).toBe(true);
    expect(SignKind.Fascia).toBe(0);
  });
});
