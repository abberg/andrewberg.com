# Models the heirlooms Count Zero names that no scan covers (see RESEARCH.md): the crystal
# stopper, the armless porcelain doll, the fountain pen, perforated circuit board, the
# gold-traced boards, the silk cravat, the halved silver spoon, the white clay marble, the
# blackened lace and the wrist bone with its Braun biomonitor. Real size, in metres, with
# textures drawn here, one GLB each. Pack them afterwards with optimize_smithsonian.mjs.
#
#   Blender -b --python model_heirlooms.py -- <out dir> [doll head scene.gltf]
import bpy, bmesh, math, random, sys, os
import numpy as np
from mathutils import Vector, noise

args = sys.argv[sys.argv.index('--') + 1:]
out = args[0]
head_scan = args[1] if len(args) > 1 else None  # the Graz doll head's scene.gltf, if given
os.makedirs(out, exist_ok=True)
rng = np.random.default_rng(7)
random.seed(7)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mat(name, color, metal=0.0, rough=0.5, tex=None, alpha=False, transmission=0.0, ior=1.45):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    if transmission:
        b.inputs['Transmission Weight'].default_value = transmission
        b.inputs['IOR'].default_value = ior
    if tex is not None:
        t = m.node_tree.nodes.new('ShaderNodeTexImage')
        t.image = tex
        m.node_tree.links.new(t.outputs['Color'], b.inputs['Base Color'])
        if alpha:
            m.node_tree.links.new(t.outputs['Alpha'], b.inputs['Alpha'])
            m.blend_method = 'CLIP'
            m.alpha_threshold = 0.5
    return m


def image(name, rgba):
    """rgba: float array (h, w, 4) in 0..1, row 0 at the top."""
    h, w, _ = rgba.shape
    img = bpy.data.images.new(name, w, h, alpha=True)
    img.pixels.foreach_set(np.ascontiguousarray(rgba[::-1]).ravel().astype(np.float32))
    img.pack()
    return img


def obj_from(bm, name, material):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    me.materials.append(material)
    return o


def prim(op, material, smooth=True, **kw):
    op(**kw)
    o = bpy.context.active_object
    o.data.materials.append(material)
    if smooth:
        bpy.ops.object.shade_smooth()
    return o


def export(name):
    # Centre on the bounding box, apply transforms, write.
    objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    lo = Vector((1e9,) * 3); hi = Vector((-1e9,) * 3)
    for o in objs:
        for v in o.data.vertices:
            lo = Vector(map(min, lo, v.co)); hi = Vector(map(max, hi, v.co))
    c = (lo + hi) / 2
    for o in objs:
        o.data.transform(__import__('mathutils').Matrix.Translation(-c))
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, name + '.glb'), export_format='GLB',
                              export_yup=True, export_apply=True)
    print('MODEL', name, tuple(round(x, 3) for x in (hi - lo)))


# ── Crystal stopper: a faceted ball on a ground taper, 5 cm ─────────────────────────────────
reset()
glass = mat('crystal', (0.95, 0.97, 1.0), rough=0.02, transmission=1.0, ior=1.55)
top = prim(bpy.ops.mesh.primitive_ico_sphere_add, glass, smooth=False, subdivisions=1, radius=0.016, location=(0, 0, 0.032))
top.scale = (1, 1, 1.15)
neck = prim(bpy.ops.mesh.primitive_cylinder_add, glass, smooth=False, vertices=8, radius=0.006, depth=0.008, location=(0, 0, 0.013))
peg = prim(bpy.ops.mesh.primitive_cone_add, glass, smooth=False, vertices=12, radius1=0.0045, radius2=0.007, depth=0.018, location=(0, 0, 0.0))
export('stopper')

