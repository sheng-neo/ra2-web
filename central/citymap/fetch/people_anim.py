"""
行人模型（models 轮）· 步态与站姿：在骨架上直接算每一帧每根骨头的蒙皮矩阵（纯 numpy，不依赖 Blender）。

MakeHuman 没有带可用的走路动画，这里按步态分析的常数「关键帧」出一个循环：
- 脚：支撑期（占 62 %）脚跟着地 → 全掌 → 脚跟离地 → 脚尖离地，着地的那个支点在身体坐标里以恒定速度向后走
  （一个周期正好退一个步幅 L），所以游戏里按「走过的距离 / L」取相位时脚不滑；摆动期用埃尔米特曲线接回下一次脚跟着地。
- 腿：胯 → 踝的两段 IK（膝朝前）；骨盆高度取「两条腿都够得着」的最高值再平滑（自然得到每步一次的起伏）；
  骨盆随迈步水平转、向摆动腿一侧略沉、向支撑腿一侧略移；上身反向扭转，头保持朝前。
- 手臂：从 A 字静止姿势垂下，与同侧腿反向摆，前摆时肘多弯一点；看手机 / 提包 / 挎包的人换成相应的手臂姿势。
- 站姿（等车、等过路）：两脚踩实，重心略偏一侧，缓慢的呼吸与晃动，头慢慢左右看。

坐标：MakeHuman 约定（米，+Z 上，人面向 −Y，左手 +X）。输出 [帧, 骨, 3, 4] 的矩阵：x' = M · (x, 1)。
"""
from __future__ import annotations

import math

import numpy as np

BONES = [
    'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
    'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
    'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
    'thigh_l', 'calf_l', 'foot_l', 'ball_l',
    'thigh_r', 'calf_r', 'foot_r', 'ball_r',
    'prop',
]
BI = {b: i for i, b in enumerate(BONES)}

WALK_FRAMES = 24
IDLE_FRAMES = 12
#: 站姿循环的时长（秒）
IDLE_SECONDS = 8.0
#: 支撑期占比
DUTY = 0.62

X = np.array([1.0, 0.0, 0.0])
Y = np.array([0.0, 1.0, 0.0])
Z = np.array([0.0, 0.0, 1.0])
FWD = -Y


def rot(axis, angle: float) -> np.ndarray:
    a = np.asarray(axis, float)
    a = a / np.linalg.norm(a)
    c, s = math.cos(angle), math.sin(angle)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) * c + s * K + (1 - c) * np.outer(a, a)


def pitch(theta: float) -> np.ndarray:
    """绕左右轴转：θ > 0 把「朝下」转向「朝前」、「朝前」转向「朝上」（腿前摆、脚尖翘起）。"""
    return rot(X, -theta)


def yaw(a: float) -> np.ndarray:
    """绕竖轴转：a > 0 向左转（从上看逆时针；人面向 −Y，左是 +X）。"""
    return rot(Z, a)


def roll(a: float) -> np.ndarray:
    """绕前后轴转：a > 0 左侧抬高。"""
    return rot(Y, -a)


def arc(a, b) -> np.ndarray:
    """把方向 a 转到方向 b 的最短旋转。"""
    a = np.asarray(a, float) / np.linalg.norm(a)
    b = np.asarray(b, float) / np.linalg.norm(b)
    v = np.cross(a, b)
    s = np.linalg.norm(v)
    c = float(a @ b)
    if s < 1e-9:
        return np.eye(3) if c > 0 else rot(np.cross(a, X) if abs(a[0]) < 0.9 else np.cross(a, Y), math.pi)
    return rot(v / s, math.atan2(s, c))


def frame(primary, secondary) -> np.ndarray:
    """正交基：第一列沿 primary，第二列是 secondary 去掉沿 primary 的分量。"""
    p = np.asarray(primary, float)
    p = p / np.linalg.norm(p)
    s = np.asarray(secondary, float)
    s = s - p * (s @ p)
    s = s / np.linalg.norm(s)
    return np.stack([p, s, np.cross(p, s)], axis=1)


def smooth(x: float) -> float:
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


