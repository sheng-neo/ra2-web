/**
 * R6 铺面的共享逻辑（管线与客户端逐位相同）：哈希、路段亮铺门槛与铺位夜间状态。
 * 钉死的数值由客户端 render/windows.ts hash3 与 render/facades/frontage.ts shopLitBase / shopLitTarget 算出（R4 的实现）——
 * 这里的拷贝若与它们不一致，管线标定的亮铺比例就与画面对不上。
 */
import { describe, expect, it } from 'vitest';
import {
  SHOP_BAY_LEN, SHOP_CLOSE_NEVER, SHOP_CLOSE_SEGMENT_RULE, SHOP_SIGN_LEN, SHOP_WALL_LEN, SIGN_WORDS, ShopAfterClose, ShopBayType, ShopCategory, ShopCct,
  SignFace, SignInk, SignKind, shopBayHash, shopHash3, shopLitBase, shopLitTarget, shopNightState, shopTypeLit, signFaceClass,
} from './shops';

describe('哈希与路段门槛（与客户端 R4 的实现逐位相同）', () => {
  it('shopHash3 = 客户端 hash3', () => {
    const PINNED: [number[], number][] = [
      [[0, 7000, 71], 0.6162115931510925],
      [[1, 7000, 71], 0.9163981676101685],
      [[1234, 7000, 72], 0.10254013538360596],
      [[65535, 7000, 73], 0.39355868101119995],
      [[40000, 7000, 74], 0.9654648303985596],
      [[77, 7255, 71], 0.9069607853889465],
    ];
    for (const [[a, b, c], v] of PINNED) expect(shopHash3(a!, b!, c!)).toBe(v);
    expect(shopBayHash(1234, 72)).toBe(0.10254013538360596);
  });

  it('shopLitBase / shopLitTarget = 客户端 R4 的同名函数', () => {
    const BASE: [number, number][] = [[-500, 0.65], [0, 0.65], [30, 0.55], [60, 0.45], [300, 0.4388888888888889], [320, 0.375], [400, 0.3], [690, 0.44999999999999996], [800, 0.6]];
    for (const [x, v] of BASE) expect(shopLitBase(x)).toBe(v);
    const TARGET: [number, number, number][] = [
      [18, -200, 0.73], [20, -200, 0.65], [20, 30, 0.55], [20, 150, 0.45], [20, 320, 0.375], [21.5, 500, 0.2625], [20, 700, 0.5222222222222221],
      [23, -100, 0.29453125], [1, 100, 0.08999999999999998], [26, 1500, 0.11999999999999997],
    ];
    for (const [c, x, v] of TARGET) expect(shopLitTarget(c, x)).toBe(v);
  });
});

