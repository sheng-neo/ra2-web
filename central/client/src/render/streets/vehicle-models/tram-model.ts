/**
 * [models:veh] 电车模型车身的材质：沿用 tram/material.ts 的光照、涂装、车厢内景、目的地牌与车队编号，
 * 窗、门、窗柱换成真几何（玻璃面 kind 1、开着的窗 kind 2），不再在片元里按坐标「画」开口。
 * 顶点属性：aCol（sRGB 反照率 + 烘焙 AO）、aData（分区、展开坐标、发光倍率、种类）。
 */
import { ShaderMaterial, Vector3, type Texture } from 'three';
import { GLSL_FINISH, lightColour, sharedUniforms } from '../../materials/lighting';
import { linearRGB } from '../prop-geometry';
import { DEST_SWAP_S } from '../tram/atlas';
import { DEST_LED, STANDARD, WRAP_ROOF } from '../tram/livery';
import { TRAM_FRAG_LIVERY, TRAM_FRAG_PARS, tramVertexShader } from '../tram/material';

const v3 = (c: readonly number[]) => `vec3(${c.map((x) => x.toFixed(4)).join(', ')})`;

const MODEL_VERT = {
  decl: 'attribute vec4 aCol;\nattribute vec4 aData;\nvarying float vKind;\nvarying float vAo;',
  zone: 'aData.x',
  wrap: 'aData.y * 0.001',
  anchor: 'ROPE_ANCHOR',
  out: 'vAlb = pow(aCol.rgb, vec3(2.2));\nvEm = vAlb * aData.z * 0.001;\nvKind = aData.w;\nvAo = aCol.a;',
};

const MAIN = /* glsl */ `
varying float vKind;
varying float vAo;
void main() {
  vec3 n = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld);
  float zone = floor(vZone + 0.5);
  float kind = floor(vKind + 0.5);
  bool standard = floor(vMeta.x + 0.5) == 1.0;
  float camDist = length(vLocal - vCamL);
  bool nearText = camDist < uTextFar;
  vec3 albedo = vAlb;
  vec3 emit = vEm;
  float glass = 0.0;
  float refl = 0.0;
  float spec = 0.35;
  vec3 inside = vec3(0.0);
  float ao = mix(1.0, vAo, 0.85);
  if (zone == 5.0) {
    albedo = standard ? vC1 : (vLocal.y < 4.49 ? wrapLivery(vWrap, vLocal.y, vLocal.xy, false) : WRAP_ROOF_C);
  } else if (zone == 6.0) {
    albedo = vec3(0.03);
    ao = 1.0;
  } else if (zone == 7.0) {
    albedo = vAlb;
    ao = 1.0;
  } else if (zone > 0.5) {
    float y = vLocal.y;
    bool endZ = zone > 2.5;
    float px = zone > 3.5 ? vLocal.z : (zone > 2.5 ? -vLocal.z : (zone > 1.5 ? vLocal.x : -vLocal.x));
    vec3 body = standard ? vC0 : wrapLivery(vWrap, y, vLocal.xy, !endZ);
    // 裙板与两端防撞杠不包、不随涂装
    if (y < 0.655) body = endZ ? BUMPER_C : SKIRT_C;
    if (!standard && !endZ && nearText && vMeta2.y > -0.5 && y > 2.45 && y < 3.35) {
      float m = livTex(livCell(LIV_ADWORDS, LIV_ADWORDS_COLS, vMeta2.y), vec2((px - 0.95) / 1.1, (3.25 - y) / 0.64));
      vec3 ink = lumaT(vC0) > 0.25 ? vec3(0.02) : vec3(0.82);
      body = mix(body, ink, m);
    }
    albedo = body;
    if (kind > 0.5 && kind < 2.5) {
      bool upper = y > 2.9;
      vec3 dir = normalize(vLocal - vCamL);
      vec3 ins = interior(vLocal, dir, upper, vMeta.w, camDist < 70.0);
      // 网点单向透视贴：广告车下层两扇窗
      float cover = 0.0;
      if (!standard && !endZ && vMeta2.z > 0.5 && !upper && vLocal.x > FILM_X0 && vLocal.x < FILM_X1 && y > 1.5) {
        vec2 dp = fract(vec2(vLocal.x, y) / 0.012) - 0.5;
        float fw = fwidth(vLocal.x / 0.012);
        cover = mix(1.0 - smoothstep(0.28, 0.36, length(dp)), 0.55, smoothstep(0.25, 0.7, fw));
      }
      glass = 1.0 - cover;
      refl = kind < 1.5 ? glass : 0.0;
      // 有色玻璃比开着的窗暗一点
      inside = ins * glass * (kind < 1.5 ? 0.78 : 0.92);
      ao = 1.0;
    }
    if (endZ) {
      // 目的地牌（两层之间正中，1.0 × 0.34 m）：黑底琥珀 LED，一行字，中文 / 英文轮换
      vec2 dq = vec2(px, y) - vec2(0.0, 2.68);
      float db = sdBox(dq, vec2(0.5, 0.17), 0.03);
      if (db < 0.0 && kind < 0.5) {
        albedo = vec3(0.008);
        spec = 0.6;
        vec2 uv = vec2((px + 0.47) / 0.94, (2.83 - y) / 0.30);
        if (nearText) {
          float lang = mod(floor(uTime / DEST_SWAP + vMeta.w * 2.0), 2.0);
          vec4 r = livCell(LIV_TRAMDEST, LIV_TRAMDEST_COLS, vMeta.z * 2.0 + lang);
          vec2 grid = vec2(96.0, 30.0);
          vec2 cellUv = (floor(uv * grid) + 0.5) / grid;
          float m = livTex(r, cellUv);
          float fw = fwidth(uv.x * grid.x);
          float dotK = mix(1.0 - smoothstep(0.3, 0.45, length(fract(uv * grid) - 0.5)), 0.6, smoothstep(0.3, 0.8, fw));
          emit += uDestLed * 2.1 * smoothstep(0.25, 0.6, m) * dotK + LEDBG_C * 0.3;
        } else {
          emit += uDestLed * 0.45 * step(0.08, uv.y) * step(uv.y, 0.92) * step(0.1, uv.x) * step(uv.x, 0.9);
        }
      }
      // 车队编号（白色窄身数字）：两端顶角与防撞杠右侧
      if (nearText && kind < 0.5) {
        float fleet = vMeta2.x;
        float m = 0.0;
        if (y > 4.22) m = livNumber(vec2(px, y), vec2(-FLEET_X, 4.3), 0.095, fleet) + livNumber(vec2(px, y), vec2(FLEET_X, 4.3), 0.095, fleet);
        else if (y < 0.64 && y > 0.36) m = livNumber(vec2(px, y), vec2(0.5, 0.49), 0.14, fleet);
        albedo = mix(albedo, vec3(0.78), clamp(m, 0.0, 1.0));
      }
    }
  }
  vec3 lampC = mix(uLed, uSodium, vState.w);
  vec3 irr = neutralLight(cityAmbient(n, vLocal.y, uWarmth) + lampC * vState.y * mix(0.45, 0.8, max(n.y, 0.0)), 0.6);
  float fres = pow(1.0 - clamp(abs(dot(n, V)), 0.0, 1.0), 4.0);
  vec3 R = reflect(-V, n);
  float lampSpec = pow(max(R.y, 0.0), 16.0) * vState.y * (standard ? 0.08 : 0.05) * (1.0 - glass);
  vec3 surface = albedo * irr * (1.0 - glass) * ao + uHazeColor * fres * mix(spec * 0.5, 0.9, refl) * max(n.y + 0.4, 0.2) * mix(ao, 1.0, refl) + lampC * lampSpec;
  emit += inside * (1.0 - 0.6 * fres * refl);
  vec3 col = applyHaze(surface, emit, vWorld);
  ${GLSL_FINISH}
}
`;

