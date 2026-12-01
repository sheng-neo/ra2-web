/**
 * 行人模型（models 轮）的两个实例化图层。骨骼动画不逐人在 CPU 上算：烘焙好的蒙皮矩阵（每个角色 走路 24 帧 + 站立 12 帧 ×
 * 23 根骨）放在一张半精度浮点纹理里，顶点着色器按实例给的两帧行号取矩阵、插值、蒙皮（人群渲染的「动画纹理」做法）。
 *
 * - 近景（NearModels，HIGH 25 m 内）：每个角色一个实例化网格（约 1000 个三角形，每顶点两根骨），片元取灰度明暗图集 ×
 *   每人的分区颜色；
 * - 远景（MidModels，HIGH 25–60 m / LOW 30 m 内）：所有角色共用一个实例化网格、1 个 draw call——每个角色约 170 个三角形的
 *   「三角形汤」存在纹理里，顶点着色器按（顶点号, 角色号）取位置 / 法线 / 分区 / 明暗（每顶点一根骨）。
 * 光照同 R4 的近景人形：契约的 cityAmbient + 路灯（CPU 按 LampField 算的水平照度）+ 铺面溢光（照度与来光方向），逐顶点；
 * 衣服不自发光，手机屏是唯一的自发光（冷白 0.8，低于 bloom 阈值）。
 */
import {
  BufferAttribute,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NearestFilter,
  RedFormat,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
} from 'three';
import { GLSL_CITY_LIGHT, GLSL_FINISH, GLSL_HAZE, GLSL_SHARED_PARS, lightColour, registerTextureBytes, sharedUniforms } from '../../materials/lighting';
import type { PersonLight } from '../near-layer';
import { animRows, type ModelLook } from './assign';
import type { PeopleData } from './data';

const INSTANCE_ATTRS = ['iPos', 'iAnim', 'iTop', 'iBot', 'iSkin', 'iHair', 'iShirt', 'iShoe', 'iBag', 'iLamp', 'iShop'] as const;

const GLSL_COMMON = /* glsl */ `
uniform highp sampler2D uAnim;
uniform float uWarmth;
attribute vec4 iPos;
attribute vec4 iAnim;
attribute vec4 iTop;
attribute vec4 iBot;
attribute vec4 iSkin;
attribute vec4 iHair;
attribute vec4 iShirt;
attribute vec4 iShoe;
attribute vec4 iBag;
attribute vec4 iLamp;
attribute vec4 iShop;
varying vec3 vAlb;
varying vec3 vIrr;
varying vec3 vEm;
varying vec3 vWorld;
void boneRows(float b, out vec4 r0, out vec4 r1, out vec4 r2) {
  int x = int(b + 0.5) * 3;
  ivec2 a = ivec2(x, int(iAnim.x + 0.5));
  ivec2 c = ivec2(x, int(iAnim.y + 0.5));
  r0 = mix(texelFetch(uAnim, a, 0), texelFetch(uAnim, c, 0), iAnim.z);
  r1 = mix(texelFetch(uAnim, a + ivec2(1, 0), 0), texelFetch(uAnim, c + ivec2(1, 0), 0), iAnim.z);
  r2 = mix(texelFetch(uAnim, a + ivec2(2, 0), 0), texelFetch(uAnim, c + ivec2(2, 0), 0), iAnim.z);
}
vec3 zoneColour(float zone) {
  return zone < 0.5 ? iSkin.rgb : zone < 1.5 ? iHair.rgb : zone < 2.5 ? iTop.rgb : zone < 3.5 ? iBot.rgb : zone < 4.5 ? iShoe.rgb : zone < 5.5 ? iBag.rgb : zone < 6.5 ? iShirt.rgb : vec3(0.02);
}
// p、n：蒙皮后的局部坐标（+x 前、y 上、z 右）。写 vWorld / vIrr，返回裁剪坐标。
vec4 place(vec3 p, vec3 n) {
  float lift = p.y * iAnim.w;
  p *= vec3(iAnim.w, iAnim.w, iAnim.w * iTop.w);
  float c = cos(iPos.w), s = sin(iPos.w);
  vec3 w = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  vec3 wn = normalize(vec3(c * n.x + s * n.z, n.y, -s * n.x + c * n.z) + vec3(0.0, 1e-5, 0.0));
  vec4 world = modelMatrix * vec4(iPos.xyz + w, 1.0);
  vWorld = world.xyz;
  vec3 shopDir = vec3(cos(iShop.w), 0.0, -sin(iShop.w));
  vIrr = cityAmbient(wn, lift, uWarmth) * 1.1
    + iLamp.rgb * (0.3 + 0.7 * max(wn.y, 0.0)) * 0.55
    + iShop.rgb * (0.12 + 0.88 * max(dot(wn, shopDir), 0.0)) * 0.38;
  return projectionMatrix * viewMatrix * world;
}
`;

