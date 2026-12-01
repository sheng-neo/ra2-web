/**
 * 行人模型（models 轮）的数据：清单 people.json、二进制 people-<sha>.bin（近景网格、远景「三角形汤」、动画矩阵）、
 * 灰度明暗图集 people-<sha>.png。全部在首帧之后才下载（models/index.ts 动态导入）；格式见 citymap/fetch/people_bake.py。
 */

export interface CharMeta {
  id: string;
  female: boolean;
  tags: string[];
  grey: boolean;
  /** 模型自身的身高（m）与一个完整步态周期前进的距离（m）。 */
  height: number;
  stride: number;
  nearTris: number;
  midTris: number;
  near: Record<'pos' | 'nrm' | 'uv' | 'skin' | 'idx', [number, number]>;
}

export interface PeopleManifest {
  version: number;
  atlas: { file: string; width: number; height: number };
  bin: { file: string; bytes: number };
  bones: string[];
  zones: string[];
  walkFrames: number;
  idleFrames: number;
  idleSeconds: number;
  mid: { verts: number; data: [number, number] };
  anim: { width: number; height: number; data: [number, number] };
  chars: CharMeta[];
}

export interface PeopleData {
  manifest: PeopleManifest;
  bin: ArrayBuffer;
  /** 图集的 R 通道（行 0 = v 0）；LOW 档不下载（null）。 */
  atlas: Uint8Array | null;
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res;
}

/** 解码灰度 PNG，取 R 通道。 */
async function decodeGray(blob: Blob, w: number, h: number): Promise<Uint8Array> {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || bmp.width !== w || bmp.height !== h) throw new Error('people atlas: 解码失败');
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4]!;
  canvas.width = canvas.height = 0;
  return out;
}

export async function loadPeopleData(base: string, withAtlas: boolean): Promise<PeopleData> {
  const dir = `${base}models/people/`;
  const manifest = (await (await get(`${dir}people.json`)).json()) as PeopleManifest;
  if (manifest.version !== 1) throw new Error(`people.json: 版本 ${manifest.version}`);
  const [bin, atlas] = await Promise.all([
    get(dir + manifest.bin.file).then((r) => r.arrayBuffer()),
    withAtlas ? get(dir + manifest.atlas.file).then((r) => r.blob()).then((b) => decodeGray(b, manifest.atlas.width, manifest.atlas.height)) : Promise.resolve(null),
  ]);
  if (bin.byteLength !== manifest.bin.bytes) throw new Error('people bin: 长度不符');
  return { manifest, bin, atlas };
}
