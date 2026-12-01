"""
行人模型（models 轮）· 明暗贴图：按三维位置在低模的 UV 上画细节（五官、发丝、领子、门襟与纽扣、领带、翻领、腰带、裤线、
口袋、鞋底、包的拉链与背带），再乘 Cycles 烘的 AO。只有一个通道：128 = 分区的原色，更暗 / 更亮是相对明暗
（着色器里 颜色 = 每人的分区颜色 × 贴图 × 2），所以同一个模型换任何配色都成立。

坐标：MakeHuman 约定（+Z 上，人面向 −Y，左手 +X），已抬高鞋底。只被 people_bake.py 导入。
"""
from __future__ import annotations

import math

import numpy as np


def landmarks(h, sole: float) -> dict:
    lift = np.array([0.0, 0.0, sole])
    co = h.co + lift
    lips = h.mask('lips')
    body = h.body_mask
    eye_l = h.joint['helper-l-eye'] + lift
    eye_r = h.joint['helper-r-eye'] + lift
    mouth = co[lips].mean(0)
    mouth[1] = co[lips][:, 1].min()
    face = body & (np.abs(co[:, 0]) < 0.012) & (co[:, 2] > mouth[2]) & (co[:, 2] < eye_l[2])
    nose = co[face][np.argmin(co[face][:, 1])]
    import people_build as pb

    L = {k: v + sole for k, v in pb.levels(h).items()}
    arms = {s: tuple(h.bones[f'{b}_{s}'][0] + lift for b in ('upperarm', 'lowerarm', 'hand')) for s in 'lr'}
    return dict(
        eye_l=eye_l, eye_r=eye_r, mouth=mouth, mouth_w=float(np.ptp(co[lips][:, 0])) / 2, nose=nose,
        unit=float(abs(eye_l[0] - eye_r[0])) / 0.062, L=L, arms=arms, height=h.height + sole,
        neck=h.j('neck') + lift, shoulder_x=float(abs(h.bones['upperarm_l'][0][0])), sole=sole,
        ball_y=float(h.bones['ball_l'][0][1]), front_y=float(co[body & (np.abs(co[:, 2] - L['waist']) < 0.03)][:, 1].min()),
        back_y=float(co[body & (np.abs(co[:, 2] - L['waist'] - 0.2) < 0.03) & (np.abs(co[:, 0]) < 0.15)][:, 1].max()),
        hip_x=float(h.bones['thigh_l'][0][0]), ankle_x=float(h.bones['foot_l'][0][0]),
        hip_half=float(np.abs(co[body & (np.abs(co[:, 2] - L['hip']) < 0.03) & (np.abs(co[:, 0]) < 0.3)][:, 0]).max()),
    )


def _mix(lum, target, m):
    return lum * (1 - m) + target * m


#: 线条的最小半宽（米）：衣服上一个纹素约 5 mm，细于它的线会断；脸上的岛放大过，可以更细
_MINW = [0.0034]


def _band(d, w, soft=0.35):
    """|d| < w 的带（边缘按 soft·w 过渡）。"""
    w = np.maximum(w, _MINW[0])
    return np.clip((w - np.abs(d)) / (w * soft + 1e-9), 0.0, 1.0)


def _noise(a, b, seed=0.0):
    """双线性的值噪声，0–1。"""
    ia, ib = np.floor(a), np.floor(b)
    fa, fb = a - ia, b - ib

    def hsh(x, y):
        return np.modf(np.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453)[0] % 1.0

    fa = fa * fa * (3 - 2 * fa)
    fb = fb * fb * (3 - 2 * fb)
    return (hsh(ia, ib) * (1 - fa) + hsh(ia + 1, ib) * fa) * (1 - fb) + (hsh(ia, ib + 1) * (1 - fa) + hsh(ia + 1, ib + 1) * fa) * fb


