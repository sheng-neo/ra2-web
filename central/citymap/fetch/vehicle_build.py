"""Bake the vehicle models (tram, buses, taxi, cars) to one glb for the client.

Run with the headless Blender python (bpy 5.x):
  <venv>/bin/python3 -I central/citymap/fetch/vehicle_build.py [--only tram] [--preview DIR] [--out DIR]
Output: central/client/public/city/models/vehicles/vehicles-<sha8>.glb + manifest.json (sources, licences, counts).
The file name constant in central/client/src/render/streets/vehicle-models/manifest.ts must be updated to the new
name (the script prints it; a unit test checks the two agree).

Models are procedural (no downloaded assets): shapes follow the reference photos listed in the manifest only as
proportions; liveries are painted by the client shaders in the operators' real colours.
"""
import hashlib
import json
import os
import sys

sys.dont_write_bytecode = True  # no __pycache__ next to the bake scripts
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import vehicle_common as vc  # noqa: E402


def main():
    args = sys.argv[1:]
    only = args[args.index('--only') + 1].split(',') if '--only' in args else None
    pv = args[args.index('--preview') + 1] if '--preview' in args else None
    repo = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    out_dir = args[args.index('--out') + 1] if '--out' in args else os.path.join(repo, 'client', 'public', 'city', 'models', 'vehicles')
    os.makedirs(out_dir, exist_ok=True)
    meshes = []
    report = {}

    def emit(name, builder, extras, views=None, paint=(0.26, 0.38, 0.365), **kw):
        arr = vc.finish(builder, name, **kw)
        m = vc.index_mesh(arr, smooth_em=bool(kw.get('light')))
        tris = len(m['idx']) // 3
        report[name] = {'triangles': tris, 'vertices': len(m['pos'])}
        print(f'{name}: {tris} tris, {len(m["pos"])} verts', flush=True)
        meshes.append((name, m, extras))
        if pv and views:
            for vn, eye, target, night in views:
                vc.preview(arr, os.path.join(pv, f'{name}-{vn}.png'), eye, target, paint=paint, night=night)
        return arr

    want = lambda n: only is None or n in only
    if want('tram'):
        import vehicle_tram as t
        ex = {
            'halfLen': t.HS + t.BULGE, 'halfWidth': t.HW, 'polePivot': t.POLE_PIVOT, 'ropeAnchor': t.ROPE_ANCHOR,
            'lampY': t.LAMP_Y, 'clusterY': t.CLUSTER_Y, 'clusterZ': t.CLUSTER_Z, 'stackY': t.STACK_Y, 'stackZ': t.STACK_Z,
            'eye': t.EYE, 'saloon': [t.HS + t.BULGE - 0.12, t.HW - 0.05],
        }
        emit('tram-near', t.exterior(True), ex, [('front', (13, 3.0, -8), (0.5, 2.2, 0), False), ('side', (0, 2.4, -17), (0, 2.3, 0), False), ('rear', (-12, 6.5, 8), (-0.5, 2.0, 0), False), ('close', (7.5, 1.6, -3.2), (4.2, 1.5, 0), False)])
        emit('tram-far', t.exterior(False), ex, [('side', (8, 2.4, -15), (0, 2.3, 0), False)], ao_samples=24)
        emit('tram-interior', t.interior(), ex, [('fwd', t.EYE, (t.EYE[0] + 5, t.EYE[1] - 0.5, 0), True), ('back', (t.EYE[0], t.EYE[1] + 0.2, 0.0), (t.EYE[0] - 5, t.EYE[1] - 0.8, 0.2), True)],
             ground=False, light=True, ao_samples=192, light_gain=1.0)
    for mod_name in ('vehicle_bus', 'vehicle_cars'):
        try:
            mod = __import__(mod_name)
        except ImportError:
            continue
        mod.build(emit, want)
    if only is not None:
        print('partial build (--only): nothing written')
        return
    tmp = os.path.join(out_dir, 'vehicles.tmp')
    vc.write_glb(tmp, meshes)
    sha = hashlib.sha256(open(tmp, 'rb').read()).hexdigest()
    for f in os.listdir(out_dir):
        if f.startswith('vehicles-') and f.endswith('.glb'):
            os.remove(os.path.join(out_dir, f))
    name = f'vehicles-{sha[:8]}.glb'
    os.replace(tmp, os.path.join(out_dir, name))
    manifest = {
        'file': name,
        'sha256': sha,
        'bytes': os.path.getsize(os.path.join(out_dir, name)),
        'generator': 'central/citymap/fetch/vehicle_build.py (Blender bpy, procedural; no third-party meshes or textures)',
        'licence': 'Original work of this project (same licence as the repository). Operator liveries are painted by the client shaders.',
        'references': 'Proportions checked against Wikimedia Commons photos (comparison only, not shipped, not traced): see scratch surfaces/ref manifest of round R3.',
        'meshes': report,
    }
    with open(os.path.join(out_dir, 'manifest.json'), 'w') as f:
        json.dump(manifest, f, indent=1, sort_keys=True)
        f.write('\n')
    # keep the client's file-name constant in step
    ts = os.path.join(repo, 'client', 'src', 'render', 'streets', 'vehicle-models', 'manifest.ts')
    if os.path.exists(ts) and '--out' not in args:
        import re
        src = open(ts).read()
        src = re.sub(r"vehicles-[0-9a-f]{8}\.glb", name, src)
        open(ts, 'w').write(src)
    print('wrote', name, manifest['bytes'], 'bytes')


if __name__ == '__main__':
    main()
