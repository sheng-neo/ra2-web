"""Hong Kong double-deck tram ("ding ding"): exterior (near / far) and the upper-deck interior for the ride camera.

Dimensions: 10.3 m over the ends, 1.98 m wide, roof 4.58 m above the rail (trolley base above that), flat sides,
rounded three-window ends, doors at both ends of both sides, one four-wheel truck under the middle.
Heights follow the client's tram shader bands (tram/material.ts): skirt 0.35-0.65, lower panel to 1.6, lower windows,
between-decks panel 2.4-3.4, upper windows 3.4-4.2, cornice to 4.4.
Local frame: x forward, y up from the rail top, z right.
"""
import math

import numpy as np

from vehicle_common import (KIND_GLASS, KIND_OPEN, ZONE_FIXED, ZONE_FRONT, ZONE_LEFT, ZONE_POLE, ZONE_REAR, ZONE_RIGHT, ZONE_ROOF, ZONE_ROPE,
                            Builder, PlanLoop, raw_chunk, style)

HS = 4.70      # half length of the straight sides
BULGE = 0.45   # depth of the rounded ends
HW = 0.99      # half width
Y_SKIRT, Y_PANEL, Y_LOW_TOP, Y_MID_TOP, Y_UP_TOP, Y_CORNICE, Y_ROOF = 0.35, 0.65, 2.4, 3.4, 4.2, 4.4, 4.58
POLE_PIVOT = (0.4, 4.74, 0.0)
POLE_LEN = 4.0
ROPE_ANCHOR = (-4.95, 4.5, 0.0)
LAMP_Y = 0.79
CLUSTER_Y = 0.74
CLUSTER_Z = (0.60, 0.70, 0.80)
STACK_Y = (1.02, 1.14)
STACK_Z = 0.80
# interior
FLOOR_Y = 2.62
CEIL_Y = 4.44
WALL = 0.045
# ride camera eye (tram frame): the front glass is about 1.1 m ahead
EYE = (4.0, 3.8, 0.0)

UP_PITCH = 2 * HS / 8
UP_WIN = [(-HS + k * UP_PITCH + 0.07, -HS + (k + 1) * UP_PITCH - 0.07) for k in range(8)]
UP_V = (3.45, 4.16)
UP_TRANSOM = 3.98
OPEN_LEFT, OPEN_RIGHT = (2, 5), (1, 6)
LOW_WIN = [(-2.82 + k * 1.24 + 0.06, -2.82 + (k + 1) * 1.24 - 0.06) for k in range(5)]
LOW_V = (1.62, 2.36)
LOW_TRANSOM = 2.15
DOORS = [(-4.50, -3.72), (3.62, 4.40)]
DOOR_V = (0.70, 2.32)
SMALL = (-3.50, -3.05, 1.78, 2.22)
END_Z = [(-0.955, -0.46), (-0.37, 0.37), (0.46, 0.955)]
END_LOW_V = (1.45, 2.36)
END_UP_V = (3.42, 4.14)

DARK = '#1b1c1e'
DOOR = '#2e3134'
CHROME = '#9a9c9e'


def end_quarter(n):
    """(dx, z) from the side corner (dx 0, z HW) to the end centre (dx BULGE, z 0)."""
    out = []
    for k in range(n + 1):
        t = math.pi / 2 * k / n
        out.append((BULGE * math.sin(t) ** 0.72, HW * math.cos(t) ** 0.62))
    out[0] = (0.0, HW)
    out[-1] = (BULGE, 0.0)
    return out


def make_loop(n):
    """Outline starting at the rear-left corner: left side, front, right side, rear."""
    q = end_quarter(n)
    pts = [(-HS, -HW)]
    for dx, z in q:                 # front-left corner -> front centre
        pts.append((HS + dx, -z))
    for dx, z in reversed(q[:-1]):  # -> front-right corner
        pts.append((HS + dx, z))
    for dx, z in q:                 # rear-right corner -> rear centre
        pts.append((-HS - dx, z))
    for dx, z in reversed(q[1:-1]):  # -> back to the rear-left corner
        pts.append((-HS - dx, -z))
    return PlanLoop(pts)