def arm_param(P, land):
    """手臂参数（0 肩、1 肘、2 腕）与离手臂轴线的距离；按 x 的正负分左右。"""
    t = np.zeros(len(P))
    dist = np.full(len(P), 9.0)
    for s, sgn in (('l', 1), ('r', -1)):
        a, b, c = land['arms'][s]
        sel = (P[:, 0] * sgn) > 0
        for k, (p0, p1) in enumerate(((a, b), (b, c))):
            d = p1 - p0
            u = np.clip(((P - p0) @ d) / (d @ d), -0.3 if k == 0 else 0.0, 1.0 if k == 0 else 1.2)
            q = p0 + u[:, None] * d
            dd = np.linalg.norm(P - q, axis=1)
            better = sel & (dd < dist)
            t = np.where(better, k + u, t)
            dist = np.where(better, dd, dist)
    return t, dist


def paint_skin(P, N, spec, land):
    lum = np.ones(len(P))
    u = land['unit']
    front = (N[:, 1] < 0.25)
    # 眼：眼白、虹膜、上睫毛线、眉
    for e in (land['eye_l'], land['eye_r']):
        dx = (P[:, 0] - e[0]) / u
        dz = (P[:, 2] - e[2]) / u
        near = front & (P[:, 1] < e[1] + 0.03)
        ell = np.clip(1.0 - (dx / 0.0155) ** 2 - (dz / 0.0062) ** 2, 0, 1)
        white = np.clip(ell * 6, 0, 1) * near
        lum = _mix(lum, 1.22, white * 0.8)
        iris = np.clip(1.0 - (dx / 0.0075) ** 2 - ((dz - 0.0005) / 0.0075) ** 2, 0, 1)
        lum = _mix(lum, 0.1, np.clip(iris * 5, 0, 1) * white)
        lash = _band(dz - 0.0068 + 0.0026 * (dx / 0.0155) ** 2, 0.0032) * (np.abs(dx) < 0.019) * near
        lum = _mix(lum, 0.22, lash * 0.95)
        low = _band(dz + 0.0062 - 0.002 * (dx / 0.0155) ** 2, 0.0012) * (np.abs(dx) < 0.014) * near
        lum = _mix(lum, 0.7, low * 0.5)
        sx = 1.0 if e[0] > 0 else -1.0
        bx = dx * sx
        brow = _band(dz - 0.0185 - 0.003 * np.cos(np.clip(bx / 0.02, -1.2, 1.2) * 1.3) + 0.002, 0.0048 - 0.0014 * np.clip(bx / 0.02, 0, 1)) * (bx > -0.016) * (bx < 0.024) * near
        lum = _mix(lum, 0.34 if not spec.get('grey') else 0.6, brow * 0.85)
        # 眼窝的暗
        sock = np.clip(1.0 - (dx / 0.026) ** 2 - ((dz - 0.004) / 0.016) ** 2, 0, 1) * near
        lum *= 1.0 - 0.1 * sock
    # 嘴：唇色略深，唇缝一条暗线
    m = land['mouth']
    dx = P[:, 0] - m[0]
    dz = P[:, 2] - m[2]
    near = front & (P[:, 1] < m[1] + 0.03)
    w = land['mouth_w'] * 0.92
    lips = np.clip(1.0 - (dx / w) ** 2 - (dz / (0.0085 * u)) ** 2, 0, 1)
    lum = _mix(lum, 0.74 if spec['female'] else 0.84, np.clip(lips * 4, 0, 1) * near * 0.8)
    line = _band(dz - 0.0008 + 0.0012 * (dx / w) ** 2, 0.0013 * u) * (np.abs(dx) < w * 0.95) * near
    lum = _mix(lum, 0.45, line * 0.8)
    # 鼻底、鼻翼两点
    n = land['nose']
    for sx in (-1, 1):
        d = np.hypot(P[:, 0] - sx * 0.0085 * u, (P[:, 2] - (n[2] - 0.011 * u)) * 1.6)
        lum = _mix(lum, 0.55, np.clip(1 - d / (0.0045 * u), 0, 1) * near * 0.7)
    # 长者：法令纹、额纹
    if spec.get('grey'):
        for sx in (-1, 1):
            d = (P[:, 0] * sx - (0.017 * u + (n[2] - P[:, 2]) * 0.38))
            fold = _band(d, 0.0016 * u) * (P[:, 2] < n[2] - 0.004) * (P[:, 2] > m[2] - 0.008) * near
            lum = _mix(lum, 0.72, fold * 0.6)
        lum *= 1.0 - 0.06 * _band(np.sin((P[:, 2] - land['eye_l'][2]) * 420), 0.4) * (P[:, 2] > land['eye_l'][2] + 0.028 * u) * (np.abs(P[:, 0]) < 0.045) * near
    return lum


