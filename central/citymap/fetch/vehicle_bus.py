"""Double-deck bus (three-axle low-floor, 12.4 m) and public light bus (19-seat minibus, 7.2 m).

Sizes follow the client's vehicle bands (render/streets/vehicles.ts DECKER / MINIBUS) so the operator liveries,
displays and lettering painted by the shader land on the right panels:
  decker   12.4 x 2.5 m, body 0.30-4.35: lower panel to 1.35, lower glazing to 2.41, between decks to 3.32, upper glazing to 4.23
  minibus  7.2 x 2.1 m, body 0.30-2.5: glazing 1.05-1.95, coloured roof band above
Bonded glazing: the window bands are black with thin black pillars; panes are recessed 2 cm.
Local frame: x forward, y up from the road, z right (doors on the left).
"""
import math

import numpy as np

from vehicle_common import KIND_GLASS, ZONE_FIXED, ZONE_FRONT, ZONE_REAR, ZONE_ROOF, BoxFrame, Builder, style

BLACK = '#0a0b10'
DARK = '#141516'
KIND_DISPLAY = 5


def _body(b, F, pos, detail, bands, roof_rows, bottom):
    """bands: list of (v0, v1, windows, cell_style)."""
    seg = 2 if detail else 0
    for (v0, v1, wins, cell) in bands:
        b.shell(pos, F.loop.us(), [v0, v1], wins, cell, period=F.P, corner_seg=seg, reveal=detail)
    b.shell(pos, F.loop.us(), roof_rows, [], lambda u, v: style(zone=ZONE_ROOF), period=F.P, cap_top=style(zone=ZONE_ROOF))
    # underside
    b.shell(pos, F.loop.us(), [bottom - 0.001, bottom], [], lambda u, v: None, period=F.P, cap_bottom=style(alb='#0c0c0d'))


def _win(F, side, x0, x1, v0, v1, r, depth, kind=KIND_GLASS, frame_black=True, **kw):
    fu = F.left if side < 0 else F.right
    ua, ub = sorted((fu(x0), fu(x1)))
    um = (ua + ub) / 2
    w = {'u0': ua, 'u1': ub, 'v0': v0, 'v1': v1, 'r': r, 'depth': depth,
         'st': style(alb='#090b0e', zone=F.zone(um), kind=kind), 'frame': style(alb=BLACK) if frame_black else style(zone=F.zone(um))}
    w.update(kw)
    return w


def _arch(F, side, x, r_wheel, bottom, detail):
    fu = F.left if side < 0 else F.right
    half = r_wheel + 0.12
    ua, ub = sorted((fu(x - half), fu(x + half)))
    top = r_wheel * 2 + 0.14
    return {'u0': ua, 'u1': ub, 'v0': bottom, 'v1': top, 'r': [0.0, 0.0, half * 0.82, half * 0.82], 'seg': 4 if detail else 1,
            'depth': 0.36 if detail else 0.0, 'st': style(alb='#070708'), 'frame': style(alb='#0b0b0c')}


def _wheels(b, axles, hw, r, width, detail, lug='#8f9093'):
    tyre, rim, hub = style(alb='#1a1a1c'), style(alb=lug), style(alb='#5d5e61')
    for x in axles:
        for s in (-1, 1):
            b.wheel((x, r, s * (hw - 0.005)), s, r, width, tyre, rim, hub, segs=16 if detail else 6, rim_r=0.6, detail=detail)


def _normal(pos, u, v):
    return tuple(np.array(pos(u, v, 0.0)) - np.array(pos(u, v, 0.1)))


def _panel(b, pos, u0, u1, v0, v1, d, st):
    pts = [pos(u0, v0, d), pos(u1, v0, d), pos(u1, v1, d), pos(u0, v1, d)]
    b.face([b.vert(p) for p in pts], st, _normal(pos, (u0 + u1) / 2, (v0 + v1) / 2))


def _lamp(b, pos, u, v, r, st, ring=None, segs=10):
    """Round lamp lying on the body surface at (u, v)."""
    c = np.array(pos(u, v, 0.0))
    n = np.array(_normal(pos, u, v))
    n = n / np.linalg.norm(n)
    if ring is not None:
        b.lathe(tuple(c - n * 0.01), tuple(n), [(r, 0.03), (r * 1.22, 0.03), (r * 1.3, 0.0)], segs, ring)
    b.lathe(tuple(c - n * 0.01), tuple(n), [(0.0, 0.04), (r * 0.6, 0.036), (r, 0.025)], segs, st)


