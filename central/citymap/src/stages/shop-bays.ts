/**
 * R6 铺面：kit 墙 → 铺位、夜间状态与招牌（规格 §1.3 第 9–14 步）。纯函数、确定性：一切「随机」都是稳定哈希。
 *
 * 1. 铺位：这条边上 R4 照片里的铺面开口（Building.hires.b，间隙 < 0.3 m 的并起来），其余 ≥ 2 m 的墙段切成合成铺位
 *    （老楼 4–6 m、写字楼 / 银行裙楼 8–15 m，之间留 0.3–0.6 m 的墙垛）。
 * 2. 有名字的铺先放：点位贴墙（≤ 6 m）的放进所在或 3 m 内最近的铺位；银行（≥ 6 m，不够就并相邻两间）、超市 / 百货（≥ 8 m）、
 *    其余进最宽的空铺；放不下时把 ≥ 7 m 的铺一分为二（每间 ≥ 3 m），还放不下的按置信度从低到高丢掉（记数）。一间铺一个名字。
 * 3. 填空：上环 / 中环西 / 湾仔 / 德辅道西 / 西港城的无名铺按配额变成「亮着的普通铺」（R4 路段规则）、卷闸、门洞；
 *    亮着的无名铺 35 % 挂通用行业字、35 % 挂无字灯箱、30 % 不挂；同一侧 40 m 内不重复同一个通用字。
 *    中环东与金钟道不编铺：只有大堂、商场玻璃、石材与卷闸。写字楼 / 裙楼没有名店的墙：靠中间一间大堂，其余实墙或暗。
 * 4. 夜间状态：有名字的铺按类别的时间窗取关门时刻（closeHour = lo + (hi − lo)·h1），无名铺用 R4 的路段规则（closeHour = 0）；
 *    每个路段 20:00 的亮铺长度占比按 route-facts §2 标定（无名铺的种子按配额挑，h1 均匀铺开）。
 * 5. 招牌：每间有名字的铺一块横招牌（牌面按类别偏好、再按路段配比 35/20/20/25 平衡）；上环 / 西港城 / 德辅道西 / 湾仔
 *    约一半的食肆、找换、药房、押店、金行、海味铺另加一块伸出墙面的真名直招牌；这些路段 1/F–3/F 的食肆、押店、找换、旅行社、
 *    酒吧、酒店、金行各有一块真名直招牌（P1）。走廊上没有通用字的伸出招牌。
 */
import {
  SHOP_CLOSE_NEVER, SHOP_CLOSE_SEGMENT_RULE, SHOP_WALL_FLAG, SIGN_PROJECT_GAP_CM, SIGN_WORDS, ShopAfterClose, ShopBayType, ShopCategory, ShopCct,
  SignFace, SignInk, SignKind, shopBayHash, shopLitTarget, shopNightState, signFaceClass, type Building, type BuildingShops, type SignFaceClass,
} from '@central/data';
import { hashU32 } from '../geo/hash';
import { CAT_CODE, type Cat } from './shop-names';
import type { Poi } from './shop-pois';
import { SEGMENTS, canopiesOver, type DrawnCanopy, type KitWall, type Segment } from './shop-walls';

/** 名店连续玻璃墙的裙楼（与客户端 render/facade.ts LUXURY_PODIUMS 相同）。 */
export const LUXURY_PODIUMS: ReadonlySet<string> = new Set(['3891de5b97']);
/** 不编铺的路段（规格 §1.3-10）。 */
export const NO_INVENTED: ReadonlySet<Segment> = new Set<Segment>(['C2', 'A']);
/** 有伸出式真名招牌的路段。 */
export const PROJECTING_SEGMENTS: ReadonlySet<Segment> = new Set<Segment>(['SW', 'W', 'DW', 'E']);
/** 各路段 20:00 亮铺长度占比的目标（route-facts §2：上环 60–70 %、中环西 40–50 %、中环东 20–35 %、金钟道商场段 60–70 %；其余路段没有实测，取相邻的值）。 */
export const LIT_TARGET: Record<Segment, number> = { DW: 0.58, W: 0.55, SW: 0.65, C1: 0.45, C2: 0.28, A: 0.64, E: 0.6 };
/** 透光闸（收铺后留灯）占街面长度的份额（route-facts §2：5–10 %）。 */
const GRILLE_FRONTAGE = 0.065;
const MIN_NAMED_BAY_M = 2;
/** 伸出式招牌之间的最小间距（m）。 */
export const PROJECT_GAP_M = 6;
/** 同一个通用字在同一侧不重复的距离（m）。 */
export const GENERIC_REPEAT_M = 40;

/** 类别的时间窗（钟点）与关门后的样子（规格 §1.3-11 的表）。after 的三个数 = 卷闸 / 暗玻璃 / 透光闸的份额。 */
const NIGHT: Partial<Record<Cat, { lo: number; hi: number; after: readonly [number, number, number] }>> = {
  restaurant: { lo: 22, hi: 24, after: [0.6, 0.4, 0] },
  cha_chaan_teng: { lo: 22, hi: 24, after: [0.6, 0.4, 0] },
  fast_food: { lo: 22, hi: 24, after: [0.6, 0.4, 0] },
  bar: { lo: 24, hi: 26, after: [0.6, 0.4, 0] },
  supermarket: { lo: 22, hi: 23, after: [0.6, 0.4, 0] },
  pharmacy_cosmetics: { lo: 22, hi: 23, after: [0.6, 0.4, 0] },
  fashion: { lo: 21, hi: 22, after: [0.6, 0.4, 0] },
  electronics_mobile: { lo: 21, hi: 22, after: [0.6, 0.4, 0] },
  optical: { lo: 21, hi: 22, after: [0.6, 0.4, 0] },
  other_shop: { lo: 21, hi: 22, after: [0.6, 0.4, 0] },
  cafe_bakery: { lo: 20, hi: 22, after: [0.6, 0.4, 0] },
  food_shop: { lo: 20, hi: 22, after: [0.6, 0.4, 0] },
  jewellery_watch: { lo: 21, hi: 22, after: [0.5, 0, 0.5] },
  dept_store: { lo: 22, hi: 22, after: [0, 0, 1] },
  money_exchange: { lo: 20, hi: 21, after: [1, 0, 0] },
  real_estate: { lo: 20, hi: 21, after: [1, 0, 0] },
  travel: { lo: 20, hi: 21, after: [1, 0, 0] },
  dried_seafood: { lo: 19, hi: 20, after: [1, 0, 0] },
  pawn: { lo: 19, hi: 20, after: [1, 0, 0] },
};
/** 晚上不开的类别（诊所、美容、写字楼……）：关门时刻 18:00，暗玻璃或卷闸。 */
const CLOSED_EVENING: ReadonlySet<Cat> = new Set<Cat>(['clinic', 'beauty', 'gym', 'education', 'gov_civic', 'religious', 'office', 'other']);

/** 类别的室内色温（规格 §2.3）。 */
const CCT: Partial<Record<Cat, ShopCct>> = {
  pharmacy_cosmetics: ShopCct.Cool, convenience: ShopCct.Cool, supermarket: ShopCct.Cool, jewellery_watch: ShopCct.Cool, bank: ShopCct.Cool,
  atm: ShopCct.Cool, electronics_mobile: ShopCct.Cool, fast_food: ShopCct.Cool, real_estate: ShopCct.Cool, clinic: ShopCct.Cool, beauty: ShopCct.Cool,
  optical: ShopCct.Cool, restaurant: ShopCct.Neutral, cha_chaan_teng: ShopCct.Neutral, money_exchange: ShopCct.Neutral, dept_store: ShopCct.Neutral,
  food_shop: ShopCct.Neutral, other_shop: ShopCct.Neutral, travel: ShopCct.Neutral, office: ShopCct.Neutral, cafe_bakery: ShopCct.Warm,
  fashion: ShopCct.Warm, dried_seafood: ShopCct.Warm, pawn: ShopCct.Warm, bar: ShopCct.Warm, hotel: ShopCct.Warm,
};

