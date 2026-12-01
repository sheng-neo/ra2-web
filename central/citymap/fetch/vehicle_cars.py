"""Hong Kong urban taxi (Toyota Comfort three-box saloon) and private cars (saloon, MPV, light van).

Each body is lofted from key stations (rear to front), subdivided once (Catmull-Clark) for round shoulders and
corners, then every window island is inset on its own (rubber frame, pillars) and details are projected onto the
skin (lamps, grille, plates, shut lines).  The far model is the unsubdivided cage with fewer stations.
Local frame: x forward, y up from the road, z right.
"""
import math

import bmesh

from vehicle_common import KIND_GLASS, ZONE_FIXED, ZONE_FRONT, ZONE_LEFT, ZONE_REAR, ZONE_RIGHT, ZONE_ROOF, Builder, style

KIND_SIGN = 4
RUBBER = '#0a0a0b'

# key stations: (x, w_low, y_belt, w_belt, y_rail, w_rail, y_top); see module docstring.  roles mark greenhouse stations.
TAXI = {
    'name': 'taxi', 'sill': 0.2, 'wheel_r': 0.315, 'wheel_w': 0.19, 'axles': (1.42, -1.36), 'arch': 0.385,
    'stations': [
        (-2.30, 0.79, 0.88, 0.75, 0.94, 0.62, 0.95),
        (-2.20, 0.835, 0.93, 0.80, 0.97, 0.70, 0.985),
        (-1.42, 0.85, 0.95, 0.83, 0.985, 0.74, 1.00),
        (-0.80, 0.85, 0.95, 0.83, 1.44, 0.64, 1.50),
        (-0.12, 0.85, 0.95, 0.83, 1.46, 0.64, 1.52),
        (0.52, 0.85, 0.95, 0.83, 1.44, 0.63, 1.50),
        (1.22, 0.85, 0.95, 0.83, 0.975, 0.76, 0.99),
        (2.08, 0.84, 0.80, 0.80, 0.83, 0.68, 0.845),
        (2.24, 0.82, 0.76, 0.78, 0.79, 0.64, 0.80),
        (2.30, 0.78, 0.72, 0.73, 0.74, 0.58, 0.75),
    ],
    # station indices: trunk front, roof rear, B pillar, roof front, cowl
    'green': (2, 3, 4, 5, 6), 'c_pillar_glass': False, 'rear_side_glass': True,
    'head': (2.30, 0.66, 0.62), 'tail': (2.30, 0.80, 0.62), 'sign': (0.2, 1.50, 0.45, 0.17, 0.16),
    'rim': '#b9bcc0', 'seams': (1.05, -0.12, -1.02), 'mirror': (1.05, 1.0),
    'lamp_y': (0.58, 0.72), 'lamp_z': (0.36, 0.70), 'tail_y': (0.70, 0.88), 'tail_z': (0.40, 0.71), 'grille': (0.33, 0.57, 0.70),
}
SEDAN = {
    'name': 'car', 'sill': 0.19, 'wheel_r': 0.33, 'wheel_w': 0.21, 'axles': (1.40, -1.32), 'arch': 0.40,
    'stations': [
        (-2.30, 0.80, 0.90, 0.76, 0.96, 0.62, 0.98),
        (-2.18, 0.87, 0.97, 0.84, 1.02, 0.72, 1.04),
        (-1.75, 0.895, 0.97, 0.87, 1.04, 0.74, 1.07),
        (-0.95, 0.90, 0.95, 0.875, 1.37, 0.64, 1.42),
        (-0.15, 0.90, 0.94, 0.875, 1.40, 0.65, 1.455),
        (0.50, 0.90, 0.93, 0.875, 1.36, 0.63, 1.42),
        (1.38, 0.90, 0.91, 0.875, 0.93, 0.78, 0.95),
        (2.05, 0.88, 0.76, 0.84, 0.78, 0.70, 0.80),
        (2.24, 0.84, 0.70, 0.80, 0.72, 0.64, 0.73),
        (2.30, 0.79, 0.66, 0.74, 0.68, 0.58, 0.69),
    ],
    'green': (2, 3, 4, 5, 6), 'c_pillar_glass': True, 'rear_side_glass': True,
    'head': (2.30, 0.66, 0.66), 'tail': (2.30, 0.84, 0.66), 'sign': None,
    'rim': '#9b9ea3', 'seams': (1.08, -0.15, -1.0), 'mirror': (1.12, 0.96),
    'lamp_y': (0.57, 0.66), 'lamp_z': (0.34, 0.71), 'tail_y': (0.78, 0.9), 'tail_z': (0.30, 0.72), 'grille': (0.30, 0.42, 0.55),
}
MPV = {
    'name': 'mpv', 'sill': 0.2, 'wheel_r': 0.34, 'wheel_w': 0.22, 'axles': (1.50, -1.45), 'arch': 0.41,
    'stations': [
        (-2.45, 0.86, 1.02, 0.84, 1.70, 0.66, 1.75),
        (-2.36, 0.90, 1.03, 0.88, 1.76, 0.70, 1.82),
        (-1.90, 0.925, 1.03, 0.90, 1.78, 0.72, 1.85),
        (-0.90, 0.925, 1.02, 0.90, 1.79, 0.72, 1.86),
        (0.20, 0.925, 1.01, 0.90, 1.78, 0.71, 1.85),
        (0.95, 0.925, 1.00, 0.90, 1.70, 0.68, 1.77),
        (1.78, 0.92, 1.00, 0.89, 1.04, 0.80, 1.07),
        (2.26, 0.90, 0.92, 0.86, 0.95, 0.74, 0.97),
        (2.40, 0.86, 0.84, 0.82, 0.87, 0.68, 0.89),
        (2.45, 0.81, 0.78, 0.76, 0.81, 0.60, 0.82),
    ],
    'green': (1, 2, 4, 5, 6), 'c_pillar_glass': True, 'rear_side_glass': True, 'tailgate': True,
    'head': (2.45, 0.78, 0.70), 'tail': (2.45, 0.92, 0.72), 'sign': None,
    'rim': '#a4a7ab', 'seams': (1.5, 0.3, -1.0), 'mirror': (1.5, 1.08),
    'lamp_y': (0.66, 0.76), 'lamp_z': (0.38, 0.73), 'tail_y': (1.02, 1.4), 'tail_z': (0.56, 0.7), 'grille': (0.34, 0.42, 0.74),
}
VAN = {
    'name': 'van', 'sill': 0.22, 'wheel_r': 0.33, 'wheel_w': 0.2, 'axles': (1.55, -1.5), 'arch': 0.40,
    'stations': [
        (-2.50, 0.87, 1.05, 0.85, 1.88, 0.68, 1.93),
        (-2.42, 0.90, 1.05, 0.88, 1.93, 0.72, 1.98),
        (-1.90, 0.925, 1.05, 0.90, 1.94, 0.74, 2.00),
        (-0.60, 0.925, 1.05, 0.90, 1.94, 0.74, 2.00),
        (0.72, 0.925, 1.05, 0.90, 1.94, 0.74, 2.00),
        (1.50, 0.925, 1.05, 0.90, 1.90, 0.72, 1.96),
        (2.22, 0.92, 1.05, 0.89, 1.10, 0.80, 1.13),
        (2.40, 0.90, 0.98, 0.85, 1.02, 0.74, 1.04),
        (2.47, 0.87, 0.88, 0.82, 0.92, 0.68, 0.94),
        (2.50, 0.82, 0.80, 0.76, 0.84, 0.60, 0.86),
    ],
    'green': (1, 2, 4, 5, 6), 'c_pillar_glass': False, 'rear_side_glass': False, 'tailgate': True,
    'head': (2.50, 0.80, 0.70), 'tail': (2.50, 0.9, 0.74), 'sign': None,
    'rim': '#c4c6c8', 'seams': (2.0, 0.72, -0.6), 'mirror': (2.05, 1.12),
    'lamp_y': (0.66, 0.78), 'lamp_z': (0.42, 0.74), 'tail_y': (0.8, 1.25), 'tail_z': (0.66, 0.8), 'grille': (0.36, 0.5, 0.64),
}


