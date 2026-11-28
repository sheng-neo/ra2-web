/**
 * R6 电车走廊数据驱动铺面（接口 I-R6-1）：Building.shops 的代码表、招牌文字副文件（city/signs/shop-signs-<sha8>.json）的格式、
 * 以及铺位夜间状态的纯函数——离线管线（@central/citymap 的 stages/shops.ts）与客户端（render/shops）共用同一份，逐位一致。
 *
 * 红线（负责人 D7，2026-11-28）：central.json（含 Building.shops、meta.shops）里没有任何名称；真实店名只在副文件的
 * texts[i].zh / texts[i].en 两个字段，且逐条带出处（zhFrom / enFrom）。这里的通用招牌词（SIGN_WORDS）只是行业通称。
 */

/** 铺位类型（Building.shops.b[i][3]，规格 §2.2）。 */
export const ShopBayType = {
  /** 开着门的亮铺：玻璃 + 门 + 室内。 */
  LitShop: 0,
  /** 关了门但整夜亮着的厅（银行大堂、收铺后亮着的陈列室）。 */
  LitClosed: 1,
  /** 自动柜员机间（整夜亮）。 */
  Atm: 2,
  /** 大厦 / 酒店大堂（整夜亮）。 */
  Lobby: 3,
  /** 透光卷闸：闸后室内亮着。 */
  Grille: 4,
  /** 实心铝卷闸。 */
  Shutter: 5,
  /** 暗的门洞、后勤口、没开灯的铺。 */
  Dark: 6,
  /** 实墙 / 石材墙面。 */
  Solid: 7,
  /** 商场玻璃（中环东、金钟道）。 */
  MallGlass: 8,
  /** 名店连续玻璃墙。 */
  LuxuryGlass: 9,
} as const;
export type ShopBayType = (typeof ShopBayType)[keyof typeof ShopBayType];

/** 铺位类别（Building.shops.b[i][4]）：决定室内卡片、色温、招牌配色与关门时刻（规格 §1.3-11、§2.3、§2.4）。 */
export const ShopCategory = {
  /** 没有行业（实墙、门洞、卷闸、没有名字也没有通用词的铺）。 */
  None: 0,
  Restaurant: 1,
  /** 茶餐厅 / 冰室 / 粉面粥店。 */
  ChaChaanTeng: 2,
  CafeBakery: 3,
  FastFood: 4,
  Bar: 5,
  Convenience: 6,
  Supermarket: 7,
  PharmacyCosmetics: 8,
  JewelleryWatch: 9,
  MoneyExchange: 10,
  Bank: 11,
  Fashion: 12,
  Electronics: 13,
  /** 海味、参茸、药材。 */
  DriedSeafood: 14,
  Pawn: 15,
  RealEstate: 16,
  Clinic: 17,
  Beauty: 18,
  DeptStore: 19,
  Hotel: 20,
  /** 写字楼 / 大厦大堂。 */
  Office: 21,
  /** 烧腊、鲜货等食品铺。 */
  FoodShop: 22,
  Optical: 23,
  Travel: 24,
  OtherShop: 25,
} as const;
export type ShopCategory = (typeof ShopCategory)[keyof typeof ShopCategory];

/** 关门之后的样子（Building.shops.b[i][6]）。 */
export const ShopAfterClose = {
  /** 不关门 / 本来就是静态的（实墙、卷闸、门洞、大堂）。 */
  None: 0,
  /** 落实心卷闸。 */
  Shutter: 1,
  /** 关灯的暗玻璃。 */
  DarkGlass: 2,
  /** 落透光闸、里面留灯。 */
  Grille: 3,
  /** 关门但厅里整夜亮（银行）。 */
  LitClosed: 4,
} as const;
export type ShopAfterClose = (typeof ShopAfterClose)[keyof typeof ShopAfterClose];

/** 室内色温类（Building.shops.b[i][8]）：冷 5800–7000 K、中 4500–5500 K、暖 3100–3600 K。 */
export const ShopCct = { Cool: 0, Neutral: 1, Warm: 2 } as const;
export type ShopCct = (typeof ShopCct)[keyof typeof ShopCct];

/** 招牌种类（Building.shops.s[i][1]，规格 §2.4）：几何。 */
export const SignKind = {
  /** 贴墙的横招牌（灯箱或板），在招牌带上。 */
  Fascia: 0,
  /** 直接装在招牌带 / 石材上的金属字（没有箱体）。 */
  MetalLetters: 1,
  /** 深色底板上的霓虹 / LED 字（上环 1/F）。 */
  Neon: 2,
  /** 伸出墙面的直招牌：中文从上到下，两面都正读。 */
  ProjectingVertical: 3,
  /** 伸出墙面的横招牌（只有英文名的店）：横排，两面都正读。 */
  ProjectingHorizontal: 4,
  /** 雨篷前沿下挂的小灯箱（找换店）。 */
  ProjectingSmall: 5,
  /** 没有字的灯箱（餐牌照片 / 抽象色块）。 */
  TextlessBox: 6,
} as const;
export type SignKind = (typeof SignKind)[keyof typeof SignKind];

