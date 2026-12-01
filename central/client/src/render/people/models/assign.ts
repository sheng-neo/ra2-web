/**
 * 行人模型（models 轮）：每个行人用哪个模型、各分区什么颜色（纯函数，可测）。
 * 外形仍由 crowd.ts 的 lookOf(seed) 决定（性别、外套、裙、短袖、手机、配色比例都按 R4 的照片统计）；这里只是在同性别的
 * 模型里挑一个与之最相符的，并把配色调成这个模型穿得出来的样子（外套总是深色、长者灰发）。
 */
import { hash32 } from '../../streets/lamp-placement';
import { linearRGB, type V3 } from '../../streets/prop-geometry';
import { PALETTE, type Look } from '../crowd';
import type { CharMeta } from './data';

const unit = (seed: number, salt: number) => hash32(Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(salt + 101, 0x85ebca77)) / 4294967296;

export interface ModelLook {
  char: number;
  /** 整体缩放（模型身高 → 这个人的身高，限制在 ±6 %）与体宽。 */
  scale: number;
  build: number;
  top: V3;
  bottom: V3;
  skin: V3;
  hair: V3;
  shirt: V3;
  shoe: V3;
  bag: V3;
  /** 每人固定的 0–1 随机数（步态相位、站姿节奏错开）。 */
  rnd: number;
}

const GREY_HAIR: V3[] = ['#8a8680', '#6a6660', '#a8a49c'].map((c) => linearRGB(c));
const DARK_SHOE: V3 = linearRGB('#1a1614');
const DARK_TOPS: V3[] = PALETTE.dark.map((c) => linearRGB(c));

/** 长者的比例（其余按 Look 的特征挑）。 */
export const ELDER_SHARE = 0.12;

export function pickChar(chars: readonly Pick<CharMeta, 'female' | 'tags'>[], look: Look, seed: number): number {
  const elder = unit(seed, 1) < ELDER_SHARE;
  let best = -1;
  let bestScore = -1e9;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (c.female !== look.female) continue;
    const has = (t: string) => c.tags.includes(t);
    let s = unit(seed, 10 + i) * 1.2;
    s += has('elder') === elder ? 3 : -3;
    s += has('jacket') === look.jacket ? 1.5 : 0;
    s += has('skirt') === look.skirt ? 1.5 : 0;
    s += has('phone') === look.phone ? 1.2 : 0;
    s += has('short') === look.shortSleeve ? 0.8 : 0;
    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  }
  return best >= 0 ? best : seed % chars.length;
}

export function modelLookOf(chars: readonly CharMeta[], look: Look, seed: number): ModelLook {
  const char = pickChar(chars, look, seed);
  const c = chars[char]!;
  const jacket = c.tags.includes('jacket');
  // 外套：深色或中色；浅色 / 饱和色的上衣配色留给里面的衬衫
  const top = jacket && (look.topTone === 'light' || look.topTone === 'accent') ? DARK_TOPS[Math.floor(unit(seed, 2) * DARK_TOPS.length)]! : look.top;
  const shirt = jacket && look.topTone === 'light' ? look.top : look.shirt;
  return {
    char,
    scale: Math.min(Math.max(look.height / c.height, 0.94), 1.06),
    build: look.build,
    top,
    bottom: look.bottom,
    skin: look.skin,
    hair: c.grey ? GREY_HAIR[Math.floor(unit(seed, 3) * GREY_HAIR.length)]! : look.hair,
    shirt,
    // 白波鞋只配便装；写字楼装束与长者穿深色鞋
    shoe: !c.tags.includes('casual') && look.shoe[1] > 0.2 ? DARK_SHOE : look.shoe,
    bag: look.bag,
    rnd: unit(seed, 4),
  };
}

/**
 * 动画行：走路按「走过的距离 / (步幅 × 缩放)」取相位（脚不滑），站立按时间。
 * 返回 [行 A, 行 B, 混合]（行是这个角色在动画纹理里的帧号，已加角色的起始行）。
 */
export function animRows(out: Float32Array, o: number, m: { walkFrames: number; idleFrames: number; idleSeconds: number }, char: number, stride: number, ml: ModelLook, walking: boolean, dist: number, t: number): void {
  const per = m.walkFrames + m.idleFrames;
  let f: number;
  let n: number;
  let base = char * per;
  if (walking) {
    n = m.walkFrames;
    const cyc = dist / (stride * ml.scale) + ml.rnd;
    f = (cyc - Math.floor(cyc)) * n;
  } else {
    n = m.idleFrames;
    base += m.walkFrames;
    const cyc = (t / m.idleSeconds) * (0.8 + 0.4 * ml.rnd) + ml.rnd * 7;
    f = (cyc - Math.floor(cyc)) * n;
  }
  const a = Math.min(Math.floor(f), n - 1);
  out[o] = base + a;
  out[o + 1] = base + ((a + 1) % n);
  out[o + 2] = f - a;
}