def _lerp_station(stations, x):
    for a, c in zip(stations, stations[1:]):
        if a[0] <= x <= c[0]:
            t = (x - a[0]) / (c[0] - a[0])
            return tuple(a[k] + (c[k] - a[k]) * t for k in range(7))
    raise ValueError(x)


def _ring(P, st, with_arch=True):
    x, w_low, y_belt, w_belt, y_rail, w_rail, y_top = st
    sill = P['sill']
    yb = sill
    if with_arch:
        for xa in P['axles']:
            dx = abs(x - xa)
            if dx < P['arch']:
                yb = max(yb, P['wheel_r'] + math.sqrt(P['arch'] ** 2 - dx * dx))
    # the end stations tuck the sill up (bumper undercut)
    end = min(abs(x - P['stations'][0][0]), abs(x - P['stations'][-1][0]))
    if end < 0.12:
        yb = max(yb, sill + 0.12 * (1 - end / 0.12))
    y1 = max(sill + 0.3 * (y_belt - sill), yb + 0.05)
    y_belt = max(y_belt, y1 + 0.05)
    half = [
        (w_low - 0.035, yb),
        (w_low, y1),
        (w_belt, y_belt),
        (w_rail, max(y_rail, y_belt + 0.01)),
        (w_rail * 0.5, y_top - 0.006),
        (0.0, y_top),
    ]
    ring = [(x, y, -z) for (z, y) in half] + [(x, y, z) for (z, y) in reversed(half[:-1])]
    return ring


