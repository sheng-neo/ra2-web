import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lookOf } from '../crowd';
import { MID_TRIANGLES, MODEL_NEAR_CAP } from '../pedestrians';
import { animRows, modelLookOf, pickChar } from './assign';
import type { PeopleManifest } from './data';

const manifest = JSON.parse(readFileSync(new URL('../../../../public/city/models/people/people.json', import.meta.url), 'utf8')) as PeopleManifest & {
  chars: { contactDriftMm: number }[];
  sources: { licence: string }[];
};

describe('行人模型（models 轮）', () => {
  it('清单：十个角色、男女各半、三角形数在预算内、脚不滑、来源都是 CC0', () => {
    expect(manifest.chars.length).toBe(10);
    expect(manifest.chars.filter((c) => c.female).length).toBe(5);
    for (const c of manifest.chars) {
      expect(c.nearTris).toBeLessThanOrEqual(1000);
      expect(c.midTris).toBeLessThanOrEqual(manifest.mid.verts / 3);
      // 支撑期里着地点相对地面的滑动（烘焙时自检）< 1 mm
      expect(c.contactDriftMm).toBeLessThan(1);
      expect(c.height).toBeGreaterThan(1.5);
      expect(c.height).toBeLessThan(1.8);
      // 步幅 / 身高：成年人常速约 0.75–0.85，长者更短
      expect(c.stride / c.height).toBeGreaterThan(0.6);
      expect(c.stride / c.height).toBeLessThan(0.86);
    }
    // 不高于原来两级人形的三角形数：近景 52 × ≤ 900、低模 260 × 182
    expect(manifest.mid.verts / 3).toBeLessThanOrEqual(MID_TRIANGLES);
    expect(MODEL_NEAR_CAP * 1000 + 260 * (manifest.mid.verts / 3)).toBeLessThanOrEqual(52 * 900 + 260 * MID_TRIANGLES);
    expect(manifest.anim.width).toBe(manifest.bones.length * 3);
    expect(manifest.anim.height).toBe(manifest.chars.length * (manifest.walkFrames + manifest.idleFrames));
    for (const s of manifest.sources) expect(s.licence).toBe('CC0 1.0');
  });

  it('选角：性别与 Look 一致，各角色都有人用，长者约一成', () => {
    const used = new Array<number>(manifest.chars.length).fill(0);
    let elder = 0;
    const N = 4000;
    for (let seed = 1; seed <= N; seed++) {
      const look = lookOf(seed * 7919);
      const i = pickChar(manifest.chars, look, seed * 7919);
      const c = manifest.chars[i]!;
      expect(c.female).toBe(look.female);
      used[i]!++;
      if (c.tags.includes('elder')) elder++;
      const ml = modelLookOf(manifest.chars, look, seed * 7919);
      expect(ml.scale).toBeGreaterThanOrEqual(0.94);
      expect(ml.scale).toBeLessThanOrEqual(1.06);
      // 外套只有深色 / 中色（不会是白的或饱和色）
      if (c.tags.includes('jacket')) expect(Math.max(...ml.top)).toBeLessThan(0.45);
    }
    for (const n of used) expect(n).toBeGreaterThan(N * 0.03);
    expect(elder / N).toBeGreaterThan(0.08);
    expect(elder / N).toBeLessThan(0.16);
  });

  it('动画行：走一个步幅正好一个循环（脚不滑），相邻帧插值连续，站立按时间循环', () => {
    const m = { walkFrames: manifest.walkFrames, idleFrames: manifest.idleFrames, idleSeconds: manifest.idleSeconds };
    const per = m.walkFrames + m.idleFrames;
    const look = lookOf(12345);
    const ml = modelLookOf(manifest.chars, look, 12345);
    const stride = manifest.chars[ml.char]!.stride;
    const a = new Float32Array(4);
    const b = new Float32Array(4);
    const cyc = (o: Float32Array) => (o[0]! - ml.char * per + o[2]!) / m.walkFrames;
    animRows(a, 0, m, ml.char, stride, ml, true, 10, 0);
    animRows(b, 0, m, ml.char, stride, ml, true, 10 + stride * ml.scale, 0);
    expect(Math.abs(cyc(a) - cyc(b))).toBeLessThan(1e-4);
    animRows(b, 0, m, ml.char, stride, ml, true, 10 + 0.25 * stride * ml.scale, 0);
    expect(((cyc(b) - cyc(a) + 1) % 1)).toBeCloseTo(0.25, 3);
    for (let d = 0; d < 5; d += 0.013) {
      animRows(a, 0, m, ml.char, stride, ml, true, d, 0);
      expect(a[0]).toBeGreaterThanOrEqual(ml.char * per);
      expect(a[0]).toBeLessThan(ml.char * per + m.walkFrames);
      expect(a[1]).toBeLessThan(ml.char * per + m.walkFrames);
      expect(a[2]).toBeGreaterThanOrEqual(0);
      expect(a[2]).toBeLessThan(1);
    }
    animRows(a, 0, m, ml.char, stride, ml, false, 0, 3.3);
    expect(a[0]).toBeGreaterThanOrEqual(ml.char * per + m.walkFrames);
    expect(a[1]).toBeLessThan((ml.char + 1) * per);
  });
});
