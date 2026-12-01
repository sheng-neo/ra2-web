"""Shared toolkit for the vehicle model bake (headless Blender, `import bpy`).

Everything is built directly in the game's vehicle-local frame: x forward, y up (0 = road / rail top),
z to the right (the kerb side in Hong Kong is the left, -z).  Units are metres.

A model is a `Builder` (one bmesh plus per-face / per-corner data layers):
  zone   which side of the body a face belongs to (paint and lettering are placed per zone in the shader)
  kind   0 paint, 1 glass, 2 open window, 3.. vehicle specific (display, roof sign ...)
  alb    fixed albedo (sRGB 0-1) for zone 0 faces
  em     emissive multiplier (emission = albedo x em)
  wrap   per-corner unrolled coordinate around the body (metres), used by the wrap liveries

`shell()` is the workhorse for box bodies (tram, buses): a (u, v) grid mapped through a position function, with
rounded window openings cut out of the grid, recessed glass and reveals.  `loft()` builds car bodies from stations.
`finish()` computes normals, bakes ambient occlusion to the corners with Cycles and returns numpy arrays;
`write_glb()` writes the compact glb the client loads (POSITION f32, NORMAL i8, COLOR_0 u8 = sRGB albedo + AO,
_DATA u16x4 = zone, wrap in mm, em x 1000, kind).

Deterministic: no randomness except Cycles AO sampling with a fixed seed, single-threaded-independent.
"""
import json
import math
import struct

import bpy  # noqa: I001  (bpy must be imported before bmesh / mathutils)
import bmesh
import numpy as np
from mathutils import Vector

ZONE_FIXED, ZONE_LEFT, ZONE_RIGHT, ZONE_FRONT, ZONE_REAR, ZONE_ROOF, ZONE_POLE, ZONE_ROPE = range(8)
KIND_PAINT, KIND_GLASS, KIND_OPEN = 0, 1, 2


def srgb(hexstr):
    h = hexstr.lstrip('#')
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def style(alb=(0.1, 0.1, 0.1), zone=ZONE_FIXED, kind=KIND_PAINT, em=0.0, smooth=True):
    if isinstance(alb, str):
        alb = srgb(alb)
    return {'alb': tuple(alb), 'zone': zone, 'kind': kind, 'em': em, 'smooth': smooth}