class Frame:
    """u coordinates of the landmarks on a loop."""

    def __init__(self, loop):
        self.loop = loop
        self.u_fl = loop.u_near(HS, -HW)
        self.u_fr = loop.u_near(HS, HW)
        self.u_rr = loop.u_near(-HS, HW)
        self.P = loop.length

    def left(self, x):
        return x + HS

    def right(self, x):
        return self.u_fr + (HS - x)

    def end(self, z, front):
        """u of the end outline at lateral position z."""
        a, b = (self.u_fl, self.u_fr) if front else (self.u_rr, self.P)
        for _ in range(48):
            m = (a + b) / 2
            zz = self.loop.at(m)[1]
            if (zz < z) == front:
                a = m
            else:
                b = m
        return (a + b) / 2

    def zone(self, u):
        u = u % self.P
        if u < self.u_fl - 1e-6:
            return ZONE_LEFT
        if u < self.u_fr - 1e-6:
            return ZONE_FRONT
        if u < self.u_rr - 1e-6:
            return ZONE_RIGHT
        return ZONE_REAR


def exterior(detail):
    b = Builder()
    loop = make_loop(6 if detail else 2)
    F = Frame(loop)
    seg = 2 if detail else 0
    depth = 0.035 if detail else 0.0

    def pos(u, v, d=0.0, extra=0.0):
        x, z, nx, nz = loop.at(u)
        ins = d + extra
        y = v
        if v > Y_CORNICE + 1e-6:
            k = (v - Y_CORNICE) / 0.1
            table = [(0.0, Y_CORNICE), (0.035, 4.475), (0.12, 4.535), (0.30, Y_ROOF)]
            i = min(int(k), len(table) - 2)
            t = k - i
            r = table[i][0] + (table[i + 1][0] - table[i][0]) * t
            y = table[i][1] + (table[i + 1][1] - table[i][1]) * t
            # roof / cove rings shrink towards the centre line (insetting along normals would fold at the tight end corners)
            x, z = x - nx * ins, z - nz * ins
            return (x * (1 - r / (HS + BULGE)), y, z * (1 - r / HW))
        return (x - nx * ins, y, z - nz * ins)

    paint = lambda u: style(zone=F.zone(u))
    glass = style(alb='#0a0c10', zone=ZONE_LEFT, kind=KIND_GLASS)

    def gl(u, kind=KIND_GLASS):
        return style(alb='#0a0c10', zone=F.zone(u), kind=kind)

    def frame(u):
        return style(zone=F.zone(u))

    def side_windows(x_ranges, v0, v1, r, open_idx=((), ())):
        out = []
        for side, fu in ((0, F.left), (1, F.right)):
            for k, (x0, x1) in enumerate(x_ranges):
                ua, ub = sorted((fu(x0), fu(x1)))
                um = (ua + ub) / 2
                is_open = k in open_idx[side]
                out.append({'u0': ua, 'u1': ub, 'v0': v0, 'v1': v1, 'r': r, 'depth': depth, 'st': gl(um, KIND_OPEN if is_open else KIND_GLASS), 'frame': frame(um), 'open': is_open, 'side': side, 'x': (x0, x1)})
        return out

    def end_windows(v0, v1, r):
        out = []
        for front in (True, False):
            for (z0, z1) in END_Z:
                ua, ub = sorted((F.end(z0, front), F.end(z1, front)))
                um = (ua + ub) / 2
                out.append({'u0': ua, 'u1': ub, 'v0': v0, 'v1': v1, 'r': r, 'depth': depth, 'st': gl(um), 'frame': frame(um)})
        return out

    def band(v_rows, windows, cell=None):
        return b.shell(pos, loop.us(), v_rows, windows, cell or (lambda u, v: paint(u)), period=F.P, corner_seg=seg, reveal=detail)

    # ---- lower band: doors, windows -----------------------------------------------------------------------------
    low = side_windows(LOW_WIN, LOW_V[0], LOW_V[1], 0.06) + side_windows([SMALL[:2]], SMALL[2], SMALL[3], 0.05)
    doors = side_windows(DOORS, DOOR_V[0], DOOR_V[1], 0.04)
    for d in doors:
        d['st'] = style(alb=DOOR)
        d['depth'] = 0.05 if detail else 0.0
    low_ends = end_windows(END_LOW_V[0], END_LOW_V[1], 0.08)
    band([Y_PANEL, Y_LOW_TOP], low + doors + low_ends)
    # door leaves: two glazed leaves per door
    for d in doors:
        fu = F.left if d['side'] == 0 else F.right
        x0, x1 = d['x']
        w = (x1 - x0) / 2
        for k in range(2):
            a, c = x0 + k * w + 0.06, x0 + (k + 1) * w - 0.06
            ua, ub = sorted((fu(a), fu(c)))
            dd = 0.04 if detail else -0.005
            pts = [pos(ua, 1.0, dd), pos(ub, 1.0, dd), pos(ub, 2.24, dd), pos(ua, 2.24, dd)]
            n = np.array(pos(ua, 1.5, 0.0)) - np.array(pos(ua, 1.5, 0.1))
            b.face([b.vert(p) for p in pts], gl((ua + ub) / 2), tuple(n))
    # ---- between decks, upper band, roof ---------------------------------------------------------------------------
    band([Y_LOW_TOP, Y_MID_TOP], [])
    up = side_windows(UP_WIN, UP_V[0], UP_V[1], 0.05, (OPEN_LEFT, OPEN_RIGHT) if detail else ((), ()))
    up_ends = end_windows(END_UP_V[0], END_UP_V[1], 0.08)
    band([Y_MID_TOP, Y_CORNICE], up + up_ends)
    roof_rows = [Y_CORNICE + 0.1 * k for k in range(4)] if detail else [Y_CORNICE, Y_CORNICE + 0.3]
    b.shell(pos, loop.us(), roof_rows, [], lambda u, v: style(zone=ZONE_ROOF), period=F.P, cap_top=style(zone=ZONE_ROOF))
    # ---- skirt (sides) and bumpers (ends, wrapping the corners) -------------------------------------------------------
    b.shell(lambda u, v, d=0.0: pos(u, v, d, 0.025 if F.zone(u) in (ZONE_LEFT, ZONE_RIGHT) else -0.035), loop.us(), [0.31 if detail else Y_SKIRT, Y_PANEL], [],
            lambda u, v: paint(u), period=F.P, cap_bottom=style(alb='#101112'))
    if detail:
        # transoms (top-lights), dropped sashes of the open windows
        def bar(w, v, h=0.03, dd=0.012):
            pts = [pos(w['u0'], v - h / 2, dd), pos(w['u1'], v - h / 2, dd), pos(w['u1'], v + h / 2, dd), pos(w['u0'], v + h / 2, dd)]
            n = np.array(pos(w['u0'], v, 0.0)) - np.array(pos(w['u0'], v, 0.1))
            um = (w['u0'] + w['u1']) / 2
            b.face([b.vert(p) for p in pts], frame(um), tuple(n))
        for w in up:
            bar(w, UP_TRANSOM)
            if w['open']:
                # the sash has dropped: glass only in the lower 55 %, a rail on its top edge
                vm = UP_V[0] + (UP_TRANSOM - UP_V[0]) * 0.55
                pts = [pos(w['u0'], UP_V[0], 0.02), pos(w['u1'], UP_V[0], 0.02), pos(w['u1'], vm, 0.02), pos(w['u0'], vm, 0.02)]
                n = np.array(pos(w['u0'], vm, 0.0)) - np.array(pos(w['u0'], vm, 0.1))
                b.face([b.vert(p) for p in pts], gl((w['u0'] + w['u1']) / 2), tuple(n))
                bar(w, vm, 0.035, 0.01)
        for w in low[:10]:
            bar(w, LOW_TRANSOM)
        # mouldings over the band seams (rub rail, waist rails, cornice, gutter)
        ov = Builder()
        b.overlays.append(ov)
        for (v, h, out) in ((Y_PANEL, 0.05, 0.02), (Y_LOW_TOP, 0.05, 0.014), (Y_MID_TOP, 0.05, 0.014), (Y_UP_TOP, 0.04, 0.012), (Y_CORNICE - 0.012, 0.05, 0.022)):
            def mpos(u, vv, d=0.0, v=v, h=h, out=out):
                k = round((vv - v) / 0.01)  # rows 0..3: chamfer, face bottom, face top, chamfer
                yy = v + (-h / 2 - 0.012, -h / 2, h / 2, h / 2 + 0.012)[k]
                return pos(u, yy, d, (0.0, -out, -out, 0.0)[k])
            ov.shell(mpos, loop.us(), [v, v + 0.01, v + 0.02, v + 0.03], [], lambda u, vv: paint(u), period=F.P)
    # ---- running gear -------------------------------------------------------------------------------------------------
    dark = style(alb=DARK)
    b.box((-1.85, 0.16, -0.66), (1.85, 0.5, 0.66), dark, bevel=0.03 if detail else 0.0, skip=('-y',))
    tyre, rim = style(alb='#232426'), style(alb='#3a3b3d')
    for x in (-1.3, 1.3):
        for s in (-1, 1):
            if detail:
                b.lathe((x, 0.38, s * 0.67), (0, 0, s), [(0.0, 0.03), (0.1, 0.03), (0.13, 0.0), (0.33, 0.0), (0.38, -0.02), (0.38, -0.1)], 12, rim, styles=[rim, rim, rim, tyre, tyre])
                b.box((x - 0.2, 0.2, s * 0.67 - 0.02), (x + 0.2, 0.46, s * 0.67 + 0.05), dark, bevel=0.02)
            else:
                b.lathe((x, 0.38, s * 0.67), (0, 0, s), [(0.0, 0.0), (0.38, 0.0)], 8, tyre)
    if detail:
        for sx in (-1, 1):
            # lifeguard tray, step boards under the doors
            b.box((sx * 4.45 - 0.35, 0.14, -0.78), (sx * 4.45 + 0.35, 0.2, 0.78), style(alb='#3a3d40'))
        # ---- roof gear ----
        b.box((POLE_PIVOT[0] - 0.55, Y_ROOF - 0.02, -0.34), (POLE_PIVOT[0] + 0.55, Y_ROOF + 0.07, 0.34), style(alb='#3c3e40'), bevel=0.02, skip=('-y',))
        b.box((POLE_PIVOT[0] - 0.2, Y_ROOF + 0.07, -0.13), (POLE_PIVOT[0] + 0.2, POLE_PIVOT[1], 0.13), style(alb='#2a2b2d'), bevel=0.02, skip=('-y',))
        ac = style(alb='#c8c7c9')
        b.box((-3.95, Y_ROOF - 0.03, -0.46), (-2.15, Y_ROOF + 0.32, 0.46), ac, bevel=0.035, skip=('-y',))
        lou = style(alb='#6e7072')
        for k in range(7):
            x = -3.75 + k * 0.235
            for s in (-1, 1):
                b.quad((x, Y_ROOF + 0.04, s * 0.462), (x + 0.15, Y_ROOF + 0.04, s * 0.462), (x + 0.15, Y_ROOF + 0.26, s * 0.462), (x, Y_ROOF + 0.26, s * 0.462), lou, (0, 0, s))
        # ---- destination boxes (flat, proud of the curved end) ----
        for sx, zone in ((1, ZONE_FRONT), (-1, ZONE_REAR)):
            xf = sx * (HS + BULGE + 0.012)
            xb = sx * (HS + BULGE - 0.05)
            y0, y1, hz = 2.49, 2.87, 0.52
            b.quad((xf, y0, -hz), (xf, y0, hz), (xf, y1, hz), (xf, y1, -hz), style(zone=zone), (sx, 0, 0))
            bez = style(alb='#0c0c0d')
            b.quad((xb, y1, -hz), (xb, y1, hz), (xf, y1, hz), (xf, y1, -hz), bez, (0, 1, 0))
            b.quad((xb, y0, -hz), (xb, y0, hz), (xf, y0, hz), (xf, y0, -hz), bez, (0, -1, 0))
            for s in (-1, 1):
                b.quad((xb - sx * 0.1, y0, s * hz), (xf, y0, s * hz), (xf, y1, s * hz), (xb - sx * 0.1, y1, s * hz), bez, (0, 0, s))
        # ---- lamps ----
        chrome = style(alb=CHROME)
        for sx in (1, -1):
            xe = sx * (HS + BULGE)
            b.lathe((xe - sx * 0.01, LAMP_Y, 0), (sx, 0, 0), [(0.11, 0.035), (0.15, 0.035), (0.16, 0.0)], 14, chrome)
            lens = style(alb='#cfcfcf', em=10.0) if sx > 0 else style(alb='#59595b')
            b.lathe((xe - sx * 0.01, LAMP_Y, 0), (sx, 0, 0), [(0.0, 0.045), (0.07, 0.04), (0.11, 0.03)], 14, lens)
            for sz in (-1, 1):
                for k in range(3):
                    z = sz * CLUSTER_Z[k]
                    x = sx * (HS + end_dx(abs(z)) + 0.004)
                    col = ('#cfcfc8', '#b8892a', '#9c1a1a')[k]
                    em = (2.4 if k == 0 else 0.0) if sx > 0 else (5.0 if k == 2 else 0.0)
                    b.lathe((x, CLUSTER_Y, z), (sx, 0, 0), [(0.0, 0.012), (0.03, 0.01), (0.042, 0.0)], 8, style(alb=col, em=em))
            # two stacked red lamps on the viewer's left of each end
            zl = sx * STACK_Z
            for y in STACK_Y:
                x = sx * (HS + end_dx(abs(zl)) + 0.005)
                b.lathe((x, y, zl), (sx, 0, 0), [(0.0, 0.012), (0.025, 0.01), (0.036, 0.0)], 8, style(alb='#9c1a1a', em=0.0 if sx > 0 else 4.3))
        # wiper on the front centre windscreen, driver's mirror on an arm at the front-left corner
        b.tube([(HS + BULGE + 0.012, 1.5, -0.2), (HS + BULGE + 0.012, 2.02, 0.1)], 0.012, 4, style(alb='#101010'))
        b.tube([(HS + 0.05, 2.05, -HW + 0.02), (HS + 0.16, 2.1, -HW - 0.16)], 0.012, 4, style(alb='#151515'))
        b.box((HS + 0.14, 1.98, -HW - 0.24), (HS + 0.17, 2.24, -HW - 0.1), style(alb='#1a1a1a'), bevel=0.01)
    # ---- trolley pole + rope (own coordinates, see tram/material.ts) ----
    b.raw.append(pole_chunk(6 if detail else 3))
    if detail:
        b.raw.append(rope_chunk())
    return b