const NEAR_VERT = /* glsl */ `
${GLSL_SHARED_PARS}
${GLSL_CITY_LIGHT}
${GLSL_COMMON}
attribute vec4 aSkin;
varying vec2 vUv;
void main() {
  vec4 a0, a1, a2, b0, b1, b2;
  boneRows(aSkin.x, a0, a1, a2);
  boneRows(aSkin.y, b0, b1, b2);
  float w = aSkin.z / 255.0;
  vec4 r0 = mix(b0, a0, w), r1 = mix(b1, a1, w), r2 = mix(b2, a2, w);
  vec4 q = vec4(position, 1.0);
  vec3 p = vec3(dot(r0, q), dot(r1, q), dot(r2, q));
  vec3 n = normalize(vec3(dot(r0.xyz, normal), dot(r1.xyz, normal), dot(r2.xyz, normal)));
  vAlb = zoneColour(aSkin.w);
  vEm = aSkin.w > 6.5 && normal.x < -0.5 ? PHONE_EM : vec3(0.0);
  vUv = uv;
  gl_Position = place(p, n);
}
`;

const NEAR_FRAG = /* glsl */ `
${GLSL_SHARED_PARS}
${GLSL_HAZE}
uniform sampler2D uAtlas;
varying vec3 vAlb;
varying vec3 vIrr;
varying vec3 vEm;
varying vec3 vWorld;
varying vec2 vUv;
void main() {
  float shade = min(texture2D(uAtlas, vUv).r * 2.0, 1.7);
  vec3 alb = min(vAlb * shade, vec3(0.92));
  vec3 col = applyHaze(alb * vIrr * (gl_FrontFacing ? 1.0 : 0.4), vEm, vWorld);
  ${GLSL_FINISH}
}
`;

const MID_VERT = /* glsl */ `
${GLSL_SHARED_PARS}
${GLSL_CITY_LIGHT}
${GLSL_COMMON}
uniform highp sampler2D uGeo;
void main() {
  int x = int(position.x + 0.5) * 2;
  int y = int(iBot.w + 0.5);
  vec4 g0 = texelFetch(uGeo, ivec2(x, y), 0);
  vec4 g1 = texelFetch(uGeo, ivec2(x + 1, y), 0);
  vec4 r0, r1, r2;
  boneRows(g0.w, r0, r1, r2);
  vec4 q = vec4(g0.xyz, 1.0);
  vec3 p = vec3(dot(r0, q), dot(r1, q), dot(r2, q));
  vec3 n = normalize(vec3(dot(r0.xyz, g1.xyz), dot(r1.xyz, g1.xyz), dot(r2.xyz, g1.xyz)) + vec3(0.0, 1e-5, 0.0));
  float zone = floor(g1.w);
  vAlb = min(zoneColour(zone) * (g1.w - zone) * 2.0, vec3(0.92));
  vEm = zone > 6.5 && g1.x < -0.5 ? PHONE_EM : vec3(0.0);
  gl_Position = place(p, n);
}
`;

const MID_FRAG = /* glsl */ `
${GLSL_SHARED_PARS}
${GLSL_HAZE}
varying vec3 vAlb;
varying vec3 vIrr;
varying vec3 vEm;
varying vec3 vWorld;
void main() {
  vec3 col = applyHaze(vAlb * vIrr * (gl_FrontFacing ? 1.0 : 0.4), vEm, vWorld);
  ${GLSL_FINISH}
}
`;

function phoneEm(): string {
  const c = lightColour('tubeCool').multiplyScalar(0.8);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
}

