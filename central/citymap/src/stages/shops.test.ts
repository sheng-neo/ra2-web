/**
 * R6 铺面招牌图层的集成测试：用仓库里的真实快照构建一次，检查 kit 墙、铺位、夜间状态、招牌与红线（规格 §1.7、§6.5）。
 * 这里不写任何真实店名：要点名的商户一律用出处记录号（来源:记录号）。
 */
import {
  SHOP_BAY_LEN, SHOP_CLOSE_NEVER, SHOP_CLOSE_SEGMENT_RULE, SHOP_SIGN_LEN, SHOP_WALL_FLAG, SHOP_WALL_LEN, SIGN_PROJECT_GAP_CM, SIGN_WORDS, ShopBayType,
  ShopCategory, SignKind, shopBayHash, shopNightState, shopTypeLit, signFaceClass, type Building, type CityFile, type ShopSignsFile,
} from '@central/data';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildCity, type CityBuild } from '../build';
import { OUT_DIR } from '../config';
import { sha256Hex } from '../geo/hash';
import { d7CompanyWord, shopSignHit } from '../redlines';
import { CITY_FILE, packCity, serializeCity } from './pack';
import { GENERIC_REPEAT_M, LIT_TARGET, LUXURY_PODIUMS, NO_INVENTED, PROJECT_GAP_M } from './shop-bays';
import { signText } from './shop-names';
import { recordKey, snapshotIndex } from './shop-records';
import { clientGround, lowTierPartBuildings, streetBodies, streetVisible } from '../geo/client-walls';
import { LOOP_RAILS, SEGMENTS, Track, ZONE_CLEAR_M, normOuterM, pointInRingM, segSegDist, segmentOf, type Segment } from './shop-walls';

let build: CityBuild;
let city: CityFile;
let signs: ShopSignsFile;
let files: Map<string, string>;

beforeAll(async () => {
  build = await buildCity();
  city = build.city;
  files = packCity(city, build.extra);
  signs = JSON.parse(build.extra.shopSigns!.text) as ShopSignsFile;
}, 120_000);

interface WallGeo {
  b: Building;
  row: number[];
  ax: number;
  ay: number;
  tx: number;
  ty: number;
  len: number;
  segment: Segment;
  corner: boolean;
}

/** Building.shops.w 的几何（与客户端相同的环归一）。路段取管线给这面墙定的（调试信息里的 kit 墙；对不上时按墙中点最近的轨点）。 */
function wallsOf(c: CityFile): WallGeo[] {
  const track = new Track(c.rails);
  const segOf = new Map(build.shopsDebug!.walls.map((w) => [`${w.building}:${w.edge}:${Math.round(w.s0 * 100)}`, w.segment]));
  const out: WallGeo[] = [];
  for (const b of c.buildings) {
    if (!b.shops) continue;
    const r = normOuterM(b.footprint.outer)!;
    const n = r.length >> 1;
    for (const row of b.shops.w) {
      const e = row[2]!;
      const j = (e + 1) % n;
      const ax = r[e * 2]!;
      const ay = r[e * 2 + 1]!;
      const len = Math.hypot(r[j * 2]! - ax, r[j * 2 + 1]! - ay);
      const tx = (r[j * 2]! - ax) / len;
      const ty = (r[j * 2 + 1]! - ay) / len;
      const m = (row[3]! + row[4]!) / 200;
      const h = track.nearest(ax + tx * m, ay + ty * m);
      out.push({ b, row, ax, ay, tx, ty, len, segment: segOf.get(`${b.id}:${e}:${row[3]}`) ?? segmentOf(h.x, h.rail), corner: (row[6]! & SHOP_WALL_FLAG.cornerReturn) !== 0 });
    }
  }
  return out;
}

const bayX = (w: WallGeo, bay: readonly number[]): number => w.ax + (w.tx * (bay[1]! + bay[2]!)) / 200;