def seg(u: float, a: float, b: float) -> float:
    return smooth((u - a) / (b - a))


class Skeleton:
    """静止姿势的关节位置（各骨头的头）与脚的几个着地点。"""

    def __init__(self, heads: dict[str, np.ndarray], toe_tip: dict[str, np.ndarray], height: float, female: bool):
        self.J = {b: np.asarray(heads[b], float) for b in BONES if b != 'prop'}
        self.J['prop'] = np.zeros(3)
        self.height = height
        self.female = female
        self.foot = {}
        for s in 'lr':
            a = self.J[f'foot_{s}']
            ball = self.J[f'ball_{s}']
            tip = np.asarray(toe_tip[s], float)
            # 着地点（z = 0）：脚跟、前掌、脚尖
            self.foot[s] = dict(
                heel=np.array([a[0], a[1] + 0.05 * height / 1.65, 0.0]) - a,
                ball=np.array([ball[0], ball[1], 0.0]) - a,
                tip=np.array([tip[0], tip[1] - 0.015, 0.0]) - a,
                ball_joint=ball - a,
            )
        self.l1 = float(np.linalg.norm(self.J['calf_l'] - self.J['thigh_l']))
        self.l2 = float(np.linalg.norm(self.J['foot_l'] - self.J['calf_l']))


def stride_of(sk: Skeleton, gait: dict) -> float:
    """一个完整步态周期（两步）前进的距离（米）。"""
    return 0.79 * sk.height * gait.get('stride', 1.0)


def foot_state(sk: Skeleton, s: str, u: float, L: float, track: float, toe_out: float):
    """一只脚在自己的相位 u（0 = 脚跟着地）时：踝的位置、脚与脚趾的俯仰角（弧度，正 = 脚尖朝上）。前后位置以骨盆为原点（向前为正）。"""
    f = sk.foot[s]
    sx = 1.0 if s == 'l' else -1.0
    hs_pitch = math.radians(16)
    off_pitch = math.radians(-34)
    to_pitch = math.radians(-56)
    toe_to = math.radians(-22)
    F0 = 0.205 * L  # 脚跟着地时脚跟在骨盆前方多远
    yaw_m = yaw(sx * toe_out)

    def place(pivot_name: str, pivot_f: float, th: float, th_toe: float):
        """支点着地（前后位置 pivot_f），脚俯仰 th，脚趾俯仰 th_toe：返回踝的位置（x 横、f 前、z 上）。"""
        if pivot_name == 'tip':
            # 脚趾绕脚尖转，脚绕前掌关节转
            ball_j = -(pitch(th_toe) @ (f['tip'] - f['ball_joint']))
            ank = ball_j - pitch(th) @ f['ball_joint']
        elif pivot_name == 'ball':
            # 绕前掌关节转（关节留在静止高度，脚趾平踩）
            ank = np.array([0.0, 0.0, f['ball_joint'][2] - f['ball'][2]]) - pitch(th) @ f['ball_joint']
        else:
            ank = -(pitch(th) @ f[pivot_name])
        return np.array([0.0, -pivot_f, 0.0]) + ank

    def stance(u: float):
        d_heel = F0 - L * u
        d_ball = d_heel + (f['heel'][1] - f['ball'][1])
        d_tip = d_heel + (f['heel'][1] - f['tip'][1])
        if u < 0.1:
            th = hs_pitch * (1 - seg(u, 0.0, 0.1))
            return place('heel', d_heel, th, th), th, th
        if u < 0.36:
            return place('heel', d_heel, 0.0, 0.0), 0.0, 0.0
        if u < 0.55:
            th = off_pitch * seg(u, 0.36, 0.55)
            return place('ball', d_ball, th, 0.0), th, 0.0
        k = seg(u, 0.55, DUTY)
        th_toe = toe_to * k
        th = off_pitch + (to_pitch - off_pitch) * k
        return place('tip', d_tip, th, th_toe), th, th_toe

    if u < DUTY:
        p, th, tt = stance(u)
    else:
        p0, th0, tt0 = stance(DUTY - 1e-6)
        p1, th1, tt1 = stance(0.0)
        k = (u - DUTY) / (1 - DUTY)
        # 前后：两端速度 = 地面速度（−L / 周期 → 身体坐标里 y 增加）
        m = L * (1 - DUTY)
        h00, h10, h01, h11 = 2 * k**3 - 3 * k**2 + 1, k**3 - 2 * k**2 + k, -2 * k**3 + 3 * k**2, k**3 - k**2
        y = h00 * p0[1] + h10 * m + h01 * p1[1] + h11 * m
        z = p0[2] + (p1[2] - p0[2]) * smooth(k) + 0.035 * math.sin(math.pi * min(k * 1.3, 1.0)) ** 2
        # 俯仰：离地后先快回到略低头，落地前翘起脚尖
        th = th0 + (math.radians(-8) - th0) * seg(k, 0.0, 0.55) + (th1 - math.radians(-8)) * seg(k, 0.5, 1.0)
        tt = tt0 * (1 - seg(k, 0.0, 0.3)) + tt1 * seg(k, 0.8, 1.0)
        p = np.array([0.0, y, z])
        # 脚的任何一点都不入地
        low = min((pitch(th) @ f[n])[2] for n in ('heel', 'ball')) + p[2]
        tipz = (pitch(th) @ f['ball_joint'] + pitch(tt) @ (f['tip'] - f['ball_joint']))[2] + p[2]
        low = min(low, tipz)
        p[2] += max(0.0, 0.012 * math.sin(math.pi * k) - low)
    p = p.copy()
    p[0] = sx * track
    return p, th, tt, yaw_m


