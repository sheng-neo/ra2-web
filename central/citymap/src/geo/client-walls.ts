/**
 * 客户端「街墙怎么画」的移植（纯函数，只依赖 @central/data）：R6 的 kit 墙必须落在客户端真正画出来的墙上。
 *
 * 逐条对应客户端的实现（改动任何一边都要同步另一边；client/src/render/r6-walls-port.test.ts 在真实数据上逐栋核对两边一致）：
 * - clientGround      = data/terrain.ts reliefHeight(reliefGrid(grid))：10 m 渲染网格上按三角形线性插值的地面；
 * - lowestAlongRings  = render/walls.ts lowestAlongRings：整圈墙脚（每 0.5 m 一点）最低的地面 = PreparedBuilding.low = groundM；
 * - streetBodies      = render/buildings.ts prepareBuildings + render/building-parts.ts prepareParts：每栋楼（或每块分层体块）一个楼体；
 * - planWallCuts / visibleSpans = render/walls.ts 同名函数：两栋楼共面重合的墙只画楼顶较高的一面。
 * LOW 档只有少数楼按分层体块画（lowTierPartBuildings），楼体的顶不同，共面墙谁被画也可能不同，所以两档各算一次。
 */
import type { Building, TerrainGrid } from '@central/data';

export type HeightFn = (x: number, y: number) => number;
type FlatXY = number[];

const RELIEF_STEP = 2;
const APRON_DM = 8000;

function apronFalloff(t: number): number {
  if (t <= 0) return 1;
  if (t >= 1) return 0;
  return 1 - t * t * (3 - 2 * t);
}

/** terrain.bin 网格 → 客户端的地面高程函数（dm → dm，mPD）。 */
export function clientGround(grid: TerrainGrid, step = RELIEF_STEP): HeightFn {
  const nx = Math.ceil((grid.nx - 1) / step) + 1;
  const ny = Math.ceil((grid.ny - 1) / step) + 1;
  const h = new Int16Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const sj = Math.min(j * step, grid.ny - 1);
    for (let i = 0; i < nx; i++) h[j * nx + i] = grid.heights[sj * grid.nx + Math.min(i * step, grid.nx - 1)]!;
  }
  const { x0, y0 } = grid;
  const cell = grid.cell * step;
  const x1 = x0 + (nx - 1) * cell;
  const y1 = y0 + (ny - 1) * cell;
  const inside: HeightFn = (x, y) => {
    const fx = (x - x0) / cell;
    const fy = (y - y0) / cell;
    const i = Math.min(Math.floor(fx), nx - 2);
    const j = Math.min(Math.floor(fy), ny - 2);
    const u = fx - i;
    const v = fy - j;
    const a = j * nx + i;
    const h00 = h[a]!;
    const h11 = h[a + nx + 1]!;
    return u >= v ? h00 + u * (h[a + 1]! - h00) + v * (h11 - h[a + 1]!) : h00 + v * (h[a + nx]! - h00) + u * (h11 - h[a + nx]!);
  };
  return (x, y) => {
    const cx = Math.min(Math.max(x, x0), x1);
    const cy = Math.min(Math.max(y, y0), y1);
    if (cx === x && cy === y) return inside(x, y);
    return inside(cx, cy) * apronFalloff(Math.hypot(x - cx, y - cy) / APRON_DM);
  };
}

// ---------------------------------------------------------------- 环（client/src/geom/ring.ts）

function signedArea(pts: FlatXY): number {
  const n = pts.length >> 1;
  let a = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a += pts[j * 2]! * pts[i * 2 + 1]! - pts[i * 2]! * pts[j * 2 + 1]!;
  return a / 2;
}

function reverseRing(pts: FlatXY): FlatXY {
  const out: FlatXY = new Array<number>(pts.length);
  const n = pts.length >> 1;
  for (let i = 0; i < n; i++) {
    out[i * 2] = pts[(n - 1 - i) * 2]!;
    out[i * 2 + 1] = pts[(n - 1 - i) * 2 + 1]!;
  }
  return out;
}

function cleanRing(pts: readonly number[]): FlatXY {
  const out: FlatXY = [];
  const n = pts.length >> 1;
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2]!;
    const y = pts[i * 2 + 1]!;
    const m = out.length;
    if (m >= 2 && out[m - 2] === x && out[m - 1] === y) continue;
    out.push(x, y);
  }
  while (out.length >= 4 && out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) out.length -= 2;
  return out;
}