/** 牌面样式（Building.shops.s[i][2]，规格 §2.4 的配比：白灯箱 35 %、金属字 20 %、深色板 20 %、彩色 25 %）。不含任何品牌色。 */
export const SignFace = {
  /** 白色灯箱。 */
  White: 0,
  /** 金 / 铜色金属字（背光）。 */
  Gold: 1,
  /** 深色板（黑 / 藏青 / 棕，客户端按铺位种子取其一）。 */
  Dark: 2,
  /** 彩色灯箱：红、绿、蓝、橙黄。 */
  Red: 3,
  Green: 4,
  Blue: 5,
  Amber: 6,
  /** 无字灯箱：餐牌照片样、抽象色块。 */
  MenuPhoto: 7,
  Abstract: 8,
} as const;
export type SignFace = (typeof SignFace)[keyof typeof SignFace];

/** 字色（Building.shops.s[i][3]）。 */
export const SignInk = { Red: 0, Black: 1, Navy: 2, Green: 3, White: 4, Yellow: 5, Gold: 6 } as const;
export type SignInk = (typeof SignInk)[keyof typeof SignInk];

/** 牌面样式属于配比里的哪一类。 */
export type SignFaceClass = 'white' | 'gold' | 'dark' | 'saturated' | 'textless';
export function signFaceClass(face: number): SignFaceClass {
  if (face === SignFace.White) return 'white';
  if (face === SignFace.Gold) return 'gold';
  if (face === SignFace.Dark) return 'dark';
  if (face === SignFace.MenuPhoto || face === SignFace.Abstract) return 'textless';
  return 'saturated';
}

/** Building.shops.w 一行的长度与标志位。 */
export const SHOP_WALL_LEN = 7;
export const SHOP_WALL_FLAG = { cornerReturn: 1, canopy: 2, luxury: 4 } as const;
/** Building.shops.b 一行的长度；closeHour 的两个特殊值。 */
export const SHOP_BAY_LEN = 10;
export const SHOP_CLOSE_SEGMENT_RULE = 0;
export const SHOP_CLOSE_NEVER = 9999;
/** Building.shops.s 一行的长度（比规格 §1.4 多一项：末尾是墙序号，楼上招牌没有铺位时靠它定位）。 */
export const SHOP_SIGN_LEN = 12;
/** 伸出式招牌内缘离墙面的距离（cm）；外缘 = s[i][8]。 */
export const SIGN_PROJECT_GAP_CM = 30;

/**
 * R6 电车走廊数据驱动铺面（Building.shops；可选，不含任何名称，全部整数）。
 * 沿墙坐标 s：从这面墙所在边（第 part 块第 ring 个环第 edge 条边，面键与 Building.hires 相同）的起点沿边量的厘米数。
 * 「离地」的地面 = 客户端的墙脚地面 PreparedBuilding.low（整圈外环与洞每 0.5 m 采样的最低地面，见 render/walls.ts
 * lowestAlongRings；管线用同一张地形网格、同一算法算出，取整到厘米）。
 */
export interface BuildingShops {
  /** 铺面墙段（kit 墙）：[part, ring, edge, s0 cm, s1 cm, kitTop 离地 cm, flags]；flags bit0 转角回墙、bit1 有雨篷记录、bit2 名店玻璃墙。 */
  w: number[][];
  /**
   * 铺位：[墙序号, s0 cm, s1 cm, 类型, 类别, 关门时刻 ×100（0 = 段规则 / 9999 = 不关）, 关门后状态, 种子, 色温类, 招牌序号或 −1]。
   * 关门时刻是模拟钟点（十进制小时，18–26）乘 100：2250 = 22:30；≤ 1800 = 整晚不开。种子 0–65535（见 shopBayHash）。
   */
  b: number[][];
  /**
   * 招牌：[铺位序号或 −1, 种类, 牌面样式, 字色, 底 cm, 顶 cm, s0 cm, s1 cm, 伸出 cm, 文字号（shop-signs.json texts 下标）或 −1,
   * 通用字号（shop-signs.json generic 下标 = SIGN_WORDS 下标）或 −1, 墙序号]。
   * 底 / 顶为离地厘米；贴墙招牌的 s0..s1 是牌面宽，伸出 = 箱体厚；伸出式招牌的 s0..s1 是箱体厚（沿墙），
   * 牌面垂直于墙、从离墙 SIGN_PROJECT_GAP_CM 到「伸出 cm」。
   */
  s: number[][];
}

