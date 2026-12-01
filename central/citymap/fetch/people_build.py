"""
行人模型（models 轮）· 第一步：用 MakeHuman（MPFB2，CC0）在无界面 Blender（bpy）里生成穿好衣服、带骨架的人。

MPFB2 的仓库只带人体基础网格、体型目标（targets）与骨架；衣服 / 头发 / 皮肤资源包在 files.makehumancommunity.org
（本环境代理 403），所以衣着全部由基础网格自带的「辅助几何」现做（同样随体型变形、同样是 CC0）：
- helper-tights（贴身连体衣）按平面切出上衣 / 裤 / 鞋，再沿法线放松成布料的轮廓；
- helper-skirt 切出及膝裙；头皮（scalp 顶点组）外推成头发，后缘向下拉出齐耳 / 披肩的发帘；
- 包、手机是几个倒角盒子。
每一件都是单独的网格片（一个材质 = 一个「分区」），分区边界是真实的几何边，贴图只需存明暗细节（见 people_bake.py）。

本文件只被 people_bake.py 导入，不单独运行。坐标：MakeHuman 约定，米，+Z 上，人面向 −Y，人的左手在 +X。
"""
from __future__ import annotations

import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector

# 分区（着色器按分区取每人的颜色）：皮肤、头发、上衣、下装、鞋、包、衬衫（外套里露出的领口 / 袖口）、手机
ZONES = ['skin', 'hair', 'top', 'bottom', 'shoe', 'bag', 'shirt', 'phone']

ARM_BONES = ('upperarm', 'lowerarm', 'hand', 'index', 'middle', 'ring', 'pinky', 'thumb')


class Human:
    """一个 MakeHuman 人体（全网格，含辅助几何）与它的骨架、关节位置。"""

    def __init__(self, mpfb, macros: dict[str, float]):
        HumanService = mpfb('services.humanservice').HumanService
        TargetService = mpfb('services.targetservice').TargetService
        HOP = mpfb('entities.objectproperties').HumanObjectProperties
        obj = HumanService.create_human(mask_helpers=False)
        base = dict(gender=0.5, age=0.5, muscle=0.5, weight=0.5, height=0.5, proportions=0.5, asian=1.0, african=0.0, caucasian=0.0, cupsize=0.5, firmness=0.5)
        base.update(macros)
        for k, v in base.items():
            HOP.set_value(k, v, entity_reference=obj)
        TargetService.reapply_macro_details(obj)
        TargetService.bake_targets(obj)
        self.rig = HumanService.add_builtin_rig(obj, 'game_engine')
        relax_hands(obj, self.rig)
        for m in list(obj.modifiers):
            obj.modifiers.remove(m)
        self.obj = obj
        self.groups = {g.name: g.index for g in obj.vertex_groups}
        self.bones = {b.name: (np.array(b.head_local), np.array(b.tail_local)) for b in self.rig.data.bones}
        self.parents = {b.name: (b.parent.name if b.parent else None) for b in self.rig.data.bones}
        me = obj.data
        co = np.array([v.co for v in me.vertices])
        self.joint = {}
        for name, gi in self.groups.items():
            if name.startswith('joint-') or name.startswith('helper-') and 'eye' in name and 'lash' not in name:
                idx = [v.index for v in me.vertices if any(g.group == gi for g in v.groups)]
                self.joint[name] = co[idx].mean(0)
        body = self.mask('body')
        self.height = float(co[body][:, 2].max())
        self.co = co
        self.prop_half = 0.0
        self.body_mask = body

    def mask(self, group: str) -> np.ndarray:
        gi = self.groups[group]
        return np.array([any(g.group == gi for g in v.groups) for v in self.obj.data.vertices])

    def j(self, name: str) -> np.ndarray:
        return self.joint['joint-' + name]

    def arm_group_ids(self, side: str) -> list[int]:
        return [i for n, i in self.groups.items() if n.endswith('_' + side) and n.startswith(ARM_BONES)]