# ---------------------------------------------------------------------------------------------------------------
# double-decker
# ---------------------------------------------------------------------------------------------------------------
D_L, D_HW = 12.4, 1.25
D_Y = (0.30, 1.35, 2.41, 3.32, 4.23, 4.35)
D_AXLES = (3.55, -2.35, -3.85)
D_WHEEL_R = 0.5
D_HEAD = (6.2, 0.8, 0.95)
D_TAIL = (6.2, 1.0, 0.95)


def decker_deform(x, y, z):
    """Front rake: the lower windscreen leans a little, the upper deck front more, the roof edge rolls back."""
    w = min(max((x - 4.4) / 1.8, 0.0), 1.0)
    w = w * w * (3 - 2 * w)
    prof = [(0.0, 0.03), (0.9, 0.035), (1.35, 0.02), (2.41, -0.05), (3.32, -0.09), (4.23, -0.26), (4.4, -0.36)]
    dx = prof[-1][1]
    for (y0, d0), (y1, d1) in zip(prof, prof[1:]):
        if y <= y1:
            t = min(max((y - y0) / (y1 - y0), 0.0), 1.0)
            dx = d0 + (d1 - d0) * t
            break
    # rear: slight roll-in at the roof
    wr = min(max((-x - 5.2) / 1.0, 0.0), 1.0)
    dr = 0.06 * max(y - 3.4, 0.0) / 0.95
    return (x + dx * w + dr * wr, y, z)