/** 一组实例属性（11 个 vec4）。 */
class Instances {
  readonly attrs: InstancedBufferAttribute[] = [];
  readonly arrays: Float32Array[] = [];
  count = 0;

  constructor(
    readonly geo: InstancedBufferGeometry,
    readonly capacity: number,
  ) {
    for (const k of INSTANCE_ATTRS) {
      const arr = new Float32Array(capacity * 4);
      const a = new InstancedBufferAttribute(arr, 4);
      a.setUsage(DynamicDrawUsage);
      geo.setAttribute(k, a);
      this.attrs.push(a);
      this.arrays.push(arr);
    }
    geo.instanceCount = 0;
  }

  put(p: readonly number[], yaw: number, fade: number, ml: ModelLook, light: PersonLight, phase: (out: Float32Array, o: number) => void): void {
    const o = this.count++ * 4;
    const A = this.arrays;
    const set = (k: number, x: number, y: number, z: number, w: number) => {
      const a = A[k]!;
      a[o] = x;
      a[o + 1] = y;
      a[o + 2] = z;
      a[o + 3] = w;
    };
    set(0, p[0]!, p[1]!, p[2]!, yaw);
    phase(A[1]!, o);
    A[1]![o + 3] = ml.scale * fade;
    set(2, ml.top[0], ml.top[1], ml.top[2], ml.build);
    set(3, ml.bottom[0], ml.bottom[1], ml.bottom[2], ml.char);
    set(4, ml.skin[0], ml.skin[1], ml.skin[2], 0);
    set(5, ml.hair[0], ml.hair[1], ml.hair[2], 0);
    set(6, ml.shirt[0], ml.shirt[1], ml.shirt[2], 0);
    set(7, ml.shoe[0], ml.shoe[1], ml.shoe[2], 0);
    set(8, ml.bag[0], ml.bag[1], ml.bag[2], 0);
    set(9, light.lamp[0], light.lamp[1], light.lamp[2], 0);
    set(10, light.shop[0], light.shop[1], light.shop[2], light.shopYaw);
  }

  commit(mesh: Mesh): void {
    this.geo.instanceCount = this.count;
    mesh.visible = this.count > 0;
    if (!this.count) return;
    for (const a of this.attrs) {
      a.needsUpdate = true;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * 4);
    }
  }
}

function mesh(geo: InstancedBufferGeometry, mat: ShaderMaterial, name: string): Mesh {
  const m = new Mesh(geo, mat);
  m.name = name;
  m.frustumCulled = false;
  m.matrixAutoUpdate = false;
  m.visible = false;
  return m;
}

export interface ModelStats {
  near: number;
  mid: number;
  nearTriangles: number;
  midTriangles: number;
}

/** 两级模型图层 + 共用的纹理。 */
export class PeopleLayers {
  readonly objects: Mesh[] = [];
  readonly hasNear: boolean;
  private readonly near: { inst: Instances; mesh: Mesh; tris: number }[] = [];
  private readonly mid: Instances;
  private readonly midMesh: Mesh;
  private readonly midTris: number;
  private readonly rowsOf: (out: Float32Array, o: number) => void;
  private cur = { char: 0, stride: 1, ml: null as ModelLook | null, walking: false, dist: 0, t: 0 };
  private nearCount = 0;

