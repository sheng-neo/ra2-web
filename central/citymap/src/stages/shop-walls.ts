/**
 * R6 铺面墙段（kit 墙）：电车走廊上「朝电车轨的街墙」（规格 §1.3-6，探针 frontage.py 的移植，再按客户端实际画的墙收紧）。
 *
 * 规则（模拟坐标米）：底座（part 0）外环上一条 ≥ 1.5 m 的边，在沿边 15 / 50 / 85 % 三点里至少一点满足——最近的电车轨点 ≤ 32 m、
 * 外法线指向它（cos ≥ 0.5）、从墙前 0.3 m 到它的视线不穿过别的楼或地标的轮廓——就是候选的 kit 墙。
 * 排除：敏感区内及 3 m 内的墙、紧贴地标的墙（与客户端 facesLandmark 同一判断）、矮于 3.2 m 的墙。地标本身不在楼宇列表里。
 * 然后（R6 整合，WP2 的发现）：
 * 1. 只留客户端真正画出来的部分：两栋楼共面重合的墙客户端只画楼顶较高的一面（render/walls.ts planWallCuts），
 *    被藏起来的那面（或那一段）不是 kit 墙——用 geo/client-walls.ts 的同一套规则裁（HIGH 档的画法；LOW 档的差别记在统计里）；
 * 2. 两栋楼的 kit 墙平行、前后相距 ≤ 0.5 m 又沿墙重叠时，后面的一面在重叠段让位（同一个平面段上只有一面 kit 墙）；
 * 3. 转角回墙：kit 墙在凸角处拐过去的那面墙，如果朝着一条街，头 8 m 也算 kit 墙（flags bit0；侧街铺位放在这里，D-7）；
 * 4. 雨篷：客户端画的每块雨篷（任何一栋楼的 Building.hires.c，底离地 ≥ 2.3 m）伸到这面墙前面时，kit 顶要在它底下——
 *    雨篷只盖住一部分墙、或各段雨篷高低不同（差 ≥ 0.3 m）时把墙按雨篷切成几段（同一条边可以有几行 Building.shops.w）。
 * 边的序号按与烘焙、客户端相同的环归一（去重复点、外环逆时针），所以与 Building.hires 的面键对得上。
 * 「离地」的地面 = 客户端的墙脚地面 PreparedBuilding.low（geo/client-walls.ts streetBodies，逐位相同）。
 */
import type { Building, LandmarkPlacement, Rail, Road, SensitiveZone, TerrainGrid } from '@central/data';
import { clientGround, lowTierPartBuildings, streetBodies, streetVisible, type StreetWalls } from '../geo/client-walls';

export const MAX_TRACK_M = 32;
export const MIN_COS = 0.5;
export const MIN_WALL_M = 1.5;
/** 转角回墙的长度（m）。 */
export const RETURN_M = 8;
/** 敏感区外的留空（m）。 */
export const ZONE_CLEAR_M = 3;
/** kit 至少要有这么高的墙（m）。 */
export const MIN_WALL_HEIGHT_M = 3.2;

export type Segment = 'DW' | 'W' | 'SW' | 'C1' | 'C2' | 'A' | 'E';
export const SEGMENTS: readonly Segment[] = ['DW', 'W', 'SW', 'C1', 'C2', 'A', 'E'];
/** 西港城总站环线的几段轨（rails 的 id；测试核对它们都在）。 */
export const LOOP_RAILS: ReadonlySet<string> = new Set(['27029e8bec', '76e283c029', '89029463e2', 'ec5be1b457', 'e3b66adb13', 'e9ce938524']);

/** 路段：按最近轨点的 x（模拟米）与所在的轨（探针 seg_code）。 */
export function segmentOf(cx: number, railId: string): Segment {
  if (LOOP_RAILS.has(railId)) return 'W';
  if (cx < -420) return 'DW';
  if (cx < -40) return 'SW';
  if (cx < 320) return 'C1';
  if (cx < 690) return 'C2';
  if (cx < 1390) return 'A';
  return 'E';
}

/** 与客户端 geom/ring.ts cleanRing + normalizeRing 相同：去相邻重复点与首尾重复点，外环转成逆时针；返回米（不足 3 点时 null）。 */
export function normOuterM(pts: readonly number[]): number[] | null {
  const o: number[] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = pts[i]!;
    const y = pts[i + 1]!;
    if (o.length >= 2 && o[o.length - 2] === x && o[o.length - 1] === y) continue;
    o.push(x, y);
  }
  while (o.length >= 4 && o[0] === o[o.length - 2] && o[1] === o[o.length - 1]) o.length -= 2;
  if (o.length < 6) return null;
  let a = 0;
  const n = o.length >> 1;
  for (let i = 0, j = n - 1; i < n; j = i++) a += o[j * 2]! * o[i * 2 + 1]! - o[i * 2]! * o[j * 2 + 1]!;
  const out: number[] = new Array<number>(o.length);
  for (let i = 0; i < n; i++) {
    const k = a < 0 ? n - 1 - i : i;
    out[i * 2] = o[k * 2]! / 10;
    out[i * 2 + 1] = o[k * 2 + 1]! / 10;
  }
  return out;
}

