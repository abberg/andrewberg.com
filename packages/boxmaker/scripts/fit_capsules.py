# Fit one capsule per FR3 link to the package's convex collision hulls, in the link's frame.
# blender -b -P scripts/fit_capsules.py -- tmp/simready/fr3v2_1/simready_usd/fr3v2_1.usda
# Prints the capsules (end a, end b, radius, metres) used by CAPSULES in src/arm.ts.
import bpy, sys, json
import numpy as np
src = sys.argv[sys.argv.index('--')+1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.usd_import(filepath=src, import_guide=True, import_proxy=True, import_render=True, support_scene_instancing=False)
out = {}
for o in bpy.data.objects:
    if o.type != 'MESH': continue
    p = o; link = None; col = False
    while p:
        if '_collision' in p.name: col = True
        if p.name.startswith('fr3v2_1_link') and '_' not in p.name[len('fr3v2_1_link'):]: link = p; break
        p = p.parent
    if not col or link is None: continue
    M = link.matrix_world.inverted() @ o.matrix_world
    v = np.array([(M @ x.co)[:] for x in o.data.vertices])
    out.setdefault(link.name, []).append(v.tolist())
res = {}
for name, parts in sorted(out.items()):
    v = np.concatenate([np.array(p) for p in parts])
    c = v.mean(0); u,s,vt = np.linalg.svd(v-c, full_matrices=False); ax = vt[0]
    t = (v-c)@ax
    # radius: 95th percentile distance from axis line
    d = np.linalg.norm((v-c) - np.outer(t,ax), axis=1)
    r = float(np.percentile(d, 95))
    a = c + ax*(t.min()+r*0.6); b = c + ax*(t.max()-r*0.6)
    res[name] = dict(a=[round(x,4) for x in a], b=[round(x,4) for x in b], r=round(r,4), n=len(v), parts=len(parts))
print('CAPS', json.dumps(res))