def decker(detail):
    b = Builder()
    F = BoxFrame(D_L, D_HW, 0.5, 0.2, 4 if detail else 2)
    y0, y1, y2, y3, y4, y5 = D_Y
    depth = 0.022 if detail else 0.0

    def pos(u, v, d=0.0):
        x, z, nx, nz = F.loop.at(u)
        ins = d
        y = v
        if v < 0.5:
            ins += 0.02 * (0.5 - v) / 0.2
        if v > 2.41:
            ins += 0.025 * min((v - 2.41) / 1.8, 1.0)
        if v > y4 + 1e-6:
            k = (v - y4) / 0.1
            table = [(0.0, y4), (0.035, 4.30), (0.11, 4.34), (0.26, y5 + 0.01)]
            i = min(int(k), len(table) - 2)
            t = k - i
            r = table[i][0] + (table[i + 1][0] - table[i][0]) * t
            y = table[i][1] + (table[i + 1][1] - table[i][1]) * t
            x, z = x - nx * ins, z - nz * ins
            return (x * (1 - r / (D_L / 2)), y, z * (1 - r / D_HW))
        return (x - nx * ins, y, z - nz * ins)

    paint = lambda u: style(zone=F.zone(u))
    black = style(alb=BLACK)

    def lower_cell(u, v):
        if 1.38 < v < 2.40 and F.zone(u) != ZONE_REAR:
            return black
        return paint(u)

    def upper_cell(u, v):
        if 3.35 < v < 4.20 and F.zone(u) != ZONE_REAR:
            return black
        return paint(u)

    lv = (1.42, 2.35)
    low = []
    # offside (right): driver's window, then seven panes
    low.append(_win(F, 1, 4.45, 5.55, 1.5, 2.33, 0.05, depth))
    xs = [4.2, 2.8, 1.4, 0.0, -1.4, -2.8, -4.2, -5.6]
    for a, c in zip(xs, xs[1:]):
        low.append(_win(F, 1, c + 0.04, a - 0.04, lv[0], lv[1], 0.05, depth))
    # kerb side (left): front door, pane, exit door, panes
    doors = [(4.35, 5.55), (0.25, 1.45)]
    for (a, c) in doors:
        low.append(_win(F, -1, a, c, 0.40, 2.36, 0.04, 0.045 if detail else 0.0, kind=0, st=style(alb='#0d0e10')))
    for (a, c) in ((2.85, 4.2), (1.6, 2.72), (-1.3, 0.1), (-2.7, -1.4), (-4.1, -2.8), (-5.6, -4.2)):
        low.append(_win(F, -1, a + 0.04, c - 0.04, lv[0], lv[1], 0.05, depth))
    if not detail:
        # far model: one glazed strip per run of panes (pillars are below a pixel), same heights everywhere
        low = [_win(F, 1, -5.56, 5.55, lv[0], lv[1], 0.0, 0.0), _win(F, -1, 1.6, 4.16, lv[0], lv[1], 0.0, 0.0), _win(F, -1, -5.56, 0.1, lv[0], lv[1], 0.0, 0.0)]
        for (a, c) in doors:
            low.append(_win(F, -1, a, c, 0.40, lv[1], 0.0, 0.0, kind=0, st=style(alb='#0d0e10')))
    for s in (-1, 1):
        for x in D_AXLES:
            low.append(_arch(F, s, x, D_WHEEL_R, y0, detail))
    # windscreen wrapping both front corners; rear window; engine grille
    low.append({'u0': F.left(5.66), 'u1': F.right(5.62), 'v0': 1.40 if detail else lv[0], 'v1': 2.36 if detail else lv[1], 'r': 0.08, 'depth': depth, 'st': style(alb='#090b0e', zone=ZONE_FRONT, kind=KIND_GLASS), 'frame': black})
    ra, rb = sorted((F.end(0.85, False), F.end(-0.85, False)))
    low.append({'u0': ra, 'u1': rb, 'v0': 1.55 if detail else lv[0], 'v1': 2.3 if detail else lv[1], 'r': 0.06, 'depth': depth, 'st': style(alb='#090b0e', zone=ZONE_REAR, kind=KIND_GLASS), 'frame': black})
    ga, gb = sorted((F.end(0.9, False), F.end(-0.9, False)))
    if detail:
        low.append({'u0': ga, 'u1': gb, 'v0': 0.52, 'v1': 1.22, 'r': 0.04, 'depth': 0.03, 'st': style(alb='#111214'), 'frame': style(alb='#0c0c0d')})

    uv = (3.40, 4.16)
    up = []
    xs = [5.37, 3.98, 2.59, 1.2, -0.19, -1.58, -2.97, -4.36, -5.75]
    for s in (-1, 1):
        if not detail:
            up.append(_win(F, s, -5.71, 5.33, uv[0], uv[1], 0.0, 0.0))
            continue
        for a, c in zip(xs, xs[1:]):
            up.append(_win(F, s, c + 0.04, a - 0.04, uv[0], uv[1], 0.05, depth))
    up.append({'u0': F.left(5.5), 'u1': F.right(5.5), 'v0': 3.38 if detail else uv[0], 'v1': 4.17 if detail else uv[1], 'r': 0.1, 'depth': depth, 'st': style(alb='#090b0e', zone=ZONE_FRONT, kind=KIND_GLASS), 'frame': black})
    ra, rb = sorted((F.end(0.9, False), F.end(-0.9, False)))
    up.append({'u0': ra, 'u1': rb, 'v0': 3.5 if detail else uv[0], 'v1': 4.1 if detail else uv[1], 'r': 0.06, 'depth': depth, 'st': style(alb='#090b0e', zone=ZONE_REAR, kind=KIND_GLASS), 'frame': black})

    roof_rows = [y4 + 0.1 * k for k in range(4)] if detail else [y4, y4 + 0.3]
    _body(b, F, pos, detail, [(y0, y2, low, lower_cell), (y2, y3, [], lambda u, v: paint(u)), (y3, y4, up, upper_cell)], roof_rows, y0)
    # door leaves (glass almost full height)
    for (a, c) in doors:
        w = (c - a) / 2
        for k in range(2):
            ua, ub = sorted((F.left(a + k * w + 0.05), F.left(a + (k + 1) * w - 0.05)))
            _panel(b, pos, ua, ub, 0.56, 2.28 if detail else 2.3, 0.035 if detail else -0.004, style(alb='#090b0e', zone=F.zone(ua), kind=KIND_GLASS))
    _wheels(b, D_AXLES, D_HW, D_WHEEL_R, 0.3, detail)
    if detail:
        # seam mouldings between the bands (thin black gaskets)
        ov = Builder()
        b.overlays.append(ov)
        for v in (y2, y3):
            def mpos(u, vv, d=0.0, v=v):
                k = round((vv - v) / 0.01)
                return pos(u, v + (-0.022, -0.012, 0.012, 0.022)[k], d + (0.0, -0.008, -0.008, 0.0)[k])
            ov.shell(mpos, F.loop.us(), [v, v + 0.01, v + 0.02, v + 0.03], [], lambda u, vv: style(alb='#101113'), period=F.P)
        # head lamps: two round lamps per side in the front corners, tail lamp columns, plates
        chrome = style(alb='#8f9194')
        for s in (-1, 1):
            for k, (z, y, r, em) in enumerate(((0.98, 0.8, 0.085, 9.0), (0.78, 0.8, 0.075, 3.0), (1.08, 0.62, 0.05, 0.0))):
                _lamp(b, pos, F.end(s * z, True), y, r, style(alb='#d6d6d0' if k < 2 else '#b8892a', em=em), chrome)
            for k, (y, col, em) in enumerate(((1.08, '#9c1a1a', 5.0), (0.9, '#9c1a1a', 5.0), (0.72, '#b8892a', 0.0), (0.56, '#cfcfc8', 0.0))):
                _lamp(b, pos, F.end(s * 1.02, False), y, 0.07, style(alb=col, em=em), style(alb='#151515'), segs=8)
            # high-level brake / marker lamps at the upper rear corners
            _lamp(b, pos, F.end(s * 1.05, False), 3.9, 0.05, style(alb='#9c1a1a', em=3.0), None, segs=6)
        _panel(b, pos, F.end(-0.26, True), F.end(0.26, True), 0.48, 0.62, -0.006, style(alb='#d9d9d2'))
        _panel(b, pos, F.end(0.26, False), F.end(-0.26, False), 0.62, 0.76, -0.006, style(alb='#c9a81c'))
        # mirrors: arms from the upper front corners
        for s in (-1, 1):
            zc = s * (D_HW + 0.02)
            b.tube([(5.72, 3.05, zc), (6.0, 3.0, zc + s * 0.28), (6.02, 2.55, zc + s * 0.3)], 0.022, 5, style(alb='#101010'))
            b.box((5.98, 2.12, zc + s * 0.3 - 0.11), (6.07, 2.56, zc + s * 0.3 + 0.11), style(alb='#0e0e0f'), bevel=0.03)
        # wipers
        for s in (-1, 1):
            b.tube([(6.19, 1.42, s * 0.5), (6.15, 1.95, s * 0.5 - 0.42)], 0.014, 4, style(alb='#0b0b0b'))
        # roof hatches and rear air-conditioning pod
        b.box((-5.6, y5 - 0.02, -0.8), (-3.4, y5 + 0.1, 0.8), style(zone=ZONE_ROOF), bevel=0.04, skip=('-y',))
        for x in (-0.8, 2.6):
            b.box((x - 0.4, y5 - 0.02, -0.35), (x + 0.4, y5 + 0.045, 0.35), style(alb='#2c2d2f'), bevel=0.02, skip=('-y',))
    return b, F, pos