export function pointInRingM(r: readonly number[], x: number, y: number): boolean {
  let inside = false;
  const n = r.length >> 1;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r[i * 2]!;
    const yi = r[i * 2 + 1]!;
    const xj = r[j * 2]!;
    const yj = r[j * 2 + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 点到线段的距离与最近点。 */
export function segPoint(px: number, py: number, ax: number, ay: number, bx: number, by: number): { d: number; x: number; y: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = Math.max(dx * dx + dy * dy, 1e-12);
  const t = Math.min(Math.max(((px - ax) * dx + (py - ay) * dy) / l2, 0), 1);
  const x = ax + t * dx;
  const y = ay + t * dy;
  return { d: Math.hypot(px - x, py - y), x, y, t };
}

/** 点到环（各边）的最近距离。 */
export function ringDistM(r: readonly number[], x: number, y: number): number {
  let best = Infinity;
  const n = r.length >> 1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    best = Math.min(best, segPoint(x, y, r[i * 2]!, r[i * 2 + 1]!, r[j * 2]!, r[j * 2 + 1]!).d);
  }
  return best;
}

const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number => (qx - px) * (ry - py) - (qy - py) * (rx - px);

/** 两线段是否真相交（端点相碰不算）。 */
export function segsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/** 两线段的最近距离。 */
export function segSegDist(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
  if (segsCross(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  return Math.min(
    segPoint(ax, ay, cx, cy, dx, dy).d,
    segPoint(bx, by, cx, cy, dx, dy).d,
    segPoint(cx, cy, ax, ay, bx, by).d,
    segPoint(dx, dy, ax, ay, bx, by).d,
  );
}

export interface TrackHit {
  d: number;
  x: number;
  y: number;
  rail: string;
}

/** 电车轨的线段索引（约 200 段，直接遍历）。 */
export class Track {
  private readonly segs: number[] = [];
  private readonly ids: string[] = [];

  constructor(rails: readonly Rail[]) {
    for (const r of rails) {
      if (r.kind !== 'tram') continue;
      for (let i = 0; i + 3 < r.pts.length; i += 2) {
        this.segs.push(r.pts[i]! / 10, r.pts[i + 1]! / 10, r.pts[i + 2]! / 10, r.pts[i + 3]! / 10);
        this.ids.push(r.id);
      }
    }
  }

  get size(): number {
    return this.ids.length;
  }

  nearest(x: number, y: number): TrackHit {
    let best: TrackHit = { d: Infinity, x: 0, y: 0, rail: '' };
    for (let i = 0; i < this.ids.length; i++) {
      const h = segPoint(x, y, this.segs[i * 4]!, this.segs[i * 4 + 1]!, this.segs[i * 4 + 2]!, this.segs[i * 4 + 3]!);
      if (h.d < best.d) best = { d: h.d, x: h.x, y: h.y, rail: this.ids[i]! };
    }
    return best;
  }
}

/** 线段的格网索引（视线遮挡用）。 */
class SegGrid {
  private readonly cell = 20;
  private readonly grid = new Map<string, number[]>();
  readonly segs: number[] = [];
  readonly owner: number[] = [];

  add(ax: number, ay: number, bx: number, by: number, owner: number): void {
    const i = this.owner.length;
    this.segs.push(ax, ay, bx, by);
    this.owner.push(owner);
    const c = this.cell;
    for (let gx = Math.floor(Math.min(ax, bx) / c); gx <= Math.floor(Math.max(ax, bx) / c); gx++) {
      for (let gy = Math.floor(Math.min(ay, by) / c); gy <= Math.floor(Math.max(ay, by) / c); gy++) {
        const k = `${gx},${gy}`;
        (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(i);
      }
    }
  }

  /** p → q 的视线穿过的线段的 owner（去重、升序）；skip 里的 owner 不算。 */
  crossed(px: number, py: number, qx: number, qy: number, skip: (owner: number) => boolean): number[] {
    const c = this.cell;
    const seen = new Set<number>();
    const out = new Set<number>();
    for (let gx = Math.floor(Math.min(px, qx) / c); gx <= Math.floor(Math.max(px, qx) / c); gx++) {
      for (let gy = Math.floor(Math.min(py, qy) / c); gy <= Math.floor(Math.max(py, qy) / c); gy++) {
        for (const i of this.grid.get(`${gx},${gy}`) ?? []) {
          if (seen.has(i)) continue;
          seen.add(i);
          const o = this.owner[i]!;
          if (skip(o)) continue;
          if (segsCross(px, py, qx, qy, this.segs[i * 4]!, this.segs[i * 4 + 1]!, this.segs[i * 4 + 2]!, this.segs[i * 4 + 3]!)) out.add(o);
        }
      }
    }
    return [...out].sort((a, b) => a - b);
  }
}

/** 雨篷檐口板的高（dm），与客户端 render/facades/canopies.ts canopyThicknessDm 相同。 */
export const canopyThicknessDm = (thCm: number): number => Math.max(2.5, Math.min(14, thCm / 10));
/** 客户端不画的矮雨篷：底离地（外沿中点处的地面）不到 2.3 m（render/facades/canopy-fit.ts MIN_UNDER_M）。 */
export const CANOPY_MIN_UNDER_M = 2.3;
/** kit 墙前面这么深的一条（m）里有雨篷伸过来，kit 顶就要让到它底下。 */
export const KIT_DEPTH_M = 0.5;
/** 同一面墙上相邻两段的雨篷底相差不到这么多（m）就不切开（取低的）。 */
export const CANOPY_SPLIT_M = 0.3;
/** 两面 kit 墙算「同一个平面段」的前后距离（m）与方向（cos）。 */
export const COPLANAR_M = 0.5;
export const COPLANAR_COS = 0.95;

export interface KitWall {
  /** 楼在 buildings 数组里的下标与 id。 */
  bi: number;
  building: string;
  edge: number;
  /** 整条边（米）：起点、单位方向、长度、外法线。 */
  ax: number;
  ay: number;
  tx: number;
  ty: number;
  len: number;
  nx: number;
  ny: number;
  /** kit 覆盖的范围（沿边米）。 */
  s0: number;
  s1: number;
  segment: Segment;
  /** 最近轨点的距离、夹角余弦；转角回墙取所接 kit 墙的路段，trackDist = −1。 */
  trackDist: number;
  cos: number;
  /** 转角回墙：朝着的那条路的名字（中英文，central.json 的 Road.name；没有名字的路为空对象）。 */
  corner: boolean;
  road?: { zh?: string; en?: string };
  /** 这一段墙在街面高度连续画到多高（离地米；kit 顶不能超过）。 */
  heightM: number;
  /** 伸到这一段墙前面的、客户端会画的雨篷里最低的底（离地 cm）；没有雨篷时 null。 */
  canopyUnderCm: number | null;
}

export interface KitWallInput {
  buildings: readonly Building[];
  rails: readonly Rail[];
  roads: readonly Road[];
  landmarks: readonly Pick<LandmarkPlacement, 'footprint' | 'id'>[];
  sensitive: readonly SensitiveZone[];
  /** terrain.bin 的网格（客户端的地面高程函数由它得出）。 */
  terrain: TerrainGrid;
}

export interface KitWallStats {
  /** 朝轨的 kit 墙段数、长度、楼数（裁剪、切段之后）。 */
  walls: number;
  metres: number;
  buildings: number;
  cornerReturns: number;
  cornerMetres: number;
  /** 被排除的候选墙：敏感区（含 3 m）、紧贴地标、太矮。 */
  dropSensitive: number;
  dropLandmark: number;
  dropLow: number;
  /** 候选的朝轨墙（裁剪之前）：条数与长度（与探针的 338 面 / 4,680 m 同口径）。 */
  candidates: number;
  candidateMetres: number;
  /** 客户端不画（共面墙去重）而整面丢掉 / 裁短的候选墙，裁掉的长度。 */
  hiddenDropped: number;
  hiddenClipped: number;
  hiddenMetres: number;
  /** 与另一栋楼的 kit 墙前后重叠而让位：整面丢掉 / 裁短的，裁掉的长度。 */
  overlapDropped: number;
  overlapClipped: number;
  overlapMetres: number;
  /** 按雨篷切出来的额外墙段数；有雨篷（kit 顶在雨篷底下）的墙段数。 */
  canopySplits: number;
  canopyWalls: number;
  /** LOW 档的画法下不被画（或只画一部分）的 kit 墙长度（LOW 档这些墙上的 kit 由客户端裁掉）。 */
  lowTierHiddenMetres: number;
  perSegment: Record<Segment, { walls: number; metres: number }>;
}

/** 与客户端 render/buildings.ts facesLandmark 相同：墙的四分点往外 0.5 / 1.5 m 落在某座地标轮廓里。 */
function facesLandmark(w: Pick<KitWall, 'ax' | 'ay' | 'tx' | 'ty' | 'nx' | 'ny'>, s0: number, s1: number, lms: readonly number[][]): boolean {
  for (const t of [0.25, 0.5, 0.75]) {
    const s = s0 + (s1 - s0) * t;
    for (const d of [0.5, 1.5]) {
      const x = w.ax + w.tx * s + w.nx * d;
      const y = w.ay + w.ty * s + w.ny * d;
      if (lms.some((l) => pointInRingM(l, x, y))) return true;
    }
  }
  return false;
}

/** 车行 / 步行街（招牌朝着它才有意义）：不含行人径、楼梯、单车径、后巷。 */
const STREET_CLASSES: ReadonlySet<string> = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'pedestrian',
]);
/** 回墙朝街的判定：外法线方向 25 m 内有路中线（先碰到别的楼不算）。 */
const STREET_REACH_M = 25;

/** 区间列表 a 减去区间列表 b（都按 [lo, hi]，结果升序）。 */
export function subtractSpans(a: readonly (readonly [number, number])[], b: readonly (readonly [number, number])[]): [number, number][] {
  let out: [number, number][] = a.map(([lo, hi]) => [lo, hi]);
  for (const [c0, c1] of b) {
    const next: [number, number][] = [];
    for (const [lo, hi] of out) {
      if (c1 <= lo || c0 >= hi) next.push([lo, hi]);
      else {
        if (c0 > lo) next.push([lo, c0]);
        if (c1 < hi) next.push([c1, hi]);
      }
    }
    out = next;
  }
  return out.sort((p, q) => p[0] - q[0]);
}

/** 凸多边形（扁平 [s, t, …]）裁到矩形 [s0, s1] × [t0, t1] 之后的 s 范围；不相交时 null。 */
export function clipExtent(poly: readonly number[], s0: number, s1: number, t0: number, t1: number): [number, number] | null {
  let pts: number[] = [...poly];
  const clip = (keep: (s: number, t: number) => number): void => {
    const out: number[] = [];
    const n = pts.length >> 1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [as, at, bs, bt] = [pts[i * 2]!, pts[i * 2 + 1]!, pts[j * 2]!, pts[j * 2 + 1]!];
      const da = keep(as, at);
      const db = keep(bs, bt);
      if (da >= 0) out.push(as, at);
      if (da >= 0 !== db >= 0) {
        const f = da / (da - db);
        out.push(as + (bs - as) * f, at + (bt - at) * f);
      }
    }
    pts = out;
  };
  clip((s) => s - s0);
  clip((s) => s1 - s);
  clip((_s, t) => t - t0);
  clip((_s, t) => t1 - t);
  if (pts.length < 6) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    lo = Math.min(lo, pts[i]!);
    hi = Math.max(hi, pts[i]!);
  }
  return hi - lo > 1e-6 ? [lo, hi] : null;
}