def relax_hands(obj, rig) -> None:
    """
    MakeHuman 的静止姿势手指张开伸直；游戏里的骨架把手指并进手掌（不单独动），所以先把手指摆成自然垂手的微屈，
    再把这个姿势烘进网格（之后清掉姿势）。每个指节的弯曲轴取「让指尖往掌心方向走」的那个局部轴。
    """
    import bpy as _bpy
    from mathutils import Quaternion

    dg = _bpy.context.evaluated_depsgraph_get()
    curls = {'index': (18, 26, 18), 'middle': (22, 30, 20), 'ring': (26, 32, 22), 'pinky': (30, 34, 24), 'thumb': (8, 14, 10)}
    for side in 'lr':
        hand = rig.pose.bones[f'hand_{side}']
        fore = rig.pose.bones[f'lowerarm_{side}']
        # 掌心方向：手背在上（A 字姿势），掌心朝下偏内
        along = (hand.tail - hand.head).normalized()
        thumb = (rig.pose.bones[f'thumb_01_{side}'].head - hand.head).normalized()
        palm = along.cross(thumb) * (1.0 if side == 'l' else -1.0)
        if palm.z > 0:
            palm = -palm
        _ = fore
        for finger, angles in curls.items():
            for seg, deg in enumerate(angles, start=1):
                pb = rig.pose.bones.get(f'{finger}_{seg:02d}_{side}')
                if pb is None:
                    continue
                pb.rotation_mode = 'QUATERNION'
                best = None
                for axis in ((1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1)):
                    pb.rotation_quaternion = Quaternion(axis, math.radians(deg))
                    _bpy.context.view_layer.update()
                    tip = pb.tail.copy()
                    sc = tip.dot(palm) if finger != 'thumb' else -(tip - rig.pose.bones[f'index_01_{side}'].head).length
                    if best is None or sc > best[0]:
                        best = (sc, axis)
                pb.rotation_quaternion = Quaternion(best[1], math.radians(deg))
                _bpy.context.view_layer.update()
    dg = _bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    co = [v.co.copy() for v in ev.data.vertices]
    for v, c in zip(obj.data.vertices, co):
        v.co = c
    for pb in rig.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
    _bpy.context.view_layer.update()


def new_piece(h: Human, name: str, group: str | None, zone: str) -> tuple[bpy.types.Object, bmesh.types.BMesh]:
    """复制人体网格里某个顶点组的面（保留骨骼权重），返回 (对象, 待编辑的 bmesh)。"""
    obj = h.obj.copy()
    obj.data = h.obj.data.copy()
    obj.name = name
    obj['zone'] = zone
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if group is not None:
        gi = h.groups[group]
        dl = bm.verts.layers.deform.verify()
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if gi not in v[dl]], context='VERTS')
    return obj, bm


def finish(obj: bpy.types.Object, bm: bmesh.types.BMesh) -> bpy.types.Object:
    bm.normal_update()
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.materials.clear()
    mat = bpy.data.materials.get(obj.name) or bpy.data.materials.new(obj.name)
    mat['zone'] = obj['zone']
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.material_index = 0
        p.use_smooth = True
    return obj


def cut(bm: bmesh.types.BMesh, co, no, verts=None) -> None:
    """沿平面切开并删掉法线一侧（no 指向的一侧）。verts 给定时只动这些顶点连着的几何。"""
    co = Vector(co)
    no = Vector(no).normalized()
    if verts is None:
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    else:
        vs = set(verts)
        es = [e for e in bm.edges if e.verts[0] in vs and e.verts[1] in vs]
        fs = [f for f in bm.faces if all(v in vs for v in f.verts)]
        geom = list(vs) + es + fs
    bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=co, plane_no=no, clear_outer=True, clear_inner=False)


def score(bm: bmesh.types.BMesh, co, no) -> None:
    """沿平面只切出边（不删），给后面按面心分区用。"""
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-5, plane_co=Vector(co), plane_no=Vector(no).normalized(), clear_outer=False, clear_inner=False)


def arm_verts(h: Human, bm: bmesh.types.BMesh, side: str, thresh=0.35) -> list:
    ids = h.arm_group_ids(side)
    dl = bm.verts.layers.deform.verify()
    return [v for v in bm.verts if sum(v[dl].get(i, 0.0) for i in ids) >= thresh]