def car(P, detail):
    cage = Builder()
    xs = [s[0] for s in P['stations']]
    key_x = list(xs)
    for xa in P['axles']:
        offs = (-P['arch'], -P['arch'] * 0.62, 0.0, P['arch'] * 0.62, P['arch']) if detail else (-P['arch'] - 0.03, 0.0, P['arch'] + 0.03)
        for o in offs:
            x = xa + o
            if all(abs(x - q) > 0.07 for q in xs):
                xs.append(x)
    xs.sort()
    rings = [_ring(P, _lerp_station(P['stations'], x)) for x in xs]
    grid = [[cage.vert(p) for p in ring] for ring in rings]
    n = len(rings[0])  # 11
    g = P['green']
    kx = lambda i: key_x[i]
    trunk_x, roofr_x, b_x, rooff_x, cowl_x = (kx(i) for i in g)
    glass = lambda isl: dict(style(alb='#07090c', zone=-1, kind=KIND_GLASS), isl=isl)
    body = dict(style(zone=-1), isl=0)
    crease = cage.bm.edges.layers.float.new('crease_edge')

    def cell_style(i, j):
        xm = (xs[i] + xs[i + 1]) / 2
        jj = j if j < 5 else 9 - j          # mirrored row index 0..4 (0 = sill..side, 4 = quarter..centre)
        side = -1 if j < 5 else 1
        if j == n - 1:
            return dict(style(alb='#0b0b0c'), isl=0) if detail else None  # underside
        if jj >= 3:                         # top strips (rail..quarter..centre)
            if rooff_x < xm < cowl_x:
                return glass(1)
            if trunk_x < xm < roofr_x:
                return glass(2) if not P.get('tailgate') else body
            return body
        if jj == 2:                         # belt..rail: side glazing
            if b_x < xm < cowl_x:
                return glass(3 if side < 0 else 4)
            if roofr_x < xm < b_x and P['rear_side_glass']:
                return glass(5 if side < 0 else 6)
            if trunk_x < xm < roofr_x and P['c_pillar_glass']:
                return glass(7 if side < 0 else 8)
            return body
        return body

    faces = []
    for i in range(len(xs) - 1):
        for j in range(n):
            st = cell_style(i, j)
            if st is None:
                continue
            a, c = grid[i][j], grid[i][(j + 1) % n]
            d, e = grid[i + 1][(j + 1) % n], grid[i + 1][j]
            f = cage.face([a, c, d, e], st)
            if f is None:
                continue
            f[cage.l_isl] = st['isl']
            faces.append(f)
    # end caps
    rear_st = dict(style(zone=-1), isl=0)
    fr = cage.face(list(reversed(grid[0])), rear_st)
    ff = cage.face(grid[-1], rear_st)
    if P.get('tailgate'):
        pass
    bmesh.ops.recalc_face_normals(cage.bm, faces=cage.bm.faces[:])
    # keep the sill / arch lips and the end faces fairly crisp
    cage.bm.edges.ensure_lookup_table()
    for e in cage.bm.edges:
        ys = [v.co.y for v in e.verts]
        low = all(abs(abs(v.co.z) - (_lerp_station(P['stations'], min(max(v.co.x, xs[0]), xs[-1]))[1] - 0.035)) < 1e-3 for v in e.verts)
        if low and abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-4:
            e[crease] = 0.7
        del ys
    for f in (fr, ff):
        if f is not None:
            for e in f.edges:
                e[crease] = max(e[crease], 0.5)
    # shoulder (belt row) and roof rail run crisp along the car
    for i in range(len(xs) - 1):
        for j, k in ((2, P.get('belt_crease', 0.55)), (8, P.get('belt_crease', 0.55)), (3, 0.3), (7, 0.3)):
            e = cage.bm.edges.get((grid[i][j], grid[i + 1][j]))
            if e is not None:
                e[crease] = max(e[crease], k)
    b = cage.subdivided(1) if detail else cage
    bm = b.bm
    if detail:
        # inset every window island: rubber frame, slightly recessed glass
        isl_ids = sorted(set(f[b.l_isl] for f in bm.faces) - {0})
        for k in isl_ids:
            fs = [f for f in bm.faces if f[b.l_isl] == k]
            # outer ring = pillar / frame in body colour, inner thin ring = rubber, glass slightly recessed
            ret = bmesh.ops.inset_region(bm, faces=fs, thickness=0.03, depth=0.0, use_even_offset=True, use_boundary=True)
            for f in ret['faces']:
                b.paint(f, style(zone=-1))
            fs = [f for f in bm.faces if f[b.l_isl] == k and f[b.l_kind] == KIND_GLASS]
            ret = bmesh.ops.inset_region(bm, faces=fs, thickness=0.012, depth=-0.008, use_even_offset=True, use_boundary=True)
            for f in ret['faces']:
                b.paint(f, style(alb=RUBBER))
    # zones from the face normals
    bm.normal_update()
    for f in bm.faces:
        if f[b.l_zone] != -1:
            continue
        nrm = f.normal
        if nrm.y > 0.75:
            z = ZONE_ROOF
        elif abs(nrm.z) >= abs(nrm.x):
            z = ZONE_LEFT if nrm.z < 0 else ZONE_RIGHT
        else:
            z = ZONE_FRONT if nrm.x > 0 else ZONE_REAR
        f[b.l_zone] = z
    _details(b, P, detail)
    return b


