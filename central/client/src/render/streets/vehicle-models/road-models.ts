/**
 * [models:veh] 路上车辆（双层巴士、小巴、的士、私家车 / MPV / 客货车）的模型车身：材质与实例网格。
 *
 * 光照、涂装色、营运商字样、显示屏、车队编号沿用 vehicles.ts 的做法（同一批片元函数与图集），只是：
 * - 车身哪一面（左 / 右 / 车头 / 车尾 / 车顶）来自模型的分区属性（aData.x），不再从方盒法线猜；
 * - 窗是真几何（玻璃面 aData.w = 1）：巴士 / 小巴的玻璃里是 tram/material.ts 的车厢内景（座椅、乘客、灯管，有视差），
 *   小汽车的玻璃里是暗车厢（座椅、头枕、司机的剪影，只被路灯照着）；
 * - 车灯、的士顶灯是带发光倍率的几何（aData.z），再叠上车流原有的光点。
 * 三个着色器变体（#define DECKER / MINIBUS / CARLIKE）；的士与三种私家车共用 CARLIKE 一个程序（尺寸走 uniform）。
 */
import { ShaderMaterial, Vector3, Vector4, type BufferGeometry, type Texture } from 'three';
import { GLSL_CITY_LIGHT, GLSL_FINISH, GLSL_HAZE, GLSL_SHARED_PARS, lightColour, sharedUniforms } from '../../materials/lighting';
import { liveryAtlasGlsl } from '../liveries/atlas';
import { TRAM_INTERIOR_GLSL } from '../tram/material';
import { VehicleKind } from '../traffic';
import { VEHICLE_FRAG_HELPERS, instanced, liveryDefines, type KindModel, type VehicleRenderer } from '../vehicles';
import { num, vec, type ModelPart } from './glb';

const VERT = /* glsl */ `
attribute vec4 aCol;
attribute vec4 aData;
attribute vec3 iBody;
attribute vec4 iAcc;
attribute vec4 iVar;
attribute vec4 iTxt;
uniform vec3 uLedLamp;
uniform vec3 uSodiumLamp;
varying vec3 vAlb;
varying vec3 vEm;
varying float vZone;
varying float vKind;
varying float vAo;
varying vec3 vLamp;
varying vec3 vN;
varying vec3 vLN;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec3 vCamL;
varying vec4 vAcc;
varying vec3 vBody;
varying vec4 vTxt;
void main() {
  vAlb = pow(aCol.rgb, vec3(2.2));
  vEm = vAlb * aData.z * 0.001;
  vZone = aData.x;
  vKind = aData.w;
  vAo = aCol.a;
  vLamp = mix(uLedLamp, uSodiumLamp, iVar.w) * iVar.z;
  vAcc = iAcc;
  vBody = iBody;
  vTxt = iTxt;
  vLocal = position;
  vLN = normal;
  mat4 m = modelMatrix * instanceMatrix;
  vec4 world = m * vec4(position, 1.0);
  vWorld = world.xyz;
  mat3 R = mat3(m);
  vN = normalize(R * normal);
  vCamL = transpose(R) * (cameraPosition - m[3].xyz);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAG_PARS = /* glsl */ `