/** meta.shops：铺面招牌的文件（相对 city/<dir>/）。字形图集是离线烘好的 SDF 页（只有字形，不拼成任何名字）。 */
export interface ShopsMeta {
  dir: string;
  /** 招牌文字副文件（首帧之后才取）。 */
  text: string;
  /** SDF 字形图集：1024 × 512 RGBA8 无损 WebP（4 个通道各一页）；LOW 档用半分辨率。 */
  glyphs: string;
  glyphsLow: string;
  sha256: { text: string; glyphs: string; glyphsLow: string };
  /** 三个文件的总字节数。 */
  bytes: number;
  /** 含 D7 企业词（见 citymap/src/redlines.ts D7_COMPANY_WORDS）的招牌字串个数；冒烟脚本按它核对。 */
  d7Exempt: number;
  /** 用到的来源记录集 id（texts[i].zhFrom / enFrom 的 src 只能取这些）。 */
  sources: string[];
}

export const SHOP_SIGNS_FORMAT = 'central-shop-signs' as const;
export const SHOP_SIGNS_VERSION = 1 as const;

/** 一条店名字段的出处：来源记录集 id + 该集里的记录号。 */
export interface ShopNameRef {
  src: string;
  id: string;
}

/** 一行排好的字：字形下标（glyphs 的下标）+ 笔位（em/1000，基线上从 0 起）。 */
export interface ShopTextLine {
  /** 字体面：0 = 黑体。 */
  face: number;
  role: 'zh' | 'en';
  glyphs: [glyph: number, penX: number][];
  /** 整行的前进宽（em/1000）。 */
  width: number;
  /** 可以换行的位置（glyphs 的下标：一个词的第一个字形；英文行才有，客户端排不下时拆两行用）。 */
  breaks?: number[];
}

/** 一块招牌的文字（真实店名：只在这里，带出处）。 */
export interface ShopText {
  zh?: string;
  en?: string;
  zhFrom?: ShopNameRef;
  enFrom?: ShopNameRef;
  lines: ShopTextLine[];
}

/** 一个通用招牌词（行业通称，白名单 SIGN_WORDS 里的词，下标相同）。 */
export interface ShopGenericText {
  word: string;
  lines: ShopTextLine[];
}

/**
 * city/signs/shop-signs-<sha8>.json。字形矩形为图集像素（含四周 spread 像素的距离场边）；
 * bearingX / bearingY / advance 为 em/1000：字形四边形左缘 = 笔位 + bearingX，上缘在基线上方 bearingY，
 * 宽高 = w / h × 1000 / em。距离场：128 = 轮廓，每级 = spread / 127 像素，内部为正。LOW 页所有像素量减半。
 */
export interface ShopSignsFile {
  format: typeof SHOP_SIGNS_FORMAT;
  version: typeof SHOP_SIGNS_VERSION;
  atlas: {
    file: string;
    low: string;
    w: number;
    h: number;
    em: number;
    spread: number;
    font: string;
    /** 字体度量（em/1000）：升部、降部（负）、大写高、汉字字面上下缘。 */
    metrics: { ascent: number; descent: number; cap: number; cjkTop: number; cjkBottom: number };
  };
  /** [码位, 字体面, 通道 0–3, x, y, w, h, bearingX, bearingY, advance]。 */
  glyphs: number[][];
  texts: ShopText[];
  generic: ShopGenericText[];
}

/**
 * 招牌文字白名单（PLAN §1 红线）：行业通称，绝不是店名、企业名、人名。客户端 render/signs/whitelist.ts 从这里再导出；
 * shop-signs.json 的 generic[i].word 与它下标相同。前 31 个是 R1 的词（顺序不变），后面是 R6 为走廊铺面类别补的。
 */
export const SIGN_WORDS = [
  '藥房', '茶餐廳', '找換', '珠寶', '眼鏡', '時裝', '地產', '酒樓', '涼茶', '押',
  '士多', '五金', '鐘錶', '冰室', '麵家', '粥店', '洗衣', '診所', '牙科', '補習',
  '海味', '燒臘', '餅家', '文具', '電器', '理髮', '花店', '米舖', '茶莊', '印刷', '車房',
  // R6：走廊铺面类别的通称
  '餐廳', '粉麵', '快餐', '咖啡', '麵包', '甜品', '酒吧', '超市', '便利店', '參茸',
  '藥材', '金行', '電訊', '手機', '美容', '髮廊', '旅遊', '酒店', '銀行', '鞋店',
] as const;
export type SignWord = (typeof SIGN_WORDS)[number];

// ---------------------------------------------------------------- 夜间状态（管线与客户端逐位相同）

