/**
 * pnpm citymap [--check] [--debug[=DIR]] [--buildings=landsd|overture] [--out=DIR]
 *   默认：构建并写入 central/client/public/city/（central.json、terrain.bin、署名文件）。
 *   --check：只在内存里构建，与已写入的文件逐字节比较，不一致则退出码 1（给 CI 用，离线）。
 *   --debug：额外把俯视 SVG 写到 DIR（默认系统临时目录下的 central-citymap/）。
 *   --buildings：建筑图层来源，默认 landsd（地政总署）；overture 整层换回 Overture（对比用，
 *     不是仓库里提交的产物，一般配合 --out 写到别处）。
 *   --out：产物目录，默认 central/client/public/city/。
 *   --sign-glyphs=FILE：只算到「哪些店名上了墙」，把招牌字形图集要收的字符清单写到 FILE 然后退出（不读字形清单、不写产物）；
 *     清单交给 fetch/sign_atlas_bake.py 烘焙，之后再正常跑 pnpm citymap。清单里只有字符与出处记录号，没有店名。
 *   --shops-debug=FILE：把铺面招牌图层的中间结果（每个商户的判定、出处、是否上墙；含真实店名）写到 FILE，给复核准确率用。
 *     FILE 必须在仓库之外：店名只允许出现在招牌文字副文件里（负责人 D7）。
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCity, type BuildingsFrom } from './build';
import { OUT_DIR } from './config';
import { cityToSvg } from './debug-svg';
import { CITY_FILE, packOutputs, TERRAIN_FILE } from './stages/pack';
import type { ShopsStats } from './stages/shops';

function readOrEmpty(file: string): Uint8Array {
  try {
    return readFileSync(file);
  } catch {
    return new Uint8Array();
  }
}

/** 铺面招牌图层的统计行（规格 §1.3-15）。 */
function shopsLine(s: ShopsStats, file: string, bytes: number): string {
  const pct = (v: number): string => `${Math.round(v * 100)}%`;
  const lit = Object.entries(s.bays.perSegment).map(([k, v]) => `${k} ${pct(v.lit20)}`).join(' ');
  const dropped = Object.entries(s.dropped).map(([k, n]) => `${k} ${n}`).join(', ');
  return (
    `shops: kit walls ${s.walls.walls} (${Math.round(s.walls.metres)} m, ${s.walls.buildings} buildings) + ${s.walls.cornerReturns} corner returns ` +
    `(${Math.round(s.walls.cornerMetres)} m); bays ${s.bays.bays} (R4 ${s.bays.r4Bays} / synthetic ${s.bays.syntheticBays}); ` +
    `named G/F ${s.bays.namedConfirmed} confirmed / ${s.bays.namedLikely} likely / ${s.bays.namedSideStreet} side street on ${Math.round(s.bays.namedMetres)} m ` +
    `(CSDI only ${s.placedBySource.csdiOnly}, Overture only ${s.placedBySource.overtureOnly}, both ${s.placedBySource.both}); ` +
    `sign texts ${s.texts} (zh ${s.textsZh}, en ${s.textsEn}); projecting ${s.bays.projecting} + upper-floor ${s.bays.projectingUpper}; ` +
    `generic ${s.bays.generic}, text-less ${s.bays.textless}, lobbies ${s.bays.lobbies}; red-line fields dropped ${s.redlineFields}; ` +
    `dropped: ${dropped}; lit at 20:00: ${lit}; ${file} + glyph atlas ${bytes} B; `
  );
}

/** --shops-debug 的内容（含真实店名：只写到仓库之外）。 */
function shopsDebugJson(d: NonNullable<Awaited<ReturnType<typeof buildCity>>['shopsDebug']>): string {
  const byKey = new Map(d.records.map((r) => [`${r.src}:${r.id}`, r]));
  const placed = new Set(d.placed);
  const noBay = new Map(d.dropped.map((x) => [x.poi, x.why]));
  const pois = d.pois.map((p, i) => {
    const first = byKey.get(`${p.records[0]!.src}:${p.records[0]!.id}`)!;
    const gf = p.decision === 'gf_shop' || p.decision === 'gf_likely' || p.decision === 'gf_shop_side_street';
    return {
      id: p.key, nameZh: p.zh, nameEn: p.en, category: p.cat,
      // 判了铺面但没放上墙的记成 unplaced_*（准确率只算真正上墙的）
      decision: gf && !placed.has(i) ? `unplaced_${p.decision}` : p.decision,
      why: noBay.get(i) ?? p.why, floor: p.floor, segment: p.segment, building: p.building, edge: d.walls[p.wall]!.edge, corner: d.walls[p.wall]!.corner,
      sAlong: Math.round(p.sAlong * 10) / 10, posPrecision: p.posPrecision, sources: p.sources, zhFrom: p.zhFrom, enFrom: p.enFrom, zhBorrowed: p.zhBorrowed,
      confidence: p.confidence, placed: placed.has(i), x: Math.round(first.x * 10) / 10, y: Math.round(first.y * 10) / 10,
      records: p.records.map((q) => {
        const r = byKey.get(`${q.src}:${q.id}`)!;
        return { src: q.src, id: q.id, name: `${r.rawZh ?? ''} / ${r.rawEn ?? ''}`, floorClass: q.floor, matchHow: q.how, addr: r.addr, addrZh: r.addrZh };
      }),
    };
  });
  return `${JSON.stringify({ format: 'central-r6-shops-debug', pois }, null, 1)}\n`;
}