${GLSL_SHARED_PARS}
${GLSL_HAZE}
${GLSL_CITY_LIGHT}
${liveryAtlasGlsl()}
uniform float uWarmth;
uniform float uTextFar;
uniform vec3 uAmber;
uniform vec3 uTube;
uniform vec3 uTubeLow;
uniform vec4 uCab;
uniform vec4 uCab2;
uniform vec3 uSign;
varying vec3 vAlb;
varying vec3 vEm;
varying float vZone;
varying float vKind;
varying float vAo;
varying vec3 vLamp;
varying vec3 vN;
varying vec3 vLN;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec3 vCamL;
varying vec4 vAcc;
varying vec3 vBody;
varying vec4 vTxt;
vec3 gSeat = vec3(0.1);
`;

// 小汽车的暗车厢：uCab = (车厢后端 x, 前端 x, 座面高, 天花高)，uCab2 = (半宽, 是否一定有司机, 后排有没有, 0)
const CABIN = /* glsl */ `
vec3 cabin(vec3 p, vec3 d, vec3 lamp, float seed) {
  vec3 base = lamp * 0.012 + vec3(0.006, 0.0063, 0.007);
  vec3 dd = d + vec3(equal(d, vec3(0.0))) * 1e-5;
  vec3 inv = 1.0 / dd;
  float hw = uCab2.x;
  float y0 = uCab.z;
  // 车厢壁：看进去的远处（对面车窗透进来的街光 / 暗内饰）
  vec3 bmin = vec3(uCab.x, y0 - 0.2, -hw);
  vec3 bmax = vec3(uCab.y, uCab.w, hw);
  vec3 tF = max((bmin - p) * inv, (bmax - p) * inv);
  float tExit = max(min(min(tF.x, tF.y), tF.z), 0.0);
  vec3 h = p + d * tExit;
  vec3 col = base * 0.35;
  if (tF.z <= tF.x && tF.z <= tF.y && h.y > y0 + 0.42) col = base * 1.6 + lamp * 0.012;
  else if (tF.y <= tF.x && d.y > 0.0) col = base * 0.8;
  float tBest = tExit;
  float len = uCab.y - uCab.x;
  for (int r = 0; r < 2; r++) {
    if (r == 1 && uCab2.z < 0.5) break;
    float xc = r == 0 ? uCab.y - len * 0.42 : uCab.x + len * 0.2;
    for (int s = 0; s < 2; s++) {
      float sg = s == 0 ? -1.0 : 1.0;
      float za = sg > 0.0 ? 0.1 : -hw + 0.12;
      float zb = sg > 0.0 ? hw - 0.12 : -0.1;
      // 椅背 + 头枕
      float t = hitBox(p, inv, vec3(xc - 0.1, y0, za), vec3(xc + 0.04, y0 + 0.5, zb));
      if (t < tBest) { tBest = t; col = base * (0.55 + 0.5 * smoothstep(y0 + 0.3, y0 + 0.5, p.y + d.y * t)); }
      float zm = (za + zb) * 0.5;
      t = hitBox(p, inv, vec3(xc - 0.07, y0 + 0.54, zm - 0.11), vec3(xc + 0.03, y0 + 0.72, zm + 0.11));
      if (t < tBest) { tBest = t; col = base * 0.85; }
      // 人：前排右座是司机（右軚），其余按种子
      float occ = hash12(vec2(float(r) * 3.1 + float(s) * 7.7, seed * 91.0));
      bool driver = r == 0 && s == 1;
      if (driver ? (uCab2.y > 0.5 || occ < 0.8) : occ < 0.3) {
        vec3 hc = vec3(xc + 0.12, y0 + 0.62, zm);
        t = hitSphere(p, d, hc, 0.1);
        if (t < tBest) {
          tBest = t;
          vec3 hn = normalize(p + d * t - hc);
          col = (base * 2.6 + lamp * 0.02) * mix(vec3(0.5, 0.36, 0.28), vec3(0.03), step(0.35, hn.y) + step(hn.x, -0.5)) * (0.7 + 0.5 * max(hn.y, 0.0));
        }
        t = hitBox(p, inv, vec3(xc - 0.02, y0 + 0.05, zm - 0.2), vec3(xc + 0.2, y0 + 0.5, zm + 0.2));
        if (t < tBest) { tBest = t; col = (base * 2.2 + lamp * 0.016) * mix(vec3(0.1, 0.11, 0.14), vec3(0.45), step(0.7, occ)); }
      }
    }
  }
  // 仪表台的一点微光
  float t = hitBox(p, inv, vec3(uCab.y - 0.32, y0 + 0.2, -hw), vec3(uCab.y, y0 + 0.36, hw));
  if (t < tBest) col = base * 0.6 + vec3(0.004, 0.006, 0.008);
  return col;
}
`;

const MAIN = /* glsl */ `
void main() {
  vec3 n = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - clamp(abs(dot(n, V)), 0.0, 1.0), 4.0);
  vec3 alb = vAlb;
  vec3 em = vEm;
  float zone = floor(vZone + 0.5);
  float kind = floor(vKind + 0.5);
  float scheme = mod(floor(vTxt.w + 0.5), 16.0);
  float word = mod(floor((vTxt.w + 0.5) / 16.0), 16.0) - 1.0;
  float fleetClass = floor((vTxt.w + 0.5) / 256.0) - 1.0;
  float camDist = length(vLocal - vCamL);
  bool nearText = camDist < uTextFar;
  bool fFront = zone == 3.0;
  bool fRear = zone == 4.0;
  bool right = zone == 2.0;
  bool fSide = zone == 1.0 || right;
  // 观者右手方向的坐标（字从左到右读）
  float px = fFront ? -vLocal.z : (fRear ? vLocal.z : (right ? vLocal.x : -vLocal.x));
  float y = vLocal.y;
  float glass = 0.0;
  float refl = 0.0;
  float spec = 0.25;
  float ao = mix(1.0, vAo, 0.85);
  vec3 inside = vec3(0.0);
  bool paint = zone > 0.5 && kind < 0.5;
  // 涂装函数要的「面法线」
  vec3 ln = fFront ? vec3(1.0, 0.0, 0.0) : (fRear ? vec3(-1.0, 0.0, 0.0) : (zone == 5.0 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, right ? 1.0 : -1.0)));