def two_bone(hip: np.ndarray, ankle: np.ndarray, l1: float, l2: float, pole: np.ndarray):
    """两段 IK：返回膝的位置（膝朝 pole 方向弯）。"""
    d = ankle - hip
    dist = float(np.linalg.norm(d))
    reach = (l1 + l2) * 0.9995
    if dist > reach:
        d = d * (reach / dist)
        dist = reach
    a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
    hgt = math.sqrt(max(l1 * l1 - a * a, 0.0))
    n = d / dist
    side = pole - n * (pole @ n)
    side = side / np.linalg.norm(side)
    return hip + n * a + side * hgt, hip + d


def pose_matrices(sk: Skeleton, R: dict[str, np.ndarray], P: dict[str, np.ndarray]) -> np.ndarray:
    out = np.zeros((len(BONES), 3, 4))
    for b, i in BI.items():
        out[i, :, :3] = R[b]
        out[i, :, 3] = P[b] - R[b] @ sk.J[b]
    return out


def body_pose(sk: Skeleton, spec: dict, mode: str, t: float, ankles: dict, pelvis_z: float, L: float):
    """
    组一帧：mode = 'walk'（t = 相位 0–1）或 'idle'（t = 循环 0–1）。ankles[s] = (踝位置, 脚俯仰, 趾俯仰, 脚朝向矩阵)。
    返回 (R, P)：每根骨头的全局旋转与头的位置。
    """
    J = sk.J
    gait = spec.get('gait', {})
    female = sk.female
    walk = mode == 'walk'
    c2, s2 = math.cos(2 * math.pi * t), math.sin(2 * math.pi * t)
    carry = spec.get('carry', 'none')
    phone = spec.get('phone', False)
    R: dict[str, np.ndarray] = {}
    P: dict[str, np.ndarray] = {}
    lean = math.radians(gait.get('lean', 0.0) + (3.0 if walk else 0.5))
    sway_k = gait.get('sway', 1.0)
    idle_side = 1.0 if (sum(map(ord, spec['id'])) % 2) else -1.0
    if walk:
        p_yaw = -math.radians(5.0 if not female else 6.5) * c2
        p_roll = math.radians(2.5 if not female else 3.8) * s2
        p_x = 0.016 * sway_k * s2
        c_yaw = math.radians(4.0) * c2
        c_roll = -0.5 * p_roll
        breathe = 0.0
    else:
        p_yaw = math.radians(1.2) * s2
        p_roll = math.radians(2.0) * idle_side + math.radians(0.5) * s2
        p_x = 0.02 * idle_side + 0.006 * s2
        c_yaw = math.radians(2.0) * math.sin(2 * math.pi * t + 0.8)
        c_roll = -math.radians(1.2) * idle_side
        breathe = math.sin(4 * math.pi * t)
    R['pelvis'] = yaw(p_yaw) @ roll(p_roll) @ rot(X, lean * 0.3)
    P['pelvis'] = np.array([p_x, J['pelvis'][1] + 0.06 * lean, pelvis_z + (J['pelvis'][2] - J['thigh_l'][2])])
    # 脊柱：从骨盆的转角过渡到胸的转角
    chain = ['spine_01', 'spine_02', 'spine_03']
    for i, b in enumerate(chain):
        k = (i + 1) / 3
        R[b] = yaw(p_yaw + (c_yaw - p_yaw) * k) @ roll(p_roll + (c_roll - p_roll) * k) @ rot(X, lean * (0.3 + 0.7 * k) + math.radians(0.35) * breathe * k)
        parent = 'pelvis' if i == 0 else chain[i - 1]
        P[b] = P[parent] + R[parent] @ (J[b] - J[parent])
    chest = R['spine_03']
    # 头颈：朝前（不跟胸扭），看手机的低头；站着的慢慢左右看
    head_pitch = math.radians(-28.0) if phone else math.radians(-2.0 if walk else 0.0)
    head_yaw = 0.0
    if not walk and not phone:
        head_yaw = math.radians(11.0) * math.sin(2 * math.pi * t + 1.3) + math.radians(4.0) * math.sin(4 * math.pi * t)
    elder = lean > math.radians(6)
    R['neck_01'] = yaw(head_yaw * 0.4 + c_yaw * 0.3) @ rot(X, lean * 0.8 - head_pitch * 0.45 + (math.radians(6) if elder else 0.0))
    P['neck_01'] = P['spine_03'] + chest @ (J['neck_01'] - J['spine_03'])
    R['head'] = yaw(head_yaw) @ rot(X, -head_pitch + lean * 0.15)
    P['head'] = P['neck_01'] + R['neck_01'] @ (J['head'] - J['neck_01'])
    # 手臂
    swing_k = gait.get('swing', 1.0) * (0.85 if female else 1.0)
    amp = math.radians(19.0) * swing_k
    for s in 'lr':
        sx = 1.0 if s == 'l' else -1.0
        cl, ua, la, hd = f'clavicle_{s}', f'upperarm_{s}', f'lowerarm_{s}', f'hand_{s}'
        R[cl] = chest
        P[cl] = P['spine_03'] + chest @ (J[cl] - J['spine_03'])
        rest_u = J[la] - J[ua]
        rest_f = J[hd] - J[la]
        abd = math.radians(7.0 if not female else 6.0) + math.radians(6.0) * max(0.0, gait.get('track', 0.075) - 0.08) / 0.03
        if walk:
            sig = -sx * 0 + (-amp * c2 if s == 'l' else amp * c2) + math.radians(3.0)
            flex = math.radians(13.0) + math.radians(15.0) * max(0.0, sig / max(amp, 1e-6))
        else:
            sig = math.radians(2.0) + math.radians(1.2) * math.sin(2 * math.pi * t + (0.0 if s == 'l' else 2.0))
            flex = math.radians(11.0)
        in_f = math.radians(4.0)  # 前臂略向内
        hold = None
        if phone and s == 'r':
            hold = 'phone'
        elif carry in ('brief', 'shop') and s == 'l':
            hold = 'hang'
        elif carry == 'tote' and s == 'r':
            hold = 'tote'
        if hold == 'phone':
            sig = math.radians(14.0) + (math.radians(1.5) * c2 if walk else 0.0)
            u_dir = np.array([sx * math.sin(math.radians(5.0)), 0.0, -1.0])
            f_dir = np.array([-sx * 0.42, -0.62, 0.52])  # 肘 → 手：向前、向上、向内
            R[ua] = chest @ pitch(sig) @ arc(rest_u, u_dir)
            R[la] = chest @ arc(rest_f, f_dir)
        else:
            if hold == 'hang':
                sig = sig * 0.3
                flex = math.radians(5.0)
                abd += math.radians(3.0)
            if hold == 'tote':
                sig = sig * 0.35 - math.radians(4.0)
                flex = math.radians(22.0)
                abd += math.radians(7.0)
            u_dir = np.array([sx * math.sin(abd), 0.0, -math.cos(abd)])
            f_dir = np.array([-sx * math.sin(in_f) + sx * math.sin(abd) * 0.5, 0.0, -1.0])
            R[ua] = chest @ pitch(sig) @ arc(rest_u, u_dir)
            R[la] = chest @ pitch(sig + flex) @ arc(rest_f, f_dir)
        R[hd] = R[la]
        P[ua] = P[cl] + R[cl] @ (J[ua] - J[cl])
        P[la] = P[ua] + R[ua] @ (J[la] - J[ua])
        P[hd] = P[la] + R[la] @ (J[hd] - J[la])
    # 手上的东西
    R['prop'] = np.eye(3)
    P['prop'] = np.array([0.0, 0.0, -10.0])
    if phone:
        hand_dir = R['lowerarm_r'] @ (J['hand_r'] - J['lowerarm_r'])
        hand_dir = hand_dir / np.linalg.norm(hand_dir)
        R['prop'] = chest @ rot(X, math.radians(48.0)) @ yaw(math.radians(-10.0))
        P['prop'] = P['hand_r'] + hand_dir * 0.075 + R['prop'] @ np.array([0.0, -0.012, 0.045])
    elif carry in ('brief', 'shop'):
        hand_dir = R['lowerarm_l'] @ (J['hand_l'] - J['lowerarm_l'])
        hand_dir = hand_dir / np.linalg.norm(hand_dir)
        drop = 0.075 + spec.get('_prop_half', 0.14)
        swing = pitch(0.5 * (-amp * 0.3 * c2 if walk else 0.0))
        R['prop'] = swing
        P['prop'] = P['hand_l'] + hand_dir * 0.07 + swing @ np.array([0.012, 0.0, -drop])
    # 腿
    for s in 'lr':
        sx = 1.0 if s == 'l' else -1.0
        th, cf, ft, bl = f'thigh_{s}', f'calf_{s}', f'foot_{s}', f'ball_{s}'
        P[th] = P['pelvis'] + R['pelvis'] @ (J[th] - J['pelvis'])
        ank, f_pitch, t_pitch, yaw_m = ankles[s]
        pole = yaw_m @ FWD + np.array([sx * 0.05, 0.0, 0.0])
        knee, ank2 = two_bone(P[th], ank, sk.l1, sk.l2, pole)
        rest_pole = FWD
        R[th] = frame(knee - P[th], pole) @ frame(J[cf] - J[th], rest_pole).T
        R[cf] = frame(ank2 - knee, pole) @ frame(J[ft] - J[cf], rest_pole).T
        P[cf] = knee
        P[ft] = ank2
        R[ft] = yaw_m @ pitch(f_pitch)
        R[bl] = yaw_m @ pitch(t_pitch)
        P[bl] = P[ft] + R[ft] @ (J[bl] - J[ft])
    return R, P