def paint_hair(P, N, spec, land):
    az = np.arctan2(P[:, 0], P[:, 1] - land['neck'][1] + 0.03)
    # 发丝：沿竖向拉长的噪声
    n = _noise(az * 26.0, P[:, 2] * 22.0, 3.0) * 0.6 + _noise(az * 61.0, P[:, 2] * 9.0, 5.0) * 0.4
    lum = 0.78 + 0.5 * n
    # 头顶的高光带
    top = land['eye_l'][2] + 0.085 * land['unit']
    lum *= 1.0 + 0.22 * np.exp(-((P[:, 2] - top) / 0.025) ** 2)
    if spec.get('grey'):
        lum = 1.0 + 0.5 * (n - 0.5)
    return lum


def paint_top(P, N, spec, land, piece):
    top = spec['top']
    kind = top['kind']
    L = land['L']
    s = land['height'] / 1.65
    lum = np.ones(len(P))
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    front = N[:, 1] < 0.1
    t, adist = arm_param(P, land)
    on_arm = (np.abs(x) > land['shoulder_x'] - 0.01) & (adist < 0.085)
    torso = ~on_arm
    neck_z = land['neck'][2]
    # 布料的细微明暗
    lum *= 0.94 + 0.12 * _noise(x * 55, z * 40 + y * 30, 1.0)
    if piece == 'shirt':
        # 外套里的衬衫：门襟、纽扣；男士打领带
        lum = _mix(lum, 0.78, _band(np.abs(x) - 0.011, 0.0018) * front)
        if not spec['female']:
            w = 0.017 * s + np.clip(neck_z - 0.05 - z, 0, 1) * 0.035
            tie = (np.abs(x) < w) & front & (z < neck_z - 0.012)
            lum = np.where(tie, 0.2 + 0.08 * _noise((x + z) * 300, (x - z) * 300, 2.0), lum)
            knot = (np.abs(x) < 0.02 * s) & front & (z > neck_z - 0.05) & (z < neck_z - 0.012)
            lum = np.where(knot, 0.17, lum)
        # 领子的阴影
        lum *= 1.0 - 0.25 * np.clip((z - (neck_z - 0.03)) / 0.03, 0, 1) * (np.abs(x) > 0.02)
        return lum
    if kind in ('shirt', 'polo', 'jacket'):
        # 领子：领座以上略亮，领边一条暗线
        cz = neck_z - 0.0
        collar = np.clip((z - cz) / 0.008, 0, 1) * torso
        lum = _mix(lum, 1.1, collar * 0.6)
        lum = _mix(lum, 0.62, _band(z - cz, 0.0035) * torso * (np.abs(x) < 0.11))
    if kind == 'shirt':
        lum = _mix(lum, 0.72, _band(np.abs(x) - 0.012, 0.0016) * front * torso * (z < neck_z))
        for i in range(7):
            bz = neck_z - 0.045 - i * 0.085 * s
            d = np.hypot(x, z - bz)
            lum = _mix(lum, 0.5, np.clip(1 - d / 0.0058, 0, 1) * front * torso)
        # 胸袋
        px, pz = 0.085 * s, neck_z - 0.2 * s
        box = np.maximum(np.abs(x - px) - 0.045 * s, np.abs(z - pz) - 0.05 * s)
        lum = _mix(lum, 0.78, _band(box, 0.0022) * front * torso)
        # 袖口
        if top.get('sleeve', 'long') == 'long':
            lum = _mix(lum, 0.7, _band(t - 1.83, 0.012) * on_arm)
    if kind == 'polo':
        lum = _mix(lum, 0.72, _band(np.abs(x) - 0.011, 0.0018) * front * torso * (z > neck_z - 0.13) * (z < neck_z))
        for i in range(2):
            d = np.hypot(x, z - (neck_z - 0.04 - i * 0.055))
            lum = _mix(lum, 0.5, np.clip(1 - d / 0.0055, 0, 1) * front * torso)
    if kind in ('tee', 'dress', 'blouse') and not top.get('vneck'):
        # 圆领的包边
        co_z = neck_z - top.get('neck_drop', 0.012)
        d = (z - co_z) + (y - land['neck'][1]) * math.tan(math.radians(24))
        lum = _mix(lum, 0.78, _band(d + 0.012, 0.004) * torso * (np.abs(x) < 0.12))
    if top.get('sleeve') in ('short', 'cap', 'three'):
        t_end = dict(three=1.55, short=0.62, cap=0.3)[top['sleeve']]
        lum = _mix(lum, 0.76, _band(t - (t_end - 0.06), 0.012) * on_arm)
    if kind == 'jacket':
        apex_z = L['waist'] + 0.10 * s
        beta = math.radians(top.get('v_angle', 16))
        dv = (np.abs(x) - (z - apex_z) * math.tan(beta)) * math.cos(beta)
        lap = front & torso & (z > apex_z) & (z < neck_z + 0.01)
        # 翻领：V 线外 3.5 cm 一条略亮的面，外缘一条暗线；驳头缺口
        lum = _mix(lum, 1.12, np.clip(1 - dv / 0.04, 0, 1) * lap * (dv > 0) * 0.7)
        lum = _mix(lum, 0.6, _band(dv - 0.04, 0.0028) * lap)
        lum = _mix(lum, 0.55, _band(dv, 0.003) * lap)
        notch = _band(z - (neck_z - 0.085 * s) - (np.abs(x) - 0.06) * 0.6, 0.003) * lap * (dv > 0) * (dv < 0.04)
        lum = _mix(lum, 0.55, notch)
        # 门襟与两粒扣、袋盖、袖口
        lum = _mix(lum, 0.62, _band(x - 0.004, 0.0022) * front * torso * (z < apex_z))
        for i in range(2):
            d = np.hypot(x + 0.012, z - (apex_z - 0.03 - i * 0.085 * s))
            lum = _mix(lum, 0.45, np.clip(1 - d / 0.0075, 0, 1) * front * torso)
        for sx in (-1, 1):
            flap = _band(z - (L['waist'] - 0.035 * s), 0.0028) * (np.abs(x * sx - 0.115 * s) < 0.05 * s) * front * torso
            lum = _mix(lum, 0.62, flap)
        lum = _mix(lum, 0.66, _band(t - 1.86, 0.008) * on_arm)
        # 背缝
        lum = _mix(lum, 0.8, _band(x, 0.002) * (N[:, 1] > 0.5) * torso * (z < neck_z - 0.05))
    if top.get('vneck') and kind != 'jacket':
        apex_z = L['waist'] + 0.22 * s
        beta = math.radians(top.get('v_angle', 20))
        dv = (np.abs(x) - (z - apex_z) * math.tan(beta)) * math.cos(beta)
        lum = _mix(lum, 0.72, _band(dv - 0.006, 0.004) * front * torso * (z > apex_z - 0.01) * (dv > 0))
    if kind == 'dress':
        lum = _mix(lum, 0.78, _band(z - (L['waist'] + 0.005), 0.004) * torso)
    # 下摆
    if not top.get('tucked') and kind not in ('dress',):
        hem = (L['crotch'] + 0.02) if kind == 'jacket' else L['hip'] - top.get('hem_drop', 0.04)
        lum = _mix(lum, 0.8, _band(z - hem - 0.014, 0.0035) * torso)
    # 背带
    carry = spec.get('carry', 'none')
    if carry == 'pack':
        for sx in (-1, 1):
            strap = _band(x * sx - 0.1 * s + (neck_z - z) * 0.07, 0.016 * s) * torso * (z > L['waist'] + 0.1 * s) * (y < land['back_y'] - 0.03)
            lum = _mix(lum, 0.3, strap)
    if carry == 'tote':
        strap = _band(x + land['shoulder_x'] * 0.8, 0.014) * torso * (z > L['waist'] + 0.12 * s)
        lum = _mix(lum, 0.32, strap)
    if carry == 'cross':
        # 从右肩斜到左胯
        x0, z0 = -land['shoulder_x'] * 0.62, neck_z - 0.02
        x1, z1 = land['hip_half'], L['hip'] + 0.06
        nx, nz = (z1 - z0), -(x1 - x0)
        ln = math.hypot(nx, nz)
        d = ((x - x0) * nx + (z - z0) * nz) / ln
        lum = _mix(lum, 0.3, _band(d, 0.013) * torso)
    return lum