export interface TramModelDims {
  polePivot: readonly number[];
  ropeAnchor: readonly number[];
  /** 车厢内景盒子：半长、半宽。 */
  saloon: readonly number[];
  halfWidth: number;
}

export function createTramModelMaterial(atlas: Texture | null, textFarM: number, d: TramModelDims): ShaderMaterial {
  const [hl, hw] = [d.saloon[0] ?? 5, d.saloon[1] ?? 0.94];
  return new ShaderMaterial({
    uniforms: {
      ...sharedUniforms(),
      uLiv: { value: atlas },
      uTextFar: { value: textFarM },
      uPivot: { value: new Vector3(d.polePivot[0], d.polePivot[1], d.polePivot[2]) },
      uTube: { value: lightColour('#dde4f6') },
      uTubeLow: { value: lightColour('#f4e7d4').multiplyScalar(0.78) },
      uLed: { value: lightColour('ledWhite') },
      uDestLed: { value: lightColour(DEST_LED.fg) },
      uSodium: { value: lightColour('sodium') },
      uWarmth: { value: 0.4 },
    },
    defines: {
      WRAP_ROOF_C: v3(linearRGB(WRAP_ROOF)),
      BUMPER_C: v3(linearRGB(STANDARD.bumper)),
      SKIRT_C: v3(linearRGB('#26292a')),
      LEDBG_C: v3(linearRGB(DEST_LED.bg)),
      DEST_SWAP: DEST_SWAP_S.toFixed(1),
      ROPE_ANCHOR: v3(d.ropeAnchor),
      SAL_HL: hl.toFixed(3),
      SAL_HW: hw.toFixed(3),
      SAL_X0: (-(hl - 0.25)).toFixed(3),
      SAL_XMAX: (hl - 0.5).toFixed(3),
      SAL_ZK: (hw / 1.1).toFixed(4),
      FILM_X0: '-1.54',
      FILM_X1: '0.86',
      FLEET_X: (d.halfWidth - 0.26).toFixed(3),
    },
    vertexShader: tramVertexShader(MODEL_VERT),
    fragmentShader: `${TRAM_FRAG_PARS}\n${TRAM_FRAG_LIVERY}\n${MAIN}`,
  });
}