#ifdef DECKER
  bool mid = y > DECK_Y.y && y < DECK_Y.z;
  bool low = y <= DECK_Y.y;
  if (paint) {
    alb = deckerColour(scheme, vLocal, ln);
    if (fFront && mid) {
      // 车头两层之间的黑玻璃板，路线显示屏装在里面
      alb = WINDOW_BLACK;
      spec = 0.6;
      vec2 box = DECKER_SIGN_WH;
      vec2 uv = vec2((px + box.x * 0.5) / box.x, (DECKER_SIGN_Y + box.y * 0.5 - y) / box.y);
      if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
        alb = vec3(0.015);
        if (nearText) {
          float avgK;
          float m = ledDots(uv, box * 100.0, scheme, avgK);
          em += uAmber * 2.0 * m;
          if (scheme < 2.5) em += vec3(0.9) * clamp(livNumber(vec2(px, y), vec2(-box.x * 0.5 + 0.13, DECKER_SIGN_Y - 0.12), 0.065, vTxt.z), 0.0, 1.0);
        } else {
          em += uAmber * 0.5 * step(0.15, uv.y) * step(uv.y, 0.85) * step(0.08, uv.x) * step(uv.x, 0.97);
        }
      }
    }
    // 虚构车身广告：两侧两层之间的广告带
    if (fSide && mid && vAcc.w > 0.0 && vLocal.x > -2.4 && vLocal.x < 4.5) {
      float s = vAcc.w;
      float diag = fract((vLocal.x * 0.11 + y * 0.42) + s * 3.7);
      float circ = length(vec2(vLocal.x - (1.0 + (fract(s * 5.3) - 0.5) * 4.0), y - 2.86)) - (0.3 + fract(s * 9.1) * 0.25);
      float pick = fract(s * 17.0) < 0.5 ? step(0.62, diag) : step(circ, 0.0);
      alb = mix(vBody, vAcc.rgb, pick);
      if (word >= 0.0 && nearText) {
        float wm = livTex(livCell(LIV_ADWORDS, LIV_ADWORDS_COLS, word), vec2((px - (right ? 1.2 : -2.3)) / 1.1, (3.2 - y) / 0.64));
        alb = mix(alb, lumaV(vBody) > 0.25 ? vec3(0.015) : vec3(0.85), wm);
      }
    }
    if (nearText) {
      if (scheme < 2.5) {
        vec2 cm = vec2(0.0);
        if (fSide && low) cm = citybusMark(vec2(px, y), vec2(right ? CB_MARK_X : -CB_MARK_X, 0.82), 0.17);
        if (fFront && low) cm = citybusMark(vec2(px, y), vec2(0.0, 1.12), 0.11);
        alb = mix(alb, CB_NAVY, cm.x);
        alb = mix(alb, CB_RED, cm.y);
        if (zone == 1.0 && low) alb = mix(alb, vec3(0.01), clamp(livNumber(vec2(px, y), vec2(-FLEET_X, 1.26), 0.07, vTxt.z), 0.0, 1.0));
      } else {
        if (fFront && low && y > 0.98 && y < 1.3) {
          alb = KMB_SILVER;
          alb = mix(alb, KMB_RED, livTex(LIV_KMB, vec2((px + 0.3) / 0.6, (1.25 - y) / 0.2)));
        }
        if (fSide && low) {
          float cx = right ? -KMB_X : KMB_X;
          alb = mix(alb, vec3(0.88), livTex(LIV_KMB, vec2((px - cx + 0.8) / 1.6, (1.22 - y) / 0.54)));
          if (zone == 1.0 && fleetClass >= 0.0) {
            float m = livTex(livCell(LIV_KMBCLASS, LIV_KMBCLASS_COLS, fleetClass), vec2((px + FLEET_X + 0.21) / 0.21, (1.295 - y) / 0.07));
            m += livNumber(vec2(px, y), vec2(-FLEET_X + 0.0196 * livDigits(vTxt.z), 1.26), 0.07, vTxt.z);
            alb = mix(alb, vec3(0.85), clamp(m, 0.0, 1.0));
          }
        }
      }
      // 车尾路线号小屏
      if (fRear && mid) {
        vec2 q = vec2(px, y) - vec2(0.0, 2.86);
        if (abs(q.x) < 0.3 && abs(q.y) < 0.16) {
          alb = vec3(0.01);
          float m = livTex(livCell(LIV_ROUTE, LIV_ROUTE_COLS, vTxt.y), vec2((q.x + 0.21) / 0.42, (0.15 - q.y) / 0.3));
          em += uAmber * 1.8 * smoothstep(0.25, 0.6, m);
        }
      }
    }
  }