class Builder:
    def __init__(self):
        self.bm = bmesh.new()
        f = self.bm.faces.layers
        self.l_zone = f.int.new('zone')
        self.l_kind = f.int.new('kind')
        self.l_em = f.float.new('em')
        self.l_alb = f.float_vector.new('alb')
        self.l_wrap = self.bm.loops.layers.float.new('wrap')
        # window island id (lofted car bodies: each window is inset on its own after subdivision)
        self.l_isl = f.int.new('isl')
        # raw vertex chunks appended untouched at export (trolley pole / rope live in their own coordinates)
        self.raw = []
        # builders finished separately without AO and appended (mouldings laid over seams must not shadow the bake)
        self.overlays = []

    # ---- low level -------------------------------------------------------------------------------------------
    def vert(self, p):
        return self.bm.verts.new((float(p[0]), float(p[1]), float(p[2])))

    def face(self, verts, st, hint=None, wraps=None):
        """Face from BMVerts; flipped so its normal agrees with `hint` (a direction) when given."""
        vs = list(verts)
        # drop repeated verts (degenerate quads at collapsed rows)
        seen = []
        for v in vs:
            if not seen or (v is not seen[-1] and v is not seen[0]):
                seen.append(v)
        if len(seen) < 3:
            return None
        ws = None
        if wraps is not None:
            m = {id(v): w for v, w in zip(vs, wraps)}
            ws = [m[id(v)] for v in seen]
        try:
            f = self.bm.faces.new(seen)
        except ValueError:
            return None
        if hint is not None:
            f.normal_update()
            if f.normal.dot(Vector(hint)) < 0:
                f.normal_flip()
        self.paint(f, st)
        if ws is not None:
            m = {id(v): w for v, w in zip(seen, ws)}
            for lp in f.loops:
                lp[self.l_wrap] = m[id(lp.vert)]
        return f

    def paint(self, f, st):
        f[self.l_zone] = st['zone']
        f[self.l_kind] = st['kind']
        f[self.l_em] = st['em']
        f[self.l_alb] = st['alb']
        f.smooth = st.get('smooth', True)

    def quad(self, a, b, c, d, st, hint=None):
        return self.face([self.vert(a), self.vert(b), self.vert(c), self.vert(d)], st, hint)

    def add_mesh(self, verts, faces, st, flip=False):
        """Append raw (verts, faces) lists with one style; faces index into verts."""
        vs = [self.vert(p) for p in verts]
        out = []
        for f in faces:
            idx = list(reversed(f)) if flip else list(f)
            try:
                bf = self.bm.faces.new([vs[i] for i in idx])
            except ValueError:
                continue
            self.paint(bf, st)
            out.append(bf)
        return out

    # ---- primitives ------------------------------------------------------------------------------------------
    def box(self, lo, hi, st, bevel=0.0, segs=1, skip=()):
        """Axis-aligned box lo..hi; optional bevel (m); skip = faces to drop: '+x', '-y' ..."""
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        lo = Vector(lo)
        hi = Vector(hi)
        for v in tmp.verts:
            v.co = Vector(((v.co.x + 0.5) * (hi.x - lo.x) + lo.x, (v.co.y + 0.5) * (hi.y - lo.y) + lo.y, (v.co.z + 0.5) * (hi.z - lo.z) + lo.z))
        if skip:
            axes = {'x': 0, 'y': 1, 'z': 2}
            dead = []
            for f in tmp.faces:
                f.normal_update()
                for s in skip:
                    sign = 1 if s[0] == '+' else -1
                    if f.normal[axes[s[1]]] * sign > 0.9:
                        dead.append(f)
            bmesh.ops.delete(tmp, geom=dead, context='FACES')
        if bevel > 0:
            edges = [e for e in tmp.edges if len(e.link_faces) == 2]
            bmesh.ops.bevel(tmp, geom=edges, offset=bevel, segments=segs, affect='EDGES', profile=0.5)
        self._merge(tmp, st)

    def _merge(self, tmp, st, xform=None):
        tmp.verts.ensure_lookup_table()
        bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces[:])
        tmp.verts.index_update()
        verts = [tuple(xform(v.co)) if xform else tuple(v.co) for v in tmp.verts]
        faces = [[v.index for v in f.verts] for f in tmp.faces]
        tmp.free()
        return self.add_mesh(verts, faces, st)

    def lathe(self, centre, axis, profile, segs, st, styles=None, arc=(0.0, 2 * math.pi), ref=None):
        """Surface of revolution: profile = [(radius, along_axis)], revolved about `axis` through `centre`.
        styles (optional) = one style per profile segment.  Faces are wound so that a profile running
        'outward then back' gives outward normals: profile order should go from the outer face inwards along -axis."""
        ax = Vector(axis).normalized()
        ref = Vector(ref) if ref else (Vector((0, 1, 0)) if abs(ax.y) < 0.9 else Vector((1, 0, 0)))
        e1 = (ref - ax * ref.dot(ax)).normalized()
        e2 = ax.cross(e1)
        c = Vector(centre)
        full = abs(arc[1] - arc[0] - 2 * math.pi) < 1e-6
        n = segs if full else segs + 1
        rings = []
        for (r, a) in profile:
            if r < 1e-6:
                rings.append([self.vert(c + ax * a)])
            else:
                ring = []
                for k in range(n):
                    t = arc[0] + (arc[1] - arc[0]) * k / segs
                    ring.append(self.vert(c + ax * a + (e1 * math.cos(t) + e2 * math.sin(t)) * r))
                rings.append(ring)
        for i in range(len(profile) - 1):
            ra, rb = rings[i], rings[i + 1]
            sst = styles[i] if styles else st
            for k in range(segs):
                k2 = (k + 1) % n if full else k + 1
                a0 = ra[k % len(ra)] if len(ra) > 1 else ra[0]
                a1 = ra[k2 % len(ra)] if len(ra) > 1 else ra[0]
                b0 = rb[k % len(rb)] if len(rb) > 1 else rb[0]
                b1 = rb[k2 % len(rb)] if len(rb) > 1 else rb[0]
                # outward hint: radial at mid angle blended with the axial direction of the profile normal
                t = arc[0] + (arc[1] - arc[0]) * (k + 0.5) / segs
                radial = e1 * math.cos(t) + e2 * math.sin(t)
                dr = profile[i + 1][0] - profile[i][0]
                da = profile[i + 1][1] - profile[i][1]
                # profile tangent (dr, da) -> normal (da, -dr) in (radial, axis) space, sign chosen by caller order
                hint = radial * (-da) + ax * dr
                if hint.length < 1e-9:
                    hint = radial
                self.face([a0, a1, b1, b0], sst, hint)

    def disc(self, centre, normal, r, segs, st, bulge=0.0):
        """Flat (or slightly domed) disc facing `normal`."""
        self.lathe(centre, normal, [(0.0, bulge), (r * 0.6, bulge * 0.7), (r, 0.0)] if bulge else [(0.0, 0.0), (r, 0.0)], segs, st)
        # lathe hint for a profile going outward with da<=0: radial*(-da)+ax*dr -> +axis: correct

    def tube(self, pts, r, segs, st, cap=False):
        """Round tube along a polyline."""
        pts = [Vector(p) for p in pts]
        rings = []
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            ref = Vector((0, 1, 0)) if abs(d.y) < 0.9 else Vector((1, 0, 0))
            e1 = (ref - d * ref.dot(d)).normalized()
            e2 = d.cross(e1)
            rings.append([self.vert(p + (e1 * math.cos(2 * math.pi * k / segs) + e2 * math.sin(2 * math.pi * k / segs)) * r) for k in range(segs)])
        for i in range(len(pts) - 1):
            for k in range(segs):
                a0, a1 = rings[i][k], rings[i][(k + 1) % segs]
                b0, b1 = rings[i + 1][k], rings[i + 1][(k + 1) % segs]
                mid = (a0.co + a1.co + b0.co + b1.co) / 4
                axis_pt = (pts[i] + pts[i + 1]) / 2
                self.face([a0, a1, b1, b0], st, mid - axis_pt)
        if cap:
            for ring, p, q in ((rings[0], pts[0], pts[1]), (rings[-1], pts[-1], pts[-2])):
                self.face(ring, st, p - q)

    def wheel(self, centre, side, r, width, tyre, rim, hub, segs=16, rim_r=0.62, detail=True):
        """Road wheel: tyre with rounded shoulder, recessed rim, hub cap.  side = +1 (right, +z) / -1."""
        ax = (0, 0, side)
        c = Vector(centre)
        if detail:
            prof = [
                (0.0, 0.01), (r * 0.16, 0.012), (r * 0.2, -0.015), (r * rim_r * 0.92, -0.035), (r * rim_r, 0.0),
                (r * (rim_r + 0.06), 0.004), (r * 0.9, 0.0), (r, -0.045), (r, -width),
            ]
            sts = [hub, hub, rim, rim, tyre, tyre, tyre, tyre]
        else:
            prof = [(0.0, 0.0), (r * rim_r, 0.0), (r, 0.0), (r, -width * 0.6)]
            sts = [rim, tyre, tyre]
        self.lathe(c, ax, prof, segs, tyre, styles=sts)

    # ---- box bodies ------------------------------------------------------------------------------------------
    def shell(self, pos, us, vs, windows, cell_style, period=None, corner_seg=2, reveal=True, cap_top=None, cap_bottom=None, inside=False):
        """Grid body with window openings.

        pos(u, v, depth) -> (x, y, z): surface point pushed `depth` metres inwards.
        us / vs: mandatory breakpoints.  period: length of the closed u loop (None = open strip).
        windows: dicts u0,u1,v0,v1,r (corner radius),depth,st (glass style),frame (reveal style).
        cell_style(u_mid, v_mid) -> style for a body cell, or None to leave the cell open.
        cap_top / cap_bottom: style for an n-gon closing the last / first v ring (closed loops only).
        """
        eps = 1e-5
        us = set(round(u, 5) for u in us)
        vs = set(round(v, 5) for v in vs)
        for w in windows:
            r = w.get('r', 0.0)
            rs = list(r) if isinstance(r, (list, tuple)) else [r, r, r, r]   # bottom-left, bottom-right, top-right, top-left
            if w.get('seg', corner_seg) <= 0:
                rs = [0.0, 0.0, 0.0, 0.0]
            w['_rs'] = rs
            for u in (w['u0'], w['u1'], w['u0'] + rs[0], w['u0'] + rs[3], w['u1'] - rs[1], w['u1'] - rs[2]):
                us.add(round(u, 5))
            for v in (w['v0'], w['v1'], w['v0'] + rs[0], w['v0'] + rs[1], w['v1'] - rs[2], w['v1'] - rs[3]):
                vs.add(round(v, 5))
        us = sorted(us)
        vs = sorted(vs)
        cache = {}

        def P(u, v, d=0.0):
            uu = u % period if period else u
            key = (round(uu, 5), round(v, 5), round(d, 5))
            if key not in cache:
                cache[key] = (self.vert(pos(uu, v, d)), u)
            return cache[key][0]

        sgn = -1.0 if inside else 1.0

        def outward(u, v):
            uu = u % period if period else u
            a = Vector(pos(uu, v, 0.0))
            b = Vector(pos(uu, v, 0.05))
            return a - b

        def mk(pts, st, hint_sign=1.0, d=0.0, hint=None):
            vsb = [P(u, v, d) for (u, v) in pts]
            cu = sum(p[0] for p in pts) / len(pts)
            cv = sum(p[1] for p in pts) / len(pts)
            h = hint if hint is not None else outward(cu, cv) * hint_sign
            return self.face(vsb, st, h, wraps=[p[0] for p in pts])

        def win_at(u, v):
            for k, w in enumerate(windows):
                if w['u0'] - eps < u < w['u1'] + eps and w['v0'] - eps < v < w['v1'] + eps:
                    return k
            return -1

        nu = len(us) if period else len(us) - 1
        for i in range(nu):
            u0 = us[i]
            u1 = us[i + 1] if i + 1 < len(us) else us[0] + period
            if u1 - u0 < eps:
                continue
            for j in range(len(vs) - 1):
                v0, v1 = vs[j], vs[j + 1]
                um, vm = (u0 + u1) / 2, (v0 + v1) / 2
                if win_at(um, vm) >= 0:
                    continue
                st = cell_style(um % period if period else um, vm)
                if st is None:
                    continue
                mk([(u0, v0), (u1, v0), (u1, v1), (u0, v1)], st)

        def between(lst, a, b):
            return [x for x in lst if a - eps <= x <= b + eps]

        for w in windows:
            rs, d = w['_rs'], w.get('depth', 0.03)
            seg = w.get('seg', corner_seg)
            gst, fst = w['st'], w.get('frame', None)
            U0, U1, V0, V1 = w['u0'], w['u1'], w['v0'], w['v1']
            # corner k: (corner u, v, direction into the opening, arc start / end angle, radius); order bl, br, tr, tl
            corners = [(U0, V0, 1, 1, math.pi, 1.5 * math.pi, rs[0]), (U1, V0, -1, 1, 1.5 * math.pi, 2 * math.pi, rs[1]),
                       (U1, V1, -1, -1, 0.0, 0.5 * math.pi, rs[2]), (U0, V1, 1, -1, 0.5 * math.pi, math.pi, rs[3])]

            def in_block(cu0, cu1, cv0, cv1):
                for (cu, cv, su, sv, _a0, _a1, r) in corners:
                    if r <= 0:
                        continue
                    lo_u, hi_u = min(cu, cu + su * r), max(cu, cu + su * r)
                    lo_v, hi_v = min(cv, cv + sv * r), max(cv, cv + sv * r)
                    if cu0 >= lo_u - eps and cu1 <= hi_u + eps and cv0 >= lo_v - eps and cv1 <= hi_v + eps:
                        return True
                return False

            cols = between(us, U0, U1)
            rows = between(vs, V0, V1)
            if gst is not None:
                for a in range(len(cols) - 1):
                    for bb in range(len(rows) - 1):
                        cu0, cu1, cv0, cv1 = cols[a], cols[a + 1], rows[bb], rows[bb + 1]
                        if in_block(cu0, cu1, cv0, cv1):
                            continue
                        mk([(cu0, cv0), (cu1, cv0), (cu1, cv1), (cu0, cv1)], gst, d=d)

            def sort_from(pts, start):
                return sorted(pts, key=lambda p: abs(p[0] - start[0]) + abs(p[1] - start[1]))

            arcs = []
            for (cu, cv, su, sv, a0, a1, r) in corners:
                if r <= 0:
                    arcs.append([(cu, cv)])
                    continue
                ccu, ccv = cu + su * r, cv + sv * r
                arc = [(ccu + math.cos(a0 + (a1 - a0) * k / seg) * r, ccv + math.sin(a0 + (a1 - a0) * k / seg) * r) for k in range(seg + 1)]
                arc[0] = (round(arc[0][0], 5), round(arc[0][1], 5))
                arc[-1] = (round(arc[-1][0], 5), round(arc[-1][1], 5))
                arcs.append(arc)
                edge_a = [(x, cv) for x in between(us, min(cu, ccu), max(cu, ccu))]
                edge_b = [(cu, y) for y in between(vs, min(cv, ccv), max(cv, ccv))]
                # body spandrel: arc, then from the arc end along the opening's box edges through the corner back to the arc start
                if abs(arc[-1][1] - cv) < eps:
                    path = sort_from(edge_a, arc[-1])[1:] + sort_from(edge_b, (cu, cv))[1:-1]
                else:
                    path = sort_from(edge_b, arc[-1])[1:] + sort_from(edge_a, (cu, cv))[1:-1]
                um = (cu + ccu) / 2
                sst = w.get('spandrel', None) or cell_style(um % period if period else um, (cv + ccv) / 2)
                if sst is not None:
                    mk(arc + path, sst)
                # glass quarter disc: arc, then back through the arc centre
                inner_a = [(x, ccv) for x in between(us, min(cu, ccu), max(cu, ccu))]
                inner_b = [(ccu, y) for y in between(vs, min(cv, ccv), max(cv, ccv))]
                if abs(arc[-1][0] - ccu) < eps:
                    ipath = sort_from(inner_b, arc[-1])[1:] + sort_from(inner_a, (ccu, ccv))[1:-1]
                else:
                    ipath = sort_from(inner_a, arc[-1])[1:] + sort_from(inner_b, (ccu, ccv))[1:-1]
                if gst is not None:
                    mk(arc + ipath, gst, d=d)
            # outline of the opening, counter-clockwise in (u, v): arc, bottom edge, arc, right edge, arc, top edge, arc, left edge
            edges = [
                [(x, V0) for x in between(us, U0 + rs[0], U1 - rs[1])],
                [(U1, y) for y in between(vs, V0 + rs[1], V1 - rs[2])],
                [(x, V1) for x in reversed(between(us, U0 + rs[3], U1 - rs[2]))],
                [(U0, y) for y in reversed(between(vs, V0 + rs[0], V1 - rs[3]))],
            ]
            border = []
            for k in range(4):
                for pt in arcs[k] + edges[k]:
                    if not border or abs(border[-1][0] - pt[0]) > eps or abs(border[-1][1] - pt[1]) > eps:
                        border.append(pt)
            if len(border) > 1 and abs(border[-1][0] - border[0][0]) < eps and abs(border[-1][1] - border[0][1]) < eps:
                border.pop()
            if reveal and d > 0 and fst is not None:
                cu, cv = (U0 + U1) / 2, (V0 + V1) / 2
                centre = Vector(pos(cu % period if period else cu, cv, d * 0.5))
                n = len(border)
                for k in range(n):
                    a, bq = border[k], border[(k + 1) % n]
                    va, vb = P(a[0], a[1], 0.0), P(bq[0], bq[1], 0.0)
                    vc, vd = P(bq[0], bq[1], d), P(a[0], a[1], d)
                    mid = (va.co + vb.co + vc.co + vd.co) / 4
                    self.face([va, vb, vc, vd], fst, centre - mid, wraps=[a[0], bq[0], bq[0], a[0]])
        if period and (cap_top or cap_bottom):
            for (v, st, sg) in ((vs[-1], cap_top, 1.0), (vs[0], cap_bottom, -1.0)):
                if st is None:
                    continue
                ring = [P(u, v, 0.0) for u in us]
                self.face(ring, st, (0.0, sg * sgn, 0.0))
        return us, vs

    # ---- lofted bodies ---------------------------------------------------------------------------------------
    def loft(self, stations, st_of, close_ends=True):
        """stations: list of rings (each a list of (x, y, z), same count, ordered around the section);
        st_of(i, j) -> style of the quad between station i, i+1 and ring point j, j+1 (None = hole).
        Rings are open strips (section from one sill over the roof to the other sill)."""
        grid = [[self.vert(p) for p in ring] for ring in stations]
        faces = {}
        n = len(stations[0])
        for i in range(len(stations) - 1):
            for j in range(n - 1):
                st = st_of(i, j)
                if st is None:
                    continue
                f = self.face([grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]], st)
                if f is not None:
                    faces[(i, j)] = f
        return grid, faces


    # ---- subdivision / projection (lofted car bodies) -------------------------------------------------------------
    def subdivided(self, levels=1):
        """Catmull-Clark subdivision of everything built so far -> a new Builder (face data carried over)."""
        _clear_scene()
        me = bpy.data.meshes.new('cage')
        self.bm.to_mesh(me)
        ob = bpy.data.objects.new('cage', me)
        bpy.context.scene.collection.objects.link(ob)
        mod = ob.modifiers.new('s', 'SUBSURF')
        mod.levels = levels
        mod.render_levels = levels
        dg = bpy.context.evaluated_depsgraph_get()
        me2 = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
        nb = Builder.__new__(Builder)
        nb.bm = bmesh.new()
        nb.bm.from_mesh(me2)
        f = nb.bm.faces.layers
        nb.l_zone, nb.l_kind, nb.l_em, nb.l_alb, nb.l_isl = f.int.get('zone'), f.int.get('kind'), f.float.get('em'), f.float_vector.get('alb'), f.int.get('isl')
        nb.l_wrap = nb.bm.loops.layers.float.get('wrap') or nb.bm.loops.layers.float.new('wrap')
        nb.raw, nb.overlays = [], []
        return nb

    def bvh(self):
        from mathutils.bvhtree import BVHTree
        self.bm.normal_update()
        return BVHTree.FromBMesh(self.bm)

    def patch(self, bvh, corners, direction, st, nu=1, nv=1, offset=0.004, rim=None):
        """Quad patch projected onto the body along `direction` (lamps, grilles, shut lines): corners a, b, c, d hover outside.
        rim = style of a skirt from the patch edge back into the body (for patches that stand proud, e.g. lamp units)."""
        a, bq, c, d = [Vector(p) for p in corners]
        dr = Vector(direction).normalized()
        grid, base = [], []
        for j in range(nv + 1):
            row, brow = [], []
            for i in range(nu + 1):
                s, t = i / nu, j / nv
                p = (a * (1 - s) + bq * s) * (1 - t) + (d * (1 - s) + c * s) * t
                hit = bvh.ray_cast(p, dr)
                if hit[0] is None:
                    return False
                nrm = hit[1] if hit[1].dot(dr) < 0 else -hit[1]
                row.append(self.vert(hit[0] + nrm * offset))
                brow.append(hit[0] - nrm * 0.012)
            grid.append(row)
            base.append(brow)
        for j in range(nv):
            for i in range(nu):
                self.face([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]], st, -dr)
        if rim is not None:
            ring = [(0, i) for i in range(nu + 1)] + [(j, nu) for j in range(1, nv + 1)] + [(nv, i) for i in range(nu - 1, -1, -1)] + [(j, 0) for j in range(nv - 1, 0, -1)]
            centre = sum((v.co for row in grid for v in row), Vector()) / ((nu + 1) * (nv + 1))
            low = {k: self.vert(base[k[0]][k[1]]) for k in ring}
            for k in range(len(ring)):
                p0, p1 = ring[k], ring[(k + 1) % len(ring)]
                v0, v1 = grid[p0[0]][p0[1]], grid[p1[0]][p1[1]]
                mid = (v0.co + v1.co) / 2
                self.face([v0, v1, low[p1], low[p0]], rim, mid - centre)
        return True