/** 牌面偏好（规格 §2.4）：[白, 金, 深, 彩] 的份额。 */
const FACE_BIAS: Partial<Record<Cat, readonly [number, number, number, number]>> = {
  bank: [0.5, 0, 0.5, 0], atm: [0.5, 0, 0.5, 0],
  convenience: [0.6, 0, 0, 0.4], supermarket: [0.6, 0, 0, 0.4], pharmacy_cosmetics: [0.6, 0, 0, 0.4],
  restaurant: [0.35, 0, 0.2, 0.45], cha_chaan_teng: [0.35, 0, 0.2, 0.45], cafe_bakery: [0.35, 0, 0.2, 0.45], fast_food: [0.35, 0, 0.2, 0.45],
  jewellery_watch: [0, 0.5, 0.4, 0.1], pawn: [0, 0.5, 0.4, 0.1], dried_seafood: [0, 0.5, 0.4, 0.1],
  fashion: [0.4, 0, 0.4, 0.2], electronics_mobile: [0.4, 0, 0.4, 0.2],
  money_exchange: [0.3, 0, 0, 0.7],
};
const FACE_MIX: readonly [number, number, number, number] = [0.35, 0.2, 0.2, 0.25];
const FACE_CLASSES: readonly SignFaceClass[] = ['white', 'gold', 'dark', 'saturated'];

/** 通用字 → 类别（SIGN_WORDS 的下标对齐）。走廊上的无名亮铺只用这些。 */
const GENERIC_CAT: readonly (readonly [string, Cat])[] = [
  ['茶餐廳', 'cha_chaan_teng'], ['藥房', 'pharmacy_cosmetics'], ['找換', 'money_exchange'], ['珠寶', 'jewellery_watch'], ['眼鏡', 'optical'],
  ['時裝', 'fashion'], ['地產', 'real_estate'], ['涼茶', 'food_shop'], ['士多', 'convenience'], ['鐘錶', 'jewellery_watch'],
  ['冰室', 'cha_chaan_teng'], ['麵家', 'cha_chaan_teng'], ['粥店', 'cha_chaan_teng'], ['海味', 'dried_seafood'], ['燒臘', 'food_shop'],
  ['餅家', 'cafe_bakery'], ['文具', 'other_shop'], ['電器', 'electronics_mobile'], ['花店', 'other_shop'], ['茶莊', 'food_shop'],
  ['餐廳', 'restaurant'], ['粉麵', 'cha_chaan_teng'], ['快餐', 'fast_food'], ['咖啡', 'cafe_bakery'], ['麵包', 'cafe_bakery'],
  ['甜品', 'cafe_bakery'], ['超市', 'supermarket'], ['便利店', 'convenience'], ['參茸', 'dried_seafood'], ['藥材', 'dried_seafood'],
  ['金行', 'jewellery_watch'], ['電訊', 'electronics_mobile'], ['手機', 'electronics_mobile'], ['鞋店', 'fashion'],
];

interface Bay {
  wall: number;
  s0: number;
  s1: number;
  r4: boolean;
  /** R4 开口顶（离地 cm；合成铺位 0）。 */
  topCm: number;
  poi: number;
  /** 银行的柜员机间、并进银行的第二间。 */
  role: 'shop' | 'atm';
  type: ShopBayType;
  cat: ShopCategory;
  close: number;
  after: ShopAfterClose;
  seed: number;
  cct: ShopCct;
  generic: number;
  textless: boolean;
  fixed: boolean;
}

interface Sign {
  bay: number;
  kind: SignKind;
  face: SignFace;
  ink: SignInk;
  bottom: number;
  top: number;
  s0: number;
  s1: number;
  out: number;
  text: number;
  generic: number;
  wall: number;
}

/** 放上墙的一条真名（texts 的一项；名字只在内存里，由 pack 写进副文件）。 */
export interface PlacedText {
  poi: number;
  /** 这条名字用在哪些招牌上（楼 id、招牌序号），统计与测试用。 */
  uses: { building: string; sign: number }[];
}

export interface BayStats {
  bays: number;
  r4Bays: number;
  syntheticBays: number;
  r4BayMetres: number;
  namedConfirmed: number;
  namedLikely: number;
  namedSideStreet: number;
  namedMetres: number;
  /** 铺位不够而没放上的商户数、无处可放（楼里没有 ≥ 2 m 的铺位）的商户数。 */
  droppedNoBay: number;
  splitBays: number;
  projecting: number;
  projectingUpper: number;
  upperCandidates: number;
  generic: number;
  textless: number;
  lobbies: number;
  atmBays: number;
  /** 各路段：20:00 与 21:30 的亮铺长度占比（朝轨的墙）、牌面配比、色温配比、类型配比（按长度）。 */
  perSegment: Record<Segment, {
    frontageM: number; bayM: number; namedM: number; named: number; lit20: number; lit2130: number; lit23: number;
    faces: Record<SignFaceClass, number>; cct: [number, number, number]; types: Record<string, number>;
  }>;
}

export interface BayInput {
  buildings: readonly Building[];
  walls: readonly KitWall[];
  /** 楼 id → 墙脚地面（dm）。 */
  groundDm: ReadonlyMap<string, number>;
  /** 客户端会画的雨篷（伸出式招牌要高过它们）。 */
  canopies: readonly DrawnCanopy[];
  pois: readonly Poi[];
}

export interface BayResult {
  /** 楼 id → Building.shops。 */
  shops: Map<string, BuildingShops>;
  texts: PlacedText[];
  stats: BayStats;
  /** 没放上的商户（poi 下标与原因）。 */
  dropped: { poi: number; why: string }[];
}

const h01 = (key: string, salt: string): number => hashU32(key, salt) / 4294967296;
const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
const isPodium = (b: Building): boolean => (b.storeys ?? 0) >= 25 || b.height >= 900;

/** 不够高、放不下有字招牌的 kit 墙（kit 顶离地 cm 低于它）：不安排名店。 */
export const MIN_NAMED_KIT_TOP_CM = 260;

/**
 * 一段 kit 墙的顶（离地 cm）与是否在雨篷底下（规格 K-1）：
 * - 有客户端会画的雨篷伸到这段墙前面：最低的雨篷底 − 5 cm，最高 6.5 m（不设下限：kit 不能顶进雨篷里）；
 * - 没有：铺位开口顶 + 招牌带，夹在 4.2–4.8 m；
 * - 都不超过这段墙在街面高度连续画到的高度。
 */
export function kitTopOf(w: Pick<KitWall, 'heightM' | 'canopyUnderCm'>, bayTopsCm: readonly number[]): { top: number; canopy: boolean } {
  const wallCm = Math.floor(w.heightM * 100);
  if (w.canopyUnderCm !== null) return { top: Math.min(w.canopyUnderCm - 5, 650, wallCm), canopy: true };
  const open = bayTopsCm.length ? Math.max(...bayTopsCm) : 330;
  return { top: Math.round(Math.min(clamp(open + 110, 420, 480), wallCm)), canopy: false };
}