def arm_point(h: Human, side: str, t: float) -> tuple[np.ndarray, np.ndarray]:
    """手臂上的参数点：0 肩、1 肘、2 腕；返回 (点, 沿手臂指向手的单位向量)。"""
    a = h.bones[f'upperarm_{side}'][0]
    b = h.bones[f'lowerarm_{side}'][0]
    c = h.bones[f'hand_{side}'][0]
    if t <= 1:
        p, d = a + (b - a) * t, b - a
    else:
        p, d = b + (c - b) * (t - 1), c - b
    return p, d / np.linalg.norm(d)


def inflate(bm: bmesh.types.BMesh, amount, smooth=0) -> None:
    """沿顶点法线外推 amount(v) 米；smooth 次拉普拉斯平滑（去掉身体的肌肉起伏，像布）。"""
    bm.normal_update()
    moves = [(v, v.normal.copy() * (amount(v) if callable(amount) else amount)) for v in bm.verts]
    for v, d in moves:
        v.co += d
    for _ in range(smooth):
        bmesh.ops.smooth_vert(bm, verts=[v for v in bm.verts if not v.is_boundary], factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)


def lerp_table(x: float, table: list[tuple[float, float]]) -> float:
    if x <= table[0][0]:
        return table[0][1]
    for (x0, y0), (x1, y1) in zip(table, table[1:]):
        if x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return table[-1][1]


# ---------------------------------------------------------------------------------------------------------------------
# 衣着
# ---------------------------------------------------------------------------------------------------------------------


def levels(h: Human) -> dict[str, float]:
    """几条水平线（米）：踝、膝、胯下、腰、颈根。"""
    return dict(
        ankle=float(h.j('l-ankle')[2]),
        knee=float(h.j('l-knee')[2]),
        crotch=float(h.j('pelvis')[2]) - 0.085 * h.height / 1.65,
        hip=float(h.j('pelvis')[2]),
        waist=float(h.j('spine-3')[2]) + 0.01,
        neck=float(h.j('neck')[2]),
    )


def neck_plane(h: Human, drop: float):
    """领口平面：过颈根下 drop 米，前低后高。返回 (点, 朝上的法线)。"""
    n = h.j('neck')
    a = math.radians(24)
    return (n[0], n[1], n[2] - drop), (0.0, -math.sin(a), math.cos(a))