def _pelvis_heights(sk: Skeleton, spec: dict, feet: list[dict], stand: float) -> np.ndarray:
    """每帧骨盆（胯关节）能到的最高高度（两腿都够得着），再做周期平滑，且不高于站立高度 − 1.2 cm。"""
    n = len(feet)
    reach = (sk.l1 + sk.l2) * 0.992
    hip_x = abs(sk.J['thigh_l'][0])
    hip_y = sk.J['thigh_l'][1]
    allowed = np.zeros(n)
    for i, fs in enumerate(feet):
        zs = []
        for s in 'lr':
            a = fs[s][0]
            sx = 1.0 if s == 'l' else -1.0
            dx = a[0] - sx * hip_x
            dy = a[1] - hip_y
            zs.append(a[2] + math.sqrt(max(reach * reach - dx * dx - dy * dy, 0.01)))
        allowed[i] = min(min(zs), stand - 0.003)
    # 平滑（周期高斯，σ = 0.028 周期）
    idx = np.arange(n)
    d = np.minimum(idx, n - idx) / n
    k = np.exp(-0.5 * (d / 0.028) ** 2)
    k /= k.sum()
    # 反复「平滑 → 压回 allowed 之下」：得到贴着上限下方的光滑曲线（不是整体下移，否则步幅小的人会一直屈着膝）
    fk = np.fft.fft(k)
    sm = allowed.copy()
    for _ in range(4):
        sm = np.minimum(allowed, np.real(np.fft.ifft(np.fft.fft(sm) * fk)))
    sm = np.real(np.fft.ifft(np.fft.fft(sm) * np.fft.fft(np.exp(-0.5 * (d / 0.012) ** 2) / np.exp(-0.5 * (d / 0.012) ** 2).sum())))
    return np.minimum(sm, allowed + 0.004)