def paint_bottom(P, N, spec, land, piece):
    kind = spec['bottom']['kind']
    L = land['L']
    s = land['height'] / 1.65
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    front = N[:, 1] < 0.1
    back = N[:, 1] > 0.3
    lum = 0.95 + 0.1 * _noise(x * 60, z * 45 + y * 25, 4.0)
    if kind == 'dress':
        # 裙身的竖褶
        lum *= 0.93 + 0.14 * _noise(np.arctan2(x, y) * 9.0, z * 3.0, 6.0)
        lum = _mix(lum, 0.78, _band(z - (L['knee'] + spec['bottom'].get('hem', 0.02) + 0.012), 0.004))
        return lum
    waist = L['waist'] + 0.01
    if kind == 'skirt':
        lum = _mix(lum, 0.7, _band(z - (waist - 0.03), 0.003))
        lum = _mix(lum, 0.8, _band(z - (L['knee'] + spec['bottom'].get('hem', 0.02) + 0.014), 0.004))
        lum = _mix(lum, 0.6, _band(x, 0.0022) * back * (z < L['knee'] + 0.16))
        lum *= 0.95 + 0.1 * _noise(np.arctan2(x, y) * 7.0, z * 2.0, 6.0)
        return lum
    belt = kind in ('trousers', 'shorts') and spec['top'].get('tucked')
    if belt:
        band = (z > waist - 0.03)
        lum = np.where(band, 0.34, lum)
        buckle = band & front & (np.abs(x) < 0.02) & (z > waist - 0.024) & (z < waist + 0.004)
        lum = np.where(buckle, 1.75, lum)
        # 裤耳
        for bx in (0.07, 0.15):
            lum = np.where(band & (np.abs(np.abs(x) - bx * s) < 0.005), 0.8, lum)
    else:
        lum = _mix(lum, 0.72, _band(z - (waist - 0.035), 0.003))
    # 门襟
    lum = _mix(lum, 0.72, _band(x - 0.003, 0.002) * front * (z > L['crotch'] + 0.02) * (z < waist - 0.035))
    lum = _mix(lum, 0.8, _band(x - 0.022 * s, 0.0016) * front * (z > L['crotch'] + 0.05) * (z < waist - 0.035) * 0.7)
    # 斜插袋、后袋
    for sx in (-1, 1):
        d = (x * sx - 0.105 * s) - (waist - 0.035 - z) * 0.35
        lum = _mix(lum, 0.7, _band(d, 0.0022) * front * (z > waist - 0.19 * s) * (z < waist - 0.035))
        if kind == 'jeans':
            bx = np.maximum(np.abs(x * sx - 0.085 * s) - 0.05 * s, np.abs(z - (L['hip'] - 0.01)) - 0.055 * s)
            lum = _mix(lum, 0.72, _band(bx, 0.0025) * back)
        else:
            lum = _mix(lum, 0.72, _band(z - (L['hip'] + 0.045 * s), 0.0022) * (np.abs(x * sx - 0.085 * s) < 0.05 * s) * back)
    leg = z < L['crotch'] - 0.01
    if kind == 'trousers':
        # 裤中线（熨线）：腿前后中央一条略亮的线
        ax = land['leg_axis_x'](z)
        crease = _band(np.abs(x) - ax, 0.004) * leg * (np.abs(N[:, 1]) > 0.6)
        lum = _mix(lum, 1.16, crease * 0.6)
    if kind == 'jeans':
        ax = land['leg_axis_x'](z)
        # 大腿前面磨白、外侧缝线、裤脚
        fade = np.exp(-((np.abs(x) - ax) / 0.045) ** 2) * front * np.clip((z - L['knee'] + 0.05) / 0.2, 0, 1) * (z < L['crotch'] + 0.06)
        lum *= 1.0 + 0.3 * fade
        lum = _mix(lum, 0.74, _band(np.abs(N[:, 1]), 0.12) * (np.abs(x) > ax) * 0.8)
        lum = _mix(lum, 1.25, (z < L['ankle'] + 0.055) * 0.7)
    hem = L['ankle'] + 0.03 if kind != 'shorts' else L['knee'] + spec['bottom'].get('hem', 0.07) + 0.012
    lum = _mix(lum, 0.76, _band(z - hem, 0.0035) * leg)
    return lum