def end_dx(z):
    """Bulge of the end outline at lateral position |z| (inverse of end_quarter)."""
    c = min(max(z / HW, 0.0), 1.0) ** (1 / 0.62)
    t = math.acos(c)
    return BULGE * math.sin(t) ** 0.72


def pole_chunk(sides):
    r = 0.03
    pos, nrm = [], []
    for k in range(sides):
        a0, a1 = 2 * math.pi * k / sides, 2 * math.pi * (k + 1) / sides
        ring = lambda a, x: ((x, math.cos(a) * r, math.sin(a) * r), (0, math.cos(a), math.sin(a)))
        quad = [ring(a0, 0), ring(a1, 0), ring(a1, POLE_LEN), ring(a0, POLE_LEN)]
        for i in (0, 1, 2, 0, 2, 3):
            pos.append(quad[i][0])
            nrm.append(quad[i][1])
    # harp at the tip
    x0, x1, s = POLE_LEN - 0.18, POLE_LEN + 0.06, 0.05
    faces = [
        ([(x0, -s, s), (x1, -s, s), (x1, s, s), (x0, s, s)], (0, 0, 1)),
        ([(x1, -s, -s), (x0, -s, -s), (x0, s, -s), (x1, s, -s)], (0, 0, -1)),
        ([(x0, s, s), (x1, s, s), (x1, s, -s), (x0, s, -s)], (0, 1, 0)),
        ([(x0, -s, -s), (x1, -s, -s), (x1, -s, s), (x0, -s, s)], (0, -1, 0)),
        ([(x1, -s, s), (x1, -s, -s), (x1, s, -s), (x1, s, s)], (1, 0, 0)),
        ([(x0, -s, -s), (x0, -s, s), (x0, s, s), (x0, s, -s)], (-1, 0, 0)),
    ]
    for q, n in faces:
        for i in (0, 1, 2, 0, 2, 3):
            pos.append(q[i])
            nrm.append(n)
    return raw_chunk(pos, nrm, ZONE_POLE, (0.2, 0.2, 0.21))


