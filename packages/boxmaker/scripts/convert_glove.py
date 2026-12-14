# The SimReady leather glove (nvidia/simready-assets ppe_gloves_leather_a01) as a soft body:
# one glove, decimated for drawing ('glove'), plus a closed, coarse cage for Jolt to simulate
# ('cage'). The page binds the drawn mesh to the cage. The package textures are UDIMs, and
# glTF has no UDIMs, so the right glove's tile (1001) is loaded as a plain image.
# blender -b -P scripts/convert_glove.py -- <usd> <out.glb> <faces> <cage faces> <tex size>
import bpy, sys, os, bmesh, mathutils
argv = sys.argv[sys.argv.index('--')+1:]
src, out, maxfaces, cagefaces, texsize = argv[0], argv[1], int(argv[2]), int(argv[3]), int(argv[4])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.usd_import(filepath=src, support_scene_instancing=False, import_guide=False, import_proxy=False)
bpy.context.view_layer.update()
g = bpy.data.objects['glove_02_mesh_00']
me = g.data.copy(); me.transform(g.matrix_world)
for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
glove = bpy.data.objects.new('glove', me); bpy.context.scene.collection.objects.link(glove)
bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bm.to_mesh(me); bm.free()
bb = [mathutils.Vector(c) for c in glove.bound_box]
c = sum(bb, mathutils.Vector()) / 8
me.transform(mathutils.Matrix.Translation(-c))
def select(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
# The cage: remeshed into one closed surface, then coarsened.
cage = glove.copy(); cage.data = me.copy(); cage.name = 'cage'; bpy.context.scene.collection.objects.link(cage)
cage.data.materials.clear()
select(cage)
r = cage.modifiers.new('remesh', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = 0.012
bpy.ops.object.modifier_apply(modifier='remesh')
# The remesh wraps the lining too, as a shell inside the glove. Keep only the outside.
bm = bmesh.new(); bm.from_mesh(cage.data)
parts, seen = [], set()
for v in bm.verts:
    if v.index in seen: continue
    stack, part = [v], []
    while stack:
        x = stack.pop()
        if x.index in seen: continue
        seen.add(x.index); part.append(x)
        stack.extend(e.other_vert(x) for e in x.link_edges)
    parts.append(part)
parts.sort(key=len, reverse=True)
print('CAGE parts', [len(p) for p in parts[:5]])
bmesh.ops.delete(bm, geom=[v for p in parts[1:] for v in p], context='VERTS')
bm.to_mesh(cage.data); bm.free()
d = cage.modifiers.new('dec', 'DECIMATE'); d.ratio = cagefaces / len(cage.data.polygons)
bpy.ops.object.modifier_apply(modifier='dec')
bpy.ops.object.modifier_add(type='TRIANGULATE'); bpy.ops.object.modifier_apply(modifier='Triangulate')
for p in cage.data.polygons: p.use_smooth = True
# The drawn glove.
select(glove)
f = len(me.polygons)
d = glove.modifiers.new('dec', 'DECIMATE'); d.ratio = maxfaces / f
bpy.ops.object.modifier_apply(modifier='dec')
bpy.ops.object.shade_smooth_by_angle(angle=0.6)
# UDIM tile 1001 as plain images.
for img in list(bpy.data.images):
    if img.source != 'TILED': continue
    path = bpy.path.abspath(img.filepath).replace('<UDIM>', '1001')
    flat = bpy.data.images.load(path); flat.colorspace_settings.name = img.colorspace_settings.name
    flat.scale(texsize, texsize)
    img.user_remap(flat)
size = max(glove.dimensions)
print('GLOVE', f, '->', len(glove.data.polygons), 'faces; cage', len(cage.data.vertices), 'verts', len(cage.data.polygons), 'tris; size', round(size, 3))
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_image_format='WEBP', export_jpeg_quality=80, use_selection=True)