#endif
#ifdef MINIBUS
  vec3 roofC = scheme > 5.5 ? RMB_MAROON : GMB_GREEN;
  if (paint) {
    alb = zone == 5.0 || y > MINI_BAND_Y ? roofC : MINI_CREAM;
    if (nearText && fSide && y > MINI_BAND_Y) {
      float t = livTex(LIV_PLBEN, vec2((px + 2.2) / 1.6, (MINI_TEXT_Y - y) / 0.1)) + livTex(LIV_PLBZH, vec2((px + 0.45) / 1.2, (MINI_TEXT_Y - y) / 0.1));
      alb = mix(alb, vec3(0.86), clamp(t, 0.0, 1.0));
    }
  }
  if (kind > 4.5) {
    // 车顶前沿的 LED 牌
    alb = vec3(0.015);
    vec2 box = MINI_SIGN_WH;
    vec2 uv = vec2((px + box.x * 0.5) / box.x, (MINI_SIGN_Y + box.y * 0.5 - y) / box.y);
    if (nearText) {
      float avgK;
      em += uAmber * 2.0 * ledDots(uv, box * 100.0, scheme, avgK);
    } else {
      em += uAmber * 0.5 * step(0.15, uv.y) * step(uv.y, 0.85) * step(0.08, uv.x) * step(uv.x, 0.97);
    }
  }
#endif
#ifdef CARLIKE
  bool taxi = scheme > 0.5 && scheme < 1.5;
  if (paint) {
    spec = 0.4;
    if (taxi) {
      // 红车身；车窗以上（车柱、车顶）银色；车头下部黑
      alb = y > uSign.z ? TAXI_SILVER : TAXI_RED;
      if (fFront && y < 0.47) alb = TAXI_FRONT;
      if (nearText && fSide) {
        float cx = right ? -0.62 : 0.62;
        alb = mix(alb, vec3(0.85), livTex(LIV_TAXI, vec2((px - cx + 0.17) / 0.34, (0.74 - y) / 0.1)));
      }
    } else {
      alb = vBody;
    }
  }
  if (kind > 3.5 && kind < 4.5) {
    // 的士顶灯：白色灯箱，前后红色 TAXI，两侧竖排「的士」
    float m = 0.0;
    if (nearText) {
      vec3 q = vLocal - vec3(uSign.x, uSign.y, 0.0);
      if (abs(vLN.x) > 0.5) m = livTex(LIV_TAXI, vec2(((vLN.x > 0.0 ? -vLocal.z : vLocal.z) + 0.2) / 0.4, (0.15 - q.y) / 0.13));
      else if (abs(vLN.z) > 0.5) m = livTex(LIV_TAXIZH, vec2(((vLN.z > 0.0 ? q.x : -q.x) + 0.06) / 0.12, (0.16 - q.y) / 0.15));
    }
    em = mix(em, TAXI_RED_LIT, m);
    alb = mix(alb, TAXI_RED, m);
    ao = 1.0;
  }