# ---- closed loops in plan -------------------------------------------------------------------------------------

class PlanLoop:
    """Closed plan outline (x, z) points; u = arc length from the first point."""

    def __init__(self, pts):
        self.pts = [(float(x), float(z)) for x, z in pts]
        n = len(self.pts)
        self.cum = [0.0]
        for i in range(n):
            a, b = self.pts[i], self.pts[(i + 1) % n]
            self.cum.append(self.cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
        self.length = self.cum[-1]
        cx = sum(p[0] for p in self.pts) / n
        cz = sum(p[1] for p in self.pts) / n
        self.nrm = []
        for i in range(n):
            a, p, b = self.pts[i - 1], self.pts[i], self.pts[(i + 1) % n]
            ns = []
            for (p0, p1) in ((a, p), (p, b)):
                tx, tz = p1[0] - p0[0], p1[1] - p0[1]
                l = math.hypot(tx, tz) or 1.0
                nx, nz = tz / l, -tx / l
                if nx * (p[0] - cx) + nz * (p[1] - cz) < 0:
                    nx, nz = -nx, -nz
                ns.append((nx, nz))
            nx, nz = ns[0][0] + ns[1][0], ns[0][1] + ns[1][1]
            l = math.hypot(nx, nz) or 1.0
            # mitre: keep the inset distance exact on both adjoining edges
            cosh = max((nx / l) * ns[0][0] + (nz / l) * ns[0][1], 0.5)
            self.nrm.append((nx / l / cosh, nz / l / cosh))

    def us(self):
        return self.cum[:-1]

    def at(self, u):
        u = u % self.length
        n = len(self.pts)
        for i in range(n):
            if self.cum[i] - 1e-9 <= u <= self.cum[i + 1] + 1e-9:
                t = (u - self.cum[i]) / max(self.cum[i + 1] - self.cum[i], 1e-9)
                a, b = self.pts[i], self.pts[(i + 1) % n]
                na, nb = self.nrm[i], self.nrm[(i + 1) % n]
                return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, na[0] + (nb[0] - na[0]) * t, na[1] + (nb[1] - na[1]) * t)
        raise ValueError(u)

    def u_near(self, x, z):
        """u of the outline point closest to (x, z)."""
        best, bu = 1e9, 0.0
        n = len(self.pts)
        for i in range(n):
            a, b = self.pts[i], self.pts[(i + 1) % n]
            dx, dz = b[0] - a[0], b[1] - a[1]
            l2 = dx * dx + dz * dz or 1e-12
            t = min(max(((x - a[0]) * dx + (z - a[1]) * dz) / l2, 0.0), 1.0)
            d = math.hypot(a[0] + dx * t - x, a[1] + dz * t - z)
            if d < best:
                best, bu = d, self.cum[i] + (self.cum[i + 1] - self.cum[i]) * t
        return bu