describe('kit 墙', () => {
  it('统计钉死：候选墙（探针口径：338 面、4,680 m）、客户端不画而裁掉的、最后的墙段数与长度', () => {
    const w = build.shops!.walls;
    // 候选 = 朝轨、视线不被挡、不在敏感区 / 地标旁、够高（与探针同一条规则）
    expect([w.candidates, Math.round(w.candidateMetres)]).toEqual([334, 4664]);
    expect([w.dropSensitive, w.dropLandmark, w.dropLow]).toEqual([2, 0, 4]);
    // 共面墙去重藏起来的（客户端只画楼顶高的一面）、与另一面 kit 墙前后重叠而让位的
    expect([w.hiddenDropped, w.hiddenClipped, Math.round(w.hiddenMetres)]).toEqual([25, 17, 514]);
    expect([w.overlapDropped, w.overlapClipped, Math.round(w.overlapMetres)]).toEqual([5, 2, 28]);
    // 最后的墙段（按雨篷切开之后）
    expect([w.walls, Math.round(w.metres), w.buildings, w.cornerReturns, Math.round(w.cornerMetres)]).toEqual([359, 4121, 190, 112, 711]);
    expect([w.canopySplits, w.canopyWalls, Math.round(w.lowTierHiddenMetres)]).toEqual([53, 250, 0]);
    expect(Object.fromEntries(SEGMENTS.map((s) => [s, [w.perSegment[s].walls, Math.round(w.perSegment[s].metres)]]))).toEqual({
      DW: [59, 558], W: [38, 365], SW: [57, 625], C1: [79, 887], C2: [36, 422], A: [42, 729], E: [48, 535],
    });
    expect(city.buildings.filter((b) => b.shops).length).toBe(190);
    for (const id of LOOP_RAILS) expect(city.rails.some((r) => r.id === id && r.kind === 'tram'), id).toBe(true);
  });

  it('名店裙楼朝德辅道中的那面墙是 kit 墙（回归：探针报告它丢了），整面是名店玻璃墙', () => {
    for (const id of LUXURY_PODIUMS) {
      const walls = wallsOf(city).filter((w) => w.b.id === id);
      const main = walls.filter((w) => !w.corner).sort((a, b) => b.len - a.len)[0]!;
      expect(main.len).toBeGreaterThan(100);
      expect(main.segment).toBe('C2');
      expect(main.row[6]! & SHOP_WALL_FLAG.luxury).toBe(SHOP_WALL_FLAG.luxury);
      // 整条边都是 kit 墙（按雨篷切成几段也连在一起）
      const pieces = walls.filter((w) => !w.corner && w.row[2] === main.row[2]).sort((a, b) => a.row[3]! - b.row[3]!);
      expect(pieces[0]!.row[3]).toBe(0);
      expect(pieces[pieces.length - 1]!.row[4]!).toBe(Math.round(main.len * 100));
      for (let i = 1; i < pieces.length; i++) expect(pieces[i]!.row[3]).toBe(pieces[i - 1]!.row[4]);
      const rows = new Set(pieces.map((w) => main.b.shops!.w.indexOf(w.row)));
      const bays = main.b.shops!.b.filter((y) => rows.has(y[0]!));
      expect(bays.length).toBeGreaterThan(5);
      expect(bays.every((y) => y[3] === ShopBayType.LuxuryGlass || y[3] === ShopBayType.Solid)).toBe(true);
      expect(bays.filter((y) => y[3] === ShopBayType.LuxuryGlass).length).toBeGreaterThan(bays.length * 0.7);
    }
  });

  it('没有藏起来的 kit 墙：每一段都在客户端街面高度真正画出来的墙上（HIGH 与 LOW 两档的画法），kit 顶不高过画出来的墙', () => {
    const ground = clientGround(build.terrain.grid);
    const lowParts = lowTierPartBuildings(city.buildings);
    const tiers = [streetBodies(city.buildings, ground), streetBodies(city.buildings, ground, (b) => lowParts.has(b.id))];
    let walls = 0;
    city.buildings.forEach((b, bi) => {
      for (const row of b.shops?.w ?? []) {
        walls++;
        for (const t of tiers) {
          const vis = streetVisible(t.walls[bi]!, row[2]!, t.cutsOf);
          // 这一段 [s0, s1]（cm）整个落在某一段可见的墙里，且那段墙至少画到 kit 顶
          const hit = vis.find(([a, c]) => a * 10 <= row[3]! + 1 && c * 10 >= row[4]! - 1);
          expect(hit, `${b.id} 边 ${row[2]} [${row[3]}, ${row[4]}]`).toBeDefined();
          expect(row[5]!, `${b.id} 边 ${row[2]} kit 顶`).toBeLessThanOrEqual(hit![2] * 10 + 1);
        }
      }
    });
    expect(walls).toBe(359 + 112);
  });

  it('没有重叠的 kit 墙：不同楼的两段 kit 墙不会平行、前后相距 ≤ 0.4 m 又沿墙重叠 > 0.5 m（WP2 的判据）', () => {
    const geo = wallsOf(city);
    let pairs = 0;
    for (let i = 0; i < geo.length; i++) {
      for (let j = i + 1; j < geo.length; j++) {
        const a = geo[i]!;
        const b = geo[j]!;
        if (a.b === b.b || Math.abs(a.ax - b.ax) > 150 || Math.abs(a.ay - b.ay) > 150) continue;
        if (a.tx * b.tx + a.ty * b.ty < 0.95) continue;
        const [as0, as1, bs0, bs1] = [a.row[3]! / 100, a.row[4]! / 100, b.row[3]! / 100, b.row[4]! / 100];
        const mx = b.ax + (b.tx * (bs0 + bs1)) / 2 - a.ax;
        const my = b.ay + (b.ty * (bs0 + bs1)) / 2 - a.ay;
        if (Math.abs(mx * a.ty - my * a.tx) > 0.4) continue;
        const along = (x: number, y: number): number => (x - a.ax) * a.tx + (y - a.ay) * a.ty;
        const p = along(b.ax + b.tx * bs0, b.ay + b.ty * bs0);
        const q = along(b.ax + b.tx * bs1, b.ay + b.ty * bs1);
        if (Math.min(as1, Math.max(p, q)) - Math.max(as0, Math.min(p, q)) > 0.5) pairs++;
      }
    }
    expect(pairs).toBe(0);
  });

  it('kit 顶在客户端会画的每块雨篷底下：伸到这段墙前面的雨篷（包括邻楼的）里最低的底 ≥ kit 顶 + 5 cm', () => {
    const ground = clientGround(build.terrain.grid);
    const thick = (cm: number): number => Math.max(2.5, Math.min(14, cm / 10));
    // 客户端会画的雨篷（canopy-fit：底离外沿中点处的地面 ≥ 2.3 m）：贴墙边两端（米）、伸出（米）、底面高程（dm）
    const canopies: { x0: number; y0: number; x1: number; y1: number; depth: number; under: number }[] = [];
    for (const b of city.buildings) {
      for (const c of b.hires?.c ?? []) {
        const [x0, y0, x1, y1, depth, zTop, th] = c as [number, number, number, number, number, number, number];
        const L = Math.hypot(x1 - x0, y1 - y0);
        const under = zTop - thick(th);
        if ((under - ground((x0 + x1) / 2 + ((y1 - y0) / L) * depth, (y0 + y1) / 2 - ((x1 - x0) / L) * depth)) / 10 < 2.3) continue;
        canopies.push({ x0: x0 / 10, y0: y0 / 10, x1: x1 / 10, y1: y1 / 10, depth: depth / 10, under });
      }
    }
    expect(canopies.length).toBeGreaterThan(300);
    const bodies = streetBodies(city.buildings, ground);
    let covered = 0;
    city.buildings.forEach((b, bi) => {
      if (!b.shops) return;
      const low = bodies.walls[bi]!.low;
      for (const w of wallsOf(city).filter((x) => x.b === b)) {
        const [s0, s1] = [w.row[3]! / 100, w.row[4]! / 100];
        let lowest = Infinity;
        for (const c of canopies) {
          // 与这面墙平行、贴墙边离墙线 ≤ 0.6 m（墙前或墙后）、沿墙与这一段重叠 ≥ 0.3 m 的雨篷
          const L = Math.hypot(c.x1 - c.x0, c.y1 - c.y0);
          if (Math.abs(((c.x1 - c.x0) * w.tx + (c.y1 - c.y0) * w.ty) / L) < 0.95) continue;
          const off = (x: number, y: number): number => (x - w.ax) * w.ty - (y - w.ay) * w.tx;
          const at = (x: number, y: number): number => (x - w.ax) * w.tx + (y - w.ay) * w.ty;
          const o0 = off(c.x0, c.y0);
          const o1 = off(c.x1, c.y1);
          // 雨篷朝这面墙的外侧伸（同向），贴墙边在墙线上或墙后不超过它的深度
          const outward = ((c.y1 - c.y0) / L) * w.ty + (-(c.x1 - c.x0) / L) * -w.tx;
          if (outward < 0.9 || Math.max(o0, o1) > 0.4 || Math.min(o0, o1) < -(c.depth - 0.2)) continue;
          const a = Math.min(at(c.x0, c.y0), at(c.x1, c.y1));
          const e = Math.max(at(c.x0, c.y0), at(c.x1, c.y1));
          if (Math.min(e, s1) - Math.max(a, s0) < 0.3) continue;
          lowest = Math.min(lowest, (c.under - low) * 10);
        }
        if (!Number.isFinite(lowest)) continue;
        covered++;
        expect(w.row[5]!, `${b.id} 边 ${w.row[2]} [${w.row[3]}, ${w.row[4]}]：kit 顶 ${w.row[5]} cm，雨篷底 ${Math.round(lowest)} cm`).toBeLessThanOrEqual(lowest - 4.5);
        expect(w.row[6]! & SHOP_WALL_FLAG.canopy).toBe(SHOP_WALL_FLAG.canopy);
      }
    });
    expect(covered).toBeGreaterThan(200);
  });

  it('敏感区内及 3 m 内没有 kit 墙；kit 墙不紧贴地标；地标本身没有', () => {
    const zones = city.zones.sensitive.map((z) => normOuterM(z.area.outer)!);
    const lms = city.landmarks.map((l) => normOuterM(l.footprint.outer)!);
    for (const w of wallsOf(city)) {
      const s0 = w.row[3]! / 100;
      const s1 = w.row[4]! / 100;
      const [x0, y0, x1, y1] = [w.ax + w.tx * s0, w.ay + w.ty * s0, w.ax + w.tx * s1, w.ay + w.ty * s1];
      for (const z of zones) {
        expect(pointInRingM(z, (x0 + x1) / 2, (y0 + y1) / 2), w.b.id).toBe(false);
        const n = z.length >> 1;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          expect(segSegDist(x0, y0, x1, y1, z[i * 2]!, z[i * 2 + 1]!, z[j * 2]!, z[j * 2 + 1]!), w.b.id).toBeGreaterThan(ZONE_CLEAR_M);
        }
      }
      // 与客户端 facesLandmark 相同：墙的四分点往外 0.5 / 1.5 m 不在地标轮廓里
      for (const t of [0.25, 0.5, 0.75]) {
        for (const d of [0.5, 1.5]) {
          const x = x0 + (x1 - x0) * t + w.ty * d;
          const y = y0 + (y1 - y0) * t - w.tx * d;
          expect(lms.some((l) => pointInRingM(l, x, y)), w.b.id).toBe(false);
        }
      }
    }
  });
});

