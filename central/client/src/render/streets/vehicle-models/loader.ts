/**
 * [models:veh] 车辆模型的载入（首帧之后、动态 import 进来）：取 glb → 建材质 → 交给电车 / 车流渲染换上。
 * 任何一步失败画面都沿用原来的程序外形（文件缺失时只有浏览器自己的那一条网络错误，这里只给 console.warn）。
 */
import { BufferAttribute, BufferGeometry } from 'three';
import { liveryAtlasTexture } from '../liveries/atlas';
import type { TramSystem } from '../trams';
import type { VehicleRenderer } from '../vehicles';
import { loadGlbParts, num, vec, type ModelPart } from './glb';
import { VEHICLE_MODELS_DIR, VEHICLE_MODELS_FILE } from './manifest';
import { attachRoadModels } from './road-models';
import { createTramModelMaterial } from './tram-model';

export interface ModelTargets {
  trams: TramSystem;
  vehicles: VehicleRenderer;
  high: boolean;
}

/** 近模型画到多远（m）：电车、路上的车。 */
const TRAM_NEAR_M = 55;

/**
 * 上层内景：glb 的 aCol / aData → prop-material 的 aAlb / aEm / aPart；原点移到搭车眼点。
 * 发光 = 反照率 × 烘焙照度（aData.z：灯带是自身的发光倍率，其余面是 Cycles 烘出来的车厢灯照度）× gain。
 */
function interiorGeometry(part: ModelPart, eye: number[], gain: number): BufferGeometry {
  const src = part.geometry;
  const pos = src.getAttribute('position');
  const col = src.getAttribute('aCol');
  const data = src.getAttribute('aData');
  const n = pos.count;
  const p = new Float32Array(n * 3);
  const alb = new Float32Array(n * 3);
  const em = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    p[i * 3] = pos.getX(i) - eye[0]!;
    p[i * 3 + 1] = pos.getY(i) - eye[1]!;
    p[i * 3 + 2] = pos.getZ(i) - eye[2]!;
    const k = data.getZ(i) * 0.001 * gain;
    for (let c = 0; c < 3; c++) {
      const lin = Math.pow(col.getComponent(i, c), 2.2);
      alb[i * 3 + c] = lin;
      em[i * 3 + c] = lin * k;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(p, 3));
  g.setAttribute('normal', src.getAttribute('normal'));
  g.setAttribute('aAlb', new BufferAttribute(alb, 3));
  g.setAttribute('aEm', new BufferAttribute(em, 3));
  g.setAttribute('aPart', new BufferAttribute(new Float32Array(n), 1));
  g.setIndex(src.getIndex());
  return g;
}

export async function loadVehicleModels(base: string, t: ModelTargets): Promise<void> {
  try {
    const parts = await loadGlbParts(`${base}${VEHICLE_MODELS_DIR}${VEHICLE_MODELS_FILE}`);
    const atlas = liveryAtlasTexture();
    const near = parts.get('tram-near');
    const far = parts.get('tram-far');
    if (near && far) {
      const x = near.extras;
      const eye = vec(x.eye, [4, 3.8, 0]);
      const inside = parts.get('tram-interior');
      t.trams.useModels({
        near: near.geometry,
        far: far.geometry,
        interior: inside ? interiorGeometry(inside, eye, 0.65) : null,
        material: createTramModelMaterial(atlas, 60, {
          polePivot: vec(x.polePivot, [0.4, 4.74, 0]),
          ropeAnchor: vec(x.ropeAnchor, [-4.95, 4.5, 0]),
          saloon: vec(x.saloon, [5, 0.94]),
          halfWidth: num(x.halfWidth, 0.99),
        }),
        nearM: TRAM_NEAR_M,
        halfLen: num(x.halfLen, 5.15),
        lampY: num(x.lampY, 0.79),
        clusterY: num(x.clusterY, 0.74),
        clusterZ: vec(x.clusterZ, [0.6, 0.7, 0.8])[2]!,
        stackY: vec(x.stackY, [1.02, 1.14])[0]!,
        stackZ: num(x.stackZ, 0.8),
        eyeX: eye[0]!,
      });
    }
    attachRoadModels(t.vehicles, parts, atlas);
  } catch (e) {
    // 文件缺失时浏览器自己已经报了一条网络错误；这里只给警告，合计最多一条 console error
    console.warn('車輛模型載入失敗，沿用原來的外形', e);
  }
}