# ── Armless doll, French porcelain face, 30 cm ──────────────────────────────────────────────
reset()
porcelain = mat('porcelain', (0.96, 0.92, 0.88), rough=0.15)
blush = mat('blush', (0.93, 0.72, 0.68), rough=0.2)
eye = mat('eye', (0.08, 0.15, 0.3), rough=0.05)
lip = mat('lip', (0.7, 0.15, 0.18), rough=0.2)
hair = mat('hair', (0.35, 0.2, 0.1), rough=0.8)
dress = mat('dress', (0.3, 0.22, 0.2), rough=0.9)  # faded, aged cloth
lacecol = mat('lacecol', (0.9, 0.87, 0.8), rough=0.9)
shoe = mat('shoe', (0.12, 0.08, 0.06), rough=0.5)
if head_scan:
    # The Graz Museum's scanned china head (with its shoulder plate), decimated and set on the body.
    bpy.ops.import_scene.gltf(filepath=head_scan)
    scan = [o for o in bpy.context.selected_objects if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in scan: o.select_set(True)
    bpy.context.view_layer.objects.active = scan[0]
    if len(scan) > 1: bpy.ops.object.join()
    h = bpy.context.view_layer.objects.active
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for e in [o for o in bpy.context.scene.objects if o.type == 'EMPTY']: bpy.data.objects.remove(e)
    d = h.modifiers.new('d', 'DECIMATE'); d.ratio = 40000 / len(h.data.polygons)
    bpy.ops.object.modifier_apply(modifier='d')
    lo = Vector([min(v.co[i] for v in h.data.vertices) for i in range(3)])
    hi = Vector([max(v.co[i] for v in h.data.vertices) for i in range(3)])
    k = 0.09 / (hi.z - lo.z)
    h.data.transform(__import__('mathutils').Matrix.Translation(Vector((0, 0, 0.172))) @ __import__('mathutils').Matrix.Scale(k, 4)
                     @ __import__('mathutils').Matrix.Translation(-Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))))
else:
    head = prim(bpy.ops.mesh.primitive_uv_sphere_add, porcelain, radius=0.038, location=(0, 0, 0.245), segments=32, ring_count=16)
    head.scale = (0.95, 0.9, 1.08)
    for x in (-0.013, 0.013):
        prim(bpy.ops.mesh.primitive_uv_sphere_add, eye, radius=0.0065, location=(x, -0.031, 0.252), segments=16, ring_count=8)
        prim(bpy.ops.mesh.primitive_uv_sphere_add, blush, radius=0.008, location=(x * 1.5, -0.028, 0.235), segments=12, ring_count=6).scale = (1, 0.4, 0.7)
    prim(bpy.ops.mesh.primitive_uv_sphere_add, lip, radius=0.005, location=(0, -0.034, 0.226), segments=12, ring_count=6).scale = (1.3, 0.6, 0.7)
    curls = bmesh.new()
    for i in range(26):
        a = random.uniform(0, 2 * math.pi); e = random.uniform(-0.1, 1.2)
        p = Vector((math.cos(a) * math.cos(e), math.sin(a) * math.cos(e) * 0.9 + 0.012, math.sin(e))) * 0.038
        if p.y < -0.015 and p.z < 0.025:
            continue
        bmesh.ops.create_uvsphere(curls, u_segments=10, v_segments=6, radius=random.uniform(0.012, 0.017),
                                  matrix=__import__('mathutils').Matrix.Translation(p + Vector((0, 0, 0.25))))
    hair_o = obj_from(curls, 'hair', hair)
    neck = prim(bpy.ops.mesh.primitive_cylinder_add, porcelain, vertices=16, radius=0.012, depth=0.03, location=(0, 0, 0.2))