describe('Building.shops 的结构', () => {
  it('墙、铺位、招牌的行都是整数、长度对；铺位在墙的范围里、按 s 排、互不重叠；引用都有效', () => {
    for (const b of city.buildings) {
      const s = b.shops;
      if (!s) continue;
      const n = normOuterM(b.footprint.outer)!.length >> 1;
      for (const w of s.w) {
        expect(w.length).toBe(SHOP_WALL_LEN);
        expect(w.every(Number.isInteger)).toBe(true);
        expect([w[0], w[1]]).toEqual([0, 0]);
        expect(w[2]!).toBeLessThan(n);
        expect(w[4]! - w[3]!).toBeGreaterThanOrEqual(150);
        expect(w[5]!).toBeGreaterThanOrEqual(220);
        expect(w[5]!).toBeLessThanOrEqual(650);
      }
      let prev = [-1, -1];
      s.b.forEach((y, i) => {
        expect(y.length).toBe(SHOP_BAY_LEN);
        expect(y.every(Number.isInteger)).toBe(true);
        const w = s.w[y[0]!]!;
        expect(y[1]!).toBeGreaterThanOrEqual(w[3]!);
        expect(y[2]!).toBeLessThanOrEqual(w[4]!);
        expect(y[2]! - y[1]!).toBeGreaterThanOrEqual(100);
        if (prev[0] === y[0]) expect(y[1]!, `${b.id} 铺位 ${i}`).toBeGreaterThanOrEqual(prev[1]!);
        prev = [y[0]!, y[2]!];
        expect(y[7]!).toBeGreaterThanOrEqual(0);
        expect(y[7]!).toBeLessThan(65536);
        expect(y[9]! === -1 || (y[9]! >= 0 && y[9]! < s.s.length && s.s[y[9]!]![0] === i)).toBe(true);
      });
      for (const g of s.s) {
        expect(g.length).toBe(SHOP_SIGN_LEN);
        expect(g.every(Number.isInteger)).toBe(true);
        expect(g[0]! >= -1 && g[0]! < s.b.length).toBe(true);
        expect(g[11]! >= 0 && g[11]! < s.w.length).toBe(true);
        if (g[0]! >= 0) expect(s.b[g[0]!]![0]).toBe(g[11]);
        expect(g[5]!).toBeGreaterThan(g[4]!);
        expect(g[7]!).toBeGreaterThan(g[6]!);
        expect(g[9]! < signs.texts.length && g[10]! < SIGN_WORDS.length).toBe(true);
        expect(g[9]! >= 0 && g[10]! >= 0).toBe(false);
        const projecting = g[1] === SignKind.ProjectingVertical || g[1] === SignKind.ProjectingHorizontal || g[1] === SignKind.ProjectingSmall;
        if (projecting) {
          // 伸出式招牌：真名、底不低于 4.9 m（高过巴士净空）、不超过 8 m
          expect(g[9]!).toBeGreaterThanOrEqual(0);
          expect(g[4]!).toBeGreaterThanOrEqual(490);
          expect(g[5]!).toBeLessThanOrEqual(800);
          expect(g[8]!).toBeGreaterThan(SIGN_PROJECT_GAP_CM);
        } else {
          // 贴墙招牌在 kit 顶之下；kit 顶 < 2.6 m 的墙段（雨篷很低）没有招牌
          expect(g[5]!, b.id).toBeLessThan(s.w[g[11]!]![5]!);
          expect(s.w[g[11]!]![5]!).toBeGreaterThanOrEqual(260);
          expect(g[4]!).toBeGreaterThanOrEqual(215);
        }
      }
    }
  });

  it('central.json 里没有任何店名：序列化通过红线检查，店名字串不在文件里', () => {
    const text = files.get(CITY_FILE)!;
    expect(() => serializeCity(city)).not.toThrow();
    for (const t of signs.texts) {
      if (t.zh && [...t.zh].length >= 2) expect(text.includes(t.zh), t.zhFrom?.id).toBe(false);
      if (t.en && t.en.length >= 6) expect(text.includes(JSON.stringify(t.en)), t.enFrom?.id).toBe(false);
    }
  });
});

