/**
 * R6 铺面：kit 墙、门牌地名册、落楼与判定表（规格 §1.3 第 3–7 步），用 shop-fixture.ts 的小场景（店名全是虚构的）。
 */
import { describe, expect, it } from 'vitest';
import { FIXTURE_BUILDINGS, FIXTURE_RAILS, FIXTURE_ROADS, FIXTURE_TERRAIN, FIXTURE_ZONES, building, rec } from './shop-fixture';
import { buildPois, seriesHit, type Poi } from './shop-pois';
import type { ShopRecord } from './shop-records';
import { SERIES_NAMES } from '../redlines';
import { Track, kitWalls, segmentOf } from './shop-walls';

const scene = { buildings: FIXTURE_BUILDINGS, rails: FIXTURE_RAILS, roads: FIXTURE_ROADS, landmarks: [], sensitive: FIXTURE_ZONES, terrain: FIXTURE_TERRAIN };
const { walls } = kitWalls(scene);
const run = (records: ShopRecord[]): Poi[] =>
  buildPois({ buildings: FIXTURE_BUILDINGS, sensitive: FIXTURE_ZONES, walls, track: new Track(FIXTURE_RAILS), records, snapshotDate: '2026-11-28' }).pois;
const A = 'aaaaaaaaaa';
/** A 楼里一条港府的地下铺：门牌地名册靠它知道「德辅道中 10 号 = A 楼」。 */
const anchor = (): ShopRecord => rec('fehd_rl', 10, 20, '甲乙茶餐廳', 'ALPHA BETA CAFE', 'SHOP A, G/F, ALPHA BUILDING, 10 DES VOEUX ROAD CENTRAL');
const only = (pois: Poi[], en: string): Poi => {
  const hit = pois.filter((p) => p.en === en || p.zh === en);
  expect(hit, en).toHaveLength(1);
  return hit[0]!;
};