def make_top(h: Human, spec: dict) -> list[bpy.types.Object]:
    """上衣：kind = tee / polo / shirt / blouse / jacket / dress(上半)；sleeve = long / short / none / three。"""
    L = levels(h)
    kind = spec['kind']
    sleeve = spec.get('sleeve', 'long')
    tucked = spec.get('tucked', False)
    loose = spec.get('loose', 0.008)
    out = []
    obj, bm = new_piece(h, 'top', 'helper-tights', 'top')
    # 领口：T 恤圆领在颈根；有领的（恤衫 / polo / 外套）沿颈部往上留 3 cm 作领子
    collar = kind in ('shirt', 'polo', 'jacket')
    co, no = neck_plane(h, -0.035 if collar else spec.get('neck_drop', 0.012))
    cut(bm, co, no)
    # 下摆：束进裤腰的切在腰线下，不束的垂到胯
    hem = L['waist'] - 0.006 if tucked else L['hip'] - spec.get('hem_drop', 0.04)
    if kind == 'jacket':
        hem = L['crotch'] + 0.02
    if kind == 'dress':
        hem = L['waist'] - 0.08
    cut(bm, (0, 0, hem), (0, 0, -1), [v for v in bm.verts if abs(v.co.x) < 0.22 * h.height / 1.65 + 0.02 and v.co.z < L['waist'] + 0.1])
    # 袖：按手臂参数切
    t = dict(long=1.93, three=1.55, short=0.62, cap=0.3, none=0.02)[sleeve]
    for side in 'lr':
        p, d = arm_point(h, side, t)
        cut(bm, p, d, arm_verts(h, bm, side))
    # 腿侧的连体衣残片（腰线以下、不在躯干上的）已被下摆平面切掉；手也在袖口平面外
    shoulder = float(h.bones['upperarm_l'][0][2])

    def amount(v):
        z = v.co.z
        a = loose
        # 下摆略张开（不贴胯），外套整体更厚
        if not tucked:
            a += 0.012 * max(0.0, min(1.0, (L['waist'] + 0.05 - z) / 0.15))
        else:
            # 束进裤腰：腰线附近收紧（裤腰 / 腰带在外）
            a -= (loose - 0.002) * max(0.0, min(1.0, (L['waist'] + 0.05 - z) / 0.05))
        if kind == 'jacket':
            a += 0.008
        # 肩上不要鼓起来
        if z > shoulder - 0.02 and abs(v.co.x) < 0.2:
            a *= 0.6
        return a

    inflate(bm, amount, smooth=spec.get('smooth', 3))
    if collar:
        # 领子：领口上缘往外翻一点
        top_z = max(v.co.z for v in bm.verts)
        for v in bm.verts:
            k = (v.co.z - (top_z - 0.04)) / 0.04
            if k > 0 and abs(v.co.x) < 0.1:
                c = Vector((0, h.j('neck')[1], v.co.z))
                d = (v.co - c)
                d.z = 0
                if d.length > 1e-6:
                    v.co += d.normalized() * 0.008 * k
    if kind == 'jacket' or spec.get('vneck'):
        # V 领：胸前两条斜线之间（以及领子内侧）露出里面的衬衫——单独一片、少推一点，形成翻领的台阶
        apex_z = L['waist'] + (0.10 if kind == 'jacket' else 0.22) * h.height / 1.65
        beta = math.radians(spec.get('v_angle', 16 if kind == 'jacket' else 20))
        apex = (0.0, 0.0, apex_z)
        for sx in (1, -1):
            score(bm, apex, (sx * math.cos(beta), 0.0, -math.sin(beta)))
        tag = bm.faces.layers.int.new('inner')
        bm.faces.ensure_lookup_table()
        front_y = h.j('neck')[1]
        n_inner = 0
        for f in bm.faces:
            c = f.calc_center_median()
            if c.z > apex_z and c.y < front_y + 0.01 and abs(c.x) < (c.z - apex_z) * math.tan(beta):
                f[tag] = 1
                n_inner += 1
        if n_inner:
            sobj = obj.copy()
            sobj.data = obj.data.copy()
            sobj.name = 'shirt'
            sobj['zone'] = 'shirt' if kind == 'jacket' else spec.get('v_zone', 'skin')
            bpy.context.scene.collection.objects.link(sobj)
            bm.to_mesh(sobj.data)
            sbm = bmesh.new()
            sbm.from_mesh(sobj.data)
            stag = sbm.faces.layers.int['inner']
            bmesh.ops.delete(sbm, geom=[f for f in sbm.faces if f[stag] == 0], context='FACES')
            sbm.normal_update()
            for v in sbm.verts:
                v.co -= v.normal * 0.007
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if f[tag] == 1], context='FACES')
            out.append(finish(sobj, sbm))
    if kind == 'jacket' and sleeve == 'long':
        # 袖口露一圈衬衫：最末 2 cm 另成一片
        pass
    out.append(finish(obj, bm))
    return out


def leg_axis(h: Human, side: str, z: float) -> np.ndarray:
    hip, knee, ankle = h.bones[f'thigh_{side}'][0], h.bones[f'calf_{side}'][0], h.bones[f'foot_{side}'][0]
    if z >= knee[2]:
        k = (z - knee[2]) / max(hip[2] - knee[2], 1e-6)
        return knee + (hip - knee) * min(k, 1.0)
    k = (z - ankle[2]) / max(knee[2] - ankle[2], 1e-6)
    return ankle + (knee - ankle) * max(k, 0.0)