describe('有名字的铺', () => {
  it('统计钉死：上墙的真名、出处、被丢掉的原因', () => {
    const s = build.shops!;
    expect({ confirmed: s.bays.namedConfirmed, likely: s.bays.namedLikely, sideStreet: s.bays.namedSideStreet }).toEqual(GOLDEN.named);
    expect({ texts: s.texts, zh: s.textsZh, en: s.textsEn, projecting: s.bays.projecting, upper: s.bays.projectingUpper }).toEqual(GOLDEN.texts);
    expect({ generic: s.bays.generic, textless: s.bays.textless, lobbies: s.bays.lobbies, bays: s.bays.bays }).toEqual(GOLDEN.fill);
    expect(s.placedBySource).toEqual(GOLDEN.bySource);
    expect(s.dropped).toEqual(GOLDEN.dropped);
    expect(Object.fromEntries(SEGMENTS.map((k) => [k, s.bays.perSegment[k].named]))).toEqual(GOLDEN.perSegment);
    expect(signs.texts.length).toBe(s.texts);
    // 判定表（探针：2,208 个商户；gf_shop 161、gf_likely 16、侧街 39、楼上 594、别的街 429、楼层未知 826、楼名 61、错位 73、结业 / 过期 2）
    expect(s.pois.pois).toBe(2585);
    expect(s.pois.decisions).toEqual({
      gf_shop: 88, gf_likely: 30, gf_shop_side_street: 5, upper_or_basement: 857, other_street: 442, unknown_floor: 821, building_name: 61, misplaced: 109,
      stale: 11, closed: 1, no_name: 159, atm: 1,
    });
    expect(s.pois.gazetteer).toEqual({ government: 238, withOvertureMajority: 353 });
    expect([s.pois.relocated, s.pois.candidates, s.pois.corridorRecords]).toEqual([716, 3695, 3071]);
    expect(s.pois.input).toEqual({ fehd_rl: 1497, fehd_fl: 525, fehd_ll: 1283, hkma_branch: 97, hkma_atm: 121, dh_asp: 23, had_hotel: 72, overture: 14596 });
    expect([s.bays.r4Bays, Math.round(s.bays.r4BayMetres), Math.round(s.bays.namedMetres), s.redlineFields, s.bays.upperCandidates]).toEqual([340, 1264, 679, 9, 10]);
  });

  it('一间铺一个名字；每条名字至少用在一块招牌上；银行的铺面 ≥ 6 m（并两间时合计）', () => {
    const used = new Set<number>();
    const banks: number[] = [];
    for (const b of city.buildings) {
      const s = b.shops;
      if (!s) continue;
      const fascia = new Map<number, number[]>();
      s.s.forEach((g) => {
        if (g[9]! < 0) return;
        used.add(g[9]!);
        if (g[0]! >= 0 && g[1] !== SignKind.ProjectingVertical && g[1] !== SignKind.ProjectingHorizontal) (fascia.get(g[0]!) ?? fascia.set(g[0]!, []).get(g[0]!)!).push(g[9]!);
      });
      for (const [bay, texts] of fascia) expect(texts.length, `${b.id} 铺位 ${bay}`).toBe(1);
      // 同一条名字的横招牌在一栋楼里只有一块
      const seen = new Set<number>();
      for (const [, texts] of fascia) {
        expect(seen.has(texts[0]!)).toBe(false);
        seen.add(texts[0]!);
      }
      for (const g of s.s) {
        if (g[9]! < 0 || g[0]! < 0 || s.b[g[0]!]![4] !== ShopCategory.Bank || g[1] !== SignKind.Fascia) continue;
        const kinds = new Set([ShopBayType.LitClosed, ShopBayType.Atm] as number[]);
        if (s.b[g[0]!]![3] === ShopBayType.Atm) continue; // 独立的柜员机间
        // 这块招牌盖住的铺位（厅 + 柜员机间）合计宽度
        const mine = s.b.filter((y) => y[0] === g[11] && kinds.has(y[3]!) && y[1]! >= g[6]! - 20 && y[2]! <= g[7]! + 20);
        const span = Math.max(...mine.map((y) => y[2]!)) - Math.min(...mine.map((y) => y[1]!));
        expect(span, `${b.id} 银行`).toBeGreaterThanOrEqual(BANK_MIN_CM);
        banks.push(span);
      }
    }
    expect(banks.length).toBeGreaterThan(15);
    expect(banks.filter((w) => w < 600).length).toBeLessThanOrEqual(1);
    expect(used.size).toBe(signs.texts.length);
  });

  it('侧街的铺在转角回墙上；楼上的商户只有高处的伸出招牌，从不占地下的铺位', () => {
    const d = build.shopsDebug!;
    const textOf = new Map(d.placed.map((pi, t) => [pi, t]));
    let side = 0;
    let upper = 0;
    for (const [pi, t] of textOf) {
      const p = d.pois[pi]!;
      const b = city.buildings.find((x) => x.id === p.building)!;
      const rows = b.shops!.s.filter((g) => g[9] === t);
      expect(rows.length).toBeGreaterThan(0);
      if (p.decision === 'gf_shop_side_street') {
        side++;
        for (const g of rows) expect(b.shops!.w[g[11]!]![6]! & SHOP_WALL_FLAG.cornerReturn).toBe(SHOP_WALL_FLAG.cornerReturn);
      } else if (p.decision === 'upper_or_basement') {
        upper++;
        expect(p.floor).toBe('upper');
        for (const g of rows) {
          expect(g[0]).toBe(-1);
          expect([SignKind.ProjectingVertical, SignKind.ProjectingHorizontal] as number[]).toContain(g[1]);
          expect(g[4]!).toBeGreaterThanOrEqual(490);
        }
      } else expect(['gf_shop', 'gf_likely']).toContain(p.decision);
    }
    expect(side).toBe(GOLDEN.named.sideStreet);
    expect(upper).toBe(GOLDEN.texts.upper);
    // 判成楼上 / 地库 / 楼层未知 / 别的街的商户，没有一条名字出现在带铺位的招牌上
    for (const [pi, t] of textOf) {
      if (d.pois[pi]!.decision.startsWith('gf_')) continue;
      for (const b of city.buildings) for (const g of b.shops?.s ?? []) if (g[9] === t) expect(g[0]).toBe(-1);
    }
  });

  it('准确率（照片核对过的商户，按出处记录号钉死）：9 家在对的楼的地下；楼上的商户没有地下铺面', () => {
    const d = build.shopsDebug!;
    const placed = new Set(d.placed);
    const find = (key: string) => d.pois.map((p, i) => ({ p, i })).filter(({ p }) => p.records.some((r) => `${r.src}:${r.id}` === key));
    for (const [key, building] of ACCURACY_GF) {
      const hit = find(key).filter(({ p, i }) => placed.has(i) && (p.decision === 'gf_shop' || p.decision === 'gf_likely') && p.building === building);
      expect(hit.length, key).toBe(1);
    }
    for (const key of ACCURACY_UPPER) {
      for (const { p } of find(key)) expect(p.decision.startsWith('gf_'), key).toBe(false);
    }
  });

  it('伸出式招牌彼此 ≥ 6 m；只在上环 / 西港城 / 德辅道西 / 湾仔；走廊上没有通用字的伸出招牌', () => {
    const pts: [number, number][] = [];
    const geo = wallsOf(city);
    for (const b of city.buildings) {
      for (const g of b.shops?.s ?? []) {
        if (g[1] !== SignKind.ProjectingVertical && g[1] !== SignKind.ProjectingHorizontal) continue;
        const w = geo.find((x) => x.b === b && x.row === b.shops!.w[g[11]!])!;
        expect(['SW', 'W', 'DW', 'E']).toContain(w.segment);
        expect(g[10]).toBe(-1);
        const s = (g[6]! + g[7]!) / 200;
        pts.push([w.ax + w.tx * s, w.ay + w.ty * s]);
      }
    }
    expect(pts.length).toBe(GOLDEN.texts.projecting + GOLDEN.texts.upper);
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) expect(Math.hypot(pts[i]![0] - pts[j]![0], pts[i]![1] - pts[j]![1])).toBeGreaterThanOrEqual(PROJECT_GAP_M);
  });
});