def _details(b, P, detail):
    bvh = b.bvh()
    ov = Builder()          # projected details are laid over the skin after the AO bake
    b.overlays.append(ov)
    xf = P['stations'][-1][0]
    xr = P['stations'][0][0]
    hw = max(s[1] for s in P['stations'])
    lens = style(alb='#e2e2dc', em=8.0)
    red = style(alb='#a01818', em=4.5)
    housing = style(alb='#101113')
    y0, y1 = P['lamp_y']
    z0, z1 = P['lamp_z']
    ty0, ty1 = P['tail_y']
    tz0, tz1 = P['tail_z']
    nu = 6 if detail else 1
    off = 0.014 if detail else 0.03
    for s in (-1, 1):
        ov.patch(bvh, [(xf + 1, y0, s * z0), (xf + 1, y0, s * z1), (xf + 1, y1, s * z1), (xf + 1, y1, s * z0)], (-1, 0, 0), lens, nu=nu, nv=1, offset=off, rim=housing if detail else None)
        ov.patch(bvh, [(xr - 1, ty0, s * tz0), (xr - 1, ty0, s * tz1), (xr - 1, ty1, s * tz1), (xr - 1, ty1, s * tz0)], (1, 0, 0), red, nu=nu, nv=1 if ty1 - ty0 < 0.25 or not detail else 3, offset=off, rim=housing if detail else None)
    # wheels
    tyre, rim, hub = style(alb='#161617'), style(alb=P['rim']), style(alb='#6a6c70')
    for xa in P['axles']:
        for s in (-1, 1):
            b.wheel((xa, P['wheel_r'], s * (hw - 0.012)), s, P['wheel_r'], P['wheel_w'], tyre, rim, hub, segs=14 if detail else 6, rim_r=0.64, detail=detail)
    if P.get('tailgate'):
        # one-box bodies: the rear screen is a glazed panel laid on the tailgate
        belt0, rail0, wb = P['stations'][1][2], P['stations'][1][4], P['stations'][1][3]
        gy0, gy1, gz = belt0 + 0.16, rail0 - 0.14, wb - 0.2
        ov.patch(bvh, [(xr - 1, gy0, gz), (xr - 1, gy0, -gz), (xr - 1, gy1, -gz * 0.9), (xr - 1, gy1, gz * 0.9)], (1, 0, 0),
                 style(alb='#07090c', zone=ZONE_REAR, kind=KIND_GLASS), nu=4 if detail else 1, nv=2 if detail else 1, offset=0.008 if detail else 0.03, rim=style(alb=RUBBER) if detail else None)
    if P['sign']:
        sx, sy, sw, sh, sd = P['sign']
        b.box((sx - sd / 2, sy - 0.02, -sw / 2), (sx + sd / 2, sy + sh, sw / 2), style(alb='#d6d6d0', kind=KIND_SIGN, em=2.2), skip=('-y',))
    if not detail:
        return
    dark = style(alb='#0c0c0d')
    gz, gy0, gy1 = P['grille']
    ov.patch(bvh, [(xf + 1, gy0, -gz), (xf + 1, gy0, gz), (xf + 1, gy1, gz), (xf + 1, gy1, -gz)], (-1, 0, 0), style(alb='#111214'), nu=4, nv=1, offset=0.008, rim=housing)
    ov.patch(bvh, [(xf + 1, gy1 + 0.012, -gz), (xf + 1, gy1 + 0.012, gz), (xf + 1, gy1 + 0.04, gz), (xf + 1, gy1 + 0.04, -gz)], (-1, 0, 0), style(alb='#9c9ea1'), nu=4, nv=1, offset=0.012, rim=style(alb='#6c6e71'))
    # lower air intake / bumper inserts, number plates (front white, rear yellow)
    ov.patch(bvh, [(xf + 1, 0.27, -0.66), (xf + 1, 0.27, 0.66), (xf + 1, 0.35, 0.66), (xf + 1, 0.35, -0.66)], (-1, 0, 0), dark, nu=6, nv=1, offset=0.008, rim=dark)
    ov.patch(bvh, [(xf + 1, 0.39, -0.24), (xf + 1, 0.39, 0.24), (xf + 1, 0.5, 0.24), (xf + 1, 0.5, -0.24)], (-1, 0, 0), style(alb='#dcdcd4'), nu=2, offset=0.016, rim=dark)
    py = ty0 - 0.2 if not P.get('tailgate') else 0.62
    ov.patch(bvh, [(xr - 1, py, 0.24), (xr - 1, py, -0.24), (xr - 1, py + 0.11, -0.24), (xr - 1, py + 0.11, 0.24)], (1, 0, 0), style(alb='#c9a81c'), nu=2, offset=0.016, rim=dark)
    ov.patch(bvh, [(xr - 1, 0.27, 0.66), (xr - 1, 0.27, -0.66), (xr - 1, 0.34, -0.66), (xr - 1, 0.34, 0.66)], (1, 0, 0), dark, nu=6, nv=1, offset=0.008, rim=dark)
    # door shut lines, handles, mirrors
    belt = P['stations'][4][2]
    for s in (-1, 1):
        for xs_ in P['seams']:
            ov.patch(bvh, [(xs_ - 0.006, P['sill'] + 0.08, s * 2), (xs_ + 0.006, P['sill'] + 0.08, s * 2), (xs_ + 0.006, belt - 0.03, s * 2), (xs_ - 0.006, belt - 0.03, s * 2)], (0, 0, -s), dark, nu=1, nv=5, offset=0.004)
        for xh in ((P['seams'][0] + P['seams'][1]) / 2 - 0.42, (P['seams'][1] + P['seams'][2]) / 2 - 0.38):
            hit = bvh.ray_cast((xh, belt - 0.1, s * 2), (0, 0, -s))
            if hit[0] is not None:
                z = hit[0].z
                ov.box((xh - 0.07, belt - 0.112, min(z, z + s * 0.016)), (xh + 0.07, belt - 0.088, max(z, z + s * 0.016)), style(alb='#8f9194'), bevel=0.005)
        mx, my = P['mirror']
        hit = bvh.ray_cast((mx, my + 0.04, s * 2), (0, 0, -s))
        if hit[0] is not None:
            z = hit[0].z
            b.box((mx - 0.055, my, min(z + s * 0.05, z + s * 0.19)), (mx + 0.02, my + 0.1, max(z + s * 0.05, z + s * 0.19)), style(alb='#141416'), bevel=0.018)
            b.tube([(mx - 0.02, my + 0.03, z - s * 0.01), (mx - 0.02, my + 0.045, z + s * 0.06)], 0.014, 4, dark)