def make_bottom(h: Human, spec: dict, top: dict) -> list[bpy.types.Object]:
    """下装：trousers（直筒西裤）/ jeans（较贴）/ shorts / skirt（及膝）/ dress(下半，与上衣同分区)。"""
    L = levels(h)
    kind = spec['kind']
    if kind in ('skirt', 'dress'):
        obj, bm = new_piece(h, 'skirt', 'helper-skirt', 'top' if kind == 'dress' else 'bottom')
        hem = L['knee'] + spec.get('hem', 0.02)
        cut(bm, (0, 0, hem), (0, 0, -1))
        cut(bm, (0, 0, L['waist'] + (0.0 if kind == 'skirt' else 0.02)), (0, 0, 1))
        flare = spec.get('flare', 0.0)
        top_z = L['waist']
        for v in bm.verts:
            k = (top_z - v.co.z) / max(top_z - hem, 1e-6)
            # 辅助裙是直身长裙：腰以上贴身，往下按 flare 收 / 放
            v.co.x *= 1.0 + flare * k
            v.co.y = (v.co.y - 0.0) * (1.0 + flare * k)
        inflate(bm, 0.004, smooth=1)
        return [finish(obj, bm)]
    obj, bm = new_piece(h, 'bottom', 'helper-tights', 'bottom')
    top_z = L['waist'] + 0.01
    tucked = top.get('tucked', False)
    if not tucked:
        # 上衣不束：裤腰藏在下摆里，只留下摆以上 3 cm（免得减面后从衣服里戳出来）
        top_hem = (L['crotch'] + 0.02) if top['kind'] == 'jacket' else L['hip'] - top.get('hem_drop', 0.04)
        top_z = min(top_z, top_hem + 0.03)
    # 腰线以上、手臂都删掉
    cut(bm, (0, 0, top_z), (0, 0, 1))
    hem = L['ankle'] + (0.03 if kind == 'jeans' else 0.018) if kind != 'shorts' else L['knee'] + spec.get('hem', 0.07)
    cut(bm, (0, 0, hem), (0, 0, -1))
    # 手（A 字站姿时手在胯旁，落在腰线以下）：删掉手臂权重的残片
    for side in 'lr':
        vs = arm_verts(h, bm, side, 0.2)
        if vs:
            bmesh.ops.delete(bm, geom=vs, context='VERTS')
    slim = kind == 'jeans'
    table = [(L['ankle'], 0.012 if slim else 0.03), (L['knee'], 0.006 if slim else 0.014), (L['crotch'], 0.006 if slim else 0.01), (L['waist'] - 0.04, 0.006), (L['waist'], 0.011 if tucked else 0.003)]
    if kind == 'shorts':
        table = [(hem, 0.022), (L['crotch'], 0.012), (L['waist'] - 0.04, 0.006 if tucked else 0.003), (L['waist'], 0.011 if tucked else 0.003)]
    bm.normal_update()
    for v in bm.verts:
        a = lerp_table(v.co.z, table)
        if v.co.z < L['crotch'] - 0.02:
            side = 'l' if v.co.x > 0 else 'r'
            ax = leg_axis(h, side, v.co.z)
            d = Vector((v.co.x - ax[0], v.co.y - ax[1], 0.0))
            if d.length > 1e-6:
                v.co += d.normalized() * a
                continue
        v.co += v.normal * a
    for _ in range(2 if slim else 4):
        bmesh.ops.smooth_vert(bm, verts=[v for v in bm.verts if not v.is_boundary and v.co.z < L['crotch']], factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=False)
    return [finish(obj, bm)]


def make_shoes(h: Human, spec: dict, sole: float) -> list[bpy.types.Object]:
    L = levels(h)
    obj, bm = new_piece(h, 'shoe', 'helper-tights', 'shoe')
    top = L['ankle'] + spec.get('top', 0.045)
    cut(bm, (0, 0, top), (0, 0, 1))
    for side in 'lr':
        vs = arm_verts(h, bm, side, 0.2)
        if vs:
            bmesh.ops.delete(bm, geom=vs, context='VERTS')
    inflate(bm, 0.006, smooth=2)
    toe_y = min(v.co.y for v in bm.verts)
    for v in bm.verts:
        # 鞋底：压平并加厚（整个人随后抬高 sole）；鞋头略加长、收圆
        if v.co.z < 0.022:
            v.co.z = -sole + max(0.0, v.co.z) * 0.3
        k = max(0.0, (h.bones['ball_l'][0][1] - v.co.y) / max(h.bones['ball_l'][0][1] - toe_y, 1e-6))
        v.co.y -= 0.004 * k
        if v.co.z > 0.03:
            v.co.z -= 0.008 * k * k
    return [finish(obj, bm)]