# ---------------------------------------------------------------------------------------------------------------
# public light bus
# ---------------------------------------------------------------------------------------------------------------
M_L, M_HW = 7.2, 1.05
M_Y = (0.30, 1.05, 1.95, 2.50, 2.58)
M_AXLES = (2.3, -1.75)
M_WHEEL_R = 0.37
M_SIGN = {'x': 2.62, 'y': 2.69, 'h': 0.26, 'w': 1.5}
M_HEAD = (3.6, 0.75, 0.8)
M_TAIL = (3.6, 0.95, 0.8)


def minibus_deform(x, y, z):
    w = min(max((x - 1.9) / 1.7, 0.0), 1.0)
    w = w * w * (3 - 2 * w)
    prof = [(0.0, -0.06), (0.45, 0.0), (0.95, 0.0), (1.05, -0.03), (1.95, -0.42), (2.5, -0.6), (2.6, -0.7)]
    dx = prof[-1][1]
    for (y0, d0), (y1, d1) in zip(prof, prof[1:]):
        if y <= y1:
            t = min(max((y - y0) / (y1 - y0), 0.0), 1.0)
            dx = d0 + (d1 - d0) * t
            break
    wr = min(max((-x - 3.0) / 0.6, 0.0), 1.0)
    dr = 0.05 * max(y - 1.1, 0.0) / 1.4
    return (x + dx * w + dr * wr, y, z)


