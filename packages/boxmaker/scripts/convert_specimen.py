# Superseded by pack.mjs (gltfpack). Kept to show how the earlier assets were made.
# Turns a museum scan (OBJ or PLY, any units) into a light GLB for the sketch: welded,
# decimated, scaled so its longest side is the given real size in metres, centred, smooth
# shaded, with a plain bone material in place of any scan colours.
#
#   Blender -b --python convert_specimen.py -- in.obj|in.ply out.glb maxfaces size_m
import bpy, bmesh, mathutils, sys, os
argv = sys.argv[sys.argv.index('--') + 1:]
src, out, maxfaces, size_m = argv[0], argv[1], int(argv[2]), float(argv[3])
bpy.ops.wm.read_factory_settings(use_empty=True)
if src.lower().endswith('.ply'): bpy.ops.wm.ply_import(filepath=src)
else: bpy.ops.wm.obj_import(filepath=src)
ms = [o for o in bpy.data.objects if o.type == 'MESH']
bpy.ops.object.select_all(action='DESELECT')
for m in ms: m.select_set(True)
bpy.context.view_layer.objects.active = ms[0]
if len(ms) > 1: bpy.ops.object.join()
j = bpy.context.view_layer.objects.active
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
me = j.data
for a in list(me.color_attributes): me.color_attributes.remove(a)
while me.uv_layers: me.uv_layers.remove(me.uv_layers[0])
bm = bmesh.new(); bm.from_mesh(me)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
bm.to_mesh(me); bm.free()
f = len(me.polygons)
# Collapse can stall on scan meshes (loose shards, ZBrush quads), so go round a few times.
for _ in range(5):
    n = len(me.polygons)
    if n <= maxfaces: break
    d = j.modifiers.new('dec', 'DECIMATE'); d.ratio = max(0.05, maxfaces / n); d.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier='dec')
    if len(me.polygons) > n * 0.95: break
bpy.ops.object.shade_smooth()  # one normal per vertex, so the GLB welds and simplifies cleanly
bb = [mathutils.Vector(c) for c in j.bound_box]
c = sum(bb, mathutils.Vector()) / 8
ext = [max(v[i] for v in bb) - min(v[i] for v in bb) for i in range(3)]
s = size_m / max(ext)
me.transform(mathutils.Matrix.Scale(s, 4) @ mathutils.Matrix.Translation(-c))
mat = bpy.data.materials.new('bone'); mat.use_nodes = True
p = mat.node_tree.nodes['Principled BSDF']
p.inputs['Base Color'].default_value = (0.80, 0.74, 0.62, 1); p.inputs['Roughness'].default_value = 0.62
me.materials.clear(); me.materials.append(mat)
print('SPECIMEN', os.path.basename(out), f, '->', len(me.polygons), 'faces, extents', [round(e * s, 3) for e in ext])
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_normals=True, export_texcoords=False)