body = prim(bpy.ops.mesh.primitive_cone_add, dress, vertices=24, radius1=0.065, radius2=0.03, depth=0.13, location=(0, 0, 0.12))
collar = prim(bpy.ops.mesh.primitive_torus_add, lacecol, major_radius=0.031, minor_radius=0.006, location=(0, 0, 0.183))
hem = prim(bpy.ops.mesh.primitive_torus_add, lacecol, major_radius=0.063, minor_radius=0.007, location=(0, 0, 0.058))
for x in (-0.018, 0.018):
    prim(bpy.ops.mesh.primitive_cylinder_add, porcelain, vertices=12, radius=0.009, depth=0.05, location=(x, 0, 0.035))
    prim(bpy.ops.mesh.primitive_uv_sphere_add, shoe, radius=0.011, location=(x, -0.004, 0.009), segments=12, ring_count=8).scale = (0.9, 1.4, 0.7)
# Where the arms were: two chipped sockets.
for x in (-0.036, 0.036):
    prim(bpy.ops.mesh.primitive_cylinder_add, porcelain, vertices=10, radius=0.007, depth=0.012, location=(x, 0, 0.168), rotation=(0, math.pi / 2, 0))
export('doll')

# ── Fountain pen: fat black barrel, gold fittings, 14 cm ────────────────────────────────────
reset()
black = mat('ebonite', (0.015, 0.015, 0.018), rough=0.12)
gold = mat('gold', (1.0, 0.77, 0.34), metal=1.0, rough=0.25)
L = 0.14; r = 0.0075
prim(bpy.ops.mesh.primitive_cylinder_add, black, vertices=32, radius=r, depth=0.085, location=(0, 0, 0.0425 + 0.012))
cap_end = prim(bpy.ops.mesh.primitive_uv_sphere_add, black, radius=r, location=(0, 0, 0.097), segments=32, ring_count=12)
cap_end.scale = (1, 1, 0.45)
prim(bpy.ops.mesh.primitive_cone_add, black, vertices=32, radius1=0.0058, radius2=r, depth=0.022, location=(0, 0, 0.001))
for z in (0.014, 0.022, 0.09):
    prim(bpy.ops.mesh.primitive_torus_add, gold, major_radius=r, minor_radius=0.0011, location=(0, 0, z), major_segments=32, minor_segments=8)
clip = prim(bpy.ops.mesh.primitive_cube_add, gold, smooth=False, size=1, location=(0, r + 0.0012, 0.072))
clip.scale = (0.0035, 0.0012, 0.038)
prim(bpy.ops.mesh.primitive_uv_sphere_add, gold, radius=0.002, location=(0, r + 0.0022, 0.054), segments=12, ring_count=6)
nib = prim(bpy.ops.mesh.primitive_cone_add, gold, vertices=4, radius1=0.0045, radius2=0.0002, depth=0.024, location=(0, 0, -0.022), rotation=(math.pi, 0, 0))
nib.scale = (1, 0.25, 1)
export('fountainpen')


# ── Circuit boards ───────────────────────────────────────────────────────────────────────────
def board(name, w, h, rgba, thick=0.0016, chips=()):
    reset()
    m = mat(name, (1, 1, 1), rough=0.55, tex=image(name, rgba), alpha=rgba[..., 3].min() < 1)
    bpy.ops.mesh.primitive_plane_add(size=1)
    o = bpy.context.active_object
    o.scale = (w, h, 1)
    o.data.materials.append(m)
    s = o.modifiers.new('s', 'SOLIDIFY'); s.thickness = thick; s.offset = 0
    bpy.ops.object.modifier_apply(modifier='s')
    chipm = mat('chip', (0.03, 0.03, 0.035), rough=0.4)
    legm = mat('leg', (0.75, 0.75, 0.72), metal=1, rough=0.3)
    for (cx, cy, cw, ch) in chips:
        c = prim(bpy.ops.mesh.primitive_cube_add, chipm, smooth=False, size=1, location=(cx * w, cy * h, thick / 2 + 0.0018))
        c.scale = (cw, ch, 0.003)
        n = max(2, int(cw / 0.0025))
        for i in range(n):
            for side in (-1, 1):
                lg = prim(bpy.ops.mesh.primitive_cube_add, legm, smooth=False, size=1,
                          location=(cx * w - cw / 2 + (i + 0.5) * cw / n, cy * h + side * (ch / 2 + 0.0008), thick / 2 + 0.0008))
                lg.scale = (0.0006, 0.0018, 0.0016)
    export(name)