function option(argv: readonly string[], name: string): string | undefined {
  const a = argv.find((x) => x.startsWith(`--${name}=`));
  return a?.slice(name.length + 3);
}

async function main(argv: readonly string[]): Promise<number> {
  const check = argv.includes('--check');
  const debugArg = argv.find((a) => a === '--debug' || a.startsWith('--debug='));
  const buildings = option(argv, 'buildings') ?? 'landsd';
  if (buildings !== 'landsd' && buildings !== 'overture') throw new Error(`--buildings 只能是 landsd 或 overture`);
  const outDir = path.resolve(option(argv, 'out') ?? OUT_DIR);
  const t0 = performance.now();
  const glyphsOut = option(argv, 'sign-glyphs');
  const built = await buildCity({ buildings: buildings satisfies BuildingsFrom, signGlyphsOnly: glyphsOut !== undefined });
  const { city, terrain, parts, facades, hires, landmarkMeshes: lm, shops } = built;
  if (glyphsOut !== undefined) {
    if (!built.glyphRequest) throw new Error('没有铺面招牌图层（缺 data-raw/shops 快照或建筑层不是 landsd）');
    writeFileSync(glyphsOut, `${JSON.stringify(built.glyphRequest)}\n`);
    console.log(`sign glyphs: ${[...built.glyphRequest.chars].length} characters → ${glyphsOut} (${Math.round(performance.now() - t0)} ms)`);
    return 0;
  }
  const debugOut = option(argv, 'shops-debug');
  if (debugOut !== undefined && built.shopsDebug) {
    if (!path.relative(path.resolve(import.meta.dirname, '..', '..', '..'), path.resolve(debugOut)).startsWith('..')) {
      throw new Error('--shops-debug 的文件必须在仓库之外（含真实店名）');
    }
    writeFileSync(debugOut, shopsDebugJson(built.shopsDebug));
    console.log(`shops debug: ${debugOut}`);
  }
  const files = packOutputs(city, terrain.grid, built.extra);

  if (debugArg) {
    const dir = debugArg.includes('=') ? debugArg.slice('--debug='.length) : path.join(os.tmpdir(), 'central-citymap');
    mkdirSync(dir, { recursive: true });
    const svg = path.join(dir, 'city.svg');
    writeFileSync(svg, cityToSvg(city));
    console.log(`debug: ${svg}`);
  }

  if (check) {
    const stale = [...files].filter(([name, bytes]) => !Buffer.from(bytes).equals(readOrEmpty(path.join(outDir, name))));
    for (const [name] of stale) console.error(`过期：${path.join(outDir, name)}（运行 pnpm citymap 重新生成）`);
    console.log(`check ${stale.length === 0 ? 'ok' : 'FAILED'} in ${Math.round(performance.now() - t0)} ms`);
    return stale.length === 0 ? 0 : 1;
  }

  mkdirSync(outDir, { recursive: true });
  for (const [name, bytes] of files) {
    mkdirSync(path.dirname(path.join(outDir, name)), { recursive: true });
    writeFileSync(path.join(outDir, name), bytes);
  }
  // 招牌文字副文件的文件名带内容哈希：删掉上一次的
  if (city.meta.shops) {
    const dir = path.join(outDir, city.meta.shops.dir);
    for (const f of readdirSync(dir)) if (/^shop-signs-[0-9a-f]{8}\.json$/.test(f) && f !== city.meta.shops.text) rmSync(path.join(dir, f));
  }
  const r = terrain.report;
  console.log(
    `wrote ${outDir}: buildings ${city.buildings.length} (${buildings}), roads ${city.roads.length}, ` +
      `rails ${city.rails.length}, water ${city.water.length}, sensitive ${city.zones.sensitive.length}, ` +
      `landmarks ${city.landmarks.length}; ` +
      (parts ? `3D models ${parts.models} (matched ${parts.matched}, to landmarks ${parts.toLandmarks}) → ` +
        `${parts.buildingsWithParts} buildings with ${parts.parts} parts; ` : '') +
      (facades ? `facades ${facades.attached}/${facades.listed} buildings (stale ${facades.stale}, scaffold excluded ` +
        `${facades.scaffold.length}) on ${facades.pages} pages ${facades.bytes} B; ` : '') +
      (hires ? `hires ${hires.attached}/${hires.listed} buildings (stale ${hires.stale}), ${hires.faces} face sections, ` +
        `${hires.canopies} canopies, ${hires.bays} shop bays on ${hires.pages} pages ${hires.bytes} B ` +
        `(red lines: R3 photo dropped on ${hires.r3Dropped} buildings, ${hires.noPhotoFaces} faces); ` : '') +
      (lm ? `landmark meshes ${lm.attached.length} (${lm.bytes} B; cut ${lm.cut.join(',') || '-'}; canopies cleared ` +
        `${lm.canopiesTrimmed} trimmed / ${lm.canopiesDropped} dropped; street sections ${lm.streetRings} rings); ` : '') +
      (shops ? shopsLine(shops, city.meta.shops ? `${city.meta.shops.dir}/${city.meta.shops.text}` : '', city.meta.shops?.bytes ?? 0) : '') +
      `${CITY_FILE} ${files.get(CITY_FILE)!.byteLength} B, ` +
      `${TERRAIN_FILE} ${r.nx}×${r.ny} @ ${r.cell / 10} m ${files.get(TERRAIN_FILE)!.byteLength} B; ` +
      `${Math.round(performance.now() - t0)} ms`,
  );
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