def paint_shoe(P, N, spec, land):
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    sneaker = 'casual' in spec.get('tags', [])
    lum = np.ones(len(P))
    sole = z < (0.024 if sneaker else 0.014)
    lum = np.where(sole, 1.35 if sneaker else 0.55, lum)
    top = (N[:, 2] > 0.45) & (y < land['ball_y'] + 0.075) & (y > land['ball_y'] - 0.01)
    if sneaker:
        lace = top & (np.modf((y - land['ball_y']) / 0.016)[0] % 1.0 < 0.45)
        lum = np.where(lace, 1.35, lum)
    else:
        # 皮鞋：鞋头一点高光、鞋口暗线
        lum *= 1.0 + 0.5 * np.exp(-((y - (land['ball_y'] - 0.035)) / 0.03) ** 2) * (N[:, 2] > 0.3)
    lum = _mix(lum, 0.6, _band(z - (land['L']['ankle'] + 0.036), 0.004))
    return lum


def paint_bag(P, N, spec, land):
    carry = spec.get('carry', 'none')
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    lum = 0.95 + 0.1 * _noise(x * 50 + y * 50, z * 50, 9.0)
    s = land['height'] / 1.65
    if carry == 'pack':
        back = N[:, 1] > 0.4
        cz = z.mean() if len(z) else 0
        zt = z.max() if len(z) else 0
        zb = z.min() if len(z) else 0
        # 拉链弧线、前袋
        arc = _band((z - (zt - 0.07 * s)) + (x / (0.12 * s)) ** 2 * 0.05, 0.004) * back
        lum = _mix(lum, 0.55, arc)
        box = np.maximum(np.abs(x) - 0.085 * s, np.abs(z - (zb + 0.11 * s)) - 0.07 * s)
        lum = _mix(lum, 0.6, _band(box, 0.003) * back)
        lum = _mix(lum, 1.25, back * (box < -0.004) * 0.3)
        _ = cz
    elif carry in ('brief', 'shop'):
        zt = z.max() if len(z) else 0
        if carry == 'brief':
            lum = _mix(lum, 0.6, _band(z - (zt - 0.09), 0.003) * (np.abs(N[:, 0]) > 0.5))
            lum = _mix(lum, 1.6, (np.hypot(y, z - (zt - 0.1)) < 0.012) * (np.abs(N[:, 0]) > 0.5))
        else:
            lum = _mix(lum, 1.3, (z > zt - 0.05) * 0.6)
            lum = _mix(lum, 0.7, _band(z - (zt - 0.05), 0.003))
    else:
        zt = z.max() if len(z) else 0
        lum = _mix(lum, 0.6, _band(z - (zt - 0.035), 0.003))
        lum = _mix(lum, 1.5, (np.hypot(y - (y.mean() if len(y) else 0), z - (zt - 0.07)) < 0.009) * (np.abs(N[:, 0]) > 0.5))
    return lum