describe('铺位夜间状态', () => {
  const bay = (type: number, cat: number, close: number, after: number, seed = 1234): number[] => [0, 0, 500, type, cat, close, after, seed, ShopCct.Neutral, -1];

  it('不关门的（9999）：整夜同一状态', () => {
    for (const type of Object.values(ShopBayType)) {
      const a = shopNightState(bay(type, ShopCategory.None, SHOP_CLOSE_NEVER, ShopAfterClose.Shutter), 18, 0);
      const b = shopNightState(bay(type, ShopCategory.None, SHOP_CLOSE_NEVER, ShopAfterClose.Shutter), 25.5, 0);
      expect(a).toEqual(b);
      expect(a.open).toBe(true);
      expect(a.type).toBe(type);
      expect(a.lit).toBe(shopTypeLit(type));
    }
    expect(Object.values(ShopBayType).filter(shopTypeLit).sort()).toEqual(
      [ShopBayType.LitShop, ShopBayType.LitClosed, ShopBayType.Atm, ShopBayType.Lobby, ShopBayType.Grille, ShopBayType.MallGlass, ShopBayType.LuxuryGlass].sort(),
    );
  });

  it('有名字的铺：钟点 < 关门时刻就开着；之后换成关门后的类型（卷闸 / 暗玻璃 / 透光闸 / 亮厅）', () => {
    const b = bay(ShopBayType.LitShop, ShopCategory.Restaurant, 2250, ShopAfterClose.Shutter); // 22.50 时 = 22:30
    expect(shopNightState(b, 22.49, 0)).toMatchObject({ open: true, type: ShopBayType.LitShop, lit: true, signLit: true });
    expect(shopNightState(b, 22.5, 0)).toMatchObject({ open: false, type: ShopBayType.Shutter, lit: false });
    // 过了午夜（钟点 < 12 当次日）
    const bar = bay(ShopBayType.LitShop, ShopCategory.Bar, 2530, ShopAfterClose.DarkGlass);
    expect(shopNightState(bar, 1.2, 0).open).toBe(true);
    expect(shopNightState(bar, 1.6, 0)).toMatchObject({ open: false, type: ShopBayType.Dark, lit: false });
    expect(shopNightState(bay(ShopBayType.LitShop, ShopCategory.JewelleryWatch, 2100, ShopAfterClose.Grille), 21.5, 0)).toMatchObject({ type: ShopBayType.Grille, lit: true, signLit: true });
    expect(shopNightState(bay(ShopBayType.LitShop, ShopCategory.Clinic, 1800, ShopAfterClose.DarkGlass), 18, 0)).toMatchObject({ open: false, lit: false });
  });

  it('无名铺（关门时刻 0）：R4 的路段规则——开着 ⇔ shopBayHash(种子, 71) < shopLitTarget(钟点, x)，随钟点只关不开', () => {
    let lit20 = 0;
    let lit23 = 0;
    const N = 4000;
    for (let seed = 0; seed < N; seed++) {
      const b = bay(ShopBayType.LitShop, ShopCategory.None, SHOP_CLOSE_SEGMENT_RULE, ShopAfterClose.Shutter, seed);
      const s20 = shopNightState(b, 20, -200);
      const s23 = shopNightState(b, 23, -200);
      expect(s20.open).toBe(shopBayHash(seed, 71) < shopLitTarget(20, -200));
      if (s23.open) expect(s20.open).toBe(true);
      lit20 += Number(s20.lit);
      lit23 += Number(s23.lit);
    }
    // 上环 20:00 约 65 %，23:00 约 29 %
    expect(Math.abs(lit20 / N - 0.65)).toBeLessThan(0.03);
    expect(Math.abs(lit23 / N - 0.2945)).toBeLessThan(0.03);
  });

  it('招牌：开着就亮；关门后透光闸 / 亮厅、押店、银行、酒店的招牌照亮，其余约三成留灯', () => {
    const closed = (cat: number, after: number, seed: number) => shopNightState(bay(ShopBayType.LitShop, cat, 1900, after, seed), 22, 0).signLit;
    expect(closed(ShopCategory.Pawn, ShopAfterClose.Shutter, 1)).toBe(true);
    expect(closed(ShopCategory.Bank, ShopAfterClose.Shutter, 1)).toBe(true);
    expect(closed(ShopCategory.Hotel, ShopAfterClose.Shutter, 1)).toBe(true);
    expect(closed(ShopCategory.DeptStore, ShopAfterClose.Grille, 1)).toBe(true);
    let on = 0;
    for (let seed = 0; seed < 2000; seed++) on += Number(closed(ShopCategory.Restaurant, ShopAfterClose.Shutter, seed));
    expect(Math.abs(on / 2000 - 0.3)).toBeLessThan(0.04);
  });
});

describe('代码表与白名单', () => {
  it('行长度、代码值不重复、牌面分类', () => {
    expect([SHOP_WALL_LEN, SHOP_BAY_LEN, SHOP_SIGN_LEN]).toEqual([7, 10, 12]);
    for (const e of [ShopBayType, ShopCategory, ShopAfterClose, ShopCct, SignKind, SignFace, SignInk]) {
      const v = Object.values(e) as number[];
      expect(new Set(v).size).toBe(v.length);
      expect([...v].sort((a, b) => a - b)).toEqual(v.map((_, i) => i));
    }
    expect([SignFace.White, SignFace.Gold, SignFace.Dark, SignFace.Red, SignFace.Green, SignFace.Blue, SignFace.Amber, SignFace.MenuPhoto, SignFace.Abstract].map(signFaceClass)).toEqual(
      ['white', 'gold', 'dark', 'saturated', 'saturated', 'saturated', 'saturated', 'textless', 'textless'],
    );
  });

  it('通用招牌词：前 31 个是 R1 的词（顺序不变），全部 1–4 个汉字、不重复', () => {
    expect(SIGN_WORDS.slice(0, 31)).toEqual([
      '藥房', '茶餐廳', '找換', '珠寶', '眼鏡', '時裝', '地產', '酒樓', '涼茶', '押', '士多', '五金', '鐘錶', '冰室', '麵家', '粥店', '洗衣', '診所', '牙科', '補習',
      '海味', '燒臘', '餅家', '文具', '電器', '理髮', '花店', '米舖', '茶莊', '印刷', '車房',
    ]);
    expect(new Set(SIGN_WORDS).size).toBe(SIGN_WORDS.length);
    for (const w of SIGN_WORDS) expect(w).toMatch(/^[一-鿿]{1,4}$/u);
  });
});