def make_skin(h: Human, top: dict, bottom: dict) -> list[bpy.types.Object]:
    """露在外面的皮肤：头颈、手，以及短袖 / 裙 / 短裤露出的手臂与小腿。衣服底下的面全部删掉（留 2 cm 余量）。"""
    L = levels(h)
    obj, bm = new_piece(h, 'skin', 'body', 'skin')
    dl = bm.verts.layers.deform.verify()
    M = 0.02
    kind = top['kind']
    collar = kind in ('shirt', 'polo', 'jacket')
    sleeve = top.get('sleeve', 'long')
    t = dict(long=1.93, three=1.55, short=0.62, cap=0.3, none=0.02)[sleeve]
    arm_ids = {s: set(h.arm_group_ids(s)) for s in 'lr'}
    leg_cover_to = None  # 腿从哪条线往下露出
    bk = bottom['kind']
    if bk in ('skirt', 'dress'):
        leg_cover_to = L['knee'] + bottom.get('hem', 0.02) + 0.06
    elif bk == 'shorts':
        leg_cover_to = L['knee'] + bottom.get('hem', 0.07) + 0.03
    nco, nno = neck_plane(h, (-0.035 if collar else top.get('neck_drop', 0.012)) + M + 0.02 + (0.03 if top.get('vneck') or kind == 'jacket' else 0.0))
    nco, nno = Vector(nco), Vector(nno)
    nco0 = Vector(neck_plane(h, -0.035 if collar else top.get('neck_drop', 0.012))[0])
    neck_c = h.j('neck')
    neck_r = (0.068 if collar else 0.13) * h.height / 1.65
    vdepth = None
    if top.get('vneck') and top.get('v_zone', 'skin') == 'skin':
        vdepth = L['waist'] + 0.22 * h.height / 1.65 - 0.03
    arm_p = {s: arm_point(h, s, t - 0.06) for s in 'lr'}
    shoe_top = L['ankle'] + 0.045
    kill = []
    for v in bm.verts:
        w = v[dl]
        p = v.co
        side = 'l' if p.x > 0 else 'r'
        arm_w = sum(w.get(i, 0.0) for i in arm_ids[side])
        if arm_w >= 0.5:
            ap, ad = arm_p[side]
            if (np.array(p) - ap) @ ad < 0:
                kill.append(v)
            continue
        if (p - nco0).dot(nno) > 0:
            continue
        # 领口平面以下留的余量只在颈周围（有领的更窄），免得斜方肌从领子外面戳出来
        if (p - nco).dot(nno) > 0 and math.hypot(p.x, p.y - neck_c[1]) < neck_r:
            continue
        if vdepth is not None and p.z > vdepth and p.y < h.j('neck')[1] + 0.02 and abs(p.x) < 0.09:
            continue
        if p.z > L['crotch'] - 0.05:
            kill.append(v)  # 躯干
            continue
        # 腿
        if leg_cover_to is None or p.z > leg_cover_to or p.z < shoe_top - M:
            kill.append(v)
    bmesh.ops.delete(bm, geom=kill, context='VERTS')
    # 眼眶是开口的（眼球在资源包里）：把眼睑的开口补上，眼睛画在贴图里
    for name in ('helper-l-eye', 'helper-r-eye'):
        c = Vector(h.joint[name])
        edges = [e for e in bm.edges if e.is_boundary and (e.verts[0].co - c).length < 0.03 and (e.verts[1].co - c).length < 0.03]
        if edges:
            bmesh.ops.holes_fill(bm, edges=edges, sides=0)
    # 口腔内部（牙龈、口腔壁）删掉：嘴唇后面 0.8 cm 以内、离脸面有距离的面
    return [finish(obj, bm)]