def zone_gain(spec, zones: np.ndarray) -> np.ndarray:
    """远景（逐顶点明暗）各分区的增益：与近景贴图的平均明暗对齐。"""
    return np.ones(len(zones))


def _leg_axis_fn(land):
    L = land['L']
    hx = land.get('hip_x', 0.1)
    ax_ankle = land.get('ankle_x', 0.18)

    def f(z):
        k = np.clip((z - L['ankle']) / max(L['crotch'] + 0.08 - L['ankle'], 1e-6), 0, 1)
        return ax_ankle + (hx - ax_ankle) * k

    return f


def raster(A, size):
    """把低模的 UV 三角形光栅化成 size² 的位置 / 法线 / 片号图。"""
    Pm = np.zeros((size, size, 3), np.float32)
    Nm = np.zeros((size, size, 3), np.float32)
    Mm = np.full((size, size), -1, np.int32)
    co, nrm, uv, vi = A['co'], A['nrm'], A['uv'], A['vi']
    for t, m in zip(A['tri'], A['mat']):
        p = uv[t] * size - 0.5
        x0, y0 = np.floor(p.min(0)).astype(int) - 1
        x1, y1 = np.ceil(p.max(0)).astype(int) + 1
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, size - 1), min(y1, size - 1)
        if x1 < x0 or y1 < y0:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        d = (p[1, 1] - p[2, 1]) * (p[0, 0] - p[2, 0]) + (p[2, 0] - p[1, 0]) * (p[0, 1] - p[2, 1])
        if abs(d) < 1e-12:
            continue
        a = ((p[1, 1] - p[2, 1]) * (gx - p[2, 0]) + (p[2, 0] - p[1, 0]) * (gy - p[2, 1])) / d
        b = ((p[2, 1] - p[0, 1]) * (gx - p[2, 0]) + (p[0, 0] - p[2, 0]) * (gy - p[2, 1])) / d
        c = 1 - a - b
        e = -0.6 / max(np.sqrt(abs(d)), 1.0)  # 边上多盖半个像素
        ins = (a >= e) & (b >= e) & (c >= e)
        if not ins.any():
            continue
        yy, xx = gy[ins], gx[ins]
        w = np.stack([a[ins], b[ins], c[ins]], axis=1).astype(np.float32)
        inside_strict = (w.min(1) >= 0)
        # 严格在内的像素优先（不被邻面的边缘覆盖改写）
        keep = inside_strict | (Mm[yy, xx] < 0)
        yy, xx, w = yy[keep], xx[keep], w[keep]
        Pm[yy, xx] = w @ co[vi[t]]
        Nm[yy, xx] = w @ nrm[t]
        Mm[yy, xx] = m
    return Pm, Nm, Mm