def rope_chunk():
    vs = [(t, side, 0.0) for t in (0.0, 0.5, 1.0) for side in (-1.0, 1.0)]
    pos = []
    for k in range(2):
        a = k * 2
        for i in (a, a + 1, a + 3, a, a + 3, a + 2):
            pos.append(vs[i])
    return raw_chunk(pos, [(0, 1, 0)] * len(pos), ZONE_ROPE, (0.76, 0.74, 0.72))


def interior():
    """Upper-deck saloon seen from inside (the ride camera).  `em` of non-emitting faces is filled by the light bake."""
    b = Builder()
    outer = make_loop(6)
    F = Frame(outer)

    def pos(u, v, d=0.0):
        x, z, nx, nz = outer.at(u)
        ins = WALL - d  # depth > 0 = towards the outside of the wall (the window reveal)
        y = v
        if v > 4.2 + 1e-6:
            k = (v - 4.2) / 0.1
            table = [(0.0, 4.2), (0.03, 4.33), (0.14, 4.42), (0.34, CEIL_Y)]
            i = min(int(k), len(table) - 2)
            t = k - i
            r = table[i][0] + (table[i + 1][0] - table[i][0]) * t
            y = table[i][1] + (table[i + 1][1] - table[i][1]) * t
            # roof / cove rings shrink towards the centre line (insetting along normals would fold at the tight end corners)
            x, z = x - nx * ins, z - nz * ins
            return (x * (1 - r / (HS + BULGE)), y, z * (1 - r / HW))
        return (x - nx * ins, y, z - nz * ins)

    alu = style(alb='#7f8f88')      # painted lower panels (grey-green)
    frame = style(alb='#34443f')    # window frames and posts (dark green)
    lining = style(alb='#d2cfbe')   # cream ceiling

    def cell(u, v):
        if v < UP_V[0] - 0.02:
            return alu
        if v > 4.2:
            return lining
        return frame

    wins = []
    for fu in (F.left, F.right):
        for (x0, x1) in UP_WIN:
            ua, ub = sorted((fu(x0), fu(x1)))
            wins.append({'u0': ua, 'u1': ub, 'v0': UP_V[0], 'v1': UP_V[1], 'r': 0.05, 'depth': WALL, 'st': None, 'frame': frame})
    for front in (True, False):
        for (z0, z1) in END_Z:
            ua, ub = sorted((F.end(z0, front), F.end(z1, front)))
            wins.append({'u0': ua, 'u1': ub, 'v0': END_UP_V[0], 'v1': END_UP_V[1], 'r': 0.08, 'depth': WALL, 'st': None, 'frame': frame})
    rows = [FLOOR_Y, 3.0, UP_V[0] - 0.04, 4.2, 4.3, 4.4, 4.5]
    b.shell(pos, outer.us(), rows, wins, cell, period=F.P, corner_seg=2, reveal=True, inside=True,
            cap_top=lining, cap_bottom=style(alb='#2a2b2d'))
    # transoms of the side windows
    for w in wins[:16]:
        v, h = UP_TRANSOM, 0.03
        pts = [pos(w['u0'], v - h / 2, WALL * 0.5), pos(w['u1'], v - h / 2, WALL * 0.5), pos(w['u1'], v + h / 2, WALL * 0.5), pos(w['u0'], v + h / 2, WALL * 0.5)]
        n = np.array(pos(w['u0'], v, 0.1)) - np.array(pos(w['u0'], v, 0.0))
        b.face([b.vert(p) for p in pts], frame, tuple(-n))
    # window sill ledge along both sides
    wood = style(alb='#5a2a1c')
    for s in (-1, 1):
        z0, z1 = s * (HW - WALL), s * (HW - WALL - 0.07)
        b.box((-HS, UP_V[0] - 0.05, min(z0, z1)), (HS, UP_V[0] - 0.02, max(z0, z1)), style(alb='#5a2a1c'))
    # ceiling light strips (emitters) and grab rails
    for zc in (-0.42, 0.42):
        b.box((-4.6, CEIL_Y - 0.03, zc - 0.035), (4.75, CEIL_Y - 0.004, zc + 0.035), style(alb='#f2f4ff', em=1.6), skip=('+y',))
    steel = style(alb='#a9adb0')
    for zc in (-0.22, 0.22):
        b.tube([(-4.4, CEIL_Y - 0.16, zc), (4.3, CEIL_Y - 0.16, zc)], 0.014, 5, steel)
        for x in (-4.0, -2.0, 0.0, 2.0, 4.0):
            b.tube([(x, CEIL_Y - 0.16, zc), (x, CEIL_Y - 0.01, zc)], 0.01, 4, steel)
    # seats: 2 + 1 rows facing forward, slatted benches at both ends
    seat = style(alb='#6a2e1c')
    leg = style(alb='#2a2b2d')

    def bench(x, z0, z1):
        sy = FLOOR_Y + 0.43
        b.box((x - 0.2, sy - 0.04, z0), (x + 0.22, sy, z1), seat, bevel=0.012)
        b.box((x - 0.25, sy - 0.02, z0), (x - 0.21, sy + 0.44, z1), seat, bevel=0.012)
        b.box((x - 0.15, FLOOR_Y, (z0 + z1) / 2 - 0.02), (x + 0.1, sy - 0.04, (z0 + z1) / 2 + 0.02), leg)
        # grab handle on the aisle corner of the seat back
        za = z0 if abs(z0) < abs(z1) else z1
        zb = za + (0.18 if za < (z0 + z1) / 2 else -0.18)
        b.tube([(x - 0.23, sy + 0.44, za), (x - 0.23, sy + 0.56, za), (x - 0.23, sy + 0.56, zb), (x - 0.23, sy + 0.44, zb)], 0.011, 4, steel)

    x = 3.35
    while x > -3.9:
        bench(x, 0.02, HW - WALL - 0.03)        # double seat on the right
        bench(x, -(HW - WALL - 0.03), -0.50)    # single seat on the left
        x -= 0.78
    # front bench under the windscreen (the camera's own seat) and a rear bench
    bench(EYE[0] - 0.06, -(HW - WALL - 0.05), HW - WALL - 0.05)
    # stanchions by the stairwells and stair rails (rear stairs on the left)
    for (sx, sz) in ((2.6, -0.5), (-0.5, 0.02), (-3.6, -0.5)):
        b.tube([(sx, FLOOR_Y, sz), (sx, CEIL_Y - 0.01, sz)], 0.016, 6, style(alb='#c9b040'))
    b.box((-4.75, FLOOR_Y, -(HW - WALL)), (-4.05, FLOOR_Y + 0.95, -0.2), style(alb='#b8c0c4'), bevel=0.02, skip=('-y',))
    # front ledge under the windscreen
    yl = END_UP_V[0] - 0.03
    b.face([b.vert(p) for p in ((HS - 0.02, yl, -HW + WALL), (HS - 0.02, yl, HW - WALL), (HS + 0.33, yl, 0.62), (HS + 0.33, yl, -0.62))], style(alb='#56655f'), (0, 1, 0))
    del wood
    return b
