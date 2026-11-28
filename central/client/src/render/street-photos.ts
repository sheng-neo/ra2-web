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
}

/** 照片整体亮度（线性空间的乘数）。 */
const GAIN = 0.9;
/** 贴在墙面外多远（米），避免与墙共面闪烁。 */
const OUT_M = 0.15;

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
    const nx = ((by - ay) / len) * OUT_M;
    const ny = (-(bx - ax) / len) * OUT_M;
    const z0 = Math.min(ground(ax * 10, ay * 10), ground(bx * 10, by * 10)) / 10;
    const pos = new Float32Array(12);
    pos.set(simMetresToThree(ax + nx, ay + ny, z0), 0);
    pos.set(simMetresToThree(bx + nx, by + ny, z0), 3);
    pos.set(simMetresToThree(bx + nx, by + ny, z0 + p.h), 6);
    pos.set(simMetresToThree(ax + nx, ay + ny, z0 + p.h), 9);
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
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
