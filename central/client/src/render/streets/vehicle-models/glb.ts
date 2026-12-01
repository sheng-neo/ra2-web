/**
 * [models:veh] 读车辆模型 glb（three 的 GLTFLoader，动态 import）：每个节点一个网格，属性 POSITION / NORMAL / COLOR_0（sRGB 反照率 + AO）/
 * _DATA（u16：分区、展开坐标 mm、发光倍率 × 1000、种类），节点 extras 是该车的尺寸与灯位。只取几何，不用 glTF 材质。
 */
import type { BufferGeometry, Mesh, Object3D } from 'three';

export interface ModelPart {
  geometry: BufferGeometry;
  extras: Record<string, unknown>;
}

export async function loadGlbParts(url: string): Promise<Map<string, ModelPart>> {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync(url);
  const parts = new Map<string, ModelPart>();
  gltf.scene.traverse((o: Object3D) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const g = m.geometry;
    const col = g.getAttribute('color');
    const data = g.getAttribute('_data');
    if (!col || !data) return;
    g.setAttribute('aCol', col);
    g.setAttribute('aData', data);
    g.deleteAttribute('color');
    g.deleteAttribute('_data');
    parts.set(o.name, { geometry: g, extras: (o.userData ?? {}) as Record<string, unknown> });
    // glTF 自带的材质不用
    const mat = m.material;
    for (const x of Array.isArray(mat) ? mat : [mat]) x.dispose();
  });
  return parts;
}

export const num = (x: unknown, d = 0): number => (typeof x === 'number' ? x : d);
export const vec = (x: unknown, d: number[]): number[] => (Array.isArray(x) && x.every((v) => typeof v === 'number') ? (x as number[]) : d);