/** 外环逆时针、洞顺时针；不足 3 点的环丢弃（坐标仍是 dm）。 */
export function normalizeRing(ring: { outer: readonly number[]; holes?: readonly (readonly number[])[] }): { outer: FlatXY; holes: FlatXY[] } | null {
  let outer = cleanRing(ring.outer);
  if (outer.length < 6) return null;
  if (signedArea(outer) < 0) outer = reverseRing(outer);
  const holes: FlatXY[] = [];
  for (const h of ring.holes ?? []) {
    let hole = cleanRing(h);
    if (hole.length < 6) continue;
    if (signedArea(hole) > 0) hole = reverseRing(hole);
    holes.push(hole);
  }
  return { outer, holes };
}

function ringCentroid(pts: FlatXY): [number, number] {
  const n = pts.length >> 1;
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const x0 = pts[j * 2]!;
    const y0 = pts[j * 2 + 1]!;
    const x1 = pts[i * 2]!;
    const y1 = pts[i * 2 + 1]!;
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-9) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      sx += pts[i * 2]!;
      sy += pts[i * 2 + 1]!;
    }
    return n > 0 ? [sx / n, sy / n] : [0, 0];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

// ---------------------------------------------------------------- 墙（client/src/render/walls.ts）

const STEP_DM = 5;
const COS_TOL = Math.cos((1 * Math.PI) / 180);
const DIST_TOL_DM = 1;
const MIN_OVERLAP_DM = 1;
const CELL_DM = 200;
const SINK_DM = 5;
const MIN_HEIGHT_DM = 25;

export interface WallBody {
  rings: readonly FlatXY[];
  bottom: number;
  top: number;
}

export interface WallCut {
  s0: number;
  s1: number;
  z0: number;
  z1: number;
}
export type WallSpan = WallCut;
export type WallCutsFn = (body: number, ring: number, edge: number) => readonly WallCut[] | undefined;

export function lowestAlongRings(rings: readonly FlatXY[], ground: HeightFn): number {
  let low = Infinity;
  for (const r of rings) {
    const n = r.length >> 1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = r[i * 2]!;
      const y0 = r[i * 2 + 1]!;
      const dx = r[j * 2]! - x0;
      const dy = r[j * 2 + 1]! - y0;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / STEP_DM));
      for (let k = 0; k < steps; k++) low = Math.min(low, ground(x0 + (dx * k) / steps, y0 + (dy * k) / steps));
    }
  }
  return low;
}

interface Edge {
  body: number;
  ring: number;
  index: number;
  x0: number;
  y0: number;
  ux: number;
  uy: number;
  len: number;
}

function collectEdges(bodies: readonly WallBody[]): Edge[] {
  const edges: Edge[] = [];
  bodies.forEach((b, body) =>
    b.rings.forEach((r, ring) => {
      const n = r.length >> 1;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const x0 = r[i * 2]!;
        const y0 = r[i * 2 + 1]!;
        const dx = r[j * 2]! - x0;
        const dy = r[j * 2 + 1]! - y0;
        const len = Math.hypot(dx, dy);
        if (len < MIN_OVERLAP_DM) continue;
        edges.push({ body, ring, index: i, x0, y0, ux: dx / len, uy: dy / len, len });
      }
    }),
  );
  return edges;
}

function overlapOn(e: Edge, f: Edge): [number, number] | null {
  if (e.ux * f.ux + e.uy * f.uy < COS_TOL) return null;
  const x1 = f.x0 + f.ux * f.len;
  const y1 = f.y0 + f.uy * f.len;
  const t0 = (f.x0 - e.x0) * e.ux + (f.y0 - e.y0) * e.uy;
  const t1 = (x1 - e.x0) * e.ux + (y1 - e.y0) * e.uy;
  const d0 = (f.x0 - e.x0) * e.uy - (f.y0 - e.y0) * e.ux;
  const d1 = (x1 - e.x0) * e.uy - (y1 - e.y0) * e.ux;
  const s0 = Math.max(0, Math.min(t0, t1));
  const s1 = Math.min(e.len, Math.max(t0, t1));
  if (s1 - s0 < MIN_OVERLAP_DM) return null;
  const distAt = (s: number) => Math.abs(d0 + ((d1 - d0) * (s - t0)) / (t1 - t0));
  return distAt(s0) <= DIST_TOL_DM && distAt(s1) <= DIST_TOL_DM ? [s0, s1] : null;
}

function outranks(bodies: readonly WallBody[], b: number, a: number): boolean {
  const A = bodies[a]!;
  const B = bodies[b]!;
  if (B.top !== A.top) return B.top > A.top;
  if (B.bottom !== A.bottom) return B.bottom < A.bottom;
  return b < a;
}

