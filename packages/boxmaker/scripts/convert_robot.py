import bpy, sys, re
argv = sys.argv[sys.argv.index('--')+1:]
src, out, pattern, ratio = argv[0], argv[1], argv[2], float(argv[3])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.usd_import(filepath=src, support_scene_instancing=False, import_guide=False, import_proxy=False)
rx = re.compile(pattern)
links = [o for o in bpy.data.objects if o.type == 'EMPTY' and rx.match(o.name)]
linkset = set(links)
def meshes_of(L):
    res = []
    def walk(o):
        for c in o.children:
            if c in linkset or c.name.endswith('_collision'): continue
            if c.type == 'MESH': res.append(c)
            walk(c)
    walk(L)
    return res
bpy.context.view_layer.update()
keep = set(links)
for L in links:
    ms = meshes_of(L)
    if not ms: print('no meshes', L.name); continue
    inv = L.matrix_world.inverted()
    news = []
    for m in ms:
        me = m.data.copy()
        me.transform(inv @ m.matrix_world)
        n = bpy.data.objects.new(L.name + '_mesh', me)
        bpy.context.scene.collection.objects.link(n)
        news.append(n)
    bpy.ops.object.select_all(action='DESELECT')
    for n in news: n.select_set(True)
    bpy.context.view_layer.objects.active = news[0]
    if len(news) > 1: bpy.ops.object.join()
    j = bpy.context.view_layer.objects.active
    j.name = L.name + '_mesh'
    # The USD meshes are triangle soup (every face has its own vertices). Weld them first, or
    # decimation collapses each triangle on its own and tears holes in the surface.
    # At full detail, leave the mesh and its authored normals exactly as they are.
    if ratio < 1:
        import bmesh
        bm = bmesh.new(); bm.from_mesh(j.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bm.to_mesh(j.data); bm.free()
        d = j.modifiers.new('dec', 'DECIMATE'); d.ratio = ratio
        bpy.ops.object.modifier_apply(modifier='dec')
        bpy.ops.object.shade_smooth_by_angle(angle=0.6)
    j.parent = L
    j.matrix_parent_inverse.identity()
    j.matrix_basis.identity()
    keep.add(j)
    print(L.name, len(ms), 'parts', len(j.data.polygons), 'faces', [m.name for m in j.data.materials][:12])
# Reparent links into a clean chain: each link's nearest link ancestor.
for L in links:
    p = L.parent
    while p and p not in linkset: p = p.parent
    mw = L.matrix_world.copy()
    L.parent = p
    L.matrix_world = mw
for o in list(bpy.data.objects):
    if o not in keep: bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=False, export_apply=False)