describe('填空与夜间状态', () => {
  it('通用字：白名单里的词、同一侧 40 m 内不重复；中环东与金钟道不编铺（没有通用字、没有无字灯箱、没有普通无名铺）', () => {
    const geo = wallsOf(city);
    const at: { word: number; x: number; y: number; nx: number; ny: number }[] = [];
    for (const w of geo) {
      const s = w.b.shops!;
      const wi = s.w.indexOf(w.row);
      for (const g of s.s) {
        if (g[11] !== wi) continue;
        if (NO_INVENTED.has(w.segment)) {
          expect(g[10], `${w.b.id} 通用字`).toBe(-1);
          expect(g[1]).not.toBe(SignKind.TextlessBox);
        }
        if (g[10]! < 0) continue;
        expect(g[9]).toBe(-1);
        expect(g[1]).toBe(SignKind.Fascia + (g[2] === 1 ? 1 : 0));
        const m = (g[6]! + g[7]!) / 200;
        at.push({ word: g[10]!, x: w.ax + w.tx * m, y: w.ay + w.ty * m, nx: w.ty, ny: -w.tx });
      }
      if (NO_INVENTED.has(w.segment)) for (const y of s.b) if (y[0] === wi) expect(y[5] === SHOP_CLOSE_SEGMENT_RULE, w.b.id).toBe(false);
    }
    expect(at.length).toBe(GOLDEN.fill.generic);
    for (let i = 0; i < at.length; i++) {
      for (let j = i + 1; j < at.length; j++) {
        const [a, b] = [at[i]!, at[j]!];
        if (a.word === b.word && a.nx * b.nx + a.ny * b.ny > 0.5) expect(Math.hypot(a.x - b.x, a.y - b.y), SIGN_WORDS[a.word]).toBeGreaterThanOrEqual(GENERIC_REPEAT_M);
      }
    }
  });

  it('无名亮铺里：通用字约 35 %、无字灯箱约 35 %、不挂约 30 %（各 ±10 pp）', () => {
    let generic = 0;
    let textless = 0;
    let none = 0;
    for (const b of city.buildings) {
      const s = b.shops;
      if (!s) continue;
      s.b.forEach((y, i) => {
        if (y[5] !== SHOP_CLOSE_SEGMENT_RULE || y[2]! - y[1]! < 200) return;
        const g = s.s.find((x) => x[0] === i);
        if (!g) none++;
        else if (g[10]! >= 0) generic++;
        else if (g[1] === SignKind.TextlessBox) textless++;
      });
    }
    const n = generic + textless + none;
    expect(n).toBeGreaterThan(200);
    expect(Math.abs(generic / n - 0.35)).toBeLessThan(0.1);
    expect(Math.abs(textless / n - 0.35)).toBeLessThan(0.1);
    expect(Math.abs(none / n - 0.3)).toBeLessThan(0.1);
  });

  /** 朝轨的墙上，钟点 clock 时各类型的长度占比（分母 = 墙长）。 */
  function mix(clock: number): Record<Segment, { lit: number; types: Record<number, number> }> {
    const acc = Object.fromEntries(SEGMENTS.map((s) => [s, { len: 0, lit: 0, types: {} as Record<number, number> }])) as Record<Segment, { len: number; lit: number; types: Record<number, number> }>;
    for (const w of wallsOf(city)) {
      if (w.corner) continue;
      const a = acc[w.segment];
      a.len += (w.row[4]! - w.row[3]!) / 100;
      const wi = w.b.shops!.w.indexOf(w.row);
      for (const y of w.b.shops!.b) {
        if (y[0] !== wi) continue;
        const st = shopNightState(y, clock, bayX(w, y));
        const m = (y[2]! - y[1]!) / 100;
        if (st.lit) a.lit += m;
        a.types[st.type] = (a.types[st.type] ?? 0) + m;
      }
    }
    return Object.fromEntries(SEGMENTS.map((s) => [s, { lit: acc[s].lit / acc[s].len, types: Object.fromEntries(Object.entries(acc[s].types).map(([t, m]) => [t, m / acc[s].len])) }])) as never;
  }

  it('亮铺长度占比落在 route-facts §2 的区间里：上环 60–70 %、中环西 40–50 %（20:00），中环东 20–35 %（21:30），金钟道 60–70 %', () => {
    const at20 = mix(20);
    const at2130 = mix(21.5);
    expect(at20.SW.lit).toBeGreaterThanOrEqual(0.6);
    expect(at20.SW.lit).toBeLessThanOrEqual(0.7);
    expect(at20.C1.lit).toBeGreaterThanOrEqual(0.4);
    expect(at20.C1.lit).toBeLessThanOrEqual(0.5);
    expect(at2130.C2.lit).toBeGreaterThanOrEqual(0.2);
    expect(at2130.C2.lit).toBeLessThanOrEqual(0.35);
    expect(at20.A.lit).toBeGreaterThanOrEqual(0.6);
    expect(at20.A.lit).toBeLessThanOrEqual(0.7);
    // 其余路段没有实测区间：贴着设定的目标（±3 pp）
    for (const s of ['DW', 'W', 'E'] as const) expect(Math.abs(at20[s].lit - LIT_TARGET[s]), s).toBeLessThan(0.03);
    // 越晚越暗（中环东 / 金钟道是整夜亮的大堂与商场玻璃，基本不变）
    const at23 = mix(23);
    for (const s of ['DW', 'W', 'SW', 'C1', 'E'] as const) {
      expect(at2130[s].lit, s).toBeLessThan(at20[s].lit);
      expect(at23[s].lit, s).toBeLessThan(at2130[s].lit - 0.08);
    }
  });

  it('德辅道中（上环 + 中环西）20:00 的铺面类型配比在 route-facts §2 的区间 ±10 pp 内', () => {
    const at20 = mix(20);
    const len = { SW: build.shops!.walls.perSegment.SW.metres, C1: build.shops!.walls.perSegment.C1.metres };
    const share = (types: readonly number[]): number =>
      (['SW', 'C1'] as const).reduce((n, s) => n + types.reduce((m, t) => m + (at20[s].types[t] ?? 0), 0) * len[s], 0) / (len.SW + len.C1);
    const open = share([ShopBayType.LitShop]);
    const litClosed = share([ShopBayType.LitClosed, ShopBayType.Atm, ShopBayType.Lobby]);
    const shutter = share([ShopBayType.Shutter]);
    const grille = share([ShopBayType.Grille]);
    const dark = share([ShopBayType.Dark]);
    expect([open >= 0.15, open <= 0.55], `open ${open}`).toEqual([true, true]);
    expect([litClosed >= 0.05, litClosed <= 0.35], `lit-closed ${litClosed}`).toEqual([true, true]);
    expect([shutter >= 0.05, shutter <= 0.4], `shutter ${shutter}`).toEqual([true, true]);
    expect([grille >= 0, grille <= 0.2], `grille ${grille}`).toEqual([true, true]);
    expect([dark >= 0, dark <= 0.25], `dark ${dark}`).toEqual([true, true]);
    // 本身就在区间里的几项（不靠 ±10 pp 的余量）
    expect(open).toBeGreaterThanOrEqual(0.25);
    expect(open).toBeLessThanOrEqual(0.45);
    expect(shutter).toBeGreaterThanOrEqual(0.15);
    expect(grille).toBeGreaterThanOrEqual(0.05);
    expect(dark).toBeGreaterThanOrEqual(0.1);
  });

  it('有名字的铺按类别的时间窗关门；无名铺用路段规则；静态的类型不关', () => {
    const WINDOW: Partial<Record<number, [number, number]>> = {
      [ShopCategory.Restaurant]: [2200, 2400], [ShopCategory.ChaChaanTeng]: [2200, 2400], [ShopCategory.FastFood]: [2200, 2400], [ShopCategory.Bar]: [2400, 2600],
      [ShopCategory.Supermarket]: [2200, 2300], [ShopCategory.PharmacyCosmetics]: [2200, 2300], [ShopCategory.Fashion]: [2100, 2200],
      [ShopCategory.Electronics]: [2100, 2200], [ShopCategory.CafeBakery]: [2000, 2200], [ShopCategory.FoodShop]: [2000, 2200],
      [ShopCategory.JewelleryWatch]: [2100, 2200], [ShopCategory.DeptStore]: [2200, 2200], [ShopCategory.MoneyExchange]: [2000, 2100],
      [ShopCategory.RealEstate]: [2000, 2100], [ShopCategory.DriedSeafood]: [1900, 2000], [ShopCategory.Pawn]: [1900, 2000],
      [ShopCategory.Clinic]: [1800, 1800], [ShopCategory.Beauty]: [1800, 1800], [ShopCategory.Office]: [1800, 1800],
      [ShopCategory.Bank]: [SHOP_CLOSE_NEVER, SHOP_CLOSE_NEVER], [ShopCategory.Hotel]: [SHOP_CLOSE_NEVER, SHOP_CLOSE_NEVER],
      [ShopCategory.Convenience]: [SHOP_CLOSE_NEVER, SHOP_CLOSE_NEVER],
    };
    let named = 0;
    for (const b of city.buildings) {
      const s = b.shops;
      if (!s) continue;
      s.b.forEach((y, i) => {
        const sign = s.s.find((g) => g[0] === i && g[9]! >= 0);
        const type = y[3]!;
        if (sign && type !== ShopBayType.LuxuryGlass) {
          named++;
          const win = WINDOW[y[4]!];
          if (win) {
            expect(y[5]!, `${b.id} 类别 ${y[4]}`).toBeGreaterThanOrEqual(win[0]);
            expect(y[5]!).toBeLessThanOrEqual(win[1]);
          }
          expect(y[5]).not.toBe(SHOP_CLOSE_SEGMENT_RULE);
          // 银行：厅整夜亮；柜员机间整夜亮
          if (y[4] === ShopCategory.Bank) expect([ShopBayType.LitClosed, ShopBayType.Atm] as number[]).toContain(type);
        }
        if (([ShopBayType.Shutter, ShopBayType.Dark, ShopBayType.Solid, ShopBayType.Lobby, ShopBayType.Atm, ShopBayType.LitClosed, ShopBayType.Grille, ShopBayType.MallGlass] as number[]).includes(type) && !sign) {
          expect(y[5], `${b.id} 静态类型 ${type}`).toBe(SHOP_CLOSE_NEVER);
        }
        // 状态函数：关门前后类型与亮暗自洽
        const early = shopNightState(y, 18.5, 0);
        const late = shopNightState(y, 25.9, 0);
        expect(early.lit).toBe(shopTypeLit(early.type));
        if (y[5] === SHOP_CLOSE_NEVER) expect(late).toEqual(early);
        if (y[5]! > 1900 && y[5]! < 2590) expect([early.open, late.open]).toEqual([true, false]);
      });
    }
    expect(named).toBeGreaterThan(100);
    expect(shopBayHash(1234, 71)).toBeCloseTo(shopBayHash(1234, 71), 12);
  });

  it('牌面配比：上环、中环西的有字横招牌里白 / 金 / 深 / 彩各在 35 / 20 / 20 / 25 % 的 ±10 pp 内', () => {
    const geo = wallsOf(city);
    for (const seg of ['SW', 'C1'] as const) {
      const count: Record<string, number> = { white: 0, gold: 0, dark: 0, saturated: 0 };
      for (const w of geo) {
        if (w.segment !== seg || w.corner) continue;
        const wi = w.b.shops!.w.indexOf(w.row);
        for (const g of w.b.shops!.s) {
          if (g[11] !== wi || (g[9]! < 0 && g[10]! < 0) || g[1] === SignKind.ProjectingVertical || g[1] === SignKind.ProjectingHorizontal) continue;
          count[signFaceClass(g[2]!)]!++;
        }
      }
      const n = Object.values(count).reduce((a, b) => a + b, 0);
      expect(n).toBeGreaterThan(30);
      for (const [cls, target] of [['white', 0.35], ['gold', 0.2], ['dark', 0.2], ['saturated', 0.25]] as const) {
        expect(Math.abs(count[cls]! / n - target), `${seg} ${cls} ${count[cls]}/${n}`).toBeLessThanOrEqual(0.1);
      }
    }
  });
});