export function planWallCuts(bodies: readonly WallBody[]): WallCutsFn {
  const edges = collectEdges(bodies);
  const grid = new Map<number, number[]>();
  edges.forEach((e, k) => {
    const xa = Math.min(e.x0, e.x0 + e.ux * e.len) - DIST_TOL_DM;
    const xb = Math.max(e.x0, e.x0 + e.ux * e.len) + DIST_TOL_DM;
    const ya = Math.min(e.y0, e.y0 + e.uy * e.len) - DIST_TOL_DM;
    const yb = Math.max(e.y0, e.y0 + e.uy * e.len) + DIST_TOL_DM;
    for (let gx = Math.floor(xa / CELL_DM); gx <= Math.floor(xb / CELL_DM); gx++) {
      for (let gy = Math.floor(ya / CELL_DM); gy <= Math.floor(yb / CELL_DM); gy++) {
        const key = gx * 4096 + gy;
        const cell = grid.get(key);
        if (cell) cell.push(k);
        else grid.set(key, [k]);
      }
    }
  });
  const cuts = new Map<string, WallCut[]>();
  const seen = new Set<number>();
  for (const cell of grid.values()) {
    for (let p = 0; p < cell.length; p++) {
      for (let q = p + 1; q < cell.length; q++) {
        const ka = Math.min(cell[p]!, cell[q]!);
        const kb = Math.max(cell[p]!, cell[q]!);
        const a = edges[ka]!;
        const b = edges[kb]!;
        if (a.body === b.body || a.ux * b.ux + a.uy * b.uy < COS_TOL) continue;
        const pair = ka * edges.length + kb;
        if (seen.has(pair)) continue;
        seen.add(pair);
        const [lose, win] = outranks(bodies, b.body, a.body) ? [a, b] : [b, a];
        const span = overlapOn(lose, win);
        if (!span) continue;
        const L = bodies[lose.body]!;
        const W = bodies[win.body]!;
        const z0 = Math.max(L.bottom, W.bottom);
        const z1 = Math.min(L.top, W.top);
        if (z1 <= z0) continue;
        const key = `${lose.body}:${lose.ring}:${lose.index}`;
        const list = cuts.get(key);
        const cut = { s0: span[0], s1: span[1], z0, z1 };
        if (list) list.push(cut);
        else cuts.set(key, [cut]);
      }
    }
  }
  return (body, ring, edge) => cuts.get(`${body}:${ring}:${edge}`);
}

export function visibleSpans(len: number, bottom: number, top: number, cuts: readonly WallCut[]): WallSpan[] {
  const stops = [0, len];
  for (const c of cuts) stops.push(Math.min(Math.max(c.s0, 0), len), Math.min(Math.max(c.s1, 0), len));
  stops.sort((a, b) => a - b);
  const out: WallSpan[] = [];
  for (let i = 1; i < stops.length; i++) {
    const s0 = stops[i - 1]!;
    const s1 = stops[i]!;
    if (s1 - s0 < 1e-6) continue;
    const mid = (s0 + s1) / 2;
    const holes = cuts.filter((c) => c.s0 <= mid && mid <= c.s1).sort((a, b) => a.z0 - b.z0);
    let z = bottom;
    for (const c of holes) {
      if (c.z0 > z) out.push({ s0, s1, z0: z, z1: Math.min(c.z0, top) });
      z = Math.max(z, c.z1);
      if (z >= top) break;
    }
    if (z < top) out.push({ s0, s1, z0: z, z1: top });
  }
  return out;
}

// ---------------------------------------------------------------- 楼体（render/buildings.ts、render/building-parts.ts）

/** LOW 档分层体块额外三角形预算（building-parts.ts LOW_PARTS_TRIANGLES）。 */
const LOW_PARTS_TRIANGLES = 4500;

function partTriangles(rings: readonly (readonly number[])[]): number {
  let verts = 0;
  for (const r of rings) verts += r.length >> 1;
  return 2 * verts + (verts - 2 + 2 * (rings.length - 1));
}

/** LOW 档按分层体块画的楼（building-parts.ts lowTierPartBuildings）。 */
export function lowTierPartBuildings(buildings: readonly Building[], budget = LOW_PARTS_TRIANGLES): Set<string> {
  const cands = buildings
    .filter((b) => b.parts && b.parts.length >= 2)
    .map((b) => ({
      id: b.id,
      peak: Math.max(...b.parts!.map((p) => p.top)),
      extra: b.parts!.slice(1).reduce((s, p) => s + partTriangles([p.ring!, ...(p.holes ?? [])]), 0),
    }))
    .sort((a, c) => c.peak - a.peak || (a.id < c.id ? -1 : 1));
  const out = new Set<string>();
  let used = 0;
  for (const c of cands) {
    if (used + c.extra > budget) continue;
    used += c.extra;
    out.add(c.id);
  }
  return out;
}

/** 一栋楼底座（part 0 或整栋）的街墙：外环（dm）、墙脚地面、墙底与墙顶、楼体序号。没有可画的环时 null。 */
export interface StreetWalls {
  outer: FlatXY;
  /** 整圈墙脚最低的地面（dm）= 客户端 PreparedBuilding.low。 */
  low: number;
  bottom: number;
  top: number;
  body: number;
}

