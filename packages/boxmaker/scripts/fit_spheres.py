# Fill each FR3 link's convex collision hull (fr3v2_1_linkN_collision in the SimReady package)
# with a few spheres that stay inside it and together cover most of its surface to within 2 cm.
# Arms check themselves against these; a capsule per link is too loose for an arm's own links.
# blender -b -P scripts/fit_spheres.py -- tmp/simready/fr3v2_1/simready_usd/fr3v2_1.usda out.json
import bpy, sys, json
import numpy as np
argv = sys.argv[sys.argv.index('--')+1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.usd_import(filepath=argv[0], import_guide=True, import_proxy=True, import_render=True, support_scene_instancing=False)
hulls = {}
for o in bpy.data.objects:
    if o.type != 'MESH': continue
    p, link, col = o, None, False
    while p:
        if '_collision' in p.name: col = True
        if p.name.startswith('fr3v2_1_link') and p.name[len('fr3v2_1_link'):].isdigit(): link = p; break
        p = p.parent
    if not col or link is None: continue
    M = link.matrix_world.inverted() @ o.matrix_world
    me = o.data
    vs = np.array([(M @ v.co)[:] for v in me.vertices])
    fs = []
    for f in me.polygons:
        a, b, c = [np.array((M @ me.vertices[i].co)[:]) for i in f.vertices[:3]]
        n = np.cross(b - a, c - a); l = np.linalg.norm(n)
        if l < 1e-12: continue
        fs.append((n / l, a, [np.array((M @ me.vertices[i].co)[:]) for i in f.vertices]))
    hulls.setdefault(int(link.name[len('fr3v2_1_link'):]), []).append((vs, fs))
TOL = 0.02
out = {}
for k, parts in sorted(hulls.items()):
    spheres = []
    for vs, fs in parts:
        # The collision meshes are closed but not always convex: test inside with a BVH (odd
        # number of crossings along a ray) and take the depth as the distance to the surface.
        from mathutils.bvhtree import BVHTree
        from mathutils import Vector
        tris = []
        for _, _, poly in fs:
            for t in range(len(poly) - 2): tris.append((poly[0], poly[t + 1], poly[t + 2]))
        verts = [tuple(x) for tri in tris for x in tri]
        bvh = BVHTree.FromPolygons(verts, [(3*i, 3*i+1, 3*i+2) for i in range(len(tris))])
        surf = [vs]
        for a_, b_, c_ in tris:
            for u, v in [(1/3, 1/3), (0.6, 0.2), (0.2, 0.6), (0.2, 0.2)]:
                surf.append([a_ + u * (b_ - a_) + v * (c_ - a_)])
        surf = np.vstack(surf)
        lo, hi = vs.min(0), vs.max(0)
        g = np.stack(np.meshgrid(*[np.linspace(lo[i], hi[i], 26) for i in range(3)], indexing='ij'), -1).reshape(-1, 3)
        def inside(pt):
            o, hits, d = Vector(pt), 0, Vector((0.577, 0.5774, 0.5772))
            while True:
                loc, _, _, _ = bvh.ray_cast(o, d)
                if loc is None: return hits % 2 == 1
                hits += 1; o = loc + d * 1e-5
        depth = np.array([bvh.find_nearest(Vector(pt))[3] if inside(pt) else 0.0 for pt in g])
        print("HULL", k, len(vs), "verts, max depth", round(float(depth.max()), 4))
        g, depth = g[depth > 0.004], depth[depth > 0.004]
        uncovered = np.ones(len(surf), bool)
        while uncovered.any() and len(spheres) < 12:
            # The sphere that covers the most uncovered surface.
            dist = np.linalg.norm(surf[uncovered][None, :, :] - g[:, None, :], axis=2)
            score = (dist <= depth[:, None] + TOL).sum(1)
            best = int(score.argmax())
            if score[best] == 0: break
            spheres.append([*map(float, g[best]), float(depth[best])])
            d = np.linalg.norm(surf - g[best], axis=1)
            uncovered &= ~(d <= depth[best] + TOL)
    out[k] = [[round(x, 4) for x in s] for s in spheres]
    print('LINK', k, len(out[k]), 'spheres')
json.dump(out, open(argv[1], 'w'))
