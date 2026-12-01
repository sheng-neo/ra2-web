/**
 * [slice] 街拍照片铺面（样板段）：把裁正后的真实夜景街拍照片贴在走廊街墙的街面一层。
 * 每张照片是一块竖直的四边形：a → b 是从街上看过去的左 → 右（模拟坐标，米），h 是离地高度（米）。
 * 照片本身已是夜景曝光，按自发光处理（不再受场景灯光影响），整体亮度用 GAIN 调。
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial, SRGBColorSpace, TextureLoader, type Object3D } from 'three';
import type { HeightFn } from '../data/terrain';
import { simMetresToThree } from '../coords';

interface StreetPhoto {
  file: string;
  a: [number, number];
  b: [number, number];
  h: number;
  /** 浮雕高度图（8 位灰度：0 = −1.5 m 凹进，255 = +0.6 m 凸出）；没有就是平面。 */
  depth?: string;
}

/** 照片整体亮度（线性空间的乘数）。 */
const GAIN = 0.9;
/** 贴在墙面外多远（米），避免与墙共面闪烁。 */
const OUT_M = 0.15;
/** 有浮雕时墙面基准离原墙多远（米）与深度缩放。 */
const RELIEF_BASE_M = 0.6;
const RELIEF_SCALE = 0.4;
/** 台阶侧面（门洞侧壁、招牌侧边）压暗的倍数。 */
const STEP_SHADE = 0.28;

export async function loadStreetPhotos(add: (o: Object3D) => void, ground: HeightFn, base: string): Promise<void> {
  let list: StreetPhoto[];
  try {
    const res = await fetch(`${base}street/photos.json`);
    if (!res.ok) return;
    list = ((await res.json()) as { photos: StreetPhoto[] }).photos;
  } catch {
    return;
  }
  const loader = new TextureLoader();
  for (const p of list) {
    const [ax, ay] = p.a;
    const [bx, by] = p.b;
    const len = Math.hypot(bx - ax, by - ay);
    // 从街上看左 → 右是 a → b，观察者在这条有向线段的右手边：外法线 = (dy, −dx)
    const z0 = Math.min(ground(ax * 10, ay * 10), ground(bx * 10, by * 10)) / 10;
    const relief = p.depth ? await loadRelief(`${base}street/${p.depth}`) : null;
    const ux = (by - ay) / len; // 外法线（单位）
    const uy = -(bx - ax) / len;
    const pos: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const index: number[] = [];
    /** 加一个顶点：u、v 是照片坐标（v = 0 在地面），out 是离原墙面的距离（米）。 */
    const vert = (u: number, v: number, out: number, shade = 1): number => {
      col.push(shade, shade, shade);
      pos.push(...simMetresToThree(ax + (bx - ax) * u + ux * out, ay + (by - ay) * u + uy * out, z0 + p.h * v));
      uv.push(u, v);
      return pos.length / 3 - 1;
    };
    const quad = (a: number, b: number, c: number, d: number) => index.push(a, b, c, a, c, d);
    if (!relief) {
      quad(vert(0, 0, OUT_M), vert(1, 0, OUT_M), vert(1, 1, OUT_M), vert(0, 1, OUT_M));
    } else {
      // 分层浮雕：每格是一块平的面，相邻两格深度不同就补一块竖直的台阶面（不把贴图沿斜面拉开）
      const { w: gw, h: gh, m } = relief;
      const at = (i: number, j: number) => RELIEF_BASE_M + Math.max(OUT_M - RELIEF_BASE_M, m[(gh - 1 - j) * gw + i]! * RELIEF_SCALE);
      for (let j = 0; j < gh; j++) {
        for (let i = 0; i < gw; i++) {
          const o = at(i, j);
          const u0 = i / gw;
          const u1 = (i + 1) / gw;
          const v0 = j / gh;
          const v1 = (j + 1) / gh;
          // 同一行里深度相同的连续格子合成一块（三角形数从每格 2 个降到每段 2 个）
          if (i === 0 || at(i - 1, j) !== o) {
            let e = i + 1;
            while (e < gw && at(e, j) === o) e++;
            quad(vert(u0, v0, o), vert(e / gw, v0, o), vert(e / gw, v1, o), vert(u0, v1, o));
          }
          if (i + 1 < gw) {
            const n = at(i + 1, j);
            // 台阶面的贴图取靠外那一格边上的一条（略往里收半格，避免取到另一层的颜色）
            if (Math.abs(n - o) > 0.01) {
              const ue = o > n ? u1 - 0.5 / gw : u1 + 0.5 / gw;
              const a = vert(ue, v0, o, STEP_SHADE), b = vert(ue, v0, n, STEP_SHADE), c = vert(ue, v1, n, STEP_SHADE), d = vert(ue, v1, o, STEP_SHADE);
              if (o > n) quad(a, b, c, d);
              else quad(d, c, b, a);
            }
          }
          if (j + 1 < gh) {
            const n = at(i, j + 1);
            if (Math.abs(n - o) > 0.01) {
              const ve = o > n ? v1 - 0.5 / gh : v1 + 0.5 / gh;
              const a = vert(u0, ve, o, STEP_SHADE), b = vert(u1, ve, o, STEP_SHADE), c = vert(u1, ve, n, STEP_SHADE), d = vert(u0, ve, n, STEP_SHADE);
              if (o > n) quad(a, b, c, d);
              else quad(d, c, b, a);
            }
          }
        }
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    geo.setIndex(index);
    const tex = await loader.loadAsync(`${base}street/${p.file}`);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 8;
    const mat = new MeshBasicMaterial({ map: tex, fog: false, side: DoubleSide, vertexColors: true });
    mat.color.setScalar(GAIN);
    const mesh = new Mesh(geo, mat);
    mesh.name = `street-photo:${p.file}`;
    mesh.matrixAutoUpdate = false;
    add(mesh);
  }
}

/** 读浮雕高度图：返回每个格点相对墙面的偏移（米，正 = 朝街凸出），行序自上而下。 */
async function loadRelief(url: string): Promise<{ w: number; h: number; m: Float32Array } | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const g = c.getContext('2d');
    if (!g) return null;
    g.drawImage(bmp, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    const m = new Float32Array(c.width * c.height);
    for (let i = 0; i < m.length; i++) m[i] = (px[i * 4]! / 255) * 2.1 - 1.5;
    return { w: c.width, h: c.height, m };
  } catch {
    return null;
  }
}