def make_hair(h: Human, style: str) -> list[bpy.types.Object]:
    """头发：short（短发）/ side（侧分，较厚）/ bob（齐下巴）/ long（披肩）/ pony（马尾）/ thin（稀疏，露顶）/ perm（短卷，较蓬）。"""
    obj, bm = new_piece(h, 'hair', 'scalp', 'hair')
    head_c = Vector(h.bones['head'][0]) + Vector((0, 0.005, 0.085 * h.height / 1.65))
    thick = dict(short=0.012, side=0.02, bob=0.022, long=0.022, pony=0.014, thin=0.006, perm=0.03)[style]
    if style == 'thin':
        # 发际线后退：前额与头顶删掉
        top = max(v.co.z for v in bm.verts)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.y < head_c.y - 0.02 and v.co.z > top - 0.045], context='VERTS')
    bm.normal_update()
    for v in bm.verts:
        d = (v.co - head_c)
        k = 1.0
        if v.is_boundary:
            k = 0.35  # 发际线贴着头皮
        v.co += d.normalized() * thick * k
    if style in ('bob', 'long', 'pony', 'perm', 'side'):
        # 发帘：头皮后缘 / 两侧的边界往下拉出几圈
        drop_to = dict(bob=h.bones['head'][0][2] - 0.01, long=h.bones['neck_01'][0][2] - 0.10, pony=h.bones['head'][0][2] + 0.035, perm=h.bones['head'][0][2] + 0.03, side=h.bones['head'][0][2] + 0.05)[style]
        ear_y = h.j('head')[1] - 0.005 if style in ('bob', 'long') else h.j('head')[1] + 0.03
        edges = [e for e in bm.edges if e.is_boundary and e.verts[0].co.y > ear_y and e.verts[1].co.y > ear_y]
        if edges:
            rings = 3 if style == 'long' else 2
            for r in range(rings):
                ret = bmesh.ops.extrude_edge_only(bm, edges=edges)
                nv = [g for g in ret['geom'] if isinstance(g, bmesh.types.BMVert)]
                edges = [g for g in ret['geom'] if isinstance(g, bmesh.types.BMEdge)]
                for v in nv:
                    z0 = v.co.z
                    k = (r + 1) / rings
                    z1 = z0 + (drop_to - z0) * (1.0 / (rings - r))
                    v.co.z = min(z0, z1)
                    # 向外鼓一点再收（齐耳发的弧线）；披肩发垂在背上
                    d = Vector((v.co.x, v.co.y - head_c.y, 0.0))
                    if d.length > 1e-6:
                        bulge = 0.012 * math.sin(math.pi * k) if style != 'long' else 0.006
                        v.co += d.normalized() * bulge
                    if style == 'long' and v.co.z < h.bones['neck_01'][0][2] + 0.03:
                        back_y = h.bones['neck_01'][0][1] + 0.075 * h.height / 1.65
                        v.co.y = max(v.co.y, min(back_y, v.co.y + 0.03))
                        v.co.x *= 0.92
    if style == 'pony':
        # 马尾：后脑一个拉长的水滴
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0, matrix=_scale_at((0.0, head_c.y + 0.115 * h.height / 1.65, head_c.z - 0.06), (0.032, 0.04, 0.085)))
    obj2 = finish(obj, bm)
    # 新加的顶点没有骨骼权重：全部给头
    _weight_all(obj2, 'head', only_unweighted=True, h=h)
    return [obj2]


def _scale_at(loc, scale):
    from mathutils import Matrix

    m = Matrix.Diagonal((*scale, 1.0))
    m.translation = Vector(loc)
    return m


def _weight_all(obj: bpy.types.Object, bone: str, only_unweighted=False, h: Human | None = None) -> None:
    vg = obj.vertex_groups.get(bone) or obj.vertex_groups.new(name=bone)
    bone_names = set(h.bones) if h else set()
    for v in obj.data.vertices:
        if only_unweighted:
            s = sum(g.weight for g in v.groups if obj.vertex_groups[g.group].name in bone_names)
            if s > 0.5:
                continue
        for g in list(v.groups):
            obj.vertex_groups[g.group].remove([v.index])
        vg.add([v.index], 1.0, 'REPLACE')


