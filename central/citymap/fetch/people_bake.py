"""
离线烘焙行人模型（models 轮）。不联网；需要无界面 Blender（pip 的 bpy 5.x）与 MPFB2 的源码目录。

来源与许可：人体基础网格、体型目标、骨架与权重来自 MakeHuman / MPFB2（https://github.com/makehumancommunity/mpfb2，
资产 CC0 1.0，见该仓库 LICENSE.ASSETS.md；代码 GPL-3 只在烘焙时运行，不进产物）。衣服、头发、鞋、包、贴图与动画全部由
本目录的脚本生成（people_build.py / people_paint.py / people_anim.py），同样以 CC0 发布。

做法（每个角色，见 people_chars.py）：
1. people_build：MakeHuman 人体 + 现做的衣着网格片（每片一个分区）；
2. 合并后用 Blender 的塌边减面各出两级：近景（约 1000 个三角形，带 UV）与远景（约 170 个三角形，逐顶点明暗）；
3. 近景：Smart UV 展开，头脸的岛放大后重排进 320 × 320 的一格；对高模打射线算 AO；people_paint 按三维位置画五官、
   领口、纽扣、腰带、裤线、鞋底等明暗细节，与 AO 相乘，写进 1280 × 960 的 8 位灰度图集（128 = 原色）；
4. 骨架并成 23 根骨（手指并入手、另加一根 prop 放手提物），每个顶点留权重最大的两根；
5. people_anim：走路 24 帧 + 站立 12 帧的蒙皮矩阵（半精度浮点）。

输出（--out，默认 central/client/public/city/models/people/）：
    people-<sha8>.bin   小端二进制：近景各角色的顶点 / 索引、远景的「三角形汤」纹理数据、动画矩阵
    people-<sha8>.png   灰度图集
    people.json         清单：文件名、各段的偏移、每个角色的身高 / 步幅 / 标签、来源与许可

用法：
    BLENDER_USER_RESOURCES=<空目录，里面 extensions/user_default/mpfb → mpfb2/src/mpfb 的符号链接> \\
    python -I central/citymap/fetch/people_bake.py --out central/client/public/city/models/people [--only id,id] [--preview DIR]
确定性：没有随机数（AO 的射线方向是固定的一组，按位置的哈希旋转）；同一版本的 bpy / MPFB2 / numpy 下产物相同。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import pathlib
import struct
import sys
import zlib

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bpy  # noqa: E402
import addon_utils  # noqa: E402  （bpy 之后才有）
import bmesh  # noqa: E402, F401
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402

import people_anim as pa  # noqa: E402
import people_build as pb  # noqa: E402
import people_paint as pp  # noqa: E402
from people_chars import CHARS  # noqa: E402

NEAR_TRIS = 1000
MID_TRIS = 170
TILE = 320
ATLAS_W, ATLAS_H = 1280, 960
MPFB_REPO = 'https://github.com/makehumancommunity/mpfb2'


def boot():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    addon_utils.enable('bl_ext.user_default.mpfb', default_set=True, persistent=True)
    import importlib

    return lambda n: importlib.import_module('bl_ext.user_default.mpfb.' + n)


def activate(obj):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    obj.hide_set(False)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def join(pieces, sole: float):
    """合并各片（材质槽 = 片），整体抬高鞋底厚度。"""
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in pieces:
        o.select_set(True)
    bpy.context.view_layer.objects.active = pieces[0]
    bpy.ops.object.join()
    obj = pieces[0]
    obj.name = 'person'
    for v in obj.data.vertices:
        if not _is_prop(obj, v):
            v.co.z += sole
    return obj


def _is_prop(obj, v) -> bool:
    gi = obj.vertex_groups.find('prop')
    return gi >= 0 and any(g.group == gi and g.weight > 0.5 for g in v.groups)


def decimate(src, target: int, name: str, head_bias: float):
    """塌边减面到约 target 个三角形；head_bias > 0 时头与手少减（权重组）。返回新对象。"""
    obj = src.copy()
    obj.data = src.data.copy()
    obj.name = name
    bpy.context.scene.collection.objects.link(obj)
    activate(obj)
    tri = obj.modifiers.new('tri', 'TRIANGULATE')
    bpy.ops.object.modifier_apply(modifier=tri.name)
    n = len(obj.data.polygons)
    keep = obj.vertex_groups.new(name='_keep')
    names = [g.name for g in obj.vertex_groups]
    head_ids = {i for i, nm in enumerate(names) if nm in ('head', 'neck_01')}
    hand_ids = {i for i, nm in enumerate(names) if nm.startswith(('hand_', 'index', 'middle', 'ring', 'pinky', 'thumb'))}
    for v in obj.data.vertices:
        w = 0.0
        for g in v.groups:
            if g.group in head_ids:
                w += g.weight
            elif g.group in hand_ids:
                w += g.weight * 0.45
        keep.add([v.index], 1.0 - min(w, 1.0) * head_bias, 'REPLACE')
    dec = obj.modifiers.new('dec', 'DECIMATE')
    dec.decimate_type = 'COLLAPSE'
    dec.use_collapse_triangulate = True
    dec.vertex_group = '_keep'
    dec.vertex_group_factor = 4.0
    lo, hi = 0.0, 1.0
    # 权重会改变实际的面数：二分比例
    for _ in range(14):
        dec.ratio = (lo + hi) / 2
        dg = bpy.context.evaluated_depsgraph_get()
        m = len(obj.evaluated_get(dg).data.polygons)
        if m > target:
            hi = dec.ratio
        else:
            lo = dec.ratio
    dec.ratio = lo
    bpy.ops.object.modifier_apply(modifier=dec.name)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj, n


def unwrap(obj, head_scale=1.75):
    """Smart UV；头脸的岛放大后重排。"""
    activate(obj)
    if not obj.data.uv_layers:
        obj.data.uv_layers.new(name='UVMap')
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    me = obj.data
    uv = me.uv_layers.active.data
    names = [g.name for g in obj.vertex_groups]
    head_ids = {i for i, nm in enumerate(names) if nm == 'head'}
    zone_of = [m['zone'] for m in me.materials]
    headw = np.array([sum(g.weight for g in v.groups if g.group in head_ids) for v in me.vertices])
    # 岛：共用（顶点, uv）的面连在一起
    parent = list(range(len(me.polygons)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    seen = {}
    for p in me.polygons:
        for li in p.loop_indices:
            key = (me.loops[li].vertex_index, round(uv[li].uv.x, 5), round(uv[li].uv.y, 5))
            if key in seen:
                ra, rb = find(seen[key]), find(p.index)
                if ra != rb:
                    parent[ra] = rb
            else:
                seen[key] = p.index
    islands = {}
    for p in me.polygons:
        islands.setdefault(find(p.index), []).append(p)
    for faces in islands.values():
        vs = {v for p in faces for v in p.vertices}
        is_head = np.mean([headw[v] for v in vs]) > 0.6 and zone_of[faces[0].material_index] == 'skin'
        k = head_scale if is_head else (1.25 if zone_of[faces[0].material_index] == 'skin' else 1.0)
        if zone_of[faces[0].material_index] in ('bag', 'phone', 'shoe'):
            k = 0.8
        if k != 1.0:
            lis = [li for p in faces for li in p.loop_indices]
            c = np.mean([uv[li].uv[:] for li in lis], axis=0)
            for li in lis:
                uv[li].uv = (c[0] + (uv[li].uv.x - c[0]) * k, c[1] + (uv[li].uv.y - c[1]) * k)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, margin=0.012)
    bpy.ops.object.mode_set(mode='OBJECT')


def make_ao(full):
    """
    AO 函数：对高模（合并后的全身，手上的东西除外）建 BVH，从给定的点沿半球打 32 条余弦分布的射线（0.35 m 内），
    按距离加权统计遮挡。起点沿法线外移 2.5 cm（低模的弦会切进高模里面）；先打到背面的（起点在衣服里面）不算。
    """
    me = full.data
    gi = full.vertex_groups.find('prop')
    prop = np.array([gi >= 0 and any(g.group == gi and g.weight > 0.5 for g in v.groups) for v in me.vertices])
    verts = [v.co.copy() for v in me.vertices]
    polys = [tuple(p.vertices) for p in me.polygons if not any(prop[v] for v in p.vertices)]
    bvh = BVHTree.FromPolygons(verts, polys)
    K, R = 32, 0.35
    i = np.arange(K) + 0.5
    r = np.sqrt(i / K)
    th = i * 2.399963229728653
    dirs = np.stack([r * np.cos(th), r * np.sin(th), np.sqrt(1 - r * r)], axis=1)

    def ao(P: np.ndarray, N: np.ndarray) -> np.ndarray:
        out = np.ones(len(P), np.float32)
        for k in range(len(P)):
            n = N[k]
            t = np.cross(n, (0.0, 0.0, 1.0) if abs(n[2]) < 0.9 else (1.0, 0.0, 0.0))
            t /= np.linalg.norm(t)
            b = np.cross(n, t)
            # 每个点把射线组绕法线转一个伪随机角（去掉条纹）
            a = (math.sin(P[k, 0] * 912.7 + P[k, 1] * 471.3 + P[k, 2] * 733.1) * 43758.5453) % (2 * math.pi)
            ca, sa = math.cos(a), math.sin(a)
            o = Vector(P[k] + n * 0.025)
            occ = 0.0
            for d in dirs:
                w = (t * (d[0] * ca - d[1] * sa) + b * (d[0] * sa + d[1] * ca) + n * d[2])
                loc, nrm, _idx, dist = bvh.ray_cast(o, Vector(w), R)
                if loc is not None and nrm.dot(Vector(w)) < 0.0:
                    occ += 1.0 - dist / R
            out[k] = 1.0 - occ / K
        return out

    return ao


def reduced_weights(obj) -> tuple[np.ndarray, np.ndarray]:
    """每个顶点在 23 根骨上的权重（手指并入手、Root 并入骨盆），取最大的两根：返回 (骨下标 [n, 2], 第一根的权重 [n])。"""
    names = [g.name for g in obj.vertex_groups]
    col = np.full(len(names), -1)
    for i, nm in enumerate(names):
        if nm in pa.BI:
            col[i] = pa.BI[nm]
        elif nm == 'Root':
            col[i] = pa.BI['pelvis']
        elif nm.endswith(('_l', '_r')) and nm.startswith(('index', 'middle', 'ring', 'pinky', 'thumb')):
            col[i] = pa.BI['hand_' + nm[-1]]
    n = len(obj.data.vertices)
    W = np.zeros((n, len(pa.BONES)))
    for v in obj.data.vertices:
        for g in v.groups:
            if col[g.group] >= 0:
                W[v.index, col[g.group]] += g.weight
    order = np.argsort(-W, axis=1)[:, :2]
    w0 = np.take_along_axis(W, order[:, :1], axis=1)[:, 0]
    w1 = np.take_along_axis(W, order[:, 1:2], axis=1)[:, 0]
    s = np.maximum(w0 + w1, 1e-9)
    return order.astype(np.uint8), (w0 / s).astype(np.float32)


def mesh_arrays(obj):
    """三角形网格 → 逐角（loop）数组：位置、法线、uv、片号。"""
    me = obj.data
    nl = len(me.loops)
    vi = np.zeros(nl, np.int32)
    me.loops.foreach_get('vertex_index', vi)
    co = np.zeros(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    nrm = np.zeros(nl * 3, np.float32)
    me.corner_normals.foreach_get('vector', nrm)
    nrm = nrm.reshape(-1, 3)
    uv = np.zeros((nl, 2), np.float32)
    if me.uv_layers:
        flat = np.zeros(nl * 2, np.float32)
        me.uv_layers.active.data.foreach_get('uv', flat)
        uv = flat.reshape(-1, 2)
    tri_loops = np.array([list(p.loop_indices) for p in me.polygons], np.int32)
    mat = np.array([p.material_index for p in me.polygons], np.int32)
    return dict(vi=vi, co=co, nrm=nrm, uv=uv, tri=tri_loops, mat=mat)


def _vertex_normals(M) -> np.ndarray:
    n = np.zeros_like(M['co'], dtype=np.float64)
    np.add.at(n, M['vi'], M['nrm'])
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6)


def to_game(v: np.ndarray) -> np.ndarray:
    """MakeHuman（−Y 前、Z 上、X 左）→ 游戏里人的局部坐标（+x 前、y 上、z 右）。"""
    return np.stack([-v[..., 1], v[..., 2], -v[..., 0]], axis=-1)


C = np.array([[0.0, -1.0, 0.0], [0.0, 0.0, 1.0], [-1.0, 0.0, 0.0]])


def mats_to_game(m: np.ndarray) -> np.ndarray:
    out = np.zeros_like(m)
    out[..., :3] = C @ m[..., :3] @ C.T
    out[..., 3] = (C @ m[..., 3:4])[..., 0]
    return out


def process(spec: dict, slot: int, atlas: np.ndarray, preview: pathlib.Path | None):
    mpfb = boot()
    h, pieces = pb.build_character(mpfb, spec)
    sole = spec.get('sole', 0.018)
    zones = {o.name: o['zone'] for o in pieces}
    full = join(pieces, sole)
    h.obj.hide_render = True
    h.rig.hide_render = True
    piece_names = [m.name for m in full.data.materials]
    piece_zone = [pb.ZONES.index(m['zone']) for m in full.data.materials]
    lift = np.array([0.0, 0.0, sole])
    heads = {b: h.bones[b][0] + lift for b in pa.BONES if b != 'prop'}
    tips = {s: h.bones[f'ball_{s}'][1] + lift for s in 'lr'}
    height = h.height + sole
    sk = pa.Skeleton(heads, tips, height, spec['female'])
    aspec = dict(spec)
    aspec['_prop_half'] = h.prop_half
    walk, L = pa.walk_cycle(sk, aspec)
    idle = pa.idle_cycle(sk, aspec)
    drift = pa.contact_drift(sk, walk, L)
    anim = mats_to_game(np.concatenate([walk, idle], axis=0)).astype(np.float16)
    land = pp.landmarks(h, sole)
    ao_fn = make_ao(full)

    # ---- 近景 ----
    near, full_tris = decimate(full, NEAR_TRIS, 'near', head_bias=0.55)
    unwrap(near)
    A = mesh_arrays(near)
    bones, w0 = reduced_weights(near)
    tile = pp.paint_tile(A, piece_names, [m['zone'] for m in near.data.materials], spec, land, ao_fn, TILE)
    col, row = slot % (ATLAS_W // TILE), slot // (ATLAS_W // TILE)
    atlas[row * TILE:(row + 1) * TILE, col * TILE:(col + 1) * TILE] = tile
    # 顶点去重（位置、法线、uv、片 都相同才合并）
    nl = len(A['vi'])
    loop_mat = np.zeros(nl, np.int32)
    for t, m in zip(A['tri'], A['mat']):
        loop_mat[t] = m
    key = np.concatenate([A['vi'][:, None].astype(np.float64), np.round(A['nrm'], 3), np.round(A['uv'], 5), loop_mat[:, None]], axis=1)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = inv.reshape(-1)
    vsrc = A['vi'][first]
    pos = to_game(A['co'][vsrc])
    nrm = to_game(A['nrm'][first])
    uv = A['uv'][first].copy()
    uv[:, 0] = (col + uv[:, 0]) * TILE / ATLAS_W
    uv[:, 1] = (row + uv[:, 1]) * TILE / ATLAS_H
    zone = np.array(piece_zone, np.uint8)[loop_mat[first]]
    skin = np.stack([bones[vsrc, 0], bones[vsrc, 1], np.round(w0[vsrc] * 255).astype(np.uint8), zone], axis=1).astype(np.uint8)
    idx = inv[A['tri']].astype(np.uint16)
    near_out = dict(pos=pos.astype(np.float32), nrm=np.clip(np.round(nrm * 127), -127, 127).astype(np.int8), uv=np.round(uv * 65535).astype(np.uint16), skin=skin, idx=idx)

    # ---- 远景 ----
    mid, _ = decimate(full, MID_TRIS, 'mid', head_bias=0.25)
    M = mesh_arrays(mid)
    mb, _ = reduced_weights(mid)
    mzone = np.array(piece_zone)[M['mat']]
    tris = M['tri']
    mv = M['vi'][tris]  # [t, 3]
    mpos = to_game(M['co'][mv])
    mnrm = to_game(M['nrm'][tris])
    aov = ao_fn(M['co'].astype(np.float64), _vertex_normals(M)).astype(np.float32)
    aov = np.where(mb[:, 0] == pa.BI['prop'], 0.9, aov)
    lum = np.clip(0.42 + 0.7 * aov[mv], 0.0, 1.0) * pp.zone_gain(spec, mzone)[:, None]
    soup = np.zeros((len(tris), 3, 8), np.float32)
    soup[:, :, 0:3] = mpos
    soup[:, :, 3] = mb[mv, 0]
    soup[:, :, 4:7] = mnrm
    # 第 8 个数：分区 + 明暗 / 2（0–0.5）
    soup[:, :, 7] = mzone[:, None] + np.clip(lum * 0.5, 0.0, 0.499)

    if preview is not None:
        bpy.ops.wm.save_as_mainfile(filepath=str(preview / f'{spec["id"]}.blend'))
    meta = dict(
        id=spec['id'], female=spec['female'], tags=spec.get('tags', []), grey=bool(spec.get('grey', False)),
        height=round(height, 4), stride=round(L, 4), slot=slot, hiTris=int(full_tris), nearTris=int(len(idx)), midTris=int(len(tris)),
        contactDriftMm=round(drift * 1000, 3), pieces=zones,
    )
    print('BAKED', json.dumps(meta))
    return meta, near_out, soup.reshape(-1, 8), anim


def write_png_gray(path: pathlib.Path, img: np.ndarray) -> None:
    h, w = img.shape
    raw = b''.join(b'\x00' + img[y].tobytes() for y in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)

    path.write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 0, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--only', default='')
    ap.add_argument('--preview', default='')
    args = ap.parse_args()
    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    preview = pathlib.Path(args.preview) if args.preview else None
    only = [s for s in args.only.split(',') if s]
    chars = [c for c in CHARS if not only or c['id'] in only]
    atlas = np.full((ATLAS_H, ATLAS_W), 128, np.uint8)
    metas, payload = [], bytearray()

    def put(arr: np.ndarray) -> list[int]:
        while len(payload) % 4:
            payload.append(0)
        off = len(payload)
        payload.extend(np.ascontiguousarray(arr).tobytes())
        return [off, int(arr.size)]

    max_mid = 0
    soups, anims = [], []
    for slot, spec in enumerate(chars):
        meta, near, soup, anim = process(spec, slot, atlas, preview)
        meta['near'] = dict(pos=put(near['pos']), nrm=put(near['nrm']), uv=put(near['uv']), skin=put(near['skin']), idx=put(near['idx']))
        metas.append(meta)
        soups.append(soup)
        anims.append(anim)
        max_mid = max(max_mid, len(soup))
    # 远景：每个角色一行「三角形汤」，补到同样的顶点数（多出的顶点全是 0 → 退化三角形）；每个顶点 2 个 RGBA16F 纹素
    geo = np.zeros((len(chars), max_mid, 8), np.float16)
    for i, s in enumerate(soups):
        geo[i, :len(s)] = s
    frames = pa.WALK_FRAMES + pa.IDLE_FRAMES
    anim_all = np.stack(anims).reshape(len(chars) * frames, len(pa.BONES) * 3, 4)
    # 行优先的 3 × 4 矩阵：每根骨 3 个纹素（矩阵的三行）
    manifest = dict(
        version=1,
        atlas=dict(file='', width=ATLAS_W, height=ATLAS_H, tile=TILE),
        bones=pa.BONES, zones=pb.ZONES,
        walkFrames=pa.WALK_FRAMES, idleFrames=pa.IDLE_FRAMES, idleSeconds=pa.IDLE_SECONDS,
        mid=dict(verts=int(max_mid), data=put(geo)),
        anim=dict(width=len(pa.BONES) * 3, height=len(chars) * frames, data=put(anim_all)),
        chars=metas,
        sources=[
            dict(what='人体基础网格、体型目标、骨架与蒙皮权重', source=MPFB_REPO, author='MakeHuman Community（Data Collection AB、Joel Palmius、Jonas Hauquier 等）', licence='CC0 1.0'),
            dict(what='衣着、头发、鞋、包的网格，明暗贴图，走路与站立动画', source='central/citymap/fetch/people_*.py（本仓库脚本生成）', author='Central Rush', licence='CC0 1.0'),
        ],
        tools=dict(blender=bpy.app.version_string, numpy=np.__version__),
    )
    sha = hashlib.sha256(bytes(payload) + atlas.tobytes()).hexdigest()[:8]
    for old in list(out.glob('people-*.bin')) + list(out.glob('people-*.png')):
        old.unlink()
    manifest['atlas']['file'] = f'people-{sha}.png'
    manifest['bin'] = dict(file=f'people-{sha}.bin', bytes=len(payload))
    (out / manifest['bin']['file']).write_bytes(bytes(payload))
    # 图集按「行 0 = v 0」存（看图是倒的），前端直接当 DataTexture 用，不翻转
    write_png_gray(out / manifest['atlas']['file'], atlas)
    (out / 'people.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print('WROTE', manifest['bin'], manifest['atlas'], 'mid verts', max_mid)


if __name__ == '__main__':
    main()