class BoxFrame:
    """Rounded-rectangle plan (bus bodies): outline from the rear end of the left side, forwards along the left (-z),
    across the front, back along the right, across the rear.  Corner arcs belong half to each adjoining zone."""

    def __init__(self, length, hw, rf, rr, n=4):
        x0, x1 = -length / 2, length / 2
        self.x0, self.x1, self.hw, self.rf, self.rr = x0, x1, hw, rf, rr
        pts = [(x0 + rr, -hw)]
        pts += arc_pts(x1 - rf, -hw + rf, rf, -math.pi / 2, 0.0, n)
        pts += arc_pts(x1 - rf, hw - rf, rf, 0.0, math.pi / 2, n)
        pts += arc_pts(x0 + rr, hw - rr, rr, math.pi / 2, math.pi, n)
        pts += arc_pts(x0 + rr, -hw + rr, rr, math.pi, 1.5 * math.pi, n)[:-1]
        self.loop = PlanLoop(pts)
        self.P = self.loop.length
        near = self.loop.u_near
        self.u_le = near(x1 - rf, -hw)
        self.u_fa = near(x1, -hw + rf)
        self.u_fb = near(x1, hw - rf)
        self.u_rs = near(x1 - rf, hw)
        self.u_re = near(x0 + rr, hw)
        self.u_ra = near(x0, hw - rr)
        self.u_rb = near(x0, -hw + rr)

    def left(self, x):
        return x - (self.x0 + self.rr)

    def right(self, x):
        return self.u_rs + (self.x1 - self.rf - x)

    def end(self, z, front):
        """u on the front (or rear) outline, corner arcs included, at lateral position z."""
        a, b = (self.u_le, self.u_rs) if front else (self.u_re, self.P)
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
        if u < (self.u_le + self.u_fa) / 2:
            return ZONE_LEFT
        if u < (self.u_fb + self.u_rs) / 2:
            return ZONE_FRONT
        if u < (self.u_re + self.u_ra) / 2:
            return ZONE_RIGHT
        if u < (self.u_rb + self.P) / 2:
            return ZONE_REAR
        return ZONE_LEFT