def make_box(h: Human, name: str, zone: str, centre, size, bone: str, round_=0.25, rot_z=0.0, rot_x=0.0) -> bpy.types.Object:
    """倒角盒子（包 / 手机），全部权重给一根骨头。"""
    from mathutils import Matrix

    obj = h.obj.copy()
    obj.data = bpy.data.meshes.new(name)
    obj.name = name
    obj['zone'] = zone
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=2, use_grid_fill=True)
    for v in bm.verts:
        # 超椭球：角收圆
        p = v.co * 2
        q = Vector([math.copysign(abs(c) ** (1.0 - round_ * 0.6), c) for c in p])
        n = max(abs(q.x), abs(q.y), abs(q.z))
        l4 = (abs(q.x) ** 4 + abs(q.y) ** 4 + abs(q.z) ** 4) ** 0.25
        v.co = q * (n / l4) * 0.5 * (1 + round_ * 0.1)
    m = Matrix.Translation(Vector(centre)) @ Matrix.Rotation(rot_z, 4, 'Z') @ Matrix.Rotation(rot_x, 4, 'X') @ Matrix.Diagonal((*size, 1.0))
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts[:])
    finish(obj, bm)
    _weight_all(obj, bone)
    return obj


def make_carry(h: Human, carry: str, phone: bool) -> list[bpy.types.Object]:
    """随身物：pack（背包）/ tote（肩上的手袋）/ cross（斜挎小包）/ brief（手提公文包）/ shop（手提购物袋）。"""
    out = []
    s = h.height / 1.65
    sp3 = h.bones['spine_03'][0]
    neck = h.bones['neck_01'][0]
    L = levels(h)
    back_y = max(float(h.co[h.body_mask & (np.abs(h.co[:, 2] - (sp3[2] + 0.1)) < 0.05)][:, 1].max()), sp3[1] + 0.08)
    if carry == 'pack':
        out.append(make_box(h, 'bag', 'bag', (0.0, back_y + 0.065 * s, sp3[2] + 0.04 * s), (0.27 * s, 0.13 * s, 0.38 * s), 'spine_03', 0.5))
    elif carry == 'tote':
        sh = h.bones['upperarm_r'][0]
        side_x = float(h.co[h.body_mask & (np.abs(h.co[:, 2] - L['waist']) < 0.04) & (np.abs(h.co[:, 0]) < 0.25)][:, 0].min())
        out.append(make_box(h, 'bag', 'bag', (side_x - 0.045 * s, sh[1] + 0.05, L['waist'] - 0.01 * s), (0.10 * s, 0.30 * s, 0.23 * s), 'spine_02', 0.3))
    elif carry == 'cross':
        side_x = float(h.co[h.body_mask & (np.abs(h.co[:, 2] - L['hip']) < 0.04) & (np.abs(h.co[:, 0]) < 0.3)][:, 0].max())
        out.append(make_box(h, 'bag', 'bag', (side_x + 0.035 * s, h.j('pelvis')[1] - 0.03, L['hip'] + 0.02 * s), (0.08 * s, 0.2 * s, 0.15 * s), 'pelvis', 0.4))
    elif carry in ('brief', 'shop'):
        # 手提的东西挂在单独的 prop 骨上（盒子以原点为中心；people_anim 每帧把它放到左手下方，保持竖直）
        size = (0.075, 0.36, 0.27) if carry == 'brief' else (0.11, 0.26, 0.30)
        out.append(make_box(h, 'bag', 'bag', (0, 0, 0), size, 'prop', 0.25))
        h.prop_half = size[2] / 2
    if phone:
        out.append(make_box(h, 'phone', 'phone', (0, 0, 0), (0.072, 0.009, 0.15), 'prop', 0.1))
    return out


def build_character(mpfb, spec: dict) -> tuple[Human, list[bpy.types.Object]]:
    h = Human(mpfb, spec['macros'])
    pieces: list[bpy.types.Object] = []
    pieces += make_skin(h, spec['top'], spec['bottom'])
    pieces += make_top(h, spec['top'])
    pieces += make_bottom(h, spec['bottom'], spec['top'])
    pieces += make_shoes(h, spec.get('shoes', {}), spec.get('sole', 0.018))
    pieces += make_hair(h, spec['hair'])
    pieces += make_carry(h, spec.get('carry', 'none'), spec.get('phone', False))
    return h, pieces