export function buildBays(input: BayInput): BayResult {
  const { buildings, walls, pois } = input;
  const bays: Bay[] = [];
  const dropped: { poi: number; why: string }[] = [];
  const stats: BayStats = {
    bays: 0, r4Bays: 0, syntheticBays: 0, r4BayMetres: 0, namedConfirmed: 0, namedLikely: 0, namedSideStreet: 0, namedMetres: 0, droppedNoBay: 0,
    splitBays: 0, projecting: 0, projectingUpper: 0, upperCandidates: 0, generic: 0, textless: 0, lobbies: 0, atmBays: 0,
    perSegment: Object.fromEntries(
      SEGMENTS.map((s) => [s, {
        frontageM: 0, bayM: 0, namedM: 0, named: 0, lit20: 0, lit2130: 0, lit23: 0,
        faces: { white: 0, gold: 0, dark: 0, saturated: 0, textless: 0 }, cct: [0, 0, 0], types: {},
      }]),
    ) as BayStats['perSegment'],
  };

  // ---- 1. 铺位
  const wallBays = new Map<number, number[]>();
  walls.forEach((w, wi) => {
    const b = buildings[w.bi]!;
    const ground = input.groundDm.get(b.id) ?? 0;
    const key = `${b.id}:${w.edge}`;
    // R4 开口（这条边、底座外环），并掉 < 0.3 m 的间隙，裁到 kit 范围
    const r4 = (b.hires?.b ?? [])
      .filter((r) => r[0] === 0 && r[1] === 0 && r[2] === w.edge)
      .map((r) => ({ s0: Math.max(r[3]! / 100, w.s0), s1: Math.min(r[4]! / 100, w.s1), top: (r[6]! - ground) * 10 }))
      .filter((r) => r.s1 - r.s0 >= 1)
      .sort((p, q) => p.s0 - q.s0);
    const merged: { s0: number; s1: number; top: number }[] = [];
    for (const r of r4) {
      const last = merged[merged.length - 1];
      if (last && r.s0 - last.s1 < 0.3) {
        last.s1 = Math.max(last.s1, r.s1);
        last.top = Math.max(last.top, r.top);
      } else merged.push({ ...r });
    }
    const list: number[] = [];
    const push = (s0: number, s1: number, isR4: boolean, top: number): void => {
      list.push(bays.length);
      bays.push({
        wall: wi, s0, s1, r4: isR4, topCm: top, poi: -1, role: 'shop', type: ShopBayType.Solid, cat: ShopCategory.None, close: SHOP_CLOSE_NEVER,
        after: ShopAfterClose.None, seed: 0, cct: ShopCct.Neutral, generic: -1, textless: false, fixed: false,
      });
    };
    const podium = isPodium(b);
    const fill = (a: number, e: number, k: number): void => {
      if (e - a < 2) return;
      const pier = 0.3 + 0.3 * h01(`${key}:${k}`, 'pier');
      const target = podium ? 8 + 7 * h01(`${key}:${k}`, 'unit') : 4 + 2 * h01(`${key}:${k}`, 'unit');
      const n = Math.max(1, Math.round((e - a - pier) / (target + pier)));
      const width = (e - a - (n + 1) * pier) / n;
      if (width < 1.5) return;
      for (let i = 0; i < n; i++) push(a + pier + i * (width + pier), a + pier + i * (width + pier) + width, false, 0);
    };
    let cur = w.s0;
    merged.forEach((r, k) => {
      fill(cur, r.s0, k);
      push(r.s0, r.s1, true, r.top);
      cur = r.s1;
    });
    fill(cur, w.s1, merged.length);
    list.sort((p, q) => bays[p]!.s0 - bays[q]!.s0);
    wallBays.set(wi, list);
  });

  const span = (wi: number): number => walls[wi]!.s1 - walls[wi]!.s0;
  // kit 顶只由雨篷与墙高决定的墙可以先算：雨篷很低（kit 顶 < 2.6 m）的墙放不下有字的招牌，不安排名店
  const tooLow = (wi: number): boolean => {
    const w = walls[wi]!;
    return w.canopyUnderCm !== null && kitTopOf(w, []).top < MIN_NAMED_KIT_TOP_CM;
  };

  // ---- 2. 有名字的铺
  const named = pois
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.decision === 'gf_shop' || p.decision === 'gf_likely' || p.decision === 'gf_shop_side_street');
  const mainWalls = new Map<number, number[]>();
  walls.forEach((w, wi) => {
    if (!w.corner) (mainWalls.get(w.bi) ?? mainWalls.set(w.bi, []).get(w.bi)!).push(wi);
  });
  const width = (bi: number): number => bays[bi]!.s1 - bays[bi]!.s0;
  const free = (bi: number): boolean => bays[bi]!.poi < 0 && width(bi) >= MIN_NAMED_BAY_M;
  // 侧街铺：同一条边上的回墙段（按雨篷切开后可能不止一段）
  const returnWalls = (p: Poi): number[] => walls.map((w, wi) => ({ w, wi })).filter(({ w }) => w.corner && w.bi === p.bi && w.edge === walls[p.wall]!.edge).map(({ wi }) => wi);
  const poolOf = (p: Poi): number[] =>
    (p.decision === 'gf_shop_side_street' ? returnWalls(p) : (mainWalls.get(p.bi) ?? [])).filter((wi) => !tooLow(wi)).flatMap((wi) => wallBays.get(wi) ?? []);
  const placeIn = (bi: number, pi: number): void => {
    bays[bi]!.poi = pi;
  };
  /** 把一间 ≥ 7 m 的铺一分为二（各 ≥ 3 m），返回新的一间（后半）。 */
  const split = (bi: number): number => {
    const b = bays[bi]!;
    const mid = (b.s0 + b.s1) / 2;
    const nb: Bay = { ...b, s0: mid + 0.15, poi: -1, role: 'shop' };
    b.s1 = mid - 0.15;
    bays.push(nb);
    const list = wallBays.get(b.wall)!;
    list.splice(list.indexOf(bi) + 1, 0, bays.length - 1);
    stats.splitBays++;
    return bays.length - 1;
  };
  const tieKey = (pi: number): number => hashU32(pois[pi]!.key, 'bay');
  const order = (list: { p: Poi; i: number }[]): { p: Poi; i: number }[] =>
    [...list].sort((a, b) => b.p.confidence - a.p.confidence || tieKey(a.i) - tieKey(b.i) || (a.p.key < b.p.key ? -1 : 1));
  const needOf = (p: Poi): number => (p.cat === 'bank' ? 6 : p.cat === 'supermarket' || p.cat === 'dept_store' ? 8 : 0);
  const pending: { p: Poi; i: number }[] = [];
  // 2a. 点位贴墙的：所在的铺位，或 3 m 内最近的空铺
  for (const { p, i } of order(named.filter(({ p }) => p.posPrecision === 'frontage' && p.decision !== 'gf_shop_side_street'))) {
    // 同一条边上的各段墙（按雨篷切开的）都算
    const list = (mainWalls.get(p.bi) ?? []).filter((wi) => walls[wi]!.edge === walls[p.wall]!.edge && !tooLow(wi)).flatMap((wi) => wallBays.get(wi) ?? []).filter(free);
    let best = -1;
    let bd = Infinity;
    for (const bi of list) {
      const b = bays[bi]!;
      const d = p.sAlong < b.s0 ? b.s0 - p.sAlong : p.sAlong > b.s1 ? p.sAlong - b.s1 : 0;
      if (d < bd) [bd, best] = [d, bi];
    }
    if (best >= 0 && bd <= 3) placeIn(best, i);
    else pending.push({ p, i });
  }
  for (const x of named) if (x.p.posPrecision !== 'frontage' || x.p.decision === 'gf_shop_side_street') pending.push(x);
  // 2b. 银行、超市 / 百货、其余
  const rank = (p: Poi): number => (p.cat === 'bank' ? 0 : p.cat === 'supermarket' || p.cat === 'dept_store' ? 1 : 2);
  const queue = [...pending].sort((a, b) => rank(a.p) - rank(b.p) || b.p.confidence - a.p.confidence || tieKey(a.i) - tieKey(b.i) || (a.p.key < b.p.key ? -1 : 1));
  for (const { p, i } of queue) {
    const pool = poolOf(p);
    const frees = pool.filter(free).sort((a, b) => width(b) - width(a) || a - b);
    const need = needOf(p);
    if (p.decision === 'gf_shop_side_street') {
      // 回墙上靠转角的一间
      const corner = p.sAlong;
      const near = pool.filter(free).sort((a, b) => Math.abs((bays[a]!.s0 + bays[a]!.s1) / 2 - corner) - Math.abs((bays[b]!.s0 + bays[b]!.s1) / 2 - corner) || a - b)[0];
      if (near !== undefined) placeIn(near, i);
      else dropped.push({ poi: i, why: 'no free bay on the return wall' });
      continue;
    }
    if (frees.length && (need === 0 || width(frees[0]!) >= need)) {
      placeIn(frees[0]!, i);
      continue;
    }
    if (need > 0) {
      // 并相邻两间空铺（同一面墙、相邻）
      let done = false;
      for (const wi of mainWalls.get(p.bi) ?? []) {
        const list = wallBays.get(wi) ?? [];
        for (let k = 0; k + 1 < list.length && !done; k++) {
          const a = list[k]!;
          const b = list[k + 1]!;
          if (!free(a) || !free(b) || width(a) + width(b) < need) continue;
          placeIn(a, i);
          placeIn(b, i);
          bays[b]!.role = 'atm';
          done = true;
        }
        if (done) break;
      }
      if (done) continue;
      if (frees.length) {
        placeIn(frees[0]!, i);
        continue;
      }
    }
    // 2c. 没有空铺：把 ≥ 7 m 的铺（不是银行）一分为二
    const big = pool.filter((bi) => width(bi) >= 7 && (bays[bi]!.poi < 0 || pois[bays[bi]!.poi]!.cat !== 'bank')).sort((a, b) => width(b) - width(a) || a - b)[0];
    if (big !== undefined) {
      const nb = split(big);
      placeIn(bays[big]!.poi < 0 ? big : nb, i);
      continue;
    }
    dropped.push({ poi: i, why: pool.length ? 'more named shops than bays' : 'no bay on the wall' });
  }
  // 2d. 银行、超市 / 百货的铺面不够宽（点位贴墙的直接进了所在的窄铺）：并掉同一面墙上相邻的空铺，直到够宽
  for (const { p, i } of named) {
    const need = needOf(p);
    if (need === 0) continue;
    for (let guard = 0; guard < 4; guard++) {
      const mine = bays.map((b, bi) => ({ b, bi })).filter(({ b }) => b.poi === i);
      if (!mine.length || mine.reduce((n, { bi }) => n + width(bi), 0) >= need) break;
      const list = wallBays.get(mine[0]!.b.wall)!;
      const idx = mine.map(({ bi }) => list.indexOf(bi)).sort((a, b) => a - b);
      const cand = [list[idx[0]! - 1], list[idx[idx.length - 1]! + 1]].filter((bi): bi is number => bi !== undefined && bays[bi]!.poi < 0 && width(bi) >= 1.5);
      const take = cand.sort((a, b) => width(b) - width(a) || a - b)[0];
      if (take === undefined) break;
      placeIn(take, i);
      // 窄的一间当柜员机间（只对银行）；其余并成同一家的铺面
      const all = [...mine.map(({ bi }) => bi), take];
      const widest = all.sort((a, b) => width(b) - width(a) || a - b)[0]!;
      for (const bi of all) bays[bi]!.role = p.cat === 'bank' && bi !== widest && width(bi) <= 4 ? 'atm' : 'shop';
    }
  }
  stats.droppedNoBay = dropped.length;

  // ---- 3. 有名字的铺：类型、时间窗、色温
  const seedOf = (k: string): number => hashU32(k, 'seed') & 0xffff;
  const pickAfter = (c: Cat, h: number): ShopAfterClose => {
    const a = NIGHT[c]?.after ?? [0.5, 0.5, 0];
    return h < a[0] ? ShopAfterClose.Shutter : h < a[0] + a[1] ? ShopAfterClose.DarkGlass : ShopAfterClose.Grille;
  };
  bays.forEach((b, bi) => {
    if (b.poi < 0) return;
    const p = pois[b.poi]!;
    const key = `${p.key}:${bi}`;
    b.fixed = true;
    b.seed = seedOf(p.key);
    b.cat = CAT_CODE[p.cat];
    b.cct = CCT[p.cat] ?? ShopCct.Neutral;
    if (p.cat === 'bank' || p.cat === 'atm') {
      // 银行：厅整夜亮（关门的亮厅），柜员机间整夜亮
      b.type = b.role === 'atm' || p.cat === 'atm' ? ShopBayType.Atm : ShopBayType.LitClosed;
      b.close = SHOP_CLOSE_NEVER;
    } else if (p.cat === 'hotel') {
      b.type = ShopBayType.Lobby;
      b.close = SHOP_CLOSE_NEVER;
    } else if (p.cat === 'convenience') {
      b.type = ShopBayType.LitShop;
      b.close = SHOP_CLOSE_NEVER;
    } else if (CLOSED_EVENING.has(p.cat)) {
      b.type = ShopBayType.LitShop;
      b.close = 1800;
      b.after = h01(key, 'after') < 0.5 ? ShopAfterClose.DarkGlass : ShopAfterClose.Shutter;
    } else {
      const n = NIGHT[p.cat] ?? { lo: 21, hi: 22, after: [0.6, 0.4, 0] as const };
      b.type = LUXURY_PODIUMS.has(p.building) ? ShopBayType.LuxuryGlass : ShopBayType.LitShop;
      b.close = Math.round((n.lo + (n.hi - n.lo) * shopBayHash(b.seed, 71)) * 100);
      b.after = pickAfter(p.cat, h01(key, 'after'));
    }
  });
  // 有柜员机记录的银行：并了两间以上时最窄的一间当柜员机间；只有一间（≥ 5.5 m）时在一头切出 2.2–2.5 m
  for (const pi of new Set(bays.filter((b) => b.poi >= 0 && pois[b.poi]!.cat === 'bank' && pois[b.poi]!.hasAtm).map((b) => b.poi))) {
    const mine = bays.map((b, bi) => ({ b, bi })).filter(({ b }) => b.poi === pi);
    if (mine.some(({ b }) => b.role === 'atm')) continue;
    if (mine.length >= 2) {
      const narrow = [...mine].sort((p, q) => width(p.bi) - width(q.bi) || p.bi - q.bi)[0]!;
      narrow.b.role = 'atm';
      narrow.b.type = ShopBayType.Atm;
    } else if (width(mine[0]!.bi) >= 5.5) {
      const { b, bi } = mine[0]!;
      const atm = width(bi) >= 7.5 ? 2.5 : 2.2;
      const nb: Bay = { ...b, s0: b.s1 - atm, role: 'atm', type: ShopBayType.Atm };
      b.s1 -= atm + 0.3;
      bays.push(nb);
      const list = wallBays.get(b.wall)!;
      list.splice(list.indexOf(bi) + 1, 0, bays.length - 1);
    }
  }

  // ---- 4. 填空（按路段的配额）
  const mid = (b: Bay): [number, number] => {
    const w = walls[b.wall]!;
    const s = (b.s0 + b.s1) / 2;
    return [w.ax + w.tx * s, w.ay + w.ty * s];
  };
  const litAt = (b: Bay, clock: number): boolean => shopNightState([0, 0, 0, b.type, b.cat, b.close, b.after, b.seed, b.cct, -1], clock, mid(b)[0]).lit;
  /** 挑一个种子，让 shopBayHash(seed, 71) 落在 [lo, hi)。 */
  const seedIn = (key: string, lo: number, hi: number): number => {
    let s = seedOf(key);
    for (let k = 0; k < 65536; k++) {
      const h = shopBayHash(s, 71);
      if (h >= lo && h < hi) return s;
      s = (s + 1) & 0xffff;
    }
    return s;
  };
  for (const seg of SEGMENTS) {
    const segWalls = walls.map((w, wi) => ({ w, wi })).filter(({ w }) => w.segment === seg);
    const frontage = segWalls.filter(({ w }) => !w.corner).reduce((s, { w }) => s + (w.s1 - w.s0), 0);
    const segBays = segWalls.flatMap(({ wi }) => wallBays.get(wi) ?? []);
    const invent = !NO_INVENTED.has(seg);
    // 4a. 大堂：写字楼 / 裙楼的墙、以及不编铺路段的每面墙，没有名店时靠中间一间（≥ 3 m）；名店裙楼整面是连续玻璃
    for (const { w, wi } of segWalls) {
      const list = wallBays.get(wi) ?? [];
      const b = buildings[w.bi]!;
      if (LUXURY_PODIUMS.has(b.id)) {
        // 连续的橱窗，每五间夹一间石材墙面（橱窗组之间的石墩 / 入口侧墙）
        list.forEach((bi, k) => {
          if (bays[bi]!.fixed) return;
          const stone = k % 5 === 2;
          Object.assign(bays[bi]!, {
            type: stone ? ShopBayType.Solid : ShopBayType.LuxuryGlass, close: SHOP_CLOSE_NEVER, cct: ShopCct.Cool, fixed: true, seed: seedOf(`${b.id}:${bi}`),
          });
        });
        continue;
      }
      if (w.corner || !(isPodium(b) || !invent)) continue;
      if (list.some((bi) => bays[bi]!.poi >= 0 && bays[bi]!.type !== ShopBayType.Atm)) continue;
      // 每栋楼一间大堂：放在最长的那面朝轨墙上（≥ 40 m 的墙各自一间）
      const longest = [...(mainWalls.get(w.bi) ?? [])].sort((p, q) => span(q) - span(p) || p - q)[0];
      if (wi !== longest && w.s1 - w.s0 < 40) continue;
      // 不编铺的路段：街面不足 20 m 的小楼不设大堂（石材 / 卷闸）
      if (!invent && !isPodium(b) && span(longest!) < 20) continue;
      const centre = (w.s0 + w.s1) / 2;
      const cand = list.filter((bi) => !bays[bi]!.fixed && width(bi) >= 3).sort((p, q) => Math.abs((bays[p]!.s0 + bays[p]!.s1) / 2 - centre) - Math.abs((bays[q]!.s0 + bays[q]!.s1) / 2 - centre) || p - q)[0];
      if (cand === undefined) continue;
      // 大堂 3–6 m：更宽的铺位只取中间一段，两边各留一间（石材墙面）
      const lobbyW = 4 + 2 * h01(`${b.id}:${cand}`, 'lobby');
      if (width(cand) > lobbyW + 2.6) {
        const y = bays[cand]!;
        const c = (y.s0 + y.s1) / 2;
        const left: Bay = { ...y, s1: c - lobbyW / 2 - 0.3 };
        const right: Bay = { ...y, s0: c + lobbyW / 2 + 0.3 };
        y.s0 = c - lobbyW / 2;
        y.s1 = c + lobbyW / 2;
        const at = list.indexOf(cand);
        bays.push(left, right);
        list.splice(at, 0, bays.length - 2);
        list.splice(at + 2, 0, bays.length - 1);
      }
      Object.assign(bays[cand]!, {
        type: ShopBayType.Lobby, cat: ShopCategory.Office, close: SHOP_CLOSE_NEVER, cct: ShopCct.Neutral, fixed: true, seed: seedOf(`${b.id}:${cand}`),
      });
      stats.lobbies++;
    }
    // 4b. 无名铺：按配额点亮
    segBays.length = 0;
    segBays.push(...segWalls.flatMap(({ wi }) => wallBays.get(wi) ?? []));
    const open = segBays.filter((bi) => !bays[bi]!.fixed).sort((p, q) => hashU32(`${seg}:${walls[bays[p]!.wall]!.building}:${p}`, 'fill') - hashU32(`${seg}:${walls[bays[q]!.wall]!.building}:${q}`, 'fill') || p - q);
    const isMain = (bi: number): boolean => !walls[bays[bi]!.wall]!.corner;
    const clock = seg === 'C2' ? 21.5 : 20;
    let lit = segBays.filter((bi) => bays[bi]!.fixed && isMain(bi) && litAt(bays[bi]!, clock)).reduce((s, bi) => s + width(bi), 0);
    const want = LIT_TARGET[seg] * frontage;
    const litList: number[] = [];
    const darkList: number[] = [];
    for (const bi of open) {
      const w = width(bi);
      // 窄于 2 m 的是门洞 / 后勤口；回墙按同一比例但不计入配额
      if (w < 2) darkList.push(bi);
      else if (isMain(bi) ? lit + w / 2 <= want : h01(`${seg}:${bi}`, 'ret') < LIT_TARGET[seg]) {
        litList.push(bi);
        if (isMain(bi)) lit += w;
      } else darkList.push(bi);
    }
    // 亮的：不编铺的路段 = 商场玻璃；其余 = 普通铺（路段规则，h1 在 [0, 门槛) 里均匀铺开）或透光闸
    let grille = 0;
    litList.forEach((bi, k) => {
      const b = bays[bi]!;
      const key = `${walls[b.wall]!.building}:${walls[b.wall]!.edge}:${Math.round(b.s0 * 100)}`;
      b.fixed = true;
      if (!invent) {
        Object.assign(b, { type: ShopBayType.MallGlass, close: SHOP_CLOSE_NEVER, cct: ShopCct.Warm, seed: seedOf(key) });
        return;
      }
      if (isMain(bi) && grille + width(bi) / 2 <= GRILLE_FRONTAGE * frontage && width(bi) >= 3.5) {
        grille += width(bi);
        Object.assign(b, { type: ShopBayType.Grille, close: SHOP_CLOSE_NEVER, seed: seedOf(key), cct: ShopCct.Cool });
        return;
      }
      const t20 = shopLitTarget(20, mid(b)[0]);
      const lo = (k / litList.length) * t20;
      const hi = ((k + 1) / litList.length) * t20;
      Object.assign(b, {
        type: ShopBayType.LitShop, close: SHOP_CLOSE_SEGMENT_RULE, seed: seedIn(key, lo, hi),
        after: h01(key, 'after') < 0.6 ? ShopAfterClose.Shutter : ShopAfterClose.DarkGlass,
      });
    });
    // 暗的：卷闸为主；窄的、以及约四分之一是门洞 / 后勤口；不编铺的路段是石材实墙（少量卷闸）
    for (const bi of darkList) {
      const b = bays[bi]!;
      const key = `${walls[b.wall]!.building}:${walls[b.wall]!.edge}:${Math.round(b.s0 * 100)}`;
      const h = h01(key, 'dark');
      b.fixed = true;
      b.seed = seedOf(key);
      b.close = SHOP_CLOSE_NEVER;
      if (!invent) b.type = h < 0.75 ? ShopBayType.Solid : h < 0.9 ? ShopBayType.Shutter : ShopBayType.Dark;
      else b.type = width(bi) < 2 || h < 0.28 ? ShopBayType.Dark : h < 0.36 ? ShopBayType.Solid : ShopBayType.Shutter;
    }
  }
  // 4c. 色温：无名亮铺补到约 40 / 30 / 30（冷 / 中 / 暖），按路段
  for (const seg of SEGMENTS) {
    const segBays = bays.map((b, bi) => ({ b, bi })).filter(({ b }) => walls[b.wall]!.segment === seg && b.type === ShopBayType.LitShop);
    const count = [0, 0, 0];
    for (const { b } of segBays) if (b.poi >= 0) count[b.cct] = count[b.cct]! + 1;
    const total = segBays.length;
    const goal = [0.4 * total, 0.3 * total, 0.3 * total];
    for (const { b } of segBays.filter(({ b }) => b.poi < 0).sort((p, q) => hashU32(`${seg}:${p.bi}`, 'cct') - hashU32(`${seg}:${q.bi}`, 'cct') || p.bi - q.bi)) {
      const k = [0, 1, 2].sort((x, y) => goal[y]! - count[y]! - (goal[x]! - count[x]!) || x - y)[0]! as ShopCct;
      b.cct = k;
      count[k] = count[k]! + 1;
    }
  }

  // ---- 5. 招牌
  const signsOf = new Map<number, Sign[]>(); // 墙 → 招牌
  const baySign = new Map<number, Sign>();
  const texts: PlacedText[] = [];
  const textOf = new Map<number, number>();
  const textIndex = (pi: number): number => {
    let t = textOf.get(pi);
    if (t === undefined) {
      t = texts.length;
      texts.push({ poi: pi, uses: [] });
      textOf.set(pi, t);
    }
    return t;
  };
  const kitTops = new Map<number, { top: number; canopy: boolean }>();
  walls.forEach((w, wi) => {
    const tops = (wallBays.get(wi) ?? []).map((bi) => bays[bi]!.topCm).filter((t) => t > 0);
    kitTops.set(wi, kitTopOf(w, tops));
  });
  const addSign = (wi: number, s: Sign): Sign => {
    (signsOf.get(wi) ?? signsOf.set(wi, []).get(wi)!).push(s);
    return s;
  };
  /** 横招牌的上下缘（离地 cm）：高 0.7–1.3 m、底不高于 3.3 m、顶在 kit 顶之下 3 cm；雨篷很低的墙（kit 顶 < 3.7 m）招牌缩到 0.4–0.7 m。 */
  const fasciaBand = (wi: number, key: string): { bottom: number; top: number } => {
    const kt = kitTops.get(wi)!.top;
    const maxH = clamp(kt - 300, 40, 130);
    const h = maxH <= 70 ? maxH : Math.round(70 + (maxH - 70) * h01(key, 'sign-h'));
    const bottom = Math.min(330, kt - h - 3);
    return { bottom, top: bottom + h };
  };
  // 5a. 牌面：先按类别偏好抽，再按路段把配比拉到 35 / 20 / 20 / 25
  const faceOf = new Map<number, SignFaceClass>();
  for (const seg of SEGMENTS) {
    const list = bays.map((b, bi) => ({ b, bi })).filter(({ b }) => walls[b.wall]!.segment === seg && b.poi >= 0 && b.role === 'shop');
    const seen = new Set<number>();
    const owners = list.filter(({ b }) => (seen.has(b.poi) ? false : (seen.add(b.poi), true)));
    const count: Record<string, number> = { white: 0, gold: 0, dark: 0, saturated: 0 };
    for (const { b, bi } of owners) {
      const p = pois[b.poi]!;
      const bias = FACE_BIAS[p.cat] ?? FACE_MIX;
      let h = h01(p.key, 'face');
      let cls: SignFaceClass = 'white';
      for (let k = 0; k < 4; k++) {
        if (h < bias[k]!) {
          cls = FACE_CLASSES[k]!;
          break;
        }
        h -= bias[k]!;
      }
      faceOf.set(bi, cls);
      count[cls]!++;
    }
    // 平衡：把超额最多的类里、偏好允许的铺改到缺得最多的类（每次一间，直到都在 ±5 pp 内或无可改）
    const n = owners.length;
    for (let guard = 0; guard < n * 2 && n >= 8; guard++) {
      const diff = FACE_CLASSES.map((c, k) => ({ c, d: count[c]! / n - FACE_MIX[k]! }));
      const over = [...diff].sort((a, b) => b.d - a.d)[0]!;
      const under = [...diff].sort((a, b) => a.d - b.d)[0]!;
      if (over.d <= 0.05 && under.d >= -0.05) break;
      const k = FACE_CLASSES.indexOf(under.c);
      const cand = owners
        .filter(({ b, bi }) => faceOf.get(bi) === over.c && (FACE_BIAS[pois[b.poi]!.cat] ?? FACE_MIX)[k]! > 0)
        .sort((p, q) => hashU32(pois[p.b.poi]!.key, 'rebalance') - hashU32(pois[q.b.poi]!.key, 'rebalance'))[0];
      if (!cand) break;
      faceOf.set(cand.bi, under.c);
      count[over.c]!--;
      count[under.c]!++;
    }
  }
  const faceCode = (cls: SignFaceClass, key: string): { kind: SignKind; face: SignFace; ink: SignInk } => {
    const h = h01(key, 'ink');
    if (cls === 'white') return { kind: SignKind.Fascia, face: SignFace.White, ink: [SignInk.Red, SignInk.Black, SignInk.Navy, SignInk.Green][Math.floor(h * 4)]! };
    if (cls === 'gold') return { kind: SignKind.MetalLetters, face: SignFace.Gold, ink: SignInk.Gold };
    if (cls === 'dark') return { kind: SignKind.Fascia, face: SignFace.Dark, ink: h < 0.6 ? SignInk.White : SignInk.Gold };
    return {
      kind: SignKind.Fascia,
      face: [SignFace.Red, SignFace.Green, SignFace.Blue, SignFace.Amber][Math.floor(h01(key, 'hue') * 4)]!,
      ink: h < 0.7 ? SignInk.White : SignInk.Yellow,
    };
  };
  // 5b. 有名字的铺的横招牌（银行的两间共用一块）
  const fasciaDone = new Set<number>();
  bays.forEach((b, bi) => {
    if (b.poi < 0 || fasciaDone.has(bi)) return;
    const p = pois[b.poi]!;
    const group = bays.map((o, oi) => ({ o, oi })).filter(({ o }) => o.poi === b.poi && o.wall === b.wall).sort((x, y) => x.o.s0 - y.o.s0);
    for (const { oi } of group) fasciaDone.add(oi);
    const owner = group.find(({ o }) => o.role === 'shop') ?? group[0]!;
    const cls = faceOf.get(owner.oi) ?? 'white';
    const band = fasciaBand(b.wall, p.key);
    const s0 = group[0]!.o.s0 + 0.1;
    const s1 = group[group.length - 1]!.o.s1 - 0.1;
    const sign = addSign(b.wall, {
      bay: owner.oi, ...faceCode(cls, p.key), bottom: band.bottom, top: band.top, s0, s1, out: Math.round(15 + 15 * h01(p.key, 'out')),
      text: textIndex(b.poi), generic: -1, wall: b.wall,
    });
    if (sign.kind === SignKind.MetalLetters) sign.out = 3;
    baySign.set(owner.oi, sign);
  });
  // 5c. 无名亮铺：35 % 通用字、35 % 无字灯箱、30 % 不挂（按路段计数；通用字同侧 40 m 内不重复）
  const genericAt: { word: number; x: number; y: number; nx: number; ny: number }[] = [];
  for (const seg of SEGMENTS) {
    if (NO_INVENTED.has(seg)) continue;
    const list = bays
      .map((b, bi) => ({ b, bi }))
      .filter(({ b }) => walls[b.wall]!.segment === seg && b.poi < 0 && b.type === ShopBayType.LitShop && b.s1 - b.s0 >= 2)
      .sort((p, q) => hashU32(`${seg}:${walls[p.b.wall]!.building}:${p.bi}`, 'gen') - hashU32(`${seg}:${walls[q.b.wall]!.building}:${q.bi}`, 'gen') || p.bi - q.bi);
    const segFaces: Record<string, number> = { white: 0, gold: 0, dark: 0, saturated: 0 };
    for (const [bi, cls] of faceOf) if (walls[bays[bi]!.wall]!.segment === seg) segFaces[cls]!++;
    list.forEach(({ b, bi }, k) => {
      const w = walls[b.wall]!;
      const key = `${w.building}:${w.edge}:${Math.round(b.s0 * 100)}`;
      const slot = (k % 20) / 20;
      // 雨篷很低的墙段放不下招牌
      if (slot >= 0.7 || kitTops.get(b.wall)!.top < MIN_NAMED_KIT_TOP_CM) return;
      const band = fasciaBand(b.wall, key);
      const [x, y] = mid(b);
      if (slot < 0.35) {
        // 通用字：从哈希起点顺着找一个同侧 40 m 内没用过的
        const start = hashU32(key, 'word') % GENERIC_CAT.length;
        for (let t = 0; t < GENERIC_CAT.length; t++) {
          const [word, cat] = GENERIC_CAT[(start + t) % GENERIC_CAT.length]!;
          const wi = (SIGN_WORDS as readonly string[]).indexOf(word);
          if (wi < 0) continue;
          if (genericAt.some((g) => g.word === wi && g.nx * w.nx + g.ny * w.ny > 0.5 && Math.hypot(g.x - x, g.y - y) < GENERIC_REPEAT_M)) continue;
          genericAt.push({ word: wi, x, y, nx: w.nx, ny: w.ny });
          b.cat = CAT_CODE[cat];
          // 牌面：补这个路段配比里缺得最多的一类
          const tot = FACE_CLASSES.reduce((n, c) => n + segFaces[c]!, 0) + 1;
          const cls = [...FACE_CLASSES].sort((p, q) => segFaces[p]! / tot - FACE_MIX[FACE_CLASSES.indexOf(p)]! - (segFaces[q]! / tot - FACE_MIX[FACE_CLASSES.indexOf(q)]!))[0]!;
          segFaces[cls]!++;
          baySign.set(bi, addSign(b.wall, {
            bay: bi, ...faceCode(cls, key), bottom: band.bottom, top: band.top, s0: b.s0 + 0.1, s1: b.s1 - 0.1, out: Math.round(15 + 15 * h01(key, 'out')),
            text: -1, generic: wi, wall: b.wall,
          }));
          stats.generic++;
          return;
        }
      }
      b.textless = true;
      baySign.set(bi, addSign(b.wall, {
        bay: bi, kind: SignKind.TextlessBox, face: h01(key, 'tl') < 0.5 ? SignFace.MenuPhoto : SignFace.Abstract, ink: SignInk.White, bottom: band.bottom,
        top: band.top, s0: b.s0 + 0.1, s1: b.s1 - 0.1, out: Math.round(15 + 15 * h01(key, 'out')), text: -1, generic: -1, wall: b.wall,
      }));
      stats.textless++;
    });
  }
  // 5d. 伸出式真名招牌（上环 / 西港城 / 德辅道西 / 湾仔）
  const projAt: { x: number; y: number }[] = [];
  const PROJ_CATS: ReadonlySet<Cat> = new Set<Cat>(['restaurant', 'cha_chaan_teng', 'money_exchange', 'pharmacy_cosmetics', 'pawn', 'jewellery_watch', 'dried_seafood']);
  const UPPER_CATS: ReadonlySet<Cat> = new Set<Cat>(['restaurant', 'cha_chaan_teng', 'pawn', 'money_exchange', 'travel', 'bar', 'hotel', 'jewellery_watch']);
  /** 墙上 s 处前方 2 m 内（招牌伸出的范围）客户端会画的雨篷顶的最高处（离地 cm；没有雨篷时 0）。 */
  const canopyTopCm = (wi: number, at: number): number => {
    const w = walls[wi]!;
    const ground = input.groundDm.get(w.building) ?? 0;
    let top = 0;
    for (const c of canopiesOver(w, at - 0.6, at + 0.6, input.canopies, 2.2)) top = Math.max(top, (c.topDm - ground) * 10);
    return top;
  };
  const project = (wi: number, s: number, pi: number, bay: number, key: string): boolean => {
    const w = walls[wi]!;
    const p = pois[pi]!;
    const x = w.ax + w.tx * s;
    const y = w.ay + w.ty * s;
    if (projAt.some((q) => Math.hypot(q.x - x, q.y - y) < PROJECT_GAP_M)) return false;
    // 底：雨篷顶 + 0.3 m，至少 4.9 m（高过巴士净空，伸到车行道上方也无碍）；顶不过 8 m、不过墙顶
    const wallCm = Math.floor(w.heightM * 100);
    const bottom = Math.max(Math.round(canopyTopCm(wi, s) + 30), 490);
    const vertical = !!p.zh;
    const n = vertical ? [...p.zh!.replace(/\s+/g, '')].length : 0;
    const height = vertical ? clamp(n * 55 + 30, 120, 240) : 70;
    if (bottom + height > Math.min(800, wallCm + 300)) return false;
    const widthCm = vertical ? 80 : 180;
    const cls = faceOf.get(bay) ?? (['white', 'saturated', 'saturated', 'dark'] as const)[hashU32(key, 'pface') % 4]!;
    const code = faceCode(cls === 'gold' ? 'dark' : cls, key);
    addSign(wi, {
      bay, kind: vertical ? SignKind.ProjectingVertical : SignKind.ProjectingHorizontal, face: code.face, ink: code.ink, bottom, top: bottom + height,
      s0: s - 0.15, s1: s + 0.15, out: SIGN_PROJECT_GAP_CM + widthCm, text: textIndex(pi), generic: -1, wall: wi,
    });
    projAt.push({ x, y });
    return true;
  };
  const projected = new Set<number>();
  bays.forEach((b, bi) => {
    if (b.poi < 0 || b.role !== 'shop' || projected.has(b.poi)) return;
    const p = pois[b.poi]!;
    const w = walls[b.wall]!;
    if (!PROJECTING_SEGMENTS.has(w.segment) || w.corner || !PROJ_CATS.has(p.cat) || h01(p.key, 'proj') >= 0.5) return;
    projected.add(b.poi);
    if (project(b.wall, (b.s0 + b.s1) / 2, b.poi, bi, p.key)) stats.projecting++;
  });
  // 5e. 楼上商户的真名直招牌（P1）：1/F–3/F、指定类别、地址点名电车街的楼；每栋一块起，沿墙错开
  const upper = pois
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => {
      if (p.decision !== 'upper_or_basement' || p.why !== 'upper' || !UPPER_CATS.has(p.cat) || !PROJECTING_SEGMENTS.has(p.segment)) return false;
      const fl = p.floors.filter((f): f is number => typeof f === 'number');
      return fl.length > 0 && fl.length === p.floors.length && Math.min(...fl) >= 1 && Math.min(...fl) <= 3 && p.onTram;
    })
    .sort((a, b) => b.p.confidence - a.p.confidence || hashU32(a.p.key, 'upper') - hashU32(b.p.key, 'upper') || (a.p.key < b.p.key ? -1 : 1));
  stats.upperCandidates = upper.length;
  for (const { p, i } of upper) {
    const ws = [...(mainWalls.get(p.bi) ?? [])].sort((a, b) => span(b) - span(a) || a - b);
    let done = false;
    for (const wi of ws) {
      const w = walls[wi]!;
      const steps = Math.max(1, Math.floor((w.s1 - w.s0) / 2));
      const start = hashU32(p.key, 'upper-s') % steps;
      for (let k = 0; k < steps && !done; k++) {
        const s = w.s0 + 1 + ((start + k) % steps) * 2;
        if (s > w.s1 - 1) continue;
        done = project(wi, s, i, -1, p.key);
      }
      if (done) break;
    }
    if (done) stats.projectingUpper++;
  }

  // ---- 6. 输出（每栋楼：墙按 (边, s0)，铺位按 (墙, s0)，招牌按 (墙, s0, 种类)）
  const shops = new Map<string, BuildingShops>();
  const byBuilding = new Map<number, number[]>();
  walls.forEach((w, wi) => (byBuilding.get(w.bi) ?? byBuilding.set(w.bi, []).get(w.bi)!).push(wi));
  const cm = (m: number): number => Math.round(m * 100);
  for (const [bi, wis] of [...byBuilding].sort((a, b) => a[0] - b[0])) {
    const b = buildings[bi]!;
    const wRows: number[][] = [];
    const bRows: number[][] = [];
    const sRows: number[][] = [];
    const bayRow = new Map<number, number>();
    const signRow = new Map<Sign, number>();
    const ordered = [...wis].sort((p, q) => walls[p]!.edge - walls[q]!.edge || walls[p]!.s0 - walls[q]!.s0);
    // 先排招牌的行号（铺位行要引用它）
    const signList: Sign[] = [];
    ordered.forEach((wi) => {
      for (const s of [...(signsOf.get(wi) ?? [])].sort((p, q) => p.s0 - q.s0 || p.kind - q.kind || p.bottom - q.bottom)) {
        signRow.set(s, signList.length);
        signList.push(s);
      }
    });
    ordered.forEach((wi, row) => {
      const w = walls[wi]!;
      const kt = kitTops.get(wi)!;
      const flags = (w.corner ? SHOP_WALL_FLAG.cornerReturn : 0) | (kt.canopy ? SHOP_WALL_FLAG.canopy : 0) | (LUXURY_PODIUMS.has(b.id) ? SHOP_WALL_FLAG.luxury : 0);
      wRows.push([0, 0, w.edge, cm(w.s0), cm(w.s1), kt.top, flags]);
      for (const k of [...(wallBays.get(wi) ?? [])].sort((p, q) => bays[p]!.s0 - bays[q]!.s0)) {
        const y = bays[k]!;
        bayRow.set(k, bRows.length);
        const sign = baySign.get(k);
        bRows.push([row, cm(y.s0), cm(y.s1), y.type, y.cat, y.close, y.after, y.seed, y.cct, sign ? signRow.get(sign)! : -1]);
      }
    });
    const wallRow = new Map(ordered.map((wi, row) => [wi, row]));
    signList.forEach((s, k) => {
      sRows.push([s.bay >= 0 ? bayRow.get(s.bay)! : -1, s.kind, s.face, s.ink, s.bottom, s.top, cm(s.s0), cm(s.s1), s.out, s.text, s.generic, wallRow.get(s.wall)!]);
      if (s.text >= 0) texts[s.text]!.uses.push({ building: b.id, sign: k });
    });
    shops.set(b.id, { w: wRows, b: bRows, s: sRows });
  }

  // ---- 统计
  stats.bays = bays.length;
  for (const b of bays) {
    if (b.r4) {
      stats.r4Bays++;
      stats.r4BayMetres += b.s1 - b.s0;
    } else stats.syntheticBays++;
    if (b.type === ShopBayType.Atm) stats.atmBays++;
  }
  const placed = new Set(bays.filter((b) => b.poi >= 0).map((b) => b.poi));
  for (const pi of placed) {
    const d = pois[pi]!.decision;
    if (d === 'gf_shop') stats.namedConfirmed++;
    else if (d === 'gf_likely') stats.namedLikely++;
    else stats.namedSideStreet++;
  }
  for (const seg of SEGMENTS) {
    const st = stats.perSegment[seg];
    const segWalls = walls.map((w, wi) => ({ w, wi })).filter(({ w }) => w.segment === seg && !w.corner);
    st.frontageM = segWalls.reduce((s, { w }) => s + (w.s1 - w.s0), 0);
    const list = segWalls.flatMap(({ wi }) => wallBays.get(wi) ?? []).map((bi) => bays[bi]!);
    const sum = (f: (b: Bay) => boolean): number => list.filter(f).reduce((s, b) => s + (b.s1 - b.s0), 0);
    st.bayM = sum(() => true);
    st.namedM = sum((b) => b.poi >= 0);
    st.named = new Set(list.filter((b) => b.poi >= 0).map((b) => b.poi)).size;
    st.lit20 = st.frontageM ? sum((b) => litAt(b, 20)) / st.frontageM : 0;
    st.lit2130 = st.frontageM ? sum((b) => litAt(b, 21.5)) / st.frontageM : 0;
    st.lit23 = st.frontageM ? sum((b) => litAt(b, 23)) / st.frontageM : 0;
    for (const b of list) {
      if (b.type === ShopBayType.LitShop || b.type === ShopBayType.LitClosed || b.type === ShopBayType.Lobby) st.cct[b.cct]++;
      // 类型配比按 20:00 的样子、按长度
      const t = shopNightState([0, 0, 0, b.type, b.cat, b.close, b.after, b.seed, b.cct, -1], 20, mid(b)[0]).type;
      const name = Object.entries(ShopBayType).find(([, v]) => v === t)![0];
      st.types[name] = (st.types[name] ?? 0) + (b.s1 - b.s0);
    }
    for (const { wi } of segWalls) {
      for (const s of signsOf.get(wi) ?? []) {
        if (s.kind === SignKind.ProjectingVertical || s.kind === SignKind.ProjectingHorizontal) continue;
        st.faces[signFaceClass(s.face)]++;
      }
    }
  }
  stats.namedMetres = SEGMENTS.reduce((s, k) => s + stats.perSegment[k].namedM, 0);
  return { shops, texts, stats, dropped };
}