def walk_cycle(sk: Skeleton, spec: dict, frames: int = WALK_FRAMES) -> tuple[np.ndarray, float]:
    gait = spec.get('gait', {})
    L = stride_of(sk, gait)
    track = gait.get('track', 0.062 if sk.female else 0.075) * sk.height / 1.65
    toe_out = math.radians(7.0 if not sk.female else 4.0)
    feet = []
    for i in range(frames):
        ph = i / frames
        feet.append({'l': foot_state(sk, 'l', ph, L, track, toe_out), 'r': foot_state(sk, 'r', (ph + 0.5) % 1.0, L, track, toe_out)})
    stand = float(sk.J['thigh_l'][2])
    hz = _pelvis_heights(sk, spec, feet, stand)
    out = np.zeros((frames, len(BONES), 3, 4))
    for i in range(frames):
        R, P = body_pose(sk, spec, 'walk', i / frames, feet[i], float(hz[i]), L)
        out[i] = pose_matrices(sk, R, P)
    return out, L


def idle_cycle(sk: Skeleton, spec: dict, frames: int = IDLE_FRAMES) -> np.ndarray:
    gait = spec.get('gait', {})
    track = max(gait.get('track', 0.0), 0.085 if sk.female else 0.1) * sk.height / 1.65
    out = np.zeros((frames, len(BONES), 3, 4))
    stand = float(sk.J['thigh_l'][2])
    for i in range(frames):
        feet = {}
        for s in 'lr':
            sx = 1.0 if s == 'l' else -1.0
            a = sk.J[f'foot_{s}'].copy()
            a[0] = sx * track
            a[1] = sk.J[f'foot_{s}'][1] + (0.02 if s == 'l' else -0.015)
            feet[s] = (a, 0.0, 0.0, yaw(sx * math.radians(9.0)))
        R, P = body_pose(sk, spec, 'idle', i / frames, feet, stand - 0.008, 0.0)
        out[i] = pose_matrices(sk, R, P)
    return out


def contact_drift(sk: Skeleton, mats: np.ndarray, L: float) -> float:
    """自检：支撑期里着地支点（脚跟 / 前掌）相对地面的最大滑动（米）。地面在身体坐标里每周期后退 L。"""
    n = mats.shape[0]
    worst = 0.0
    for s, off in (('l', 0.0), ('r', 0.5)):
        fb = BI[f'foot_{s}']
        a = sk.J[f'foot_{s}']
        for name, lo, hi in (('heel', 0.0, 0.34), ('ball_joint', 0.38, 0.54)):
            pts = []
            z0 = 0.0 if name == 'heel' else float(a[2] + sk.foot[s][name][2])
            for i in range(n):
                u = (i / n + off) % 1.0
                if lo <= u <= hi:
                    p = mats[i, fb] @ np.append(a + sk.foot[s][name], 1.0)
                    pts.append((u, p))
            for (u0, p0), (u1, p1) in zip(pts, pts[1:]):
                if u1 > u0:
                    slip = abs((p1[1] - p0[1]) - L * (u1 - u0))
                    worst = max(worst, slip, abs(p1[2] - z0), abs(p0[2] - z0))
    return worst