#endif
  // ---- 玻璃 ----
  if (kind > 0.5 && kind < 1.5) {
    glass = 1.0;
    refl = 1.0;
    ao = 1.0;
    alb = vec3(0.02, 0.022, 0.026);
    vec3 dir = normalize(vLocal - vCamL);
    float seed = fract(vTxt.z * 0.137 + vAcc.w + vTxt.y * 0.31);
#ifdef CARLIKE
    inside = cabin(vLocal, dir, vLamp, seed);
#else
    bool upper = y > 2.9;
#ifdef DECKER
    gSeat = scheme > 3.5 ? vec3(0.3, 0.06, 0.06) : (scheme > 2.5 ? vec3(0.3, 0.06, 0.07) : vec3(0.22, 0.15, 0.36));
#else
    gSeat = vec3(0.1, 0.1, 0.11);
#endif
    inside = interior(vLocal, dir, upper, seed, camDist < 60.0) * 0.8;
#ifdef DECKER
    // 前门后第一扇窗上的路线号小屏
    if (nearText && zone == 1.0 && !upper) {
      vec2 q = vec2(px, y) - vec2(-SIDE_ROUTE_X, 2.14);
      if (abs(q.x) < 0.2 && abs(q.y) < 0.11) {
        float m = livTex(livCell(LIV_ROUTE, LIV_ROUTE_COLS, vTxt.y), vec2((q.x + 0.15) / 0.3, (0.1 - q.y) / 0.2));
        inside = uAmber * 1.8 * smoothstep(0.25, 0.6, m);
        refl = 0.0;
      }
    }
#endif
#endif
  }
  // 车身漆面按「相机白平衡」照（与 vehicles.ts 同一套）
  vec3 irrV = neutralLight(cityAmbient(n, y, uWarmth) + vLamp * mix(0.3, 0.85, max(n.y, 0.0)), 0.6);
  vec3 surface = (alb * irrV + irrV * 0.05) * (1.0 - glass) * ao;
  surface += uHazeColor * fres * mix(spec, 0.6, refl) * max(n.y, 0.2) * mix(ao, 1.0, refl);
  vec3 R = reflect(-V, n);
  surface += vLamp * pow(max(R.y, 0.0), 12.0) * 0.06 * (1.0 - glass) * ao;
  em += inside * (1.0 - 0.6 * fres * refl);
  vec3 col = applyHaze(surface, em, vWorld);
  ${GLSL_FINISH}
}
`;

type Variant = 'DECKER' | 'MINIBUS' | 'CARLIKE';

interface MaterialOpts {
  variant: Variant;
  defines?: Record<string, string>;
  cab?: [number, number, number, number];
  cab2?: [number, number, number, number];
  /** 的士：顶灯 x、顶灯底 y、车窗以上（银色）的起始高。 */
  sign?: [number, number, number];
}

function roadMaterial(atlas: Texture | null, textFarM: number, o: MaterialOpts): ShaderMaterial {
  const tube = lightColour('tubeCool');
  const interior = o.variant === 'CARLIKE' ? `${TRAM_INTERIOR_GLSL}\n${CABIN}` : TRAM_INTERIOR_GLSL;
  return new ShaderMaterial({
    uniforms: {
      ...sharedUniforms(),
      uWarmth: { value: 0.4 },
      uLedLamp: { value: lightColour('ledWhite') },
      uSodiumLamp: { value: lightColour('sodium') },
      uLiv: { value: atlas },
      uTextFar: { value: textFarM },
      uAmber: { value: lightColour('#e8ab36') },
      // 车厢灯：整窗平均压在 vehicleCabin 中段（与 vehicles.ts 的亮窗同一量级）
      uTube: { value: tube.clone().multiplyScalar(0.66) },
      uTubeLow: { value: tube.clone().multiplyScalar(0.58) },
      uCab: { value: new Vector4(...(o.cab ?? [-1, 1, 0.5, 1.4])) },
      uCab2: { value: new Vector4(...(o.cab2 ?? [0.7, 0, 1, 0])) },
      uSign: { value: new Vector3(...(o.sign ?? [0, 0, 99])) },
    },
    defines: { ...liveryDefines(), [o.variant]: '', ...(o.defines ?? {}) },
    vertexShader: VERT,
    fragmentShader: `${FRAG_PARS}\n${VEHICLE_FRAG_HELPERS}\n${interior}\n${MAIN}`,
  });
}

const f = (x: number) => x.toFixed(3);

/** 近模型最多画这么多辆、远模型这么多辆（超出的仍画方盒）。 */
const NEAR_CAP = 24;
const FAR_CAP = 96;
/** 近 / 远模型的距离（m）：更远仍是方盒。 */
const NEAR_M = 42;
const FAR_M = 170;

function kindModel(parts: Map<string, ModelPart>, name: string, material: (x: Record<string, unknown>) => ShaderMaterial): KindModel | undefined {
  const near = parts.get(`${name}-near`);
  const far = parts.get(`${name}-far`);
  if (!near || !far) return undefined;
  const x = near.extras;
  const mat = material(x);
  const mk = (g: BufferGeometry, cap: number, nm: string) => instanced(g, cap, nm, mat);
  const head = vec(x.head, [2.3, 0.7, 0.7]);
  const tail = vec(x.tail, [2.3, 0.85, 0.65]);
  return {
    near: mk(near.geometry, NEAR_CAP, `${name}-model-near`),
    far: mk(far.geometry, FAR_CAP, `${name}-model-far`),
    nearM: NEAR_M,
    farM: FAR_M,
    half: head[0]!,
    headY: head[1]!,
    headZ: head[2]!,
    tailY: tail[1]!,
    tailZ: tail[2]!,
  };
}

export function attachRoadModels(r: VehicleRenderer, parts: Map<string, ModelPart>, atlas: Texture | null, textFarM = 60): void {
  const list: (KindModel | undefined)[] = [];
  const car = (name: string, driver: number) =>
    kindModel(parts, name, (x) => {
      const cab = vec(x.cabin, [-1.4, 1.2, 0.4, 1.4, 0.75]);
      const sign = Array.isArray(x.sign) ? (x.sign as number[]) : null;
      return roadMaterial(atlas, textFarM, {
        variant: 'CARLIKE',
        cab: [cab[0]!, cab[1]!, cab[2]!, cab[3]!],
        cab2: [cab[4]!, driver, name === 'van' ? 0 : 1, 0],
        sign: [sign ? sign[0]! : 0, sign ? sign[1]! : 0, num(x.belt, 0.95) + 0.09],
      });
    });
  list[VehicleKind.Car] = car('car', 0);
  list[VehicleKind.Taxi] = car('taxi', 1);
  list[VehicleKind.Mpv] = car('mpv', 0);
  list[VehicleKind.Van] = car('van', 1);
  list[VehicleKind.Bus] = kindModel(parts, 'bus', (x) => {
    const y = vec(x.y, [0.3, 1.35, 2.41, 3.32, 4.23, 4.35]);
    return roadMaterial(atlas, textFarM, {
      variant: 'DECKER',
      defines: {
        DECK_Y: `vec4(${y.slice(1, 5).map(f).join(', ')})`,
        DECKER_SIGN_WH: 'vec2(2.000, 0.420)',
        DECKER_SIGN_Y: '2.865',
        CB_MARK_X: '2.15',
        KMB_X: '5.3',
        FLEET_X: '4.26',
        SIDE_ROUTE_X: '3.9',
        SAL_HL: '5.9',
        SAL_HW: '1.2',
        SAL_X0: '-5.6',
        SAL_XMAX: '5.2',
        SAL_ZK: '1.09',
        SAL_UP: 'vec4(2.45, 4.28, 3.40, 4.16)',
        SAL_LO: 'vec4(0.36, 2.38, 1.42, 2.35)',
        SAL_LO_ROWS: 'true',
        SAL_STAND: 'false',
        SAL_SEAT_C: 'gSeat',
      },
    });
  });
  list[VehicleKind.Minibus] = kindModel(parts, 'minibus', (x) => {
    const s = vec(x.sign, [2.62, 2.69, 0.26, 1.5]);
    return roadMaterial(atlas, textFarM, {
      variant: 'MINIBUS',
      defines: {
        MINI_SIGN_WH: `vec2(${f(s[3]!)}, ${f(s[2]!)})`,
        MINI_SIGN_Y: f(s[1]!),
        MINI_BAND_Y: '2.02',
        MINI_TEXT_Y: '2.36',
        SAL_HL: '3.3',
        SAL_HW: '1.0',
        SAL_X0: '-3.3',
        SAL_XMAX: '2.3',
        SAL_ZK: '0.9',
        SAL_UP: 'vec4(0.5, 2.3, 1.1, 1.9)',
        SAL_LO: 'vec4(0.5, 2.3, 1.1, 1.9)',
        SAL_LO_ROWS: 'true',
        SAL_STAND: 'false',
        SAL_SEAT_C: 'gSeat',
      },
    });
  });
  r.setKindModels(list);
}
