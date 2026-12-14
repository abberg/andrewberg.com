import bpy, sys, os
argv = sys.argv[sys.argv.index('--')+1:]
src, out, maxfaces, texsize = argv[0], argv[1], int(argv[2]), int(argv[3])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.usd_import(filepath=src, support_scene_instancing=False, import_guide=False, import_proxy=False)
bpy.context.view_layer.update()
ms = [o for o in bpy.data.objects if o.type=='MESH' and 'collision' not in o.name.lower() and not any('collision' in (p.name.lower()) for p in [o.parent] if p)]
news = []
for m in ms:
    me = m.data.copy(); me.transform(m.matrix_world)
    n = bpy.data.objects.new('item', me); bpy.context.scene.collection.objects.link(n); news.append(n)
for o in list(bpy.data.objects):
    if o not in news: bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.object.select_all(action='DESELECT')
for n in news: n.select_set(True)
bpy.context.view_layer.objects.active = news[0]
if len(news) > 1: bpy.ops.object.join()
j = bpy.context.view_layer.objects.active
# The USD meshes are triangle soup (every face has its own vertices). Weld them first, or
# decimation collapses each triangle on its own and tears holes in the surface.
import bmesh
bm = bmesh.new(); bm.from_mesh(j.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
bm.to_mesh(j.data); bm.free()
f = len(j.data.polygons)
if f > maxfaces:
    d = j.modifiers.new('dec','DECIMATE'); d.ratio = maxfaces / f
    bpy.ops.object.modifier_apply(modifier='dec')
    bpy.ops.object.shade_smooth_by_angle(angle=0.6)
# Centre on the bounding box.
import mathutils
bb = [mathutils.Vector(c) for c in j.bound_box]
c = sum(bb, mathutils.Vector()) / 8
j.data.transform(mathutils.Matrix.Translation(-c))
size = max((max(v[i] for v in bb) - min(v[i] for v in bb)) for i in range(3))
# Shrink textures.
for img in bpy.data.images:
    if img.size[0] > texsize:
        img.scale(texsize, int(img.size[1] * texsize / img.size[0]))
print('ITEM', os.path.basename(out), f, '->', len(j.data.polygons), 'faces, size', round(size,3), 'm, mats', len(j.data.materials), 'imgs', len(bpy.data.images))
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_image_format='WEBP', export_jpeg_quality=80)