def build(emit, want):
    for P, paint in ((TAXI, (0.75, 0.19, 0.23)), (SEDAN, (0.55, 0.57, 0.59)), (MPV, (0.11, 0.12, 0.13)), (VAN, (0.89, 0.89, 0.88))):
        nm = P['name']
        if not want(nm):
            continue
        L = P['stations'][-1][0] * 2
        hw = max(s[1] for s in P['stations'])
        ex = {'len': L, 'halfWidth': hw, 'head': P['head'], 'tail': P['tail'], 'belt': P['stations'][4][2], 'roof': P['stations'][4][6],
              'sign': list(P['sign']) if P['sign'] else None, 'cabin': [P['stations'][P['green'][0]][0], P['stations'][P['green'][4]][0], P['stations'][4][2] - 0.55, P['stations'][4][6] - 0.06, hw - 0.1]}
        views = [('front', (5.2, 1.7, -3.6), (0.2, 0.7, 0), False), ('rear', (-5.2, 2.0, 3.6), (-0.2, 0.7, 0), False), ('side', (0, 1.1, -7.2), (0, 0.75, 0), False), ('close', (3.6, 1.3, -1.6), (1.6, 0.8, 0), False)]
        emit(f'{nm}-near', car(P, True), ex, views, paint=paint, ao_samples=48, ao_distance=0.8, dissolve=False)
        emit(f'{nm}-far', car(P, False), ex, [('side', (3, 1.2, -7), (0, 0.7, 0), False)], paint=paint, ao_samples=24, ao_distance=0.8, dissolve=False)


_ = (ZONE_FIXED,)