describe('招牌文字副文件与红线（D7）', () => {
  it('每条名字：出处在快照里、与 signText(记录的原始名称) 逐字相同、不含楼名 / 地标名 / 系列名；Foursquare 的行不取名', () => {
    const index = snapshotIndex(build.shopsDebug!.records);
    let exempt = 0;
    for (const t of signs.texts) {
      for (const f of ['zh', 'en'] as const) {
        const v = t[f];
        const from = f === 'zh' ? t.zhFrom : t.enFrom;
        expect(v === undefined).toBe(from === undefined);
        if (v === undefined || !from) continue;
        const rec = index.get(recordKey(from.src, from.id))!;
        expect(rec, `${from.src}:${from.id}`).toBeDefined();
        expect(rec.nameOk).toBe(true);
        expect(signText(f, rec[f]!)).toBe(v);
        expect(shopSignHit(v), `${from.src}:${from.id}`).toBeUndefined();
        expect(city.meta.shops!.sources).toContain(from.src);
        if (d7CompanyWord(v)) exempt++;
      }
      expect(t.zh ?? t.en).toBeTruthy();
    }
    expect(exempt).toBe(city.meta.shops!.d7Exempt);
    expect(exempt).toBe(GOLDEN.d7Exempt);
    // 取名的 Overture 行没有一条来自 Foursquare
    for (const t of signs.texts) {
      for (const from of [t.zhFrom, t.enFrom]) if (from?.src === 'overture') expect(index.get(recordKey(from.src, from.id))!.datasets).not.toContain('Foursquare');
    }
  });

  it('楼名不上招牌：上墙的名字都不等于 / 不包含快照地址里附近的楼名（判定阶段丢掉的数钉在统计里）', () => {
    expect(build.shops!.dropped.building_name).toBe(GOLDEN.dropped.building_name);
    for (const t of signs.texts) for (const v of [t.zh, t.en]) if (v) expect(/大廈$|大樓$|商場$|\b(?:building|tower|mansion|arcade|mall)$/i.test(v.trim()), v).toBe(false);
  });

  it('通用字（D7-5）：都在白名单里、1–4 个汉字、不是快照里任何商户的中文名', () => {
    const names = new Map<string, number>();
    for (const r of build.shopsDebug!.records) {
      for (const raw of new Set([r.rawZh, r.rawEn])) {
        if (!raw) continue;
        const zh = signText('zh', raw).replace(/\s+/g, '');
        if (zh) names.set(zh, (names.get(zh) ?? 0) + 1);
      }
    }
    expect(names.size).toBeGreaterThan(1500);
    expect(signs.generic.map((g) => g.word)).toEqual([...SIGN_WORDS]);
    for (const w of SIGN_WORDS) {
      expect(w).toMatch(/^[一-鿿]{1,4}$/u);
      expect(shopSignHit(w)).toBeUndefined();
      // 连锁店 = 同一个中文名出现在 ≥ 2 条记录上；名册里个别记录把行业通称（「便利店」）登记成名称，不算
      expect(names.get(w) ?? 0, `通用字 ${w} 与快照里某家连锁店的中文名相同`).toBeLessThan(2);
    }
    expect(SIGN_WORDS.filter((w) => names.has(w))).toEqual(['便利店']);
  });

  it('字形：每条名字、每个通用字的每个字符都在图集里；笔位 = 前进宽的累加；meta.shops 与文件的 sha256 对得上', () => {
    const adv = (gi: number): number => signs.glyphs[gi]![9]!;
    const space = signs.glyphs.find((g) => g[0] === 32)![9]!;
    for (const t of [...signs.texts, ...signs.generic]) {
      for (const l of t.lines) {
        const text = 'word' in t ? t.word : l.role === 'zh' ? t.zh! : t.en!;
        const chars = [...text];
        expect(l.glyphs.length).toBe(chars.filter((c) => c !== ' ').length);
        let pen = 0;
        let k = 0;
        for (const c of chars) {
          if (c === ' ') pen += space;
          else {
            const [gi, x] = l.glyphs[k++]!;
            expect(signs.glyphs[gi]![0]).toBe(c.codePointAt(0));
            expect(x).toBe(pen);
            pen += adv(gi);
          }
        }
        expect(l.width).toBe(pen);
      }
    }
    for (const g of signs.glyphs) {
      expect(g[3]! % 2 === 0 && g[4]! % 2 === 0 && g[5]! % 2 === 0 && g[6]! % 2 === 0).toBe(true);
      expect(g[3]! + g[5]! <= signs.atlas.w && g[4]! + g[6]! <= signs.atlas.h && g[2]! >= 0 && g[2]! < 4).toBe(true);
    }
    const m = city.meta.shops!;
    expect(sha256Hex(build.extra.shopSigns!.text)).toBe(m.sha256.text);
    expect(build.extra.shopSigns!.file).toBe(`${m.dir}/${m.text}`);
    expect([signs.atlas.file, signs.atlas.low]).toEqual([m.glyphs, m.glyphsLow]);
    for (const [name, sha] of [[m.glyphs, m.sha256.glyphs], [m.glyphsLow, m.sha256.glyphsLow]] as const) {
      const p = path.join(OUT_DIR, m.dir, name);
      expect(existsSync(p), p).toBe(true);
      expect(sha256Hex(readFileSync(p))).toBe(sha);
    }
    expect(m.bytes).toBeLessThan(1024 * 1024);
  });

  it('署名文件：写明四个部门、Overture places 的许可与链接、没有 OSM、D7 的免责说明与字体许可；不含任何店名', () => {
    const attr = files.get('ATTRIBUTION.txt')!;
    for (const s of [
      'Food and Environmental Hygiene Department', 'Hong Kong Monetary Authority', 'Department of Health', 'Home Affairs Department',
      'CDLA-Permissive-2.0 (https://cdla.dev/permissive-2-0/)', 'this layer contains no OpenStreetMap data', 'owner decision D7',
      'not affiliated with or endorsed by them', 'Noto Sans CJK (SIL Open Font License 1.1)', 'business names removed from central.json',
      '食物環境衞生署、香港金融管理局、衞生署及民政事務總署',
    ]) expect(attr, s).toContain(s);
    expect(attr).not.toContain('Foursquare');
    for (const t of signs.texts) for (const v of [t.zh, t.en]) if (v && v.length >= 4) expect(attr.includes(v), v).toBe(false);
  });
});