/**
 * 客户端的楼体规划：每栋楼一项（与 buildings 下标对齐），以及共面墙去重的结果。
 * useParts：哪些楼按分层体块画（HIGH 档全部；LOW 档传 lowTierPartBuildings 的集合）。
 */
export function streetBodies(
  buildings: readonly Building[],
  ground: HeightFn,
  useParts?: (b: Building) => boolean,
): { walls: (StreetWalls | null)[]; cutsOf: WallCutsFn } {
  const bodies: WallBody[] = [];
  const walls = buildings.map((b): StreetWalls | null => {
    const ring = normalizeRing(b.footprint);
    if (!ring) return null;
    const [cx, cy] = ringCentroid(ring.outer);
    const rings = [ring.outer, ...ring.holes];
    const base = b.base !== 0 ? b.base : ground(cx, cy);
    const low = lowestAlongRings(rings, ground);
    const bottom = Math.min(base, low) - SINK_DM;
    const top = base + Math.max(b.height, MIN_HEIGHT_DM);
    const parts = useParts && !useParts(b) ? null : prepareParts(b, ring, bottom, base, b.base !== 0 ? 0 : base);
    if (!parts) {
      bodies.push({ rings, bottom, top });
      return { outer: ring.outer, low, bottom, top, body: bodies.length - 1 };
    }
    const first = bodies.length;
    for (const pt of parts) bodies.push({ rings: pt.rings, bottom: pt.bottom, top: pt.top });
    return { outer: ring.outer, low, bottom: parts[0]!.bottom, top: parts[0]!.top, body: first };
  });
  return { walls, cutsOf: planWallCuts(bodies) };
}

function prepareParts(
  b: Pick<Building, 'parts'>,
  footprint: { outer: FlatXY; holes: FlatXY[] },
  bottom: number,
  base: number,
  shift: number,
): { index: number; rings: FlatXY[]; bottom: number; top: number }[] | null {
  if (!b.parts || b.parts.length < 2) return null;
  const out: { index: number; rings: FlatXY[]; bottom: number; top: number }[] = [];
  const tops = [...new Set(b.parts.map((p) => Math.max(p.top + shift, base + MIN_HEIGHT_DM)))].sort((a, c) => a - c);
  b.parts.forEach((pt, index) => {
    const ring = index === 0 ? footprint : pt.ring ? normalizeRing({ outer: pt.ring, holes: pt.holes }) : null;
    if (!ring) return;
    const top = Math.max(pt.top + shift, base + MIN_HEIGHT_DM);
    const below = tops.filter((t) => t < top);
    const b0 = index === 0 ? bottom : below.length > 0 ? below[below.length - 1]! : bottom;
    if (top <= b0) return;
    out.push({ index, rings: [ring.outer, ...ring.holes], bottom: b0, top, });
  });
  return out.length >= 2 && out[0]!.index === 0 ? out : null;
}

/** 街面带（离地 dm）：墙在这个高度范围内被画出来，kit 才贴得上去。 */
export const STREET_BAND_DM: readonly [number, number] = [5, 32];

/**
 * 一条底座外环边在街面高度真正画出来的范围：[s0, s1, 可见的顶离地 dm][]（沿边 dm，升序、互不重叠）。
 * 可见 = 这一段墙从地面（+0.5 m 之内）一直画到至少离地 3.2 m；第三个数是它连续画到多高（kit 顶不能超过）。
 */
export function streetVisible(w: StreetWalls, edge: number, cutsOf: WallCutsFn): [number, number, number][] {
  const n = w.outer.length >> 1;
  const j = (edge + 1) % n;
  const len = Math.hypot(w.outer[j * 2]! - w.outer[edge * 2]!, w.outer[j * 2 + 1]! - w.outer[edge * 2 + 1]!);
  const cuts = cutsOf(w.body, 0, edge);
  const spans = cuts ? visibleSpans(len, w.bottom, w.top, cuts) : [{ s0: 0, s1: len, z0: w.bottom, z1: w.top }];
  const out: [number, number, number][] = [];
  for (const s of spans.filter((x) => x.z0 <= w.low + STREET_BAND_DM[0] && x.z1 >= w.low + STREET_BAND_DM[1]).sort((a, b) => a.s0 - b.s0)) {
    const last = out[out.length - 1];
    const top = s.z1 - w.low;
    if (last && Math.abs(last[1] - s.s0) < 1e-6 && Math.abs(last[2] - top) < 1e-6) last[1] = s.s1;
    else out.push([s.s0, s.s1, top]);
  }
  return out;
}