# Perforated board: tan phenolic with a 2.54 mm grid of holes, a copper ring round each.
W, H, px = 0.1, 0.07, 1024
img = np.zeros((int(px * H / W), px, 4)); img[...] = (0.62, 0.47, 0.25, 1)
yy, xx = np.mgrid[0:img.shape[0], 0:px] * (W / px)
gx = (xx % 0.00254) - 0.00127; gy = (yy % 0.00254) - 0.00127
d = np.hypot(gx, gy)
inside = (xx > 0.003) & (xx < W - 0.003) & (yy > 0.003) & (yy < H - 0.003)
ring = (d < 0.00085) & inside
img[ring] = (0.78, 0.45, 0.22, 1)
img[(d < 0.0005) & inside] = (0, 0, 0, 0)
img[..., :3] *= (0.92 + 0.08 * rng.random(img.shape[:2]))[..., None]
board('perfboard', W, H, img)

# Old boards traced in gold: dark green-black, gold traces and pads, a few chips.
def traced(seed, w, h):
    r = np.random.default_rng(seed)
    hp, wp = int(768 * h / w), 768
    im = np.zeros((hp, wp, 4)); im[...] = (0.05, 0.13, 0.08, 1)
    g = (0.85, 0.64, 0.25, 1)
    for _ in range(60):
        y, x = r.integers(8, hp - 8), r.integers(8, wp - 8)
        for _ in range(r.integers(2, 5)):
            if r.random() < 0.5:
                x2 = int(np.clip(x + r.integers(-200, 200), 8, wp - 8)); im[y - 2:y + 2, min(x, x2):max(x, x2)] = g; x = x2
            else:
                y2 = int(np.clip(y + r.integers(-150, 150), 8, hp - 8)); im[min(y, y2):max(y, y2), x - 2:x + 2] = g; y = y2
        Y, X = np.ogrid[:hp, :wp]
        im[(Y - y) ** 2 + (X - x) ** 2 < 49] = g
    im[..., :3] *= (0.85 + 0.15 * r.random((hp, wp)))[..., None]
    return im

board('circuitgold1', 0.12, 0.08, traced(1, 0.12, 0.08), chips=((-0.15, 0.1, 0.025, 0.01), (0.2, -0.2, 0.018, 0.008)))
board('circuitgold2', 0.09, 0.06, traced(2, 0.09, 0.06), chips=((0.1, 0.15, 0.02, 0.009),))
board('circuitgold3', 0.07, 0.05, traced(3, 0.07, 0.05))


# ── Crumpled silk cravat, red and green, about 40 cm ─────────────────────────────────────────
reset()
hp, wp = 256, 1024
v = np.linspace(0, 1, hp)[:, None]; u = np.linspace(0, 1, wp)[None, :]
stripe = ((u * 36 + v * 4) % 1) < 0.5
im = np.zeros((hp, wp, 4)); im[..., 3] = 1
im[stripe] = (0.55, 0.04, 0.06, 1); im[~stripe] = (0.05, 0.3, 0.13, 1)
silk = mat('silk', (1, 1, 1), rough=0.35, tex=image('silk', im))
bpy.ops.mesh.primitive_grid_add(x_subdivisions=120, y_subdivisions=14, size=1)
o = bpy.context.active_object
o.data.materials.append(silk)
bm = bmesh.new(); bm.from_mesh(o.data)
for vt in bm.verts:
    x, y = vt.co.x, vt.co.y  # -0.5..0.5
    t = x + 0.5
    width = 0.06 * (1 - 0.55 * math.sin(math.pi * t))  # narrow in the middle, like a tie
    p = Vector((t * 0.55, y * width * 2, 0))
    # Crumple: a loose loop plus noise folds.
    a = t * 4.2
    p = Vector((math.sin(a) * 0.09 + t * 0.12, p.y + math.cos(a * 0.7) * 0.03, math.cos(a) * 0.06))
    p += noise.noise_vector(Vector((t * 6, y * 3, 0.3))) * 0.025
    vt.co = p