def minibus(detail):
    b = Builder()
    F = BoxFrame(M_L, M_HW, 0.38, 0.18, 4 if detail else 2)
    y0, y1, y2, y3, y4 = M_Y
    depth = 0.02 if detail else 0.0

    def pos(u, v, d=0.0):
        x, z, nx, nz = F.loop.at(u)
        ins = d
        y = v
        if v < 0.5:
            ins += 0.03 * (0.5 - v) / 0.2
        if v > 1.05:
            ins += 0.05 * min((v - 1.05) / 1.45, 1.0)
        if v > y3 + 1e-6:
            k = (v - y3) / 0.1
            table = [(0.0, y3), (0.04, 2.545), (0.12, 2.575), (0.26, y4 + 0.005)]
            i = min(int(k), len(table) - 2)
            t = k - i
            r = table[i][0] + (table[i + 1][0] - table[i][0]) * t
            y = table[i][1] + (table[i + 1][1] - table[i][1]) * t
            x, z = x - nx * ins, z - nz * ins
            return (x * (1 - r / (M_L / 2)), y, z * (1 - r / M_HW))
        return (x - nx * ins, y, z - nz * ins)

    paint = lambda u: style(zone=F.zone(u))
    wv = (1.1, 1.9)
    wins = []
    # kerb side: cab window, door, panes
    wins.append(_win(F, -1, 2.12, 2.98, wv[0], wv[1], 0.06, depth, frame_black=False))
    door = (1.0, 1.82)
    wins.append(_win(F, -1, door[0], door[1], 0.42, 2.0, 0.04, 0.04 if detail else 0.0, kind=0, st=style(alb='#111214'), frame_black=False))
    for (a, c) in ((-0.28, 0.9), (-1.52, -0.38), (-2.76, -1.62), (-3.36, -2.86)):
        wins.append(_win(F, -1, a, c, wv[0], wv[1], 0.06, depth, frame_black=False))
    # offside: driver's window, panes
    for (a, c) in ((2.12, 2.98), (0.82, 2.0), (-0.42, 0.72), (-1.66, -0.52), (-2.9, -1.76), (-3.36, -3.0)):
        wins.append(_win(F, 1, a, c, wv[0], wv[1], 0.06, depth, frame_black=False))
    for s in (-1, 1):
        for x in M_AXLES:
            wins.append(_arch(F, s, x, M_WHEEL_R, y0, detail))
    wins.append({'u0': F.left(3.14), 'u1': F.right(3.14), 'v0': 1.12, 'v1': 1.97, 'r': 0.1, 'depth': depth, 'st': style(alb='#090b0e', zone=ZONE_FRONT, kind=KIND_GLASS), 'frame': style(alb=BLACK)})
    ra, rb = sorted((F.end(0.8, False), F.end(-0.8, False)))
    wins.append({'u0': ra, 'u1': rb, 'v0': 1.2, 'v1': 1.9, 'r': 0.08, 'depth': depth, 'st': style(alb='#090b0e', zone=ZONE_REAR, kind=KIND_GLASS), 'frame': style(alb=BLACK)})
    roof_rows = [y3 + 0.1 * k for k in range(4)] if detail else [y3, y3 + 0.3]
    _body(b, F, pos, detail, [(y0, y3, wins, lambda u, v: paint(u))], roof_rows, y0)
    w = (door[1] - door[0]) / 2
    for k in range(2):
        ua, ub = sorted((F.left(door[0] + k * w + 0.05), F.left(door[0] + (k + 1) * w - 0.05)))
        _panel(b, pos, ua, ub, 0.95, 1.9, 0.03 if detail else -0.004, style(alb='#090b0e', zone=F.zone(ua), kind=KIND_GLASS))
    _wheels(b, M_AXLES, M_HW, M_WHEEL_R, 0.24, detail, lug='#a5a6a8')
    # roof sign: LED face to the front, shell in the roof colour
    s = M_SIGN
    xf = s['x']
    b.quad((xf, s['y'] - s['h'] / 2, -s['w'] / 2), (xf, s['y'] - s['h'] / 2, s['w'] / 2), (xf, s['y'] + s['h'] / 2, s['w'] / 2), (xf, s['y'] + s['h'] / 2, -s['w'] / 2),
           style(alb='#050505', zone=ZONE_FRONT, kind=KIND_DISPLAY), (1, 0, 0))
    b.box((xf - 0.3, s['y'] - s['h'] / 2 - 0.02, -s['w'] / 2 - 0.02), (xf - 0.001, s['y'] + s['h'] / 2 + 0.02, s['w'] / 2 + 0.02), style(zone=ZONE_ROOF), skip=('-y',))
    if detail:
        chrome = style(alb='#8f9194')
        for sd in (-1, 1):
            # rectangular head lamps with a round main beam, indicators, tail lamps
            _lamp(b, pos, F.end(sd * 0.8, True), 0.75, 0.085, style(alb='#d6d6d0', em=9.0), chrome)
            _lamp(b, pos, F.end(sd * 0.6, True), 0.75, 0.06, style(alb='#d6d6d0', em=2.0), chrome)
            _lamp(b, pos, F.end(sd * 0.95, True), 0.75, 0.04, style(alb='#b8892a'), None, segs=6)
            for k, (y, col, em) in enumerate(((1.02, '#9c1a1a', 5.0), (0.86, '#b8892a', 0.0), (0.7, '#cfcfc8', 0.0))):
                _lamp(b, pos, F.end(sd * 0.84, False), y, 0.06, style(alb=col, em=em), style(alb='#151515'), segs=8)
            zc = sd * (M_HW + 0.01)
            b.tube([(2.75, 1.5, zc), (3.0, 1.55, zc + sd * 0.2)], 0.016, 4, style(alb='#101010'))
            b.box((2.96, 1.38, zc + sd * 0.2 - 0.07), (3.02, 1.72, zc + sd * 0.2 + 0.07), style(alb='#0e0e0f'), bevel=0.02)
        # grille, bumpers, plates
        _panel(b, pos, F.end(-0.5, True), F.end(0.5, True), 0.82, 0.98, -0.004, style(alb='#1a1b1d'))
        _panel(b, pos, F.end(-0.85, True), F.end(0.85, True), 0.34, 0.56, -0.012, style(alb='#2a2b2e'))
        _panel(b, pos, F.end(0.85, False), F.end(-0.85, False), 0.34, 0.56, -0.012, style(alb='#2a2b2e'))
        _panel(b, pos, F.end(-0.24, True), F.end(0.24, True), 0.4, 0.52, -0.016, style(alb='#d9d9d2'))
        _panel(b, pos, F.end(0.24, False), F.end(-0.24, False), 0.6, 0.72, -0.006, style(alb='#c9a81c'))
        # roof air-conditioning unit
        b.box((-1.9, y4 - 0.03, -0.72), (0.1, y4 + 0.2, 0.72), style(alb='#d8d6cc'), bevel=0.05, skip=('-y',))
        b.tube([(3.0, 1.14, -0.45), (2.86, 1.6, -0.05)], 0.012, 4, style(alb='#0b0b0b'))
    return b, F, pos