def _paint(Pm, Nm, Mm, piece_names, zones, spec, land, size):
    lum = np.ones((size, size), np.float32)
    for mi, (name, zone) in enumerate(zip(piece_names, zones)):
        sel = Mm == mi
        if not sel.any():
            continue
        P = Pm[sel].astype(np.float64)
        N = Nm[sel].astype(np.float64)
        N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-6)
        base = name.split('.')[0]
        _MINW[0] = 0.0016 if base in ('skin', 'shirt') and zone == 'skin' else 0.0034
        if base == 'skin':
            v = paint_skin(P, N, spec, land)
        elif base == 'hair':
            v = paint_hair(P, N, spec, land)
        elif base == 'top':
            v = paint_top(P, N, spec, land, 'top')
        elif base == 'shirt':
            v = paint_top(P, N, spec, land, 'shirt') if zone == 'shirt' else paint_skin(P, N, spec, land)
        elif base in ('bottom', 'skirt'):
            v = paint_bottom(P, N, spec, land, base)
        elif base == 'shoe':
            v = paint_shoe(P, N, spec, land)
        elif base == 'bag':
            v = paint_bag(P, N, spec, land)
        else:
            v = np.ones(len(P))
        lum[sel] = v
    return lum


def paint_tile(A, piece_names, zones, spec, land, ao_fn, size):
    """把一个角色画进 size² 的一格：返回 uint8 [size, size]（行 0 = v 0）。细节按 2 × 超采样画再降采样（线条不断）。"""
    land = dict(land)
    land['leg_axis_x'] = _leg_axis_fn(land)
    SS = 2
    Pm2, Nm2, Mm2 = raster(A, size * SS)
    lum2 = _paint(Pm2, Nm2, Mm2, piece_names, zones, spec, land, size * SS)
    cov2 = (Mm2 >= 0).astype(np.float32)
    acc = (lum2 * cov2).reshape(size, SS, size, SS).sum((1, 3))
    cnt = cov2.reshape(size, SS, size, SS).sum((1, 3))
    Pm, Nm, Mm = raster(A, size)
    covered = (Mm >= 0) | (cnt > 0)
    lum = np.where(cnt > 0, acc / np.maximum(cnt, 1), 1.0).astype(np.float32)
    aomask = Mm >= 0
    # AO：每个纹素从低模表面向外打射线（people_bake.ao_points），手上的东西（prop）不算
    ao = np.ones((size, size), np.float32)
    Nn = Nm[aomask].astype(np.float64)
    Nn /= np.maximum(np.linalg.norm(Nn, axis=1, keepdims=True), 1e-6)
    ao[aomask] = ao_fn(Pm[aomask].astype(np.float64), Nn)
    for mi, name in enumerate(piece_names):
        if zones[mi] == 'phone' or (name.split('.')[0] == 'bag' and spec.get('carry') in ('brief', 'shop')):
            ao[Mm == mi] = 0.9
    # 3 × 3 平滑（只在覆盖到的纹素之间）
    acc = np.zeros_like(ao)
    cnt = np.zeros_like(ao)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            sm = np.roll(aomask, (dy, dx), (0, 1))
            acc += np.where(sm, np.roll(ao, (dy, dx), (0, 1)), 0)
            cnt += sm
    ao = np.where(cnt > 0, acc / np.maximum(cnt, 1), 1.0)
    lum = lum * np.where(covered, 0.42 + 0.7 * ao, 1.0)
    # 向外扩 6 个像素，mip 不渗进灰底
    out = lum.copy()
    mask = covered.copy()
    for _ in range(6):
        acc = np.zeros_like(out)
        cnt = np.zeros_like(out)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            sm = np.roll(mask, (dy, dx), (0, 1))
            so = np.roll(out, (dy, dx), (0, 1))
            acc += np.where(sm, so, 0)
            cnt += sm
        grow = (~mask) & (cnt > 0)
        out[grow] = acc[grow] / cnt[grow]
        mask |= grow
    out = np.where(mask, out, 1.0)
    return np.clip(np.round(out * 0.5 * 255), 0, 255).astype(np.uint8)
