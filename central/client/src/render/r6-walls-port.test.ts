/**
 * [r6:data] 管线里「街墙怎么画」的移植（citymap/src/geo/client-walls.ts）与客户端本身在真实数据上逐栋一致。
 *
 * R6 的 kit 墙（Building.shops.w）必须落在客户端真正画出来的墙上：管线用这份移植挑墙、裁掉被共面墙去重藏起来的部分、
 * 按同一个墙脚地面算「离地」的高度。这里把两边摆在一起比——改了 render/walls.ts、render/buildings.ts 的 prepareBuildings、
 * render/building-parts.ts 的 prepareParts / lowTierPartBuildings 或 data/terrain.ts 的 reliefHeight 而没同步移植，这个测试会失败
 * （同步后重跑 pnpm citymap）。整合时也可以把这几个纯函数挪进 @central/data，两边共用一份。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeTerrain, type CityFile } from '@central/data';
import { clientGround, lowTierPartBuildings as portLowParts, streetBodies, streetVisible, STREET_BAND_DM } from '../../../citymap/src/geo/client-walls';
import { reliefGrid, reliefHeight } from '../data/terrain';
import { lowTierPartBuildings } from './building-parts';
import { prepareBuildings } from './buildings';
import { visibleSpans } from './walls';

const city = JSON.parse(readFileSync(new URL('../../public/city/central.json', import.meta.url), 'utf8')) as CityFile;
const grid = decodeTerrain(new Uint8Array(readFileSync(new URL('../../public/city/terrain.bin', import.meta.url))));
const ground = reliefHeight(reliefGrid(grid));
const port = clientGround(grid);

describe('[r6:data] 街墙规划的移植与客户端一致（真实数据）', () => {
  it('地面高程函数逐点相同', () => {
    const [x0, y0, x1, y1] = city.meta.bbox;
    for (let i = 0; i < 4000; i++) {
      const x = x0 - 500 + ((x1 - x0 + 1000) * ((i * 7919) % 4001)) / 4000;
      const y = y0 - 500 + ((y1 - y0 + 1000) * ((i * 104729) % 3989)) / 3988;
      expect(port(x, y)).toBe(ground(x, y));
    }
  });

  it('LOW 档按分层体块画的楼相同', () => {
    expect([...portLowParts(city.buildings)].sort()).toEqual([...lowTierPartBuildings(city.buildings)].sort());
  });

  for (const tier of ['high', 'low'] as const) {
    it(`${tier}：每栋楼的墙脚地面、底座墙的上下缘、街面高度画出来的墙段都相同`, () => {
      const low = tier === 'low' ? lowTierPartBuildings(city.buildings) : null;
      const useParts = low ? (b: { id: string }) => low.has(b.id) : undefined;
      const { items, cutsOf } = prepareBuildings(city.buildings, ground, { useParts });
      const mine = streetBodies(city.buildings, port, useParts);
      const byId = new Map(items.map((p) => [p.b.id, p]));
      let edges = 0;
      let clipped = 0;
      city.buildings.forEach((b, bi) => {
        const p = byId.get(b.id);
        const w = mine.walls[bi];
        expect(!!w, b.id).toBe(!!p);
        if (!p || !w) return;
        const base = p.parts ? p.parts.find((x) => x.index === 0)! : { rings: p.rings, bottom: p.bottom, top: p.top, body: p.body };
        expect(w.low).toBe(p.low);
        expect([w.bottom, w.top]).toEqual([base.bottom, base.top]);
        expect(w.outer).toEqual(base.rings[0]);
        const n = w.outer.length >> 1;
        for (let e = 0; e < n; e++) {
          const j = (e + 1) % n;
          const len = Math.hypot(w.outer[j * 2]! - w.outer[e * 2]!, w.outer[j * 2 + 1]! - w.outer[e * 2 + 1]!);
          const cuts = cutsOf(base.body, 0, e);
          const spans = cuts ? visibleSpans(len, base.bottom, base.top, cuts) : [{ s0: 0, s1: len, z0: base.bottom, z1: base.top }];
          const want = spans
            .filter((s) => s.z0 <= p.low + STREET_BAND_DM[0] && s.z1 >= p.low + STREET_BAND_DM[1])
            .sort((a, c) => a.s0 - c.s0)
            .map((s) => [s.s0, s.s1, s.z1 - p.low]);
          const got = streetVisible(w, e, mine.cutsOf);
          // 移植把相邻且同高的段并成一段：按覆盖的范围比
          const cover = (list: number[][]): string => {
            const out: number[][] = [];
            for (const s of list) {
              const last = out[out.length - 1];
              if (last && Math.abs(last[1]! - s[0]!) < 1e-6 && Math.abs(last[2]! - s[2]!) < 1e-6) last[1] = s[1]!;
              else out.push([...s]);
            }
            return JSON.stringify(out);
          };
          expect(cover(got), `${b.id} 边 ${e}`).toBe(cover(want));
          edges++;
          if (cuts) clipped++;
        }
      });
      expect(edges).toBeGreaterThan(20000);
      expect(clipped).toBeGreaterThan(500);
    });
  }
});