def build(emit, want):
    views = lambda L: [('front', (L * 1.05, 2.6, -L * 0.75), (0.5, 1.6, 0), False), ('rear', (-L * 1.05, 3.2, L * 0.75), (-0.5, 1.4, 0), False),
                       ('side', (0, 2.0, -L * 1.45), (0, 1.8, 0), False), ('close', (L / 2 + 2.2, 1.5, -3.0), (L / 2 - 1.2, 1.3, 0), False)]
    if want('bus'):
        ex = {'len': D_L, 'halfWidth': D_HW, 'head': D_HEAD, 'tail': D_TAIL, 'y': D_Y}
        for nm, det in (('bus-near', True), ('bus-far', False)):
            b, _f, _p = decker(det)
            emit(nm, b, ex, views(D_L) if det else [('side', (5, 2.4, -16), (0, 2, 0), False)], paint=(0.78, 0.66, 0.05), deform=decker_deform, ao_samples=48 if det else 24)
    if want('minibus'):
        ex = {'len': M_L, 'halfWidth': M_HW, 'head': M_HEAD, 'tail': M_TAIL, 'y': M_Y, 'sign': [M_SIGN['x'], M_SIGN['y'], M_SIGN['h'], M_SIGN['w']]}
        for nm, det in (('minibus-near', True), ('minibus-far', False)):
            b, _f, _p = minibus(det)
            emit(nm, b, ex, views(M_L) if det else [('side', (3, 1.6, -10), (0, 1.2, 0), False)], paint=(0.9, 0.85, 0.68), deform=minibus_deform, ao_samples=48 if det else 24)


_ = (math, ZONE_FIXED)