bm.to_mesh(o.data); bm.free()
s = o.modifiers.new('s', 'SOLIDIFY'); s.thickness = 0.0015
bpy.ops.object.modifier_apply(modifier='s')
bpy.ops.object.shade_smooth()
export('cravat')


# ── Ornate silver spoon sawn in half lengthwise, 18 cm ──────────────────────────────────────
reset()
silver = mat('silver', (0.94, 0.93, 0.9), metal=1.0, rough=0.2)
bowl = prim(bpy.ops.mesh.primitive_uv_sphere_add, silver, radius=0.025, location=(0, -0.055, 0), segments=32, ring_count=16)
bowl.scale = (0.8, 1.15, 0.35)
bpy.ops.object.transform_apply(scale=True)
bm = bmesh.new(); bm.from_mesh(bowl.data)
bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0.002), plane_no=(0, 0, 1), clear_outer=True)
bm.to_mesh(bowl.data); bm.free()
s = bowl.modifiers.new('s', 'SOLIDIFY'); s.thickness = 0.0016
bpy.ops.object.modifier_apply(modifier='s')
# The handle: a tapering stem sweeping up to a flared, scrolled end.
bm = bmesh.new()
N = 40
rings = []
for i in range(N + 1):
    t = i / N
    y = -0.027 + t * 0.15
    z = 0.006 + 0.012 * t * t
    w = 0.003 + 0.009 * t ** 2.5 + 0.0012 * math.sin(t * 40) * (t > 0.6)
    th = 0.0018 + 0.0008 * (t > 0.7)
    ring = [bm.verts.new((sx * w, y, z + sz * th)) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    rings.append(ring)
for a, b in zip(rings, rings[1:]):
    for k in range(4):
        bm.faces.new((a[k], a[(k + 1) % 4], b[(k + 1) % 4], b[k]))
bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
handle = obj_from(bm, 'handle', silver)
bevel = handle.modifiers.new('b', 'BEVEL'); bevel.width = 0.0006; bevel.segments = 2
# Ornament: beads down the end of the handle and a shell at its tip.
for i in range(5):
    t = 0.72 + i * 0.05
    prim(bpy.ops.mesh.primitive_uv_sphere_add, silver, radius=0.0022, location=(0.004, -0.027 + t * 0.15, 0.006 + 0.012 * t * t + 0.0018), segments=10, ring_count=6)
shell = prim(bpy.ops.mesh.primitive_uv_sphere_add, silver, radius=0.008, location=(0, 0.121, 0.019), segments=16, ring_count=8)
shell.scale = (1.1, 0.8, 0.35)
# Saw it in half along its length: keep the x < 0 side of every part.
for o in [o for o in bpy.context.scene.objects if o.type == 'MESH']:
    bpy.context.view_layer.objects.active = o
    for m in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.transform(bm, matrix=o.matrix_world, verts=bm.verts)
    res = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0.0, 0, 0), plane_no=(1, 0, 0), clear_outer=True)
    cut = [e for e in res['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
    if cut:
        bmesh.ops.holes_fill(bm, edges=cut)
    o.matrix_world.identity()
    bm.to_mesh(o.data); bm.free()
export('halfspoon')


# ── White clay marble, 2.5 cm ───────────────────────────────────────────────────────────────
reset()
clay = mat('clay', (0.86, 0.84, 0.79), rough=0.85)
o = prim(bpy.ops.mesh.primitive_uv_sphere_add, clay, radius=0.0125, segments=48, ring_count=24)
for vt in o.data.vertices:
    vt.co *= 1 + 0.02 * noise.noise(vt.co * 300)
export('claymarble')


# ── A scrap of lace blackened with age, 12 cm ───────────────────────────────────────────────
reset()
px = 512
yy, xx = np.mgrid[0:px, 0:px] / px
im = np.zeros((px, px, 4)); im[..., :3] = (0.05, 0.04, 0.03)
cell = 1 / 8
cx = (xx % cell) / cell - 0.5; cy = (yy % cell) / cell - 0.5
r = np.hypot(cx, cy)
ang = np.arctan2(cy, cx)
flower = np.abs(r - (0.28 + 0.05 * np.cos(ang * 6))) < 0.05
centre = r < 0.08
net = (np.abs(((xx + yy) * 48) % 1 - 0.5) < 0.12) | (np.abs(((xx - yy) * 48) % 1 - 0.5) < 0.12)
thread = flower | centre | net
# A torn, scalloped outline.
edge = np.hypot(xx - 0.5, yy - 0.5) < 0.42 + 0.05 * np.sin(np.arctan2(yy - 0.5, xx - 0.5) * 9) + 0.03 * rng.random((px, px))
im[..., 3] = (thread & edge).astype(float)
im[..., :3] *= (0.7 + 0.6 * rng.random((px, px)))[..., None]
lace = mat('lace', (1, 1, 1), rough=0.9, tex=image('lace', im), alpha=True)
bpy.ops.mesh.primitive_grid_add(x_subdivisions=24, y_subdivisions=24, size=0.12)
o = bpy.context.active_object
o.data.materials.append(lace)
for vt in o.data.vertices:
    vt.co.z = 0.01 * noise.noise(vt.co * 30) + 0.006 * math.sin(vt.co.x * 60)
mt = o.data.materials[0]
mt.use_backface_culling = False
bpy.ops.object.shade_smooth()
export('lace')


# ── Wrist bone with a Braun biomonitor: a silicon shaft set into it, its face scorched, 8 cm ──
reset()
bone = mat('bone', (0.86, 0.8, 0.66), rough=0.75)
char = mat('char', (0.03, 0.025, 0.02), rough=0.95)
silicon = mat('silicon', (0.25, 0.27, 0.32), metal=0.7, rough=0.3)
o = prim(bpy.ops.mesh.primitive_cylinder_add, bone, vertices=32, radius=0.0085, depth=0.07, location=(0, 0, 0))
bm = bmesh.new(); bm.from_mesh(o.data)
for vt in bm.verts:
    z = vt.co.z / 0.035
    flare = 1 + 0.45 * max(0, z) ** 3 + 0.25 * max(0, -z) ** 3
    vt.co.x *= flare * (1 + 0.06 * noise.noise(vt.co * 120)); vt.co.y *= flare * 0.85
bm.to_mesh(o.data); bm.free()
knob = prim(bpy.ops.mesh.primitive_uv_sphere_add, bone, radius=0.012, location=(0.001, 0, -0.036), segments=24, ring_count=12)
knob.scale = (1.1, 0.9, 0.7)
face = prim(bpy.ops.mesh.primitive_cylinder_add, char, vertices=32, radius=0.0118, depth=0.002, location=(0, 0, 0.035))
face.scale = (1.0, 0.87, 1)
shaft = prim(bpy.ops.mesh.primitive_cube_add, silicon, smooth=False, size=1, location=(0, 0, 0.042))
shaft.scale = (0.004, 0.0025, 0.02)
for z in (0.04, 0.046):
    prim(bpy.ops.mesh.primitive_cube_add, mat('contact', (1, 0.8, 0.4), metal=1, rough=0.3), smooth=False, size=1, location=(0, 0.0014, z)).scale = (0.003, 0.0004, 0.0015)
export('biomonitor')