/** 钉死的统计（改了规则或刷新了快照要同时更新这里与 README R6 的数字）。 */
const GOLDEN = {
  named: { confirmed: 83, likely: 28, sideStreet: 4 },
  texts: { texts: 122, zh: 70, en: 113, projecting: 13, upper: 7 },
  fill: { generic: 91, textless: 88, lobbies: 27, bays: 961 },
  bySource: { csdiOnly: 59, overtureOnly: 23, both: 40 },
  perSegment: { DW: 11, W: 7, SW: 23, C1: 37, C2: 4, A: 2, E: 27 },
  dropped: {
    atm: 1, building_name: 61, closed: 1, misplaced: 109, 'no_bay:more named shops than bays': 6, 'no_bay:no free bay on the return wall': 1, no_name: 159,
    other_street: 442, redline: 1, stale: 11, unknown_floor: 812, 'unknown_floor:no_gazetteer': 3, 'unknown_floor:not a shop': 1,
    'unknown_floor:same premises as a better-documented shop': 5, upper_or_basement: 852,
  } as Record<string, number>,
  d7Exempt: 17,
};
/** 银行铺面的最小宽度（cm）：规格要 ≥ 6 m（不够就并相邻的空铺）；相邻的铺都有名店时并不了，至少也有 4 m，这样的不超过 1 家。 */
const BANK_MIN_CM = 400;
/** 照片核对过、在对的楼的地下的 9 家（出处记录号 → 楼 id；规格 §1.7，探针核对表的同一批）。 */
const ACCURACY_GF: readonly (readonly [string, string])[] = [
  ['fehd_ll:L198214', 'a389ababb2'],
  ['fehd_fl:3618800943', 'a389ababb2'],
  ['fehd_rl:3118812033', '2d1664780c'],
  ['overture:e65b50ac-77c9-474f-9eff-355c405d27ee', 'bb6ee8e570'],
  ['overture:6b50ae88-ebab-41cb-95be-616c59a10085', 'bb6ee8e570'],
  ['fehd_rl:3118807204', 'cf7433eab4'],
  ['overture:b8d491b0-571a-447a-a2b7-b78c5d25b8ea', 'ac99557172'],
  ['hkma_branch:242', '43f53468f8'],
  ['hkma_branch:215', 'b077f24b07'],
];
/** 照片里在楼上的商户（1/F–4/F）：不得有地下铺面。 */
const ACCURACY_UPPER: readonly string[] = ['overture:599e31a5-219a-48e8-beb4-740269642e64', 'overture:b32a60c7-60d7-4af9-8da6-05206da10f51'];
