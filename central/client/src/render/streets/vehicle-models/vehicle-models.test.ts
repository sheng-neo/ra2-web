// [models:veh] 车辆模型：文件名常量与烘焙清单一致、glb 的节点与三角形预算、VehicleRenderer 按距离把车分给模型 / 方盒。
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { BoxGeometry, PerspectiveCamera, ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { GlowBatch } from '../../materials/lighting';
import { VehicleKind } from '../traffic';
import { VehicleRenderer, instanced, type KindModel, type VehiclePose } from '../vehicles';
import { VEHICLE_MODELS_DIR, VEHICLE_MODELS_FILE } from './manifest';

const dir = path.resolve(import.meta.dirname, '../../../../public/city', VEHICLE_MODELS_DIR);

/** 近 / 远模型的三角形上限（每辆）。 */
const NEAR_MAX = 6500;
const FAR_MAX = 800;

describe('车辆模型文件', () => {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as { file: string; meshes: Record<string, { triangles: number }> };

  it('文件名常量与烘焙清单一致', () => {
    expect(manifest.file).toBe(VEHICLE_MODELS_FILE);
  });

  it('每种车都有近 / 远两级，三角形在预算内', () => {
    for (const name of ['tram', 'bus', 'minibus', 'taxi', 'car', 'mpv', 'van']) {
      expect(manifest.meshes[`${name}-near`]?.triangles, name).toBeLessThanOrEqual(NEAR_MAX);
      expect(manifest.meshes[`${name}-far`]?.triangles, name).toBeLessThanOrEqual(FAR_MAX);
      expect(manifest.meshes[`${name}-near`]!.triangles).toBeGreaterThan(manifest.meshes[`${name}-far`]!.triangles * 3);
    }
    expect(manifest.meshes['tram-interior']?.triangles).toBeLessThanOrEqual(5000);
  });

  it('glb 的节点、属性与清单相符（没取 LFS 文件时跳过）', () => {
    const file = path.join(dir, VEHICLE_MODELS_FILE);
    if (!existsSync(file)) return;
    const buf = readFileSync(file);
    if (buf.subarray(0, 4).toString('latin1') !== 'glTF') return; // LFS 指针
    const jsonLen = buf.readUInt32LE(12);
    const doc = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as {
      nodes: { name: string; mesh: number; extras?: Record<string, unknown> }[];
      meshes: { primitives: { attributes: Record<string, number>; indices: number }[] }[];
      accessors: { count: number }[];
    };
    expect(doc.nodes.map((n) => n.name).sort()).toEqual(Object.keys(manifest.meshes).sort());
    for (const n of doc.nodes) {
      const prim = doc.meshes[n.mesh]!.primitives[0]!;
      expect(Object.keys(prim.attributes).sort()).toEqual(['COLOR_0', 'NORMAL', 'POSITION', '_DATA']);
      expect(doc.accessors[prim.indices]!.count / 3).toBe(manifest.meshes[n.name]!.triangles);
    }
    const tram = doc.nodes.find((n) => n.name === 'tram-near')!.extras!;
    // 电车模型的尺寸：约 10.3 × 1.98 m
    expect((tram.halfLen as number) * 2).toBeCloseTo(10.3, 1);
    expect((tram.halfWidth as number) * 2).toBeCloseTo(1.98, 2);
  });
});

describe('VehicleRenderer 的模型分级', () => {
  const pose = (x: number, kind: number, seed: number): VehiclePose => ({ x, y: 0, z: -20, hx: 1, hz: 0, kind, brake: false, seed });

  it('近处的车进近模型、稍远进远模型、更远与没有模型的车型仍是方盒；视野外的模型车不画', () => {
    const r = new VehicleRenderer(8, 4);
    const mat = new ShaderMaterial();
    const model: KindModel = {
      near: instanced(new BoxGeometry(), 2, 'near', mat),
      far: instanced(new BoxGeometry(), 2, 'far', mat),
      nearM: 40,
      farM: 150,
      half: 2.3,
      headY: 0.7,
      headZ: 0.6,
      tailY: 0.8,
      tailZ: 0.6,
    };
    const list: (KindModel | undefined)[] = [];
    list[VehicleKind.Taxi] = model;
    r.setKindModels(list);
    expect(r.models.children.length).toBe(2);
    const cam = new PerspectiveCamera(60, 16 / 9, 1, 3000);
    cam.position.set(0, 2, 0);
    cam.lookAt(0, 1, -20);
    cam.updateMatrixWorld();
    const poses = [
      pose(0, VehicleKind.Taxi, 0), // 20 m：近模型
      pose(60, VehicleKind.Taxi, 1), // 约 63 m：远模型（在视野边上）→ 取决于视锥
      pose(0, VehicleKind.Car, 2), // 没有模型：方盒
    ];
    poses[1]!.z = -100; // 正前方 100 m：远模型
    const behind: VehiclePose = { ...pose(0, VehicleKind.Taxi, 3), z: 30 }; // 相机背后 30 m：模型范围内但在视野外
    const farAway: VehiclePose = { ...pose(0, VehicleKind.Taxi, 4), z: -400 }; // 400 m：方盒
    const lights = new GlowBatch(5 * 4, 'test');
    const n = r.write([...poses, behind, farAway], cam, lights, 0, 700);
    expect(n).toBe(5 * 4);
    expect(model.near.mesh.count).toBe(1);
    expect(model.far.mesh.count).toBe(1);
    // 方盒：私家车 + 400 m 外的的士（背后那辆的士不画）
    expect(r.cars.count).toBe(2);
  });

  it('模型容量满了退回方盒', () => {
    const r = new VehicleRenderer(8, 4);
    const mat = new ShaderMaterial();
    const model: KindModel = { near: instanced(new BoxGeometry(), 1, 'near', mat), far: instanced(new BoxGeometry(), 1, 'far', mat), nearM: 40, farM: 150, half: 2.3, headY: 0.7, headZ: 0.6, tailY: 0.8, tailZ: 0.6 };
    const list: (KindModel | undefined)[] = [];
    list[VehicleKind.Car] = model;
    r.setKindModels(list);
    const cam = new PerspectiveCamera(60, 16 / 9, 1, 3000);
    cam.position.set(0, 2, 0);
    cam.lookAt(0, 1, -20);
    cam.updateMatrixWorld();
    r.write([pose(-2, VehicleKind.Car, 0), pose(2, VehicleKind.Car, 1), pose(0, VehicleKind.Car, 2)], cam, new GlowBatch(12, 'test'), 0, 700);
    expect(model.near.mesh.count).toBe(1);
    expect(r.cars.count).toBe(2);
  });
});