  constructor(
    readonly data: PeopleData,
    warmth: number,
    readonly nearCap: number,
    midCap: number,
  ) {
    const m = data.manifest;
    const bin = data.bin;
    const anim = new DataTexture(new Uint16Array(bin, m.anim.data[0], m.anim.data[1]), m.anim.width, m.anim.height, RGBAFormat, HalfFloatType);
    anim.minFilter = anim.magFilter = NearestFilter;
    anim.needsUpdate = true;
    const geoW = m.mid.verts * 2;
    const geo = new DataTexture(new Uint16Array(bin, m.mid.data[0], m.mid.data[1]), geoW, m.chars.length, RGBAFormat, HalfFloatType);
    geo.minFilter = geo.magFilter = NearestFilter;
    geo.needsUpdate = true;
    let bytes = m.anim.width * m.anim.height * 8 + geoW * m.chars.length * 8;
    const uniforms = { ...sharedUniforms(), uWarmth: { value: warmth }, uAnim: { value: anim } };
    const defines = { PHONE_EM: phoneEm() };
    this.hasNear = !!data.atlas && nearCap > 0;
    if (data.atlas && this.hasNear) {
      const atlas = new DataTexture(data.atlas, m.atlas.width, m.atlas.height, RedFormat, UnsignedByteType);
      atlas.minFilter = LinearMipmapLinearFilter;
      atlas.magFilter = LinearFilter;
      atlas.generateMipmaps = true;
      atlas.anisotropy = 4;
      atlas.needsUpdate = true;
      bytes += Math.round(m.atlas.width * m.atlas.height * (4 / 3));
      const mat = new ShaderMaterial({ uniforms: { ...uniforms, uAtlas: { value: atlas } }, defines, vertexShader: NEAR_VERT, fragmentShader: NEAR_FRAG, side: DoubleSide });
      for (const c of m.chars) {
        const g = new InstancedBufferGeometry();
        const n = c.near;
        g.setAttribute('position', new BufferAttribute(new Float32Array(bin, n.pos[0], n.pos[1]), 3));
        g.setAttribute('normal', new BufferAttribute(new Int8Array(bin, n.nrm[0], n.nrm[1]), 3, true));
        g.setAttribute('uv', new BufferAttribute(new Uint16Array(bin, n.uv[0], n.uv[1]), 2, true));
        g.setAttribute('aSkin', new BufferAttribute(new Uint8Array(bin, n.skin[0], n.skin[1]), 4));
        g.setIndex(new BufferAttribute(new Uint16Array(bin, n.idx[0], n.idx[1]), 1));
        const ms = mesh(g, mat, `people-near-${c.id}`);
        this.near.push({ inst: new Instances(g, nearCap), mesh: ms, tris: c.nearTris });
        this.objects.push(ms);
      }
    }
    const mg = new InstancedBufferGeometry();
    const ids = new Float32Array(m.mid.verts * 3);
    for (let i = 0; i < m.mid.verts; i++) ids[i * 3] = i;
    mg.setAttribute('position', new BufferAttribute(ids, 3));
    this.mid = new Instances(mg, midCap);
    this.midTris = m.mid.verts / 3;
    this.midMesh = mesh(mg, new ShaderMaterial({ uniforms: { ...uniforms, uGeo: { value: geo } }, defines, vertexShader: MID_VERT, fragmentShader: MID_FRAG, side: DoubleSide }), 'people-mid');
    this.objects.push(this.midMesh);
    registerTextureBytes('people:models', bytes);
    this.rowsOf = (out, o) => {
      const c = this.cur;
      animRows(out, o, m, c.char, c.stride, c.ml!, c.walking, c.dist, c.t);
    };
  }

  begin(): void {
    for (const n of this.near) n.inst.count = 0;
    this.mid.count = 0;
    this.nearCount = 0;
  }

  /** 近景还有空位（near = true 时会画近景模型）。 */
  nearRoom(): boolean {
    return this.hasNear && this.nearCount < this.nearCap;
  }

  midRoom(): boolean {
    return this.mid.count < this.mid.capacity;
  }

  put(near: boolean, p: readonly number[], yaw: number, fade: number, ml: ModelLook, light: PersonLight, walking: boolean, dist: number, t: number): void {
    const c = this.cur;
    c.char = ml.char;
    c.stride = this.data.manifest.chars[ml.char]!.stride;
    c.ml = ml;
    c.walking = walking;
    c.dist = dist;
    c.t = t;
    if (near) {
      this.nearCount++;
      this.near[ml.char]!.inst.put(p, yaw, fade, ml, light, this.rowsOf);
    } else this.mid.put(p, yaw, fade, ml, light, this.rowsOf);
  }

  commit(): void {
    for (const n of this.near) n.inst.commit(n.mesh);
    this.mid.commit(this.midMesh);
  }

  stats(): ModelStats {
    let nearTriangles = 0;
    for (const n of this.near) nearTriangles += n.inst.count * n.tris;
    return { near: this.nearCount, mid: this.mid.count, nearTriangles, midTriangles: this.mid.count * this.midTris };
  }
}