/** 32 位整数混洗（lowbias32；与客户端 render/windows.ts mix32、着色器 GLSL 相同）。 */
export function shopMix32(x: number): number {
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/** 三个非负整数 → [0, 1)，24 位精度（与客户端 render/windows.ts hash3 逐位相同）。 */
export function shopHash3(a: number, b: number, c: number): number {
  const h = shopMix32(((a >>> 0) ^ shopMix32(((b >>> 0) + 0x9e3779b9) >>> 0) ^ shopMix32((Math.imul(c >>> 0, 0x85ebca6b) + 0xc2b2ae35) >>> 0)) >>> 0);
  return (h >>> 8) / 16777216;
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** 20:00 的亮铺比例按路段（与 R4 render/facades/frontage.ts shopLitBase 相同）：上环 0.65、中环西 0.45、中环东 0.30、金钟道 0.6。x = 模拟米（东）。 */
export function shopLitBase(x: number): number {
  let t = 0.65 + (0.45 - 0.65) * smooth(0, 60, x);
  t += (0.3 - t) * smooth(290, 350, x);
  return t + (0.6 - t) * smooth(660, 720, x);
}

/** 钟点（18–26，< 12 当次日）、位置 x 时「亮着」的门槛（与 R4 shopLitTarget 相同，随钟点单调下降）。 */
export function shopLitTarget(clock: number, x: number): number {
  const t = clock < 12 ? clock + 24 : clock;
  return shopLitBase(x) * (1 + (0.2 - 1) * smooth(20.5, 24.5, t)) + 0.08 * (1 - smooth(18.5, 20, t));
}

/** 铺位的三个随机量（k = 71 亮不亮 / 关门时刻，72 色温，73 亮度，74 关门后招牌留不留灯）。 */
export function shopBayHash(seed: number, k: number): number {
  return shopHash3(seed, 7000, k);
}

/** 亮着的铺位类型（出路面光斑；透光闸按 0.6 折算由客户端做）。 */
export function shopTypeLit(type: number): boolean {
  return (
    type === ShopBayType.LitShop || type === ShopBayType.LitClosed || type === ShopBayType.Atm || type === ShopBayType.Lobby ||
    type === ShopBayType.Grille || type === ShopBayType.MallGlass || type === ShopBayType.LuxuryGlass
  );
}

const AFTER_TYPE: Record<number, ShopBayType> = {
  [ShopAfterClose.Shutter]: ShopBayType.Shutter,
  [ShopAfterClose.DarkGlass]: ShopBayType.Dark,
  [ShopAfterClose.Grille]: ShopBayType.Grille,
  [ShopAfterClose.LitClosed]: ShopBayType.LitClosed,
};

export interface ShopNightState {
  /** 还没到关门时刻（不关门的铺位恒为 true）。 */
  open: boolean;
  /** 这一刻画成的铺位类型（关门后换成卷闸 / 暗玻璃 / 透光闸 / 亮着的厅）。 */
  type: ShopBayType;
  /** 玻璃面亮着（出路面光斑）。 */
  lit: boolean;
  /** 招牌亮着。 */
  signLit: boolean;
}

/**
 * 铺位在某个钟点的状态（纯函数）。bay = Building.shops.b 的一行，clock = 模拟钟点（18–26，< 12 当次日），
 * x = 铺位中点的模拟坐标 x（米，东；只有「段规则」的铺位用到）。
 * - 关门时刻 9999：不关（静态的实墙 / 卷闸 / 门洞、整夜亮的大堂、银行厅、柜员机间、便利店）；
 * - 关门时刻 0（没有名字的铺，R4 的路段规则）：开着 ⇔ shopBayHash(种子, 71) < shopLitTarget(clock, x)；
 * - 其余（有名字的铺，按类别的时间窗，管线已算好）：开着 ⇔ 钟点 < 关门时刻 / 100。
 * 关门之后类型换成「关门后状态」对应的类型。招牌：开着就亮；关门后透光闸 / 亮厅、押店、银行、酒店的招牌照亮，
 * 其余 30 % 留灯（shopBayHash(种子, 74) < 0.3）。
 */
export function shopNightState(bay: readonly number[], clock: number, x: number): ShopNightState {
  const type0 = bay[3] as ShopBayType;
  const cat = bay[4]!;
  const close = bay[5]!;
  const after = bay[6]!;
  const seed = bay[7]!;
  const t = clock < 12 ? clock + 24 : clock;
  const open =
    close === SHOP_CLOSE_NEVER ? true : close === SHOP_CLOSE_SEGMENT_RULE ? shopBayHash(seed, 71) < shopLitTarget(clock, x) : t < close / 100;
  const type = open ? type0 : (AFTER_TYPE[after] ?? type0);
  const lit = shopTypeLit(type);
  const signLit =
    open || type === ShopBayType.Grille || type === ShopBayType.LitClosed ||
    cat === ShopCategory.Pawn || cat === ShopCategory.Bank || cat === ShopCategory.Hotel || shopBayHash(seed, 74) < 0.3;
  return { open, type, lit, signLit };
}