/** 客户端会画的雨篷（任何一栋楼的 Building.hires.c）：平面矩形（米）与底面高程（dm，mPD）。 */
export interface DrawnCanopy {
  /** 四个角（米）：贴墙边两端、再往外法线伸出 depth。 */
  quad: number[];
  /** 底面、顶面高程（dm，mPD）。 */
  underDm: number;
  topDm: number;
}

/** 全城客户端会画的雨篷：记录合规、底离地（外沿中点处的地面）≥ 2.3 m。 */
export function drawnCanopies(buildings: readonly Building[], ground: (x: number, y: number) => number): DrawnCanopy[] {
  const out: DrawnCanopy[] = [];
  for (const b of buildings) {
    for (const c of b.hires?.c ?? []) {
      if (c.length !== 10) continue;
      const [x0, y0, x1, y1, depth, zTop, th] = c as [number, number, number, number, number, number, number];
      const L = Math.hypot(x1 - x0, y1 - y0);
      if (L < 1e-2 || depth <= 0) continue;
      const nx = (y1 - y0) / L;
      const ny = -(x1 - x0) / L;
      const underDm = zTop - canopyThicknessDm(th);
      const mx = (x0 + x1) / 2 + nx * depth;
      const my = (y0 + y1) / 2 + ny * depth;
      if ((underDm - ground(mx, my)) / 10 < CANOPY_MIN_UNDER_M) continue;
      out.push({ quad: [x0, y0, x1, y1, x1 + nx * depth, y1 + ny * depth, x0 + nx * depth, y0 + ny * depth].map((v) => v / 10), underDm, topDm: zTop });
    }
  }
  return out;
}