describe('kit 墙', () => {
  it('朝轨的墙是 kit 墙；背后被挡住的楼、敏感区 3 m 内的墙不是', () => {
    const main = walls.filter((w) => !w.corner);
    expect(main.map((w) => `${w.building}:${w.edge}`).sort()).toEqual(['aaaaaaaaaa:0', 'bbbbbbbbbb:0', 'cccccccccc:0', 'eeeeeeeeee:0']);
    for (const w of main) {
      expect(w.segment).toBe('C1');
      expect(w.trackDist).toBe(10);
      expect([w.nx, w.ny]).toEqual([0, -1]);
    }
    expect(walls.some((w) => w.building === 'ffffffffff')).toBe(false);
    // D 楼离政府用地 2 m：整面墙排除（敏感区 + 3 m）
    expect(walls.some((w) => w.building === 'dddddddddd')).toBe(false);
  });

  it('转角回墙：凸角拐过去、朝着有名字的街的墙头 8 m，记下那条街', () => {
    const ret = walls.filter((w) => w.corner);
    expect(ret.map((w) => `${w.building}:${w.edge}:${w.s0}-${w.s1}`).sort()).toEqual(['bbbbbbbbbb:1:0-8', 'cccccccccc:3:12-20']);
    for (const w of ret) expect(w.road).toEqual({ zh: '測試街', en: 'Test Street' });
  });

  it('客户端不画的墙不是 kit 墙：共面重合的两面墙只留楼顶高的一面；前后相距 ≤ 0.5 m 的两面只留前面的', () => {
    // G：与 A 完全同一轮廓、更高（裙楼上的塔楼另画一个轮廓）→ A 的墙被共面墙去重藏起来，只有 G 的是 kit 墙
    const g = building('gggggggggg', 0, 10, 20, 30, { height: 900 });
    // H：贴在 B 前面 0.3 m 的一栋矮楼（x 24–34）→ B 的墙在它后面的 10 m 让位
    const h = building('hhhhhhhhhh', 24, 9.7, 34, 10, { height: 60 });
    const w = kitWalls({ ...scene, buildings: [...FIXTURE_BUILDINGS, g, h] });
    const main = w.walls.filter((x) => !x.corner);
    expect(main.some((x) => x.building === 'aaaaaaaaaa')).toBe(false);
    expect(main.filter((x) => x.building === 'gggggggggg').map((x) => [x.edge, x.s0, x.s1])).toEqual([[0, 0, 20]]);
    expect(main.filter((x) => x.building === 'bbbbbbbbbb').map((x) => [x.edge, x.s0, x.s1])).toEqual([[0, 10, 20]]);
    expect(main.filter((x) => x.building === 'hhhhhhhhhh').map((x) => [x.edge, x.s0, x.s1])).toEqual([[0, 0, 10]]);
    expect([w.stats.hiddenDropped, w.stats.overlapClipped]).toEqual([1, 1]);
    // 没有两面 kit 墙落在同一个平面段上
    for (const p of main) {
      for (const q of main) {
        if (p === q || p.building === q.building || Math.abs(p.ay - q.ay) > 0.5) continue;
        const lo = Math.max(p.ax + p.s0, q.ax + q.s0);
        const hi = Math.min(p.ax + p.s1, q.ax + q.s1);
        expect(hi - lo).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it('雨篷：伸到墙前面的每块（包括邻楼的）都压低 kit 顶；只盖一部分、或高低不同时把墙切开；客户端不画的矮雨篷不算', () => {
    // A 楼自己的雨篷盖住 x 0–8（底 8.0 mPD = 离地 4.0 m）；B 楼的一块雨篷伸过来盖住 A 的 x 14–20（底离地 3.0 m）
    const a = { ...FIXTURE_BUILDINGS[0]!, hires: { f: [], c: [[0, 100, 80, 100, 20, 85, 50, 0, 0, 0], [90, 100, 130, 100, 20, 60, 30, 0, 0, 0]] } };
    const b = { ...FIXTURE_BUILDINGS[1]!, hires: { f: [], c: [[140, 100, 440, 100, 20, 75, 50, 0, 0, 0]] } };
    const w = kitWalls({ ...scene, buildings: [a, b, ...FIXTURE_BUILDINGS.slice(2)] });
    const pieces = w.walls.filter((x) => x.building === 'aaaaaaaaaa' && !x.corner).map((x) => [x.s0, x.s1, x.canopyUnderCm]);
    // 中间那块雨篷底只有 5.7 − 4.0 = 1.7 m（< 2.3 m）：客户端不画，不算
    expect(pieces).toEqual([[0, 8, 400], [8, 14, null], [14, 20, 300]]);
    expect(w.walls.filter((x) => x.building === 'bbbbbbbbbb' && !x.corner).map((x) => [x.s0, x.s1, x.canopyUnderCm])).toEqual([[0, 20, 300]]);
    expect(w.stats.canopySplits).toBe(2);
  });

  it('路段按最近轨点的 x；环线上的轨一律是 W', () => {
    expect(['DW', 'SW', 'C1', 'C2', 'A', 'E'].map((s, i) => segmentOf([-500, -100, 100, 500, 1000, 1500][i]!, 'x') === s)).toEqual([true, true, true, true, true, true]);
    expect(segmentOf(100, '27029e8bec')).toBe('W');
  });
});

describe('判定表', () => {
  it('地下 + 电车街：港府记录 → gf_shop；位置贴墙的按点位', () => {
    const p = only(run([anchor()]), 'ALPHA BETA CAFE');
    expect(p.decision).toBe('gf_shop');
    expect(p.building).toBe(A);
    expect(p.zh).toBe('甲乙茶餐廳');
    expect(p.zhFrom).toEqual(p.enFrom);
    expect(p.onTram).toBe(true);
  });

  it('只有 Overture、地址写地下：按地址落楼（绝不按点位）→ gf_likely；地名册里没有这个门牌就不当铺面（D-1）', () => {
    // 点位在 F 楼里（错的），地址是德辅道中 10 号 → 落到 A 楼
    const pois = run([anchor(), rec('overture', 10, 70, null, 'Gamma Shoes', 'G/F, 10 Des Voeux Rd Central', 'fashion'), rec('overture', 10, 20, null, 'Delta Tea', 'G/F, 99 Des Voeux Rd Central', 'cafe_bakery')]);
    const g = only(pois, 'Gamma Shoes');
    expect(g.decision).toBe('gf_likely');
    expect(g.building).toBe(A);
    expect(g.posPrecision).toBe('building');
    const d = only(pois, 'Delta Tea');
    expect([d.decision, d.why]).toEqual(['unknown_floor', 'no_gazetteer']);
  });

  it('只有 Overture 但置信度 < 0.5：不当铺面；两个出处（数据集）互相印证 → gf_shop', () => {
    const pois = run([
      anchor(),
      rec('overture', 10, 20, null, 'Epsilon Books', 'G/F, 10 Des Voeux Rd Central', 'other_shop', { confidence: 0.3 }),
      rec('overture', 10, 20, null, 'Zeta Optical', 'G/F, 10 Des Voeux Rd Central', 'optical', { datasets: ['Microsoft', 'meta'] }),
    ]);
    expect(only(pois, 'Epsilon Books').decision).toBe('stale');
    expect(only(pois, 'Zeta Optical').decision).toBe('gf_shop');
  });

  it('楼层未知不当铺面（D-5）；只有金管局分行（地址点名电车街）算 gf_likely', () => {
    const pois = run([
      anchor(),
      rec('fehd_rl', 10, 20, null, 'ETA NOODLES', '10 DES VOEUX ROAD CENTRAL'),
      // 与茶餐厅同名的银行：不并进茶餐厅（否则会借到它的「地下」）
      rec('hkma_branch', 10, 20, '甲乙銀行有限公司', 'Alpha Beta Bank Limited', '10 Des Voeux Road Central', 'bank'),
      rec('hkma_branch', 10, 20, '丙丁銀行有限公司', 'Gamma Delta Bank Limited', '8 Other Lane, Central', 'bank'),
    ]);
    expect(only(pois, 'ETA NOODLES').decision).toBe('unknown_floor');
    const bank = only(pois, 'Alpha Beta Bank');
    expect([bank.decision, bank.zh, bank.cat]).toEqual(['gf_likely', '甲乙銀行', 'bank']);
    expect(only(pois, 'Gamma Delta Bank').decision).toBe('other_street');
  });

  it('楼上、地库、商场式铺号、港铁站内 → upper_or_basement，永不上地下', () => {
    const pois = run([
      anchor(),
      rec('fehd_rl', 10, 20, null, 'THETA DINING', '3/F, 10 DES VOEUX ROAD CENTRAL'),
      rec('fehd_rl', 10, 20, null, 'IOTA BAR', 'BASEMENT, 10 DES VOEUX ROAD CENTRAL', 'bar'),
      rec('fehd_fl', 10, 20, null, 'KAPPA JUICE', 'SHOP G12, G/F, 10 DES VOEUX ROAD CENTRAL', 'food_shop'),
      rec('fehd_fl', 10, 20, null, 'LAMBDA BUNS', 'SHOP 5, G/F, CENTRAL MTR STATION, 10 DES VOEUX ROAD CENTRAL', 'food_shop'),
    ]);
    for (const n of ['THETA DINING', 'IOTA BAR', 'KAPPA JUICE', 'LAMBDA BUNS']) expect(only(pois, n).decision, n).toBe('upper_or_basement');
  });

  it('侧街的地下铺：楼有朝那条街的转角回墙才放（D-7），放在回墙上；没有就算 other_street（D-6）', () => {
    const pois = run([
      anchor(),
      rec('fehd_rl', 34, 20, null, 'MU GRILL', 'G/F, 5 TEST STREET, CENTRAL'),
      rec('fehd_rl', 10, 20, null, 'NU GRILL', 'G/F, 3 OTHER LANE, CENTRAL'),
      rec('overture', 34, 20, null, 'Xi Grill', 'G/F, 7 Test Street', 'restaurant'),
    ]);
    const mu = only(pois, 'MU GRILL');
    expect(mu.decision).toBe('gf_shop_side_street');
    expect(walls[mu.wall]).toMatchObject({ building: 'bbbbbbbbbb', corner: true });
    expect(only(pois, 'NU GRILL').decision).toBe('other_street');
    // 只有 Overture 的侧街铺：没有可信的落楼依据 → 不放
    expect(only(pois, 'Xi Grill').decision).toBe('other_street');
  });

  it('楼名：名字等于 / 包含附近地址里出现过的楼名 → building_name', () => {
    const pois = run([
      anchor(),
      rec('overture', 10, 20, null, 'Alpha Building', 'G/F, Alpha Building, 10 Des Voeux Rd Central', 'other_shop'),
      rec('overture', 10, 20, null, 'Omicron Tower', 'G/F, 10 Des Voeux Rd Central', 'other_shop'),
    ]);
    // 名称就是地址里的场所名的记录：不可取名
    expect(pois.some((p) => p.en === 'Alpha Building' && p.decision.startsWith('gf'))).toBe(false);
    expect(only(pois, 'Omicron Tower').decision).toBe('building_name');
  });

  it('结业、牌照过期、叠点 / 取整而地址落不了楼 → 丢', () => {
    const STACK = ['Pi Agency', 'Koppa Tutors', 'Sampi Tailor'];
    const stack = STACK.map((n) => rec('overture', 10.1, 20.1, null, n, 'G/F, 55 Other Lane', 'office', { stacked: true }));
    const pois = run([
      anchor(),
      rec('overture', 10, 20, null, 'Rho Deli', 'G/F, 10 Des Voeux Rd Central', 'food_shop', { status: 'permanently_closed' }),
      rec('fehd_rl', 10, 20, null, 'SIGMA KITCHEN', 'SHOP C, G/F, 10 DES VOEUX ROAD CENTRAL', 'restaurant', { expiry: '2025-01-31' }),
      ...stack,
      rec('overture', 10, 20, null, 'Tau Travel', 'G/F, 1 Nathan Rd, Tsim Sha Tsui, Kowloon', 'travel'),
    ]);
    expect(only(pois, 'Rho Deli').decision).toBe('closed');
    expect(only(pois, 'SIGMA KITCHEN').decision).toBe('stale');
    for (const n of STACK) expect(only(pois, n).decision, n).toBe('misplaced');
    expect(only(pois, 'Tau Travel').decision).toBe('misplaced');
  });

  it('Foursquare 的行永不取名（D-2）；游戏系列名一律丢', () => {
    const pois = run([
      anchor(),
      rec('overture', 10, 20, null, 'Upsilon Mart', 'G/F, 10 Des Voeux Rd Central', 'convenience', { nameOk: false, datasets: ['Foursquare'] }),
      rec('fehd_rl', 10, 20, null, `${SERIES_NAMES[0]} Diner`, 'SHOP D, G/F, 10 DES VOEUX ROAD CENTRAL'),
    ]);
    expect(pois.find((p) => p.sources.includes('overture') && p.cat === 'convenience')!.decision).toBe('no_name');
    expect(pois.some((p) => p.decision === 'series_name')).toBe(true);
    expect(seriesHit(`the ${SERIES_NAMES[0]!.toLowerCase()} bar`)).toBe(true);
  });

  it('同一栋楼里同名的记录并成一个商户，逐字段记出处；同一间铺上名字不同的两组只留有牌照的', () => {
    const pois = run([
      anchor(),
      rec('overture', 10, 70, null, 'Alpha Beta Cafe', 'G/F, 10 Des Voeux Rd Central', 'cafe_bakery'),
      rec('fehd_rl', 10, 20, null, 'PHI SUSHI', 'SHOP B, G/F, 10 DES VOEUX ROAD CENTRAL'),
      rec('overture', 10, 20, null, 'Chi Ramen', 'Shop B, G/F, 10 Des Voeux Rd Central', 'restaurant'),
    ]);
    const merged = only(pois, 'ALPHA BETA CAFE');
    expect(merged.sources).toEqual(['fehd_rl', 'overture']);
    expect(merged.zhFrom!.src).toBe('fehd_rl');
    expect(merged.decision).toBe('gf_shop');
    expect(only(pois, 'PHI SUSHI').decision).toBe('gf_shop');
    expect([only(pois, 'Chi Ramen').decision, only(pois, 'Chi Ramen').why]).toEqual(['unknown_floor', 'same premises as a better-documented shop']);
  });

  it('门牌地名册把点位落错楼的记录按地址搬回去（区间按同奇偶展开）', () => {
    const pois = run([
      rec('fehd_rl', 34, 20, null, 'PSI HOUSE OF TEA', 'G/F, 20-24 DES VOEUX ROAD CENTRAL'),
      // 点位落在街上、离 A 楼最近，地址是 22 号 → B 楼
      rec('fehd_fl', 21, 5, null, 'OMEGA BAKERY', 'SHOP 2, G/F, 22 DES VOEUX ROAD CENTRAL', 'cafe_bakery'),
    ]);
    const o = only(pois, 'OMEGA BAKERY');
    expect(o.building).toBe('bbbbbbbbbb');
    expect(o.records[0]!.how).toBe('address');
    expect(o.posPrecision).toBe('building');
  });
});
