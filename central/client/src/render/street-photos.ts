/**
 * [slice] 街拍照片铺面（样板段）：把裁正后的真实夜景街拍照片贴在走廊街墙的街面一层。
 * 每张照片是一块竖直的四边形：a → b 是从街上看过去的左 → 右（模拟坐标，米），h 是离地高度（米）。
 * 照片本身已是夜景曝光，按自发光处理（不再受场景灯光影响），整体亮度用 GAIN 调。
 */
import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, SRGBColorSpace, TextureLoader, type Object3D } from 'three';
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
const RELIEF_BASE_M = 0.8;
const RELIEF_SCALE = 0.55;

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
    const gw = relief ? relief.w : 2;
    const gh = relief ? relief.h : 2;
    const pos = new Float32Array(gw * gh * 3);
    const uv = new Float32Array(gw * gh * 2);
    const ux = (by - ay) / len; // 外法线（单位）
    const uy = -(bx - ax) / len;
    for (let j = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++) {
        const u = i / (gw - 1);
        const v = j / (gh - 1); // 0 = 地面
        // 浮雕整体往街上挪 RELIEF_BASE_M：最深的凹处也留在原墙面之外，不会被原来的墙挡住
        const out = relief ? RELIEF_BASE_M + Math.max(-RELIEF_BASE_M + OUT_M, relief.m[(gh - 1 - j) * gw + i]! * RELIEF_SCALE) : OUT_M;
        const k = j * gw + i;
        pos.set(simMetresToThree(ax + (bx - ax) * u + ux * out, ay + (by - ay) * u + uy * out, z0 + p.h * v), k * 3);
        uv[k * 2] = u;
        uv[k * 2 + 1] = v;
      }
    }
    const index: number[] = [];
    for (let j = 0; j < gh - 1; j++) {
      for (let i = 0; i < gw - 1; i++) {
        const a = j * gw + i;
        index.push(a, a + 1, a + gw + 1, a, a + gw + 1, a + gw);
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('uv', new BufferAttribute(uv, 2));
    geo.setIndex(index);
    const tex = await loader.loadAsync(`${base}street/${p.file}`);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 8;
    const mat = new MeshBasicMaterial({ map: tex, fog: false });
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