/** 伸到一段墙前面（[s0, s1] × [0, KIT_DEPTH_M]，各缩 5 cm）的雨篷：沿墙的范围与底面高程。 */
export function canopiesOver(
  w: Pick<KitWall, 'ax' | 'ay' | 'tx' | 'ty' | 'nx' | 'ny'>,
  s0: number,
  s1: number,
  canopies: readonly DrawnCanopy[],
  depthM = KIT_DEPTH_M,
): { s0: number; s1: number; underDm: number; topDm: number }[] {
  const out: { s0: number; s1: number; underDm: number; topDm: number }[] = [];
  for (const c of canopies) {
    const poly: number[] = [];
    for (let i = 0; i < 8; i += 2) {
      const dx = c.quad[i]! - w.ax;
      const dy = c.quad[i + 1]! - w.ay;
      poly.push(dx * w.tx + dy * w.ty, dx * w.nx + dy * w.ny);
    }
    const hit = clipExtent(poly, s0 + 0.05, s1 - 0.05, 0.05, depthM);
    if (hit) out.push({ s0: hit[0], s1: hit[1], underDm: c.underDm, topDm: c.topDm });
  }
  return out;
}

/** 所有 kit 墙（确定性：按楼的顺序、边号、s0）。 */
export function kitWalls(input: KitWallInput): { walls: KitWall[]; stats: KitWallStats; groundDm: Map<string, number>; canopies: DrawnCanopy[] } {
  const { buildings } = input;
  const ground = clientGround(input.terrain);
  const track = new Track(input.rails);
  const rings: (number[] | null)[] = buildings.map((b) => normOuterM(b.footprint.outer));
  const lmRings = input.landmarks.map((l) => normOuterM(l.footprint.outer)).filter((r): r is number[] => !!r);
  const zoneRings = input.sensitive.map((z) => normOuterM(z.area.outer)).filter((r): r is number[] => !!r);
  // 客户端的楼体与共面墙去重（HIGH 档：全部按分层体块；LOW 档：只有少数楼）
  const high = streetBodies(buildings, ground);
  const lowParts = lowTierPartBuildings(buildings);
  const low = streetBodies(buildings, ground, (b) => lowParts.has(b.id));
  const canopies = drawnCanopies(buildings, ground);
  // 视线遮挡：楼（owner = 下标）与地标（owner = −1 − 序号）
  const grid = new SegGrid();
  rings.forEach((r, bi) => {
    if (!r) return;
    const n = r.length >> 1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      grid.add(r[i * 2]!, r[i * 2 + 1]!, r[j * 2]!, r[j * 2 + 1]!, bi);
    }
  });
  lmRings.forEach((r, li) => {
    const n = r.length >> 1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      grid.add(r[i * 2]!, r[i * 2 + 1]!, r[j * 2]!, r[j * 2 + 1]!, -1 - li);
    }
  });
  const groundDm = new Map<string, number>();
  const inZone = (bi: number): boolean => {
    const r = rings[bi]!;
    const n = r.length >> 1;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < n; i++) {
      cx += r[i * 2]!;
      cy += r[i * 2 + 1]!;
    }
    cx /= n;
    cy /= n;
    return zoneRings.some((z) => pointInRingM(z, cx, cy) || [...Array(n).keys()].some((i) => pointInRingM(z, r[i * 2]!, r[i * 2 + 1]!)));
  };
  const nearZone = (ax: number, ay: number, bx: number, by: number): boolean =>
    zoneRings.some((z) => {
      if (pointInRingM(z, ax, ay) || pointInRingM(z, bx, by) || pointInRingM(z, (ax + bx) / 2, (ay + by) / 2)) return true;
      const n = z.length >> 1;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        if (segSegDist(ax, ay, bx, by, z[i * 2]!, z[i * 2 + 1]!, z[j * 2]!, z[j * 2 + 1]!) <= ZONE_CLEAR_M) return true;
      }
      return false;
    });
  // 路中线（回墙朝街的判定）
  const roadSegs: { ax: number; ay: number; bx: number; by: number; name: { zh?: string; en?: string } }[] = [];
  for (const r of input.roads) {
    if (!STREET_CLASSES.has(r.cls) || r.tunnel || (r.level ?? 0) !== 0 || r.bridge) continue;
    for (let i = 0; i + 3 < r.pts.length; i += 2) {
      roadSegs.push({ ax: r.pts[i]! / 10, ay: r.pts[i + 1]! / 10, bx: r.pts[i + 2]! / 10, by: r.pts[i + 3]! / 10, name: r.name ?? {} });
    }
  }
  /** 从 (x, y) 沿 (nx, ny) 走，最先碰到的路中线（≤ STREET_REACH_M；先碰到别的楼则 null）。 */
  const streetAhead = (bi: number, x: number, y: number, nx: number, ny: number): { d: number; name: { zh?: string; en?: string } } | null => {
    const qx = x + nx * STREET_REACH_M;
    const qy = y + ny * STREET_REACH_M;
    let best: { d: number; name: { zh?: string; en?: string } } | null = null;
    for (const s of roadSegs) {
      if (!segsCross(x, y, qx, qy, s.ax, s.ay, s.bx, s.by)) continue;
      const den = (s.bx - s.ax) * ny - (s.by - s.ay) * nx;
      if (Math.abs(den) < 1e-9) continue;
      const d = ((s.bx - s.ax) * (s.ay - y) - (s.by - s.ay) * (s.ax - x)) / den;
      if (d > 1 && (!best || d < best.d)) best = { d, name: s.name };
    }
    if (!best) return null;
    if (grid.crossed(x + nx * 0.3, y + ny * 0.3, x + nx * best.d, y + ny * best.d, (o) => o === bi).length) return null;
    return best;
  };

  const stats: KitWallStats = {
    walls: 0, metres: 0, buildings: 0, cornerReturns: 0, cornerMetres: 0, dropSensitive: 0, dropLandmark: 0, dropLow: 0, candidates: 0, candidateMetres: 0,
    hiddenDropped: 0, hiddenClipped: 0, hiddenMetres: 0, overlapDropped: 0, overlapClipped: 0, overlapMetres: 0, canopySplits: 0, canopyWalls: 0,
    lowTierHiddenMetres: 0,
    perSegment: Object.fromEntries(SEGMENTS.map((s) => [s, { walls: 0, metres: 0 }])) as Record<Segment, { walls: number; metres: number }>,
  };

  // ---- 1. 候选：朝轨的墙与转角回墙（整条边或回墙的头 8 m）
  type Cand = Omit<KitWall, 'canopyUnderCm' | 'heightM'> & { spans: [number, number, number][]; top: number };
  const cands: Cand[] = [];
  buildings.forEach((b, bi) => {
    const r = rings[bi];
    const sw = high.walls[bi];
    if (!r || !sw) return;
    const n = r.length >> 1;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      minX = Math.min(minX, r[i * 2]!);
      maxX = Math.max(maxX, r[i * 2]!);
      minY = Math.min(minY, r[i * 2 + 1]!);
      maxY = Math.max(maxY, r[i * 2 + 1]!);
    }
    if (track.nearest((minX + maxX) / 2, (minY + maxY) / 2).d > MAX_TRACK_M + Math.hypot(maxX - minX, maxY - minY)) return;
    groundDm.set(b.id, sw.low);
    const edgeOf = (ei: number): Pick<KitWall, 'ax' | 'ay' | 'tx' | 'ty' | 'len' | 'nx' | 'ny'> => {
      const j = (ei + 1) % n;
      const ax = r[ei * 2]!;
      const ay = r[ei * 2 + 1]!;
      const dx = r[j * 2]! - ax;
      const dy = r[j * 2 + 1]! - ay;
      const len = Math.hypot(dx, dy);
      const tx = len > 0 ? dx / len : 0;
      const ty = len > 0 ? dy / len : 0;
      return { ax, ay, tx, ty, len, nx: ty, ny: -tx };
    };
    const wallTop = (sw.top - sw.low) / 10;
    const main = new Map<number, Cand>();
    const sensitiveBuilding = inZone(bi);
    for (let ei = 0; ei < n; ei++) {
      const e = edgeOf(ei);
      if (e.len < MIN_WALL_M) continue;
      let best: { d: number; x: number; y: number; rail: string; cos: number } | null = null;
      for (const f of [0.15, 0.5, 0.85]) {
        const qx = e.ax + e.tx * f * e.len;
        const qy = e.ay + e.ty * f * e.len;
        const h = track.nearest(qx, qy);
        if (h.d > MAX_TRACK_M || h.d < 1e-6) continue;
        const cos = ((h.x - qx) * e.nx + (h.y - qy) * e.ny) / h.d;
        if (cos < MIN_COS) continue;
        if (grid.crossed(qx + e.nx * 0.3, qy + e.ny * 0.3, h.x, h.y, (o) => o === bi).length) continue;
        if (!best || h.d < best.d) best = { ...h, cos };
      }
      if (!best) continue;
      if (sensitiveBuilding || nearZone(e.ax, e.ay, e.ax + e.tx * e.len, e.ay + e.ty * e.len)) {
        stats.dropSensitive++;
        continue;
      }
      if (facesLandmark(e, 0, e.len, lmRings)) {
        stats.dropLandmark++;
        continue;
      }
      if (wallTop < MIN_WALL_HEIGHT_M) {
        stats.dropLow++;
        continue;
      }
      main.set(ei, {
        bi, building: b.id, edge: ei, ...e, s0: 0, s1: e.len, segment: segmentOf(best.x, best.rail),
        trackDist: Math.round(best.d * 10) / 10, cos: Math.round(best.cos * 1000) / 1000, corner: false, spans: [], top: sw.top,
      });
    }
    if (main.size === 0) return;
    // 转角回墙：从 kit 墙的两端拐出去，沿环走最多 RETURN_M
    const returns = new Map<number, Cand>();
    const convex = (vi: number): boolean => {
      const p = (vi - 1 + n) % n;
      const q = (vi + 1) % n;
      return orient(r[p * 2]!, r[p * 2 + 1]!, r[vi * 2]!, r[vi * 2 + 1]!, r[q * 2]!, r[q * 2 + 1]!) > 1e-6;
    };
    const walk = (from: Cand, dir: 1 | -1): void => {
      let remaining = RETURN_M;
      let ei = (from.edge + dir + n) % n;
      let prev = from.edge;
      for (let guard = 0; guard < n && remaining >= MIN_WALL_M; guard++) {
        if (main.has(ei)) return;
        const corner = dir === 1 ? ei : prev; // 两条边共用的顶点
        const e = edgeOf(ei);
        const pe = edgeOf(prev);
        const turnCos = pe.tx * e.tx + pe.ty * e.ty;
        // 第一步必须是凸角；之后只沿近乎同向的边接着走
        if (guard === 0 ? !convex(corner) : turnCos < Math.cos((25 * Math.PI) / 180)) return;
        const take = Math.min(e.len, remaining);
        const s0 = dir === 1 ? 0 : e.len - take;
        const s1 = dir === 1 ? take : e.len;
        if (take >= MIN_WALL_M) {
          const mx = e.ax + (e.tx * (s0 + s1)) / 2;
          const my = e.ay + (e.ty * (s0 + s1)) / 2;
          const st = streetAhead(bi, mx, my, e.nx, e.ny);
          const ok =
            !!st && !sensitiveBuilding && !nearZone(e.ax + e.tx * s0, e.ay + e.ty * s0, e.ax + e.tx * s1, e.ay + e.ty * s1) &&
            !facesLandmark(e, s0, s1, lmRings);
          if (ok) {
            const old = returns.get(ei);
            returns.set(ei, {
              bi, building: b.id, edge: ei, ...e, s0: old ? Math.min(old.s0, s0) : s0, s1: old ? Math.max(old.s1, s1) : s1,
              segment: from.segment, trackDist: -1, cos: 0, corner: true, road: st.name, spans: [], top: sw.top,
            });
          } else if (e.len >= 3) return; // 不朝街的长墙：到此为止
        }
        remaining -= e.len;
        prev = ei;
        ei = (ei + dir + n) % n;
      }
    };
    for (const w of [...main.values()].sort((p, q) => p.edge - q.edge)) {
      walk(w, 1);
      walk(w, -1);
    }
    for (const w of [...main.values(), ...returns.values()].sort((p, q) => p.edge - q.edge || p.s0 - q.s0)) {
      if (!w.corner) {
        stats.candidates++;
        stats.candidateMetres += w.len;
      }
      // 2. 客户端真正画出来的部分（共面墙去重之后，街面高度）
      const vis = streetVisible(sw as StreetWalls, w.edge, high.cutsOf).map(([a, c, top]): [number, number, number] => [Math.max(a / 10, w.s0), Math.min(c / 10, w.s1), top]);
      w.spans = vis.filter(([a, c]) => c - a >= MIN_WALL_M);
      const kept = w.spans.reduce((m, [a, c]) => m + c - a, 0);
      if (!w.corner && kept < w.s1 - w.s0 - 0.01) {
        stats.hiddenMetres += w.s1 - w.s0 - kept;
        if (w.spans.length) stats.hiddenClipped++;
        else stats.hiddenDropped++;
      }
      if (w.spans.length) cands.push(w);
    }
  });

  // ---- 3. 平行、前后 ≤ 0.5 m、沿墙重叠的两面 kit 墙：后面的让位（共面时楼顶高的留下，再同按楼的顺序）
  const cell = 40;
  const cgrid = new Map<string, number[]>();
  cands.forEach((w, k) => {
    const [x0, y0, x1, y1] = [w.ax + w.tx * w.s0, w.ay + w.ty * w.s0, w.ax + w.tx * w.s1, w.ay + w.ty * w.s1];
    for (let gx = Math.floor((Math.min(x0, x1) - 1) / cell); gx <= Math.floor((Math.max(x0, x1) + 1) / cell); gx++) {
      for (let gy = Math.floor((Math.min(y0, y1) - 1) / cell); gy <= Math.floor((Math.max(y0, y1) + 1) / cell); gy++) {
        const key = `${gx},${gy}`;
        (cgrid.get(key) ?? cgrid.set(key, []).get(key)!).push(k);
      }
    }
  });
  const lost = new Map<number, [number, number][]>();
  const seenPair = new Set<string>();
  for (const list of cgrid.values()) {
    for (const ka of list) {
      for (const kb of list) {
        if (ka === kb || seenPair.has(`${ka}:${kb}`)) continue;
        seenPair.add(`${ka}:${kb}`);
        const a = cands[ka]!;
        const b = cands[kb]!;
        if (a.bi === b.bi || a.nx * b.nx + a.ny * b.ny < COPLANAR_COS) continue;
        for (const [b0, b1] of b.spans) {
          // b 的这一段在 a 的坐标里：沿 a 的范围与在 a 前面多远（两端都要在 ±0.5 m 内）
          const p0 = [b.ax + b.tx * b0 - a.ax, b.ay + b.ty * b0 - a.ay] as const;
          const p1 = [b.ax + b.tx * b1 - a.ax, b.ay + b.ty * b1 - a.ay] as const;
          const [s0, s1] = [p0[0] * a.tx + p0[1] * a.ty, p1[0] * a.tx + p1[1] * a.ty];
          const [t0, t1] = [p0[0] * a.nx + p0[1] * a.ny, p1[0] * a.nx + p1[1] * a.ny];
          for (const [a0, a1] of a.spans) {
            const lo = Math.max(a0, Math.min(s0, s1));
            const hi = Math.min(a1, Math.max(s0, s1));
            if (hi - lo <= 0.5) continue;
            const tAt = (s: number): number => t0 + ((t1 - t0) * (s - s0)) / (s1 - s0);
            // 前后距离：重叠段中点处，或 b 这一段的中点处（两面墙有几度夹角时两处不同），有一处 ≤ 0.5 m 就算
            const t = tAt((lo + hi) / 2);
            if (Math.min(Math.abs(t), Math.abs((t0 + t1) / 2)) > COPLANAR_M) continue;
            // b 在 a 前面（t > 0）→ a 让位；几乎共面（|t| ≤ 5 cm）时楼顶高的留下
            const aLoses = t > 0.05 || (t >= -0.05 && (b.top !== a.top ? b.top > a.top : b.bi < a.bi));
            if (aLoses) (lost.get(ka) ?? lost.set(ka, []).get(ka)!).push([lo, hi]);
          }
        }
      }
    }
  }
  for (const [k, cuts] of lost) {
    const w = cands[k]!;
    const before = w.spans.reduce((m, [a, c]) => m + c - a, 0);
    const next: [number, number, number][] = [];
    for (const [a, c, top] of w.spans) for (const [lo, hi] of subtractSpans([[a, c]], cuts)) if (hi - lo >= MIN_WALL_M) next.push([lo, hi, top]);
    w.spans = next;
    const after = next.reduce((m, [a, c]) => m + c - a, 0);
    if (!w.corner && after < before - 0.01) {
      stats.overlapMetres += before - after;
      if (next.length) stats.overlapClipped++;
      else stats.overlapDropped++;
    }
  }

  // ---- 4. 按雨篷切段，定出每段的雨篷底
  const walls: KitWall[] = [];
  const seen = new Set<number>();
  for (const w of cands) {
    const lowDm = groundDm.get(w.building)!;
    for (const [a, c, topDm] of w.spans) {
      const over = canopiesOver(w, a, c, canopies);
      // 切点：各块雨篷的两端；每一小段取盖住它的雨篷里最低的底
      const stops = [...new Set([a, c, ...over.flatMap((o) => [Math.max(a, o.s0), Math.min(c, o.s1)])])].sort((p, q) => p - q);
      let pieces: { s0: number; s1: number; under: number | null }[] = [];
      for (let i = 1; i < stops.length; i++) {
        const mid = (stops[i - 1]! + stops[i]!) / 2;
        const cover = over.filter((o) => o.s0 <= mid && mid <= o.s1);
        pieces.push({ s0: stops[i - 1]!, s1: stops[i]!, under: cover.length ? Math.min(...cover.map((o) => o.underDm)) : null });
      }
      // 相邻两段雨篷底相差 < 0.3 m（或都没有雨篷）就并；太短（< 2 m）的段并进相邻的段——一律取低的
      const merge = (p: (typeof pieces)[number], q: (typeof pieces)[number]): (typeof pieces)[number] => ({
        s0: p.s0, s1: q.s1, under: p.under === null ? q.under : q.under === null ? p.under : Math.min(p.under, q.under),
      });
      const close = (p: (typeof pieces)[number], q: (typeof pieces)[number]): boolean =>
        p.under === null || q.under === null ? p.under === q.under : Math.abs(p.under - q.under) < CANOPY_SPLIT_M * 10;
      for (let changed = true; changed && pieces.length > 1; ) {
        changed = false;
        for (let i = 0; i + 1 < pieces.length; i++) {
          if (close(pieces[i]!, pieces[i + 1]!)) {
            pieces.splice(i, 2, merge(pieces[i]!, pieces[i + 1]!));
            changed = true;
            break;
          }
        }
        if (changed) continue;
        const k = pieces.findIndex((p) => p.s1 - p.s0 < 2);
        if (k >= 0) {
          // 并进雨篷底更接近的一侧
          const d = (j: number): number => (pieces[j] ? Math.abs((pieces[j]!.under ?? 1e4) - (pieces[k]!.under ?? 1e4)) : Infinity);
          const j = d(k - 1) <= d(k + 1) ? k - 1 : k + 1;
          const [lo, hi] = [Math.min(j, k), Math.max(j, k)];
          pieces.splice(lo, 2, merge(pieces[lo]!, pieces[hi]!));
          changed = true;
        }
      }
      pieces = pieces.filter((p) => p.s1 - p.s0 >= MIN_WALL_M);
      if (pieces.length > 1) stats.canopySplits += pieces.length - 1;
      for (const p of pieces) {
        const { spans: _spans, top: _top, ...rest } = w;
        walls.push({
          ...rest, s0: p.s0, s1: p.s1, heightM: topDm / 10,
          canopyUnderCm: p.under === null ? null : Math.floor((p.under - lowDm) * 10),
        });
        if (p.under !== null) stats.canopyWalls++;
        if (w.corner) {
          stats.cornerReturns++;
          stats.cornerMetres += p.s1 - p.s0;
        } else {
          stats.walls++;
          stats.metres += p.s1 - p.s0;
          stats.perSegment[w.segment].walls++;
          stats.perSegment[w.segment].metres += p.s1 - p.s0;
        }
        seen.add(w.bi);
        // LOW 档的画法下这一段有没有被画
        const lw = low.walls[w.bi];
        if (!w.corner && lw) {
          const vis = subtractSpans([[p.s0, p.s1]], subtractSpans([[p.s0, p.s1]], streetVisible(lw, w.edge, low.cutsOf).map(([x, y]): [number, number] => [x / 10, y / 10])));
          stats.lowTierHiddenMetres += p.s1 - p.s0 - vis.reduce((m, [x, y]) => m + y - x, 0);
        }
      }
    }
  }
  walls.sort((p, q) => p.bi - q.bi || p.edge - q.edge || p.s0 - q.s0);
  stats.buildings = seen.size;
  return { walls, stats, groundDm, canopies };
}