def arc_pts(cx, cz, r, a0, a1, n):
    return [(cx + math.cos(a0 + (a1 - a0) * k / n) * r, cz + math.sin(a0 + (a1 - a0) * k / n) * r) for k in range(n + 1)]


# ---- finishing: normals, AO bake, arrays ------------------------------------------------------------------------

def _clear_scene():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for m in list(bpy.data.meshes):
        bpy.data.meshes.remove(m)


def finish(b, name, sharp_deg=38.0, ao=True, ao_samples=48, ao_distance=1.2, ground=True, deform=None, ao_floor=0.0, light=False, light_gain=1.0, dissolve=True):
    """Triangulate, split normals at sharp edges, bake AO to corners; returns a dict of numpy arrays."""
    bm = b.bm
    if deform:
        for v in bm.verts:
            v.co = Vector(deform(v.co.x, v.co.y, v.co.z))
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=1e-6)
    # merge coplanar cells of the same style into n-gons (no T-junctions), then triangulate
    ids = {}
    for f in bm.faces:
        key = (f[b.l_zone], f[b.l_kind], round(f[b.l_em], 3), tuple(round(c, 4) for c in f[b.l_alb]), f.smooth)
        f.material_index = ids.setdefault(key, len(ids))
    if dissolve:
        bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(0.4), use_dissolve_boundaries=False, verts=bm.verts[:], edges=bm.edges[:], delimit={'MATERIAL'})
    bmesh.ops.triangulate(bm, faces=bm.faces[:], quad_method='BEAUTY', ngon_method='BEAUTY')
    bm.normal_update()
    lim = math.radians(sharp_deg)
    for e in bm.edges:
        fs = e.link_faces
        sharp = len(fs) != 2
        if not sharp:
            a, c = fs
            sharp = a.normal.angle(c.normal, 0.0) > lim or (a[b.l_kind] in (1, 2)) != (c[b.l_kind] in (1, 2)) or not a.smooth or not c.smooth
        e.smooth = not sharp
    for f in bm.faces:
        f.smooth = True
    _clear_scene()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    nl = len(me.loops)
    aoc = np.ones(nl, dtype=np.float32)
    if ao and nl:
        scn = bpy.context.scene
        scn.render.engine = 'CYCLES'
        scn.cycles.device = 'CPU'
        scn.cycles.samples = ao_samples
        scn.cycles.seed = 7
        scn.cycles.use_denoising = False
        scn.render.threads_mode = 'FIXED'
        scn.render.threads = 4
        if scn.world is None:
            scn.world = bpy.data.worlds.new('w')
        scn.world.light_settings.distance = ao_distance
        mat = bpy.data.materials.new('bake')
        me.materials.append(mat)
        ca = me.color_attributes.new('ao', 'FLOAT_COLOR', 'CORNER')
        me.color_attributes.active_color = ca
        me.color_attributes.render_color_index = me.color_attributes.find('ao')
        if ground:
            gm = bpy.data.meshes.new('ground')
            gm.from_pydata([(-40, 0, -40), (40, 0, -40), (40, 0, 40), (-40, 0, 40)], [], [(0, 3, 2, 1)])
            go = bpy.data.objects.new('ground', gm)
            scn.collection.objects.link(go)
        for o in scn.collection.objects:
            o.select_set(False)
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        scn.render.bake.target = 'VERTEX_COLORS'
        contact = None
        if light:
            # contact shadows first (short-range AO), multiplied into the baked light below
            scn.world.light_settings.distance = 0.45
            bpy.ops.object.bake(type='AO')
            buf = np.zeros(nl * 4, dtype=np.float32)
            me.color_attributes['ao'].data.foreach_get('color', buf)
            contact = buf.reshape(-1, 4)[:, 0].copy()
            # interior: bake the diffuse irradiance from the emitting faces (ceiling strips) instead of AO
            mat.use_nodes = True
            nt = mat.node_tree
            bsdf = nt.nodes.get('Principled BSDF')
            a1 = nt.nodes.new('ShaderNodeAttribute')
            a1.attribute_name = 'alb'
            a2 = nt.nodes.new('ShaderNodeAttribute')
            a2.attribute_name = 'em'
            nt.links.new(a1.outputs['Color'], bsdf.inputs['Base Color'])
            nt.links.new(a1.outputs['Color'], bsdf.inputs['Emission Color'])
            nt.links.new(a2.outputs['Fac'], bsdf.inputs['Emission Strength'])
            bsdf.inputs['Roughness'].default_value = 0.7
            scn.world.use_nodes = True
            scn.world.node_tree.nodes.get('Background').inputs[1].default_value = 0.0
            bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'})
        else:
            bpy.ops.object.bake(type='AO')
        buf = np.zeros(nl * 4, dtype=np.float32)
        me.color_attributes['ao'].data.foreach_get('color', buf)
        aoc = buf.reshape(-1, 4)[:, 0].copy()
        if contact is not None:
            aoc = aoc * (0.4 + 0.6 * contact)
        if ao_floor > 0:
            aoc = ao_floor + (1 - ao_floor) * aoc
    # arrays per corner
    co = np.zeros(len(me.vertices) * 3, dtype=np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    lv = np.zeros(nl, dtype=np.int32)
    me.loops.foreach_get('vertex_index', lv)
    ln = np.zeros(nl * 3, dtype=np.float32)
    me.corner_normals.foreach_get('vector', ln)
    ln = ln.reshape(-1, 3)
    npoly = len(me.polygons)
    assert nl == npoly * 3
    get_f = lambda nm, tp, k: _attr(me, nm, npoly, tp, k)
    zone = get_f('zone', np.int32, 1)
    kind = get_f('kind', np.int32, 1)
    em = get_f('em', np.float32, 1)
    alb = get_f('alb', np.float32, 3)
    wrap = _attr(me, 'wrap', nl, np.float32, 1)
    ls = np.zeros(npoly, dtype=np.int32)
    me.polygons.foreach_get('loop_start', ls)
    order = (ls[:, None] + np.arange(3)[None, :]).reshape(-1)
    rep = np.repeat(np.arange(npoly), 3)
    out = {
        'pos': co[lv[order]],
        'nrm': ln[order],
        'alb': alb[rep],
        'ao': aoc[order],
        'zone': zone[rep].astype(np.float32),
        'kind': kind[rep].astype(np.float32),
        'em': em[rep],
        'wrap': wrap[order],
    }
    if light:
        lit = np.clip(out['ao'] * light_gain, 0.0, 4.0)
        out['kind'] = np.where(out['em'] > 0, 8.0, out['kind']).astype(np.float32)  # emitters keep their own em
        out['em'] = np.where(out['em'] > 0, out['em'], lit).astype(np.float32)
        out['ao'] = np.ones_like(out['ao'])
    for raw in b.raw:
        for k in out:
            out[k] = np.concatenate([out[k], raw[k]])
    for ov in b.overlays:
        extra = finish(ov, name + '-overlay', sharp_deg=sharp_deg, ao=False, deform=deform, dissolve=dissolve)
        extra['ao'][:] = 0.92
        for k in out:
            out[k] = np.concatenate([out[k], extra[k]])
    return out


def _attr(me, name, n, tp, k):
    a = me.attributes[name]
    buf = np.zeros(n * k, dtype=tp)
    a.data.foreach_get('vector' if k == 3 else 'value', buf)
    return buf.reshape(-1, 3) if k == 3 else buf


def raw_chunk(pos, nrm, zone, alb, em=0.0, kind=0.0, wrap=0.0):
    """Non-indexed triangle soup appended untouched (pole / rope vertices in their own coordinates)."""
    pos = np.asarray(pos, dtype=np.float32).reshape(-1, 3)
    n = len(pos)
    return {
        'pos': pos,
        'nrm': np.asarray(nrm, dtype=np.float32).reshape(-1, 3),
        'alb': np.tile(np.asarray(alb, dtype=np.float32), (n, 1)),
        'ao': np.ones(n, dtype=np.float32),
        'zone': np.full(n, zone, dtype=np.float32),
        'kind': np.full(n, kind, dtype=np.float32),
        'em': np.full(n, em, dtype=np.float32),
        'wrap': np.full(n, wrap, dtype=np.float32),
    }


def index_mesh(arr, smooth_em=False):
    """Deduplicate corners -> indexed mesh (pos f32, nrm i8, col u8, data f32x4, idx).
    Corners that agree on everything but the baked AO (and, for interiors, the baked light in `em`) are merged
    and the baked value averaged: smoother shading and far fewer vertices."""
    n = len(arr['pos'])
    nrm = np.clip(np.round(arr['nrm'] * 127), -127, 127).astype(np.int8)
    rgb = np.clip(np.round(arr['alb'] * 255), 0, 255).astype(np.uint8)
    pos = np.round(arr['pos'].astype(np.float64), 4).astype(np.float32)
    em = arr['em'].astype(np.float32)
    emitter = np.ones(n, dtype=bool) if not smooth_em else (arr['kind'] > 7.5)
    em_key = np.where(emitter, em, -1.0).astype(np.float32)
    meta = np.stack([arr['zone'], np.round(arr['wrap'], 3), em_key, arr['kind']], axis=1).astype(np.float32)
    key = np.concatenate([pos.view(np.uint8).reshape(n, -1), nrm.view(np.uint8).reshape(n, -1), rgb, meta.view(np.uint8).reshape(n, -1)], axis=1)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = inv.reshape(-1)
    order = np.argsort(first)  # keep first-occurrence order (stable output)
    rank = np.empty_like(order)
    rank[order] = np.arange(len(order))
    sel = first[order]
    idx = rank[inv]
    m = len(sel)
    cnt = np.bincount(idx, minlength=m).astype(np.float64)
    ao = np.bincount(idx, weights=arr['ao'].astype(np.float64), minlength=m) / cnt
    emm = np.bincount(idx, weights=em.astype(np.float64), minlength=m) / cnt
    col = np.zeros((m, 4), dtype=np.uint8)
    col[:, :3] = rgb[sel]
    col[:, 3] = np.clip(np.round(ao * 255), 0, 255).astype(np.uint8)
    data = np.stack([arr['zone'][sel], arr['wrap'][sel], np.round(emm, 3), arr['kind'][sel]], axis=1).astype(np.float32)
    return {'pos': pos[sel], 'nrm': nrm[sel], 'col': col, 'data': data, 'idx': idx.astype(np.uint32)}


def write_glb(path, meshes):
    """meshes: list of (name, indexed mesh dict, extras dict).  One node per mesh."""
    buf = bytearray()
    views, accessors, gl_meshes, nodes = [], [], [], []

    def add(data, target=None, stride=None):
        while len(buf) % 4:
            buf.append(0)
        off = len(buf)
        buf.extend(data)
        v = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        if target:
            v['target'] = target
        if stride:
            v['byteStride'] = stride
        views.append(v)
        return len(views) - 1

    for name, m, extras in meshes:
        n = len(m['pos'])
        nv = np.zeros((n, 4), dtype=np.int8)
        nv[:, :3] = m['nrm']
        use16 = n < 65536
        idx = m['idx'].astype(np.uint16 if use16 else np.uint32)
        a0 = len(accessors)
        accessors.append({'bufferView': add(m['pos'].tobytes(), 34962), 'componentType': 5126, 'count': n, 'type': 'VEC3', 'min': [float(x) for x in m['pos'].min(axis=0)], 'max': [float(x) for x in m['pos'].max(axis=0)]})
        accessors.append({'bufferView': add(nv.tobytes(), 34962, 4), 'componentType': 5120, 'normalized': True, 'count': n, 'type': 'VEC3'})
        accessors.append({'bufferView': add(m['col'].tobytes(), 34962), 'componentType': 5121, 'normalized': True, 'count': n, 'type': 'VEC4'})
        # _DATA as unsigned shorts (not normalised): zone, wrap x 1000 (mm), em x 1000, kind
        d16 = np.clip(np.round(m['data'].astype(np.float64) * np.array([1.0, 1000.0, 1000.0, 1.0])), 0, 65535).astype(np.uint16)
        accessors.append({'bufferView': add(d16.tobytes(), 34962), 'componentType': 5123, 'count': n, 'type': 'VEC4'})
        accessors.append({'bufferView': add(idx.tobytes(), 34963), 'componentType': 5123 if use16 else 5125, 'count': len(idx), 'type': 'SCALAR'})
        gl_meshes.append({'name': name, 'primitives': [{'attributes': {'POSITION': a0, 'NORMAL': a0 + 1, 'COLOR_0': a0 + 2, '_DATA': a0 + 3}, 'indices': a0 + 4, 'mode': 4}]})
        nodes.append({'name': name, 'mesh': len(gl_meshes) - 1, 'extras': extras})
    while len(buf) % 4:
        buf.append(0)
    doc = {
        'asset': {'version': '2.0', 'generator': 'central vehicle bake'},
        'extensionsUsed': ['KHR_mesh_quantization'],
        'extensionsRequired': ['KHR_mesh_quantization'],
        'scene': 0,
        'scenes': [{'nodes': list(range(len(nodes)))}],
        'nodes': nodes,
        'meshes': gl_meshes,
        'accessors': accessors,
        'bufferViews': views,
        'buffers': [{'byteLength': len(buf)}],
    }
    js = json.dumps(doc, separators=(',', ':'), sort_keys=True).encode('utf-8')
    while len(js) % 4:
        js += b' '
    total = 12 + 8 + len(js) + 8 + len(buf)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<I4s', len(js), b'JSON'))
        f.write(js)
        f.write(struct.pack('<I4s', len(buf), b'BIN\x00'))
        f.write(bytes(buf))
    return total


# ---- preview render (Cycles, CPU): for the modeller's own eyes, not shipped ---------------------------------------

def preview(arr, path, eye, target, paint=(0.26, 0.38, 0.365), res=(960, 600), fov_deg=42.0, samples=16, night=False):
    _clear_scene()
    n = len(arr['pos'])
    me = bpy.data.meshes.new('pv')
    me.from_pydata([tuple(p) for p in arr['pos']], [], [(i, i + 1, i + 2) for i in range(0, n, 3)])
    col = np.ones((n, 4), dtype=np.float32)
    body = np.where((arr['zone'][:, None] > 0.5), np.asarray(paint, dtype=np.float32)[None, :], arr['alb'])
    glass = (arr['kind'] > 0.5) & (arr['kind'] < 2.5)
    body = np.where(glass[:, None], np.array([0.03, 0.04, 0.05], dtype=np.float32)[None, :], body)
    lin = np.power(body, 2.2) * arr['ao'][:, None]
    emk = arr['em'][:, None] * np.power(arr['alb'], 2.2)
    if night:
        emk = emk + np.where(glass[:, None], np.array([0.5, 0.52, 0.56], dtype=np.float32)[None, :], 0.0)
    col[:, :3] = lin
    ca = me.color_attributes.new('c', 'FLOAT_COLOR', 'CORNER')
    ca.data.foreach_set('color', col.reshape(-1))
    ce = me.color_attributes.new('e', 'FLOAT_COLOR', 'CORNER')
    ec = np.ones((n, 4), dtype=np.float32)
    ec[:, :3] = emk
    ce.data.foreach_set('color', ec.reshape(-1))
    nb = arr['nrm'].astype(np.float32)
    me.normals_split_custom_set([tuple(v) for v in nb])
    mat = bpy.data.materials.new('pv')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    a1 = nt.nodes.new('ShaderNodeAttribute')
    a1.attribute_name = 'c'
    a2 = nt.nodes.new('ShaderNodeAttribute')
    a2.attribute_name = 'e'
    nt.links.new(a1.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(a2.outputs['Color'], bsdf.inputs['Emission Color'])
    bsdf.inputs['Emission Strength'].default_value = 1.0
    bsdf.inputs['Roughness'].default_value = 0.45
    me.materials.append(mat)
    ob = bpy.data.objects.new('pv', me)
    scn = bpy.context.scene
    scn.collection.objects.link(ob)
    gm = bpy.data.meshes.new('ground')
    gm.from_pydata([(-60, 0, -60), (60, 0, -60), (60, 0, 60), (-60, 0, 60)], [], [(0, 3, 2, 1)])
    gmat = bpy.data.materials.new('g')
    gmat.use_nodes = True
    gmat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = (0.08, 0.08, 0.085, 1)
    gm.materials.append(gmat)
    scn.collection.objects.link(bpy.data.objects.new('ground', gm))
    cam = bpy.data.cameras.new('cam')
    cam.angle = math.radians(fov_deg)
    co = bpy.data.objects.new('cam', cam)
    e, t = Vector(eye), Vector(target)
    fwd = (t - e).normalized()
    right = fwd.cross(Vector((0, 1, 0))).normalized()
    up = right.cross(fwd)
    from mathutils import Matrix
    co.matrix_world = Matrix(((right.x, up.x, -fwd.x, e.x), (right.y, up.y, -fwd.y, e.y), (right.z, up.z, -fwd.z, e.z), (0, 0, 0, 1)))
    scn.collection.objects.link(co)
    scn.camera = co
    sun = bpy.data.lights.new('sun', 'SUN')
    sun.energy = 0.25 if night else 3.0
    sun.angle = 0.2
    so = bpy.data.objects.new('sun', sun)
    d = Vector((-0.45, -1.0, -0.55)).normalized()
    r2 = d.cross(Vector((0, 0, 1))).normalized()
    u2 = r2.cross(d)
    so.matrix_world = Matrix(((r2.x, u2.x, -d.x, 0), (r2.y, u2.y, -d.y, 10), (r2.z, u2.z, -d.z, 0), (0, 0, 0, 1)))
    scn.collection.objects.link(so)
    if scn.world is None:
        scn.world = bpy.data.worlds.new('w')
    scn.world.use_nodes = True
    bg = scn.world.node_tree.nodes.get('Background')
    bg.inputs[0].default_value = (0.02, 0.025, 0.04, 1) if night else (0.55, 0.62, 0.7, 1)
    bg.inputs[1].default_value = 1.0
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = samples
    scn.cycles.use_denoising = False
    scn.render.resolution_x, scn.render.resolution_y = res
    scn.render.resolution_percentage = 100
    scn.render.filepath = path
    scn.render.image_settings.file_format = 'PNG'
    scn.view_settings.view_transform = 'Standard'
    bpy.ops.render.render(write_still=True)
