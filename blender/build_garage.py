"""Builds the Stark-garage shell (no cars, no props) in the current Blender scene.

Run inside Blender:  exec(open(r".../blender/build_garage.py").read())

Blender axes: X = room length, Y = room width (+Y is the window wall), Z = up.
Objects produced:
  Shell   - walls, ceiling, beams, steel wall panel + plinth   (lightmapped)
  Floor   - single quad, UV 0..1                               (lightmapped)
  Details - window/door frames, fixture trims                  (not baked)
  Emit    - windows (daylight), shades, troffers, downlights   (emitters)
"""
import bpy, bmesh, math
from mathutils import Vector

L2, W2, H = 16.0, 7.0, 5.8          # half length, half width (at floor), ceiling height
T = math.tan(math.radians(15.0))    # parallel \ \ cross-section at 15 deg: both walls shift +T*z as z rises
ROOM_C = Vector((0, T * (H * 0.5), H * 0.5))

# ---------------------------------------------------------------- reset scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
for coll in (bpy.data.meshes, bpy.data.lights, bpy.data.cameras, bpy.data.materials):
    for d in list(coll):
        coll.remove(d)
scene = bpy.context.scene


# ---------------------------------------------------------------- materials
def mat(name, color=(0.5, 0.5, 0.5), rough=1.0, emit=None, strength=0.0):
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    if emit is not None:
        e = nt.nodes.new('ShaderNodeEmission')
        e.inputs[0].default_value = (*emit, 1.0)
        e.inputs[1].default_value = strength
        nt.links.new(e.outputs[0], out.inputs[0])
    else:
        p = nt.nodes.new('ShaderNodeBsdfPrincipled')
        p.inputs['Base Color'].default_value = (*color, 1.0)
        p.inputs['Roughness'].default_value = rough
        nt.links.new(p.outputs[0], out.inputs[0])
    return m


M_conc = mat('concrete', (0.36, 0.29, 0.215))
M_pil = mat('pilaster', (0.36, 0.29, 0.215))
M_ceil = mat('ceiling', (0.37, 0.31, 0.24))
M_floor = mat('floor', (0.07, 0.07, 0.075))
M_beam = mat('beam', (0.03, 0.03, 0.032))
M_plinth = mat('plinth', (0.05, 0.05, 0.05))
M_ramp = mat('ramp_road', (0.06, 0.065, 0.07))
M_steel = mat('steel', (0.55, 0.57, 0.60))
M_frame = mat('frame', (0.02, 0.02, 0.022))
M_alum = mat('aluminum', (0.62, 0.65, 0.68), rough=0.35)

# Transparent in Cycles so baked light passes cleanly into the stairwell; upgraded to reflective glass in Three.js
M_sglass = bpy.data.materials.new('stair_glass')
try:
    M_sglass.use_nodes = True
except Exception:
    pass
_nt_sg = M_sglass.node_tree
_nt_sg.nodes.clear()
_out_sg = _nt_sg.nodes.new('ShaderNodeOutputMaterial')
_tr_sg = _nt_sg.nodes.new('ShaderNodeBsdfTransparent')
_tr_sg.inputs[0].default_value = (1.0, 1.0, 1.0, 1.0)
_nt_sg.links.new(_tr_sg.outputs[0], _out_sg.inputs[0])

M_day = mat('daylight', emit=(0.0, 0.0, 0.0), strength=0.0)
M_shade = mat('shade', (0.42, 0.38, 0.32), rough=0.88)
M_trof = mat('troffer', emit=(0.92, 0.98, 1.0), strength=18.0)
M_tube = mat('fl_tube', emit=(0.92, 0.98, 1.0), strength=18.0)
M_niche = mat('niche_light', emit=(1.0, 0.92, 0.80), strength=4.5)
M_dl = mat('downlight', emit=(1.0, 0.74, 0.48), strength=2.5)
M_dl_win = mat('downlight_win', emit=(1.0, 0.74, 0.48), strength=2.5)
M_dl_opp = mat('downlight_opp', emit=(1.0, 0.74, 0.48), strength=2.5)
M_up = mat('uplight', emit=(0.85, 0.95, 1.0), strength=2.0)
M_door = mat('doorglass', emit=(1.0, 0.78, 0.48), strength=2.5)


# ---------------------------------------------------------------- mesh builder
class Builder:
    def __init__(self, name):
        self.name, self.verts, self.faces, self.fm, self.mats = name, [], [], [], []

    def poly(self, pts, m, toward=None, away=None):
        pts = [Vector(p) for p in pts]
        c = sum(pts, Vector()) / len(pts)
        n = Vector()
        for i in range(len(pts)):
            a, b = pts[i], pts[(i + 1) % len(pts)]
            n += Vector(((a.y - b.y) * (a.z + b.z), (a.z - b.z) * (a.x + b.x), (a.x - b.x) * (a.y + b.y)))
        if toward is not None and n.dot(Vector(toward) - c) < 0:
            pts.reverse()
        if away is not None and n.dot(c - Vector(away)) < 0:
            pts.reverse()
        i0 = len(self.verts)
        self.verts += [tuple(p) for p in pts]
        self.faces.append(list(range(i0, i0 + len(pts))))
        if m not in self.mats:
            self.mats.append(m)
        self.fm.append(self.mats.index(m))

    def build(self):
        me = bpy.data.meshes.new(self.name)
        me.from_pydata(self.verts, [], self.faces)
        for m in self.mats:
            me.materials.append(m)
        me.polygons.foreach_set('material_index', self.fm)
        me.update()
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(self.name, me)
        scene.collection.objects.link(ob)
        return ob


# wall-space mappings: (u along wall, z up, d depth into the wall) -> world
# Parallel \ \ cross-section at 15 deg: both +Y (window) and -Y (alcove/niches) walls lean toward +Y as z rises
def PI(x, y, z): return (x, y, z)
def PN(u, z, d): return (u, W2 + d + T * z, z)            # window wall (\ leaning outward to +Y)
def PS(u, z, d): return (u, -W2 - d + T * z, z)           # opposite long wall (\ parallel, leaning inward to +Y)
def _yc(u, z): return (u + T * z) if abs(abs(u) - W2) < 1e-6 else u
def PW(u, z, d): return (-L2 - d, _yc(u, z), z)           # ramp end wall
def PE(u, z, d): return (L2 + d, _yc(u, z), z)            # door end wall


def box(b, P, a, c, m, skip=()):
    def pt(i, j, k):
        return P(c[0] if i else a[0], c[1] if j else a[1], c[2] if k else a[2])
    cen = Vector(P((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2))
    quads = {
        (0, 0): [(0, 0, 0), (0, 1, 0), (0, 1, 1), (0, 0, 1)], (0, 1): [(1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1)],
        (1, 0): [(0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)], (1, 1): [(0, 1, 0), (1, 1, 0), (1, 1, 1), (0, 1, 1)],
        (2, 0): [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)], (2, 1): [(0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)],
    }
    for key, q in quads.items():
        if key not in skip:
            b.poly([pt(*t) for t in q], m, away=cen)


def grid_wall(b, P, us, zs, holes, m, depth):
    for i in range(len(us) - 1):
        for j in range(len(zs) - 1):
            u0, u1, z0, z1 = us[i], us[i + 1], zs[j], zs[j + 1]
            if (i, j) not in holes:
                b.poly([P(u0, z0, 0), P(u1, z0, 0), P(u1, z1, 0), P(u0, z1, 0)], m, toward=ROOM_C)
            elif depth > 0:
                c = P((u0 + u1) / 2, (z0 + z1) / 2, depth / 2)
                edges = (((-1, 0), (u0, z0), (u0, z1)), ((1, 0), (u1, z0), (u1, z1)),
                         ((0, -1), (u0, z0), (u1, z0)), ((0, 1), (u0, z1), (u1, z1)))
                for (di, dj), (ua, za), (ub, zb) in edges:
                    if (i + di, j + dj) in holes:
                        continue
                    # Skip floor-level bottom sill reveal so doorways/ramps stay flush with the floor
                    if za == 0 and zb == 0:
                        continue
                    b.poly([P(ua, za, 0), P(ub, zb, 0), P(ub, zb, depth), P(ua, za, depth)], m, toward=c)


shell, floor, details, emit = Builder('Shell'), Builder('Floor'), Builder('Details'), Builder('Emit')
lights = []


def spot(name, loc, dirv, energy, color, size_deg, blend, radius=0.04):
    ld = bpy.data.lights.new(name, 'SPOT')
    ld.energy, ld.color = energy, color
    ld.spot_size, ld.spot_blend, ld.shadow_soft_size = math.radians(size_deg), blend, radius
    ob = bpy.data.objects.new(name, ld)
    ob.location = loc
    ob.rotation_euler = Vector(dirv).to_track_quat('-Z', 'Y').to_euler()
    lights.append(ob)


def area_light(name, loc, dirv, energy, color, sx, sy):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.shape = 'RECTANGLE'
    ld.size, ld.size_y = sx, sy
    ld.energy, ld.color = energy, color
    ob = bpy.data.objects.new(name, ld)
    ob.location = loc
    ob.rotation_euler = Vector(dirv).to_track_quat('-Z', 'Y').to_euler()
    lights.append(ob)


# ---------------------------------------------------------------- floor / ceiling / beams
floor.poly([(-L2, -W2, 0), (L2, -W2, 0), (L2, W2, 0), (-L2, W2, 0)], M_floor, toward=ROOM_C)
y_shift = T * H
yc_s, yc_n = -W2 + y_shift, W2 + y_shift
shell.poly([(-L2, yc_s, H), (L2, yc_s, H), (L2, yc_n, H), (-L2, yc_n, H)], M_ceil, toward=ROOM_C)
# 4 dark ceiling beams (2 outer beams leaving 1.45m clear strip for visible wall-washers + 2 inner beams forming 3 bays)
BEAM_Y = (-5.55 + y_shift, -1.85 + y_shift, 1.85 + y_shift, 5.55 + y_shift)
for y in BEAM_Y:
    box(shell, PI, (-L2, y - 0.14, H - 0.28), (L2, y + 0.14, H), M_beam, skip={(2, 1), (0, 0), (0, 1)})

# ---------------------------------------------------------------- window wall (+Y)
WIN_W, PIL, NB, SILL, HEAD, REV = 4.6, 0.7, 5, 1.0, 2.3, 0.45
x0 = -(NB * WIN_W + (NB - 1) * PIL) / 2
bays = [(x0 + k * (WIN_W + PIL), x0 + k * (WIN_W + PIL) + WIN_W) for k in range(NB)]
us = [-L2] + [v for bay in bays for v in bay] + [L2]
grid_wall(shell, PN, us, [0, SILL, HEAD, H], {(1 + 2 * k, 1) for k in range(NB)}, M_conc, REV)
FR = 0.05
for k, (u0, u1) in enumerate(bays):
    um = (u0 + u1) / 2
    emit.poly([PN(u0, SILL, 0.40), PN(u1, SILL, 0.40), PN(u1, HEAD, 0.40), PN(u0, HEAD, 0.40)], M_day, toward=ROOM_C)
    box(details, PN, (u0, SILL, 0.32), (u0 + FR, HEAD, 0.38), M_frame)
    box(details, PN, (u1 - FR, SILL, 0.32), (u1, HEAD, 0.38), M_frame)
    box(details, PN, (um - 0.035, SILL, 0.32), (um + 0.035, HEAD, 0.38), M_frame)
    box(details, PN, (u0, SILL, 0.32), (u1, SILL + FR, 0.38), M_frame)
    box(details, PN, (u0, HEAD - FR, 0.32), (u1, HEAD, 0.38), M_frame)
    for p, (a, c) in enumerate(((u0 + FR, um - 0.035), (um + 0.035, u1 - FR))):   # uniform level roller shades
        drop = 0.38
        emit.poly([PN(a, HEAD - drop, 0.31), PN(c, HEAD - drop, 0.31), PN(c, HEAD, 0.31), PN(a, HEAD, 0.31)], M_shade, toward=ROOM_C)
        box(details, PN, (a, HEAD - drop - 0.025, 0.295), (c, HEAD - drop, 0.32), M_frame)

# Subtle protruding slanted concrete pilasters separating each double-pane window bay (10cm relief, clean seamless concrete)
for k in range(NB + 1):
    px_c = x0 + k * (WIN_W + PIL) - PIL * 0.5
    box(shell, PN, (px_c - 0.28, 0.0, -0.10), (px_c + 0.28, H, 0.0), M_pil, skip={(1, 0), (1, 1), (2, 1)})

# Short concrete window-head lintel / roller-shade valance band above every double-pane window (22cm tall, 4cm relief)
for (u0, u1) in bays:
    box(shell, PN, (u0 - 0.07, HEAD, -0.04), (u1 + 0.07, HEAD + 0.22, 0.0), M_pil, skip={(0, 0), (0, 1), (2, 1)})

# ---------------------------------------------------------------- opposite wall (-Y) with shallow low-arch niche lights + recessed alcove, staircase & kitchenette
# 6 shallow low-arch niche lights spaced at 5.3m so every light sits dead-center in its own 5.3m concrete slab!
NN, NS, NR, NR_Z, NZ0, ND, SEG = 6, 5.3, 0.58, 0.36, 4.92, 0.14, 16
ALCOVE_H = 2.65
ALCOVE_X0, ALCOVE_X1 = -11.5, 13.8
Y_STAIR_FRONT = -12.2   # Flush plane for the left solid Wall + glass staircase front (5.2m behind -W2)
Y_WORKSHOP = -13.8      # Deeper workshop back wall (stepped inward 1.6m behind the right glass side return)
ST_X0, ST_X1 = 4.2, 9.0
ST_Y0, ST_Y1 = -15.4, Y_STAIR_FRONT

centers = [-(NN - 1) * NS / 2 + k * NS for k in range(NN)]
us = sorted(set([-L2, ALCOVE_X0, ALCOVE_X1, L2] + [v for c in centers for v in (c - NR, c, c + NR)]))
zs_s = [0, ALCOVE_H, NZ0, NZ0 + NR_Z, H]

# Holes: (1) low-arch recessed lights in row j=2, (2) open recessed workshop/kitchenette alcove in row j=0
holes = set()
for i in range(len(us) - 1):
    um = (us[i] + us[i + 1]) * 0.5
    if ALCOVE_X0 < um < ALCOVE_X1:
        holes.add((i, 0))
    for c in centers:
        if c - NR < um < c + NR:
            holes.add((i, 2))

grid_wall(shell, PS, us, zs_s, holes, M_conc, 0)

# Shallow low-arch recessed wall lights high up on the upper slanted concrete fascia
for idx_n, c in enumerate(centers):
    arc = [(c + NR * math.cos(math.pi * i / SEG), NZ0 + NR_Z * math.sin(math.pi * i / SEG)) for i in range(SEG + 1)]
    arc[0], arc[SEG // 2], arc[SEG] = (c + NR, NZ0), (c, NZ0 + NR_Z), (c - NR, NZ0)
    right = [(c + NR, NZ0 + NR_Z)] + arc[:SEG // 2 + 1]
    left = [(c - NR, NZ0 + NR_Z)] + arc[SEG // 2:][::-1]
    for pl in (right, left):
        shell.poly([PS(u, z, 0) for u, z in pl], M_conc, toward=ROOM_C)
    inner = PS(c, NZ0 + 0.12, ND / 2)
    for i in range(SEG):
        (ua, za), (ub, zb) = arc[i], arc[i + 1]
        shell.poly([PS(ua, za, 0), PS(ub, zb, 0), PS(ub, zb, ND), PS(ua, za, ND)], M_conc, toward=inner)
    shell.poly([PS(c - NR, NZ0, 0), PS(c + NR, NZ0, 0), PS(c + NR, NZ0, ND), PS(c - NR, NZ0, ND)], M_conc, toward=inner)
    # Recessed glowing low-arch light diffuser close to the wall face (shallow ND = 0.14m)
    emit.poly([PS(u, z, ND - 0.015) for u, z in arc], M_niche, toward=ROOM_C)
    # Soft directional light casting out of each niche (subtle moody glow at night, matching Mark II still)
    nloc = PS(c, NZ0 + NR_Z * 0.48, ND * 0.35)
    spot(f'NicheLight{idx_n}', nloc, (0.0, 1.0, 0.15), 24, (1.0, 0.92, 0.80), 120, 0.75, 0.16)

# Recessed lower alcove:
#   - Left solid Wall (x = 9.0..13.8) + Glass staircase front (x = 4.2..9.0) flush at y = Y_STAIR_FRONT (-13.2)
#   - Right glass side return (x = 4.2, y = -13.2..-14.8) stepping inward to the workshop back wall (y = -14.8)
#   - Workshop back wall (x = -11.5..4.2) at y = Y_WORKSHOP (-14.8)
y_fascia = -W2 + T * ALCOVE_H
alcove_c = Vector(((ALCOVE_X0 + ALCOVE_X1) * 0.5, (y_fascia + Y_STAIR_FRONT) * 0.5, ALCOVE_H * 0.5))
st_floor_c = Vector(((ST_X0 + ST_X1) * 0.5, (ST_Y0 + ST_Y1) * 0.5, ALCOVE_H * 0.5))

# Floor: workshop side (-11.5..4.2, y=-8..-14.8), front of staircase+left wall (4.2..13.8, y=-8..-13.2), stairwell (4.2..9.0, y=-13.2..-16.4)
shell.poly(
    [(ALCOVE_X0, -W2, 0.0), (ST_X0, -W2, 0.0), (ST_X0, Y_WORKSHOP, 0.0), (ALCOVE_X0, Y_WORKSHOP, 0.0)],
    M_ramp,
    toward=alcove_c,
)
shell.poly(
    [(ST_X0, -W2, 0.0), (ALCOVE_X1, -W2, 0.0), (ALCOVE_X1, Y_STAIR_FRONT, 0.0), (ST_X0, Y_STAIR_FRONT, 0.0)],
    M_ramp,
    toward=alcove_c,
)
shell.poly(
    [(ST_X0, ST_Y1, 0.0), (ST_X1, ST_Y1, 0.0), (ST_X1, ST_Y0, 0.0), (ST_X0, ST_Y0, 0.0)],
    M_ramp,
    toward=st_floor_c,
)

# Back walls:
# 1. Workshop back wall (x = -11.5..4.2, y = Y_WORKSHOP = -14.8)
shell.poly(
    [(ALCOVE_X0, Y_WORKSHOP, 0.0), (ST_X0, Y_WORKSHOP, 0.0), (ST_X0, Y_WORKSHOP, ALCOVE_H), (ALCOVE_X0, Y_WORKSHOP, ALCOVE_H)],
    M_conc,
    toward=alcove_c,
)
# 2. Left solid Wall (x = 9.0..13.8, y = Y_STAIR_FRONT = -13.2) — flush with the glass staircase front!
shell.poly(
    [(ST_X1, Y_STAIR_FRONT, 0.0), (ALCOVE_X1, Y_STAIR_FRONT, 0.0), (ALCOVE_X1, Y_STAIR_FRONT, ALCOVE_H), (ST_X1, Y_STAIR_FRONT, ALCOVE_H)],
    M_conc,
    toward=alcove_c,
)

# Outer enclosing side walls of the alcove: -X side (x = -11.5 to Y_WORKSHOP) and +X side (x = 13.8 to Y_STAIR_FRONT)
shell.poly(
    [(ALCOVE_X0, -W2, 0.0), (ALCOVE_X0, Y_WORKSHOP, 0.0), (ALCOVE_X0, Y_WORKSHOP, ALCOVE_H), (ALCOVE_X0, y_fascia, ALCOVE_H)],
    M_conc,
    toward=alcove_c,
)
shell.poly(
    [(ALCOVE_X1, -W2, 0.0), (ALCOVE_X1, Y_STAIR_FRONT, 0.0), (ALCOVE_X1, Y_STAIR_FRONT, ALCOVE_H), (ALCOVE_X1, y_fascia, ALCOVE_H)],
    M_conc,
    toward=alcove_c,
)

# Stairwell enclosing solid concrete walls (back y = ST_Y0, +X side x = ST_X1, and -X solid rear x = ST_X0 behind glass return)
shell.poly(
    [(ST_X0, ST_Y0, 0.0), (ST_X1, ST_Y0, 0.0), (ST_X1, ST_Y0, ALCOVE_H), (ST_X0, ST_Y0, ALCOVE_H)],
    M_conc,
    toward=st_floor_c,
)
shell.poly(
    [(ST_X1, ST_Y0, 0.0), (ST_X1, ST_Y1, 0.0), (ST_X1, ST_Y1, ALCOVE_H), (ST_X1, ST_Y0, ALCOVE_H)],
    M_conc,
    toward=st_floor_c,
)
shell.poly(
    [(ST_X0, ST_Y0, 0.0), (ST_X0, Y_WORKSHOP, 0.0), (ST_X0, Y_WORKSHOP, ALCOVE_H), (ST_X0, ST_Y0, ALCOVE_H)],
    M_conc,
    toward=st_floor_c,
)

# Alcove ceiling (stairwell cutout is x in [ST_X0, ST_X1], y in [ST_Y0, ST_Y1])
shell.poly(
    [(ALCOVE_X0, y_fascia, ALCOVE_H), (ST_X0, y_fascia, ALCOVE_H), (ST_X0, Y_WORKSHOP, ALCOVE_H), (ALCOVE_X0, Y_WORKSHOP, ALCOVE_H)],
    M_ceil,
    toward=alcove_c,
)
shell.poly(
    [(ST_X0, y_fascia, ALCOVE_H), (ALCOVE_X1, y_fascia, ALCOVE_H), (ALCOVE_X1, Y_STAIR_FRONT, ALCOVE_H), (ST_X0, Y_STAIR_FRONT, ALCOVE_H)],
    M_ceil,
    toward=alcove_c,
)

# Upper stairwell shaft above the cutout (z = ALCOVE_H .. H) so the staircase visibly ascends to the upper floor
ST_TOP = H
st_c = Vector(((ST_X0 + ST_X1) * 0.5, (ST_Y0 + ST_Y1) * 0.5, (ALCOVE_H + ST_TOP) * 0.5))
shell.poly([(ST_X0, ST_Y0, ALCOVE_H), (ST_X1, ST_Y0, ALCOVE_H), (ST_X1, ST_Y0, ST_TOP), (ST_X0, ST_Y0, ST_TOP)], M_conc, toward=st_c)
shell.poly([(ST_X0, ST_Y1, ALCOVE_H), (ST_X1, ST_Y1, ALCOVE_H), (ST_X1, ST_Y1, ST_TOP), (ST_X0, ST_Y1, ST_TOP)], M_conc, toward=st_c)
shell.poly([(ST_X0, ST_Y0, ALCOVE_H), (ST_X0, ST_Y1, ALCOVE_H), (ST_X0, ST_Y1, ST_TOP), (ST_X0, ST_Y0, ST_TOP)], M_conc, toward=st_c)
shell.poly([(ST_X1, ST_Y0, ALCOVE_H), (ST_X1, ST_Y1, ALCOVE_H), (ST_X1, ST_Y1, ST_TOP), (ST_X1, ST_Y0, ST_TOP)], M_conc, toward=st_c)
shell.poly([(ST_X0, ST_Y0, ST_TOP), (ST_X1, ST_Y0, ST_TOP), (ST_X1, ST_Y1, ST_TOP), (ST_X0, ST_Y1, ST_TOP)], M_ceil, toward=st_c)

# 2 slanted dark structural steel columns in the workshop area, front face flush with the slanted concrete fascia!
for cx in (-7.2, 1.0):
    cw, cd = 0.16, 0.36
    pts_bot = [(cx - cw, -W2 - cd, 0.0), (cx + cw, -W2 - cd, 0.0), (cx + cw, -W2, 0.0), (cx - cw, -W2, 0.0)]
    pts_top = [(cx - cw, y_fascia - cd, ALCOVE_H), (cx + cw, y_fascia - cd, ALCOVE_H), (cx + cw, y_fascia, ALCOVE_H), (cx - cw, y_fascia, ALCOVE_H)]
    col_c = Vector((cx, (-W2 + y_fascia - cd) * 0.5, ALCOVE_H * 0.5))
    for k in range(4):
        kn = (k + 1) % 4
        shell.poly([pts_bot[k], pts_bot[kn], pts_top[kn], pts_top[k]], M_beam, away=col_c)

# Modern floating / cantilevered open-riser concrete staircase inside the glass enclosure
# Ascends from x = 5.45 (landing near glass door) up to x = 8.9 (upper floor), 1.7m wide along the back wall
N_STEPS = 16
for step in range(N_STEPS):
    t0 = step / N_STEPS
    sx0 = 5.45 + (ST_X1 - 5.75) * t0
    sx1 = sx0 + 0.34
    sz = 0.18 + 3.15 * t0
    box(shell, PI, (sx0, ST_Y0 + 0.08, sz - 0.075), (sx1, ST_Y0 + 1.78, sz), M_conc)

# Sleek brushed-steel diagonal handrail mounted along the stairwell back wall (matching movie reference)
hr_y = ST_Y0 + 0.14
hr_p0 = (5.35, hr_y, 0.92)
hr_p1 = (ST_X1 - 0.15, hr_y, 3.85)
hr_c = Vector(((hr_p0[0] + hr_p1[0]) * 0.5, hr_y, 2.3))
details.poly([(hr_p0[0], hr_y - 0.025, hr_p0[2]), (hr_p1[0], hr_y - 0.025, hr_p1[2]), (hr_p1[0], hr_y - 0.025, hr_p1[2] + 0.045), (hr_p0[0], hr_y - 0.025, hr_p0[2] + 0.045)], M_alum, toward=(hr_c.x, hr_y - 1.0, hr_c.z))
details.poly([(hr_p0[0], hr_y + 0.025, hr_p0[2]), (hr_p1[0], hr_y + 0.025, hr_p1[2]), (hr_p1[0], hr_y + 0.025, hr_p1[2] + 0.045), (hr_p0[0], hr_y + 0.025, hr_p0[2] + 0.045)], M_alum, toward=(hr_c.x, hr_y + 1.0, hr_c.z))
details.poly([(hr_p0[0], hr_y - 0.025, hr_p0[2] + 0.045), (hr_p1[0], hr_y - 0.025, hr_p1[2] + 0.045), (hr_p1[0], hr_y + 0.025, hr_p1[2] + 0.045), (hr_p0[0], hr_y + 0.025, hr_p0[2] + 0.045)], M_alum, toward=(hr_c.x, hr_y, hr_c.z + 2.0))

# Flush front glass enclosure & framed glass door at y = ST_Y1 (-13.2, flush with left Wall)
# + angled/90-deg glass side return on the -X side (x = ST_X0 = 4.2, y = -13.2 .. -14.8) meeting the workshop wall!
# Low architectural concrete plinth/curb along the glass base (front + side return)
box(shell, PI, (ST_X0 - 0.04, ST_Y1 - 0.10, 0.0), (ST_X1 + 0.04, ST_Y1 + 0.10, 0.09), M_conc)
box(shell, PI, (ST_X0 - 0.10, Y_WORKSHOP, 0.0), (ST_X0 + 0.10, ST_Y1 + 0.04, 0.09), M_conc)

# Brushed aluminum vertical mullions across the 4-panel front glass wall (3 glass panels + 1 glass door on the -X right)
DOOR_X0, DOOR_X1 = ST_X0 + 0.08, ST_X0 + 1.20
for mx in (ST_X0 + 0.032, DOOR_X0, DOOR_X1, 6.60, 7.80, ST_X1 - 0.032):
    box(details, PI, (mx - 0.032, ST_Y1 - 0.035, 0.09), (mx + 0.032, ST_Y1 + 0.035, ALCOVE_H), M_alum)
# Top & bottom aluminum header/sill channels (front)
box(details, PI, (ST_X0, ST_Y1 - 0.04, ALCOVE_H - 0.075), (ST_X1, ST_Y1 + 0.04, ALCOVE_H), M_alum)
box(details, PI, (ST_X0, ST_Y1 - 0.04, 0.09), (ST_X1, ST_Y1 + 0.04, 0.145), M_alum)

# Commercial brushed-aluminum door frame: wider vertical stiles + bottom kickplate rail + 4 horizontal muntins
box(details, PI, (DOOR_X0, ST_Y1 - 0.036, 0.145), (DOOR_X0 + 0.085, ST_Y1 + 0.036, ALCOVE_H - 0.075), M_alum)
box(details, PI, (DOOR_X1 - 0.085, ST_Y1 - 0.036, 0.145), (DOOR_X1, ST_Y1 + 0.036, ALCOVE_H - 0.075), M_alum)
box(details, PI, (DOOR_X0, ST_Y1 - 0.036, 0.145), (DOOR_X1, ST_Y1 + 0.036, 0.34), M_alum)  # wide bottom kickplate
for hz in (0.76, 1.20, 1.64, 2.08):
    box(details, PI, (DOOR_X0 + 0.08, ST_Y1 - 0.028, hz), (DOOR_X1 - 0.08, ST_Y1 + 0.028, hz + 0.044), M_alum)

# Proper 3D tubular D-shaped brushed-aluminum pull handles (front & back of the door stile, matching movie close-up!)
hx = DOOR_X1 - 0.042
hr = 0.015
hz0, hz1 = 0.94, 1.32
for side in (1.0, -1.0):
    y_base = ST_Y1 + side * 0.036
    y_bar = ST_Y1 + side * 0.115
    # Top & bottom horizontal standoffs + mounting escutcheon collars
    for sz in (hz0, hz1):
        box(details, PI, (hx - 0.022, min(y_base, y_base + side * 0.012), sz - 0.022),
            (hx + 0.022, max(y_base, y_base + side * 0.012), sz + 0.022), M_alum)
        box(details, PI, (hx - hr, min(y_base, y_bar), sz - hr),
            (hx + hr, max(y_base, y_bar), sz + hr), M_alum)
    # Vertical grip bar connecting the two standoffs (hollow D-handle silhouette!)
    box(details, PI, (hx - hr, y_bar - hr, hz0 - hr), (hx + hr, y_bar + hr, hz1 + hr), M_alum)

# Side glass return wall on the -X side stepping inward from ST_Y1 (-13.2) to Y_WORKSHOP (-14.8)
box(details, PI, (ST_X0 - 0.032, Y_WORKSHOP - 0.032, 0.09), (ST_X0 + 0.032, Y_WORKSHOP + 0.032, ALCOVE_H), M_alum)
box(details, PI, (ST_X0 - 0.04, Y_WORKSHOP, ALCOVE_H - 0.075), (ST_X0 + 0.04, ST_Y1, ALCOVE_H), M_alum)
box(details, PI, (ST_X0 - 0.04, Y_WORKSHOP, 0.09), (ST_X0 + 0.04, ST_Y1, 0.145), M_alum)

# Architectural glass panes (front + side return; transparent in Cycles, reflective glass in Three.js)
details.poly([(ST_X0, ST_Y1, 0.14), (ST_X1, ST_Y1, 0.14), (ST_X1, ST_Y1, ALCOVE_H - 0.07), (ST_X0, ST_Y1, ALCOVE_H - 0.07)], M_sglass, toward=(6.6, 0.0, 1.3))
details.poly([(ST_X0, Y_WORKSHOP, 0.14), (ST_X0, ST_Y1, 0.14), (ST_X0, ST_Y1, ALCOVE_H - 0.07), (ST_X0, Y_WORKSHOP, ALCOVE_H - 0.07)], M_sglass, toward=(0.0, -14.0, 1.3))

# Warm stairwell lighting (glows through the glass enclosure and illuminates the ascending concrete steps)
st_mid_y = (ST_Y0 + ST_Y1) * 0.5
spot('StairLight1', (6.2, st_mid_y, 3.6), (0.0, 0.0, -1.0), 230, (1.0, 0.82, 0.56), 115, 0.6, 0.16)
spot('StairLight2', (8.1, st_mid_y, 4.3), (0.0, 0.0, -1.0), 260, (1.0, 0.82, 0.56), 115, 0.6, 0.16)
emit.poly([(4.8, st_mid_y - 0.3, ST_TOP - 0.04), (8.6, st_mid_y - 0.3, ST_TOP - 0.04), (8.6, st_mid_y + 0.3, ST_TOP - 0.04), (4.8, st_mid_y + 0.3, ST_TOP - 0.04)], M_door, toward=(6.7, st_mid_y, 0.0))

# Suspended industrial indirect/direct linear fluorescent trough fixtures (matching Iron Man 1 close-up!)
# Mounted end-to-end in pairs along Y, with brushed-aluminum gull-wing reflector tray underneath,
# 360-deg cylindrical glowing T8 tubes above, vertical suspension rods, and upward ceiling bounce light.
def add_suspended_fl(fx, fy, length=2.15, z_tray=ALCOVE_H - 0.19):
    hy = length * 0.5
    # 1. Vertical suspension rods & ceiling canopies
    for sy in (fy - hy * 0.82, fy + hy * 0.82):
        box(details, PI, (fx - 0.012, sy - 0.012, z_tray), (fx + 0.012, sy + 0.012, ALCOVE_H), M_alum)
        box(details, PI, (fx - 0.035, sy - 0.035, ALCOVE_H - 0.018), (fx + 0.035, sy + 0.035, ALCOVE_H), M_alum)

    # 2. Brushed-aluminum gull-wing side reflectors with a glowing frosted bottom diffuser slot
    # Bottom glowing linear diffuser strip (visible when looking from underneath!)
    emit.poly(
        [(fx - 0.048, fy - hy + 0.02, z_tray - 0.015), (fx + 0.048, fy - hy + 0.02, z_tray - 0.015),
         (fx + 0.048, fy + hy - 0.02, z_tray - 0.015), (fx - 0.048, fy + hy - 0.02, z_tray - 0.015)],
        M_tube, toward=(fx, fy, z_tray - 2.0),
    )
    box(details, PI, (fx - 0.055, fy - hy, z_tray - 0.012), (fx + 0.055, fy + hy, z_tray), M_alum)
    for side in (-1.0, 1.0):
        x_in = fx + side * 0.055
        x_out = fx + side * 0.135
        z_in = z_tray - 0.008
        z_out = z_tray + 0.036
        # Top & bottom faces of the angled reflector wing
        details.poly([(x_in, fy - hy, z_in), (x_out, fy - hy, z_out), (x_out, fy + hy, z_out), (x_in, fy + hy, z_in)], M_alum, toward=(fx, fy, z_tray + 2.0))
        details.poly([(x_in, fy - hy, z_in - 0.008), (x_out, fy - hy, z_out - 0.008), (x_out, fy + hy, z_out - 0.008), (x_in, fy + hy, z_in - 0.008)], M_alum, toward=(fx, fy, z_tray - 2.0))
        # Subtle glowing perforated light strip along each angled wing edge
        emit.poly(
            [(x_out - side * 0.022, fy - hy + 0.03, z_out - 0.012), (x_out - side * 0.004, fy - hy + 0.03, z_out - 0.006),
             (x_out - side * 0.004, fy + hy - 0.03, z_out - 0.006), (x_out - side * 0.022, fy + hy - 0.03, z_out - 0.012)],
            M_tube, toward=(fx + side * 2.0, fy, z_tray - 1.0),
        )
        # Outer thin metallic lip strip along the wing edge
        box(details, PI, (x_out - 0.006, fy - hy, z_out - 0.008), (x_out + 0.006, fy + hy, z_out + 0.006), M_frame)

    # End caps sealing both ends of the reflector trough
    for ey in (fy - hy, fy + hy):
        box(details, PI, (fx - 0.135, ey - 0.010, z_tray - 0.012), (fx + 0.135, ey + 0.010, z_tray + 0.044), M_alum)

    # 3. Dual cylindrical glowing T8 fluorescent tubes sitting cleanly above & proud of the reflector trough
    r_tube = 0.022
    t_segs = 8
    z_tube = z_tray + 0.056
    ty0, ty1 = fy - hy + 0.03, fy + hy - 0.03
    for tx in (fx - 0.068, fx + 0.068):
        ring0 = [(tx + r_tube * math.cos(2 * math.pi * s / t_segs), ty0, z_tube + r_tube * math.sin(2 * math.pi * s / t_segs)) for s in range(t_segs)]
        ring1 = [(tx + r_tube * math.cos(2 * math.pi * s / t_segs), ty1, z_tube + r_tube * math.sin(2 * math.pi * s / t_segs)) for s in range(t_segs)]
        for s in range(t_segs):
            sn = (s + 1) % t_segs
            emit.poly([ring0[s], ring1[s], ring1[sn], ring0[sn]], M_tube, away=(tx, fy, z_tube))

    # 4. Indirect upward bounce onto the concrete ceiling + direct downward workshop illumination
    area_light(f'FL_up_{fx:.1f}_{fy:.1f}', (fx, fy, z_tube + 0.035), (0.0, 0.0, 1.0), 55, (0.94, 0.98, 1.0), 0.16, length - 0.12)
    area_light(f'FL_dn_{fx:.1f}_{fy:.1f}', (fx, fy, z_tray - 0.03), (0.0, 0.0, -1.0), 60, (0.94, 0.98, 1.0), 0.22, length - 0.12)


FL_Y_ROWS = (-8.25, -10.55)
FL_X_COLS = (-9.8, -7.2, -4.6, -2.0, 0.6, 3.2, 5.8, 8.4, 11.0)
for fy in FL_Y_ROWS:
    for fx in FL_X_COLS:
        add_suspended_fl(fx, fy)

# Overhead metallic electrical conduit rail running along X near the front edge of the alcove ceiling
box(details, PI, (ALCOVE_X0 + 0.4, y_fascia - 0.42, ALCOVE_H - 0.09), (ALCOVE_X1 - 0.4, y_fascia - 0.36, ALCOVE_H - 0.03), M_alum)

# ---------------------------------------------------------------- end wall -X: curved garage entrance ramp tunnel + uplights
RY0, RY1, RH, R_REV = -4.2, 3.6, 2.28, 0.55
grid_wall(shell, PW, [-W2, RY0, RY1, W2], [0, RH, H], {(1, 0)}, M_conc, R_REV)

# Wide, spacious 155-degree circular-arc subterranean driveway ramp (easily fits wide supercars).
R_SEG = 56
R_CEIL = H + 0.8
ARC_CX, ARC_CY = -L2 - R_REV - 3.1, -6.15  # (-19.65, -6.15) -> both outer steel wall & curb start cleanly behind right jamb (x<-16.55, y>+3.60)
ARC_R_OUT = 10.55
ARC_R_IN = 2.6
A0 = math.radians(-16.0)   # outer steel wall & curb tuck cleanly behind right jamb
A1 = math.radians(158.0)   # sweeps 174 degrees around behind left wall
I_PORTAL = 25              # exact integer segment index so inner wall welds watertight to left jamb!
S_PORTAL = I_PORTAL / R_SEG


def ramp_outer(s):
    a = A0 + (A1 - A0) * s
    x = ARC_CX - ARC_R_OUT * math.sin(a)
    y = ARC_CY + ARC_R_OUT * math.cos(a)
    # Smooth curved ascent (gentle near garage floor, steeper as it curves up into the hillside)
    z = 3.2 * (s ** 1.45)
    return x, y, z


def ramp_curb_in(s):
    a = A0 + (A1 - A0) * s
    x = ARC_CX - (ARC_R_OUT - 0.36) * math.sin(a)
    y = ARC_CY + (ARC_R_OUT - 0.36) * math.cos(a)
    z = 3.2 * (s ** 1.45)
    return x, y, z


def ramp_inner(s):
    _, _, z = ramp_outer(s)
    if s <= S_PORTAL + 1e-9:
        # Flush with the garage floor (z=0) across the entire portal opening from y=+2.85 to y=-3.4
        t = min(1.0, s / S_PORTAL)
        y = (RY1 + 0.05) * (1.0 - t) + RY0 * t
        return -L2 - R_REV, y, 0.0
    # Past the left portal jamb, curve smoothly around the inner arc (wide ~7.9m roadway!)
    t = (s - S_PORTAL) / (1.0 - S_PORTAL)
    a_in = math.radians(158.0) * t
    blend = min(1.0, t * 2.5)
    x = (-L2 - R_REV) * (1.0 - blend) + (ARC_CX - ARC_R_IN * math.sin(a_in)) * blend
    y = RY0 * (1.0 - blend) + (ARC_CY + ARC_R_IN * math.cos(a_in)) * blend
    return x, y, z * 0.80 * t


def ramp_mid(s):
    xc, yc, zc = ramp_curb_in(s)
    xi, yi, zi = ramp_inner(s)
    return (xc + xi) * 0.5, (yc + yi) * 0.5, zi + (zc - zi) * 0.38


outer_pts = [ramp_outer(i / R_SEG) for i in range(R_SEG + 1)]
curb_pts = [ramp_curb_in(i / R_SEG) for i in range(R_SEG + 1)]
mid_pts = [ramp_mid(i / R_SEG) for i in range(R_SEG + 1)]
inner_pts = [ramp_inner(i / R_SEG) for i in range(R_SEG + 1)]

for i in range(R_SEG):
    s0 = i / R_SEG
    xo0, yo0, zo0 = outer_pts[i]
    xo1, yo1, zo1 = outer_pts[i + 1]
    xc0, yc0, zc0 = curb_pts[i]
    xc1, yc1, zc1 = curb_pts[i + 1]
    xm0, ym0, zm0 = mid_pts[i]
    xm1, ym1, zm1 = mid_pts[i + 1]
    xi0, yi0, zi0 = inner_pts[i]
    xi1, yi1, zi1 = inner_pts[i + 1]

    ztop0 = max(R_CEIL, zo0 + 3.4)
    ztop1 = max(R_CEIL, zo1 + 3.4)
    mid_tunnel = ((xo0 + xi0) * 0.5, (yo0 + yi0) * 0.5, (zo0 + ztop0) * 0.5)

    # Tall curved metallic outer wall of the helical ramp tunnel
    shell.poly(
        [(xo0, yo0, zo0), (xo1, yo1, zo1), (xo1, yo1, ztop1), (xo0, yo0, ztop0)],
        M_steel,
        toward=mid_tunnel,
    )
    # Sloping curb ledge along the base of the curved wall (houses the uplights)
    shell.poly(
        [(xo0, yo0, zo0 + 0.08), (xo1, yo1, zo1 + 0.08), (xc1, yc1, zc1 + 0.08), (xc0, yc0, zc0 + 0.08)],
        M_plinth,
        toward=(xc0, yc0, zc0 + 5.0),
    )
    shell.poly(
        [(xc0, yc0, zc0), (xc1, yc1, zc1), (xc1, yc1, zc1 + 0.08), (xc0, yc0, zc0 + 0.08)],
        M_plinth,
        toward=(xi0, yi0, zc0),
    )
    # Seamless sloping driveway roadway surface (2 smooth strips connecting flush to z=0 garage floor)
    shell.poly(
        [(xc0, yc0, zc0), (xc1, yc1, zc1), (xm1, ym1, zm1), (xm0, ym0, zm0)],
        M_ramp,
        toward=(xm0, ym0, zm0 + 5.0),
    )
    shell.poly(
        [(xm0, ym0, zm0), (xm1, ym1, zm1), (xi1, yi1, zi1), (xi0, yi0, zi0)],
        M_ramp,
        toward=(xi0, yi0, zi0 + 5.0),
    )
    # Inner curved concrete wall past the left portal jamb (exact integer index = watertight weld!)
    if i >= I_PORTAL:
        shell.poly(
            [(xi0, yi0, zi0), (xi1, yi1, zi1), (xi1, yi1, ztop1), (xi0, yi0, ztop0)],
            M_conc,
            toward=mid_tunnel,
        )
    # High tunnel ceiling enclosing the ramp (far above portal height RH)
    shell.poly(
        [(xo0, yo0, ztop0), (xo1, yo1, ztop1), (xi1, yi1, ztop1), (xi0, yi0, ztop0)],
        M_plinth,
        toward=(xm0, ym0, 0.0),
    )

# Portal threshold floor strip (extended generously past right jamb so zero ocean sliver ever peeks through!)
shell.poly(
    [(-L2, RY0 - 0.5, 0.0), (-L2, RY1 + 1.2, 0.0), (-L2 - R_REV - 1.5, RY1 + 1.2, 0.0), (-L2 - R_REV - 1.5, RY0 - 0.5, 0.0)],
    M_ramp,
    toward=ROOM_C,
)

# Close far tunnel ends (s=0 hidden behind right jamb with steel mat, s=1 hidden at 158 deg)
for idx, cap_mat in ((0, M_steel), (R_SEG, M_plinth)):
    xo, yo, zo = outer_pts[idx]
    xi, yi, zi = inner_pts[idx]
    ztop = max(R_CEIL, zo + 3.4)
    toward_pt = mid_pts[R_SEG // 2]
    shell.poly([(xo, yo, zo), (xi, yi, zi), (xi, yi, ztop), (xo, yo, ztop)], cap_mat, toward=toward_pt)

# 22 slender architectural ramp uplights starting right at the right jamb and marching around the 174-deg curve
# Hugs the curved wall (0.075m offset) with a slimmer 46-deg grazing beam so light erupts directly from the fixture base
# as tall, narrow, high-contrast vertical shafts with deep dark valleys between lamps (matching Iron Man 1)!
N_UP = 22
for k in range(N_UP):
    s = 0.025 + 0.895 * (k / (N_UP - 1))
    a = A0 + (A1 - A0) * s
    xo, yo, zo = ramp_outer(s)
    # Place light 0.075m inward from outer circular wall along radial direction (tight against wall base)
    rad_x, rad_y = math.sin(a), -math.cos(a)
    lx, ly, lz = xo + 0.075 * rad_x, yo + 0.075 * rad_y, zo + 0.085
    emit.poly(
        [(lx - 0.04, ly - 0.04, lz), (lx + 0.04, ly - 0.04, lz),
         (lx + 0.04, ly + 0.04, lz), (lx - 0.04, ly + 0.04, lz)],
        M_up,
        toward=(lx, ly, lz + 5.0),
    )
    # Slim, tall grazing uplight hugging the wall from the very base
    spot(f'Up{k}', (lx, ly, lz + 0.012), (-0.24 * rad_x, -0.24 * rad_y, 1.0), 265, (0.86, 0.96, 1.0), 46, 0.88, 0.035)

# ---------------------------------------------------------------- end wall +X: wide recessed 4-leaf door alcove + floor-to-ceiling 4x3 gridded window
DH = 2.28
GW0, GW1 = -5.2, -2.5     # Right-side (-Y) floor-to-ceiling 4-row x 3-col gridded glass window (2.7m wide, inside slanted wall top -5.45)
N0, N1, N_DEP = -1.2, 4.9, 1.05  # Wide recessed doorway alcove (6.1m wide x 1.05m deep) with space beside the 4-leaf door
D0, D1 = -0.5, 3.5        # 4-leaf door (4.0m wide) inside the recess, leaving 1.4m on +Y (left) & 0.7m on -Y (right)
grid_wall(shell, PE, [-W2, GW0, GW1, N0, N1, W2], [0, DH, H], {(1, 0), (3, 0)}, M_conc, 0.0)

# 1. Floor-to-ceiling 4-row x 3-col gridded glass window (GW0 .. GW1, z = 0 .. DH, reveal depth 0.32m)
gw_c = Vector((L2 + 0.16, (GW0 + GW1) * 0.5, DH * 0.5))
shell.poly([PE(GW0, 0, 0), PE(GW0, DH, 0), PE(GW0, DH, 0.32), PE(GW0, 0, 0.32)], M_conc, toward=gw_c)
shell.poly([PE(GW1, 0, 0), PE(GW1, DH, 0), PE(GW1, DH, 0.32), PE(GW1, 0, 0.32)], M_conc, toward=gw_c)
shell.poly([PE(GW0, DH, 0), PE(GW1, DH, 0), PE(GW1, DH, 0.32), PE(GW0, DH, 0.32)], M_conc, toward=gw_c)
emit.poly([PE(GW0, 0, 0.28), PE(GW1, 0, 0.28), PE(GW1, DH, 0.28), PE(GW0, DH, 0.28)], M_door, toward=ROOM_C)
for col in range(4):
    u = GW0 + (GW1 - GW0) * (col / 3.0)
    w_m = 0.055 if col in (0, 3) else 0.045
    u0 = u if col == 0 else (u - w_m if col == 3 else u - w_m * 0.5)
    box(details, PE, (u0, 0.0, 0.20), (u0 + w_m, DH, 0.26), M_frame)
for row in range(5):
    z = DH * (row / 4.0)
    h_m = 0.055 if row in (0, 4) else 0.045
    z0 = z if row == 0 else (z - h_m if row == 4 else z - h_m * 0.5)
    box(details, PE, (GW0, z0, 0.21), (GW1, z0 + h_m, 0.25), M_frame)

# 2. Wide recessed doorway alcove (N0..N1, depth N_DEP) enclosing the 4-leaf door + side wall pockets
n_c = Vector((L2 + N_DEP * 0.5, (N0 + N1) * 0.5, DH * 0.5))
# Recess floor, ceiling, left/right side walls, and back wall flanking the 4-leaf door
shell.poly([PE(N0, 0, 0), PE(N1, 0, 0), PE(N1, 0, N_DEP), PE(N0, 0, N_DEP)], M_ramp, toward=n_c)
shell.poly([PE(N0, DH, 0), PE(N1, DH, 0), PE(N1, DH, N_DEP), PE(N0, DH, N_DEP)], M_ceil, toward=n_c)
shell.poly([PE(N0, 0, 0), PE(N0, DH, 0), PE(N0, DH, N_DEP), PE(N0, 0, N_DEP)], M_conc, toward=n_c)
shell.poly([PE(N1, 0, 0), PE(N1, DH, 0), PE(N1, DH, N_DEP), PE(N1, 0, N_DEP)], M_conc, toward=n_c)
shell.poly([PE(N0, 0, N_DEP), PE(D0, 0, N_DEP), PE(D0, DH, N_DEP), PE(N0, DH, N_DEP)], M_conc, toward=n_c)
shell.poly([PE(D1, 0, N_DEP), PE(N1, 0, N_DEP), PE(N1, DH, N_DEP), PE(D1, DH, N_DEP)], M_conc, toward=n_c)

# 4-leaf door with wider solid wood/panel stiles & top rail + 4 crisp upper frosted glass panels (matching movie still!)
LEAF_W = (D1 - D0) / 4.0
STILE_W = 0.18            # Generous solid panel border on left & right of each glass pane
GLASS_Z0, GLASS_Z1 = 1.06, 1.96
box(details, PE, (D0, 0.0, N_DEP - 0.08), (D1, GLASS_Z0, N_DEP), M_plinth)
box(details, PE, (D0, GLASS_Z1, N_DEP - 0.08), (D1, DH, N_DEP), M_plinth)
for leaf in range(4):
    lx0 = D0 + leaf * LEAF_W
    lx1 = lx0 + LEAF_W
    # Wider solid vertical stiles framing each door leaf's glass pane (no z-fighting with lower/upper rails)
    box(details, PE, (lx0, GLASS_Z0, N_DEP - 0.08), (lx0 + STILE_W, GLASS_Z1, N_DEP), M_plinth)
    box(details, PE, (lx1 - STILE_W, GLASS_Z0, N_DEP - 0.08), (lx1, GLASS_Z1, N_DEP), M_plinth)
    # Thin dark door-leaf reveal seam between adjacent leaves
    if leaf > 0:
        box(details, PE, (lx0 - 0.012, 0.0, N_DEP - 0.095), (lx0 + 0.012, DH, N_DEP - 0.075), M_frame)
    # Glowing upper frosted glass panel inside each of the 4 door leaves
    emit.poly(
        [PE(lx0 + STILE_W, GLASS_Z0, N_DEP - 0.04), PE(lx1 - STILE_W, GLASS_Z0, N_DEP - 0.04),
         PE(lx1 - STILE_W, GLASS_Z1, N_DEP - 0.04), PE(lx0 + STILE_W, GLASS_Z1, N_DEP - 0.04)],
        M_door, toward=ROOM_C,
    )
    # Sleek vertical brushed-aluminum D-pull handles on the center meeting stiles of the 4-leaf door
    if leaf in (1, 2):
        du_h = (lx1 - 0.065) if leaf == 1 else (lx0 + 0.065)
        for sz in (0.92, 1.26):
            box(details, PE, (du_h - 0.013, sz - 0.013, N_DEP - 0.165), (du_h + 0.013, sz + 0.013, N_DEP - 0.08), M_alum)
        box(details, PE, (du_h - 0.013, 0.907, N_DEP - 0.18), (du_h + 0.013, 1.273, N_DEP - 0.152), M_alum)

# 5 small warm recessed downlights in the doorway recess ceiling (matching Mark II close-up!)
for k_dl in range(5):
    du = N0 + 0.75 + (N1 - N0 - 1.5) * (k_dl / 4.0)
    dx = L2 + N_DEP * 0.52
    for r, z, b, m in ((0.045, DH - 0.015, emit, M_dl), (0.07, DH - 0.008, details, M_frame)):
        b.poly([(dx + r * math.cos(2 * math.pi * s / 14), du + r * math.sin(2 * math.pi * s / 14), z) for s in range(14)], m, toward=(dx, du, 0))
    spot(f'DoorRecessDL{k_dl}', (dx, du, DH - 0.04), (0.0, 0.0, -1.0), 48, (1.0, 0.80, 0.52), 95, 0.65, 0.03)

# ---------------------------------------------------------------- ceiling fixtures
# Exactly 3 staggered checkerboard rows of recessed 2x4 fluorescent troffers between the 4 dark ceiling beams
TROF_Y = (-3.7 + y_shift, 0.0 + y_shift, 3.7 + y_shift)
TROF_X_EVEN = (-12.8, -6.4, 0.0, 6.4, 12.8)
TROF_X_ODD = (-9.6, -3.2, 3.2, 9.6)
for row_idx, y in enumerate(TROF_Y):
    xs = TROF_X_EVEN if (row_idx % 2 == 0) else TROF_X_ODD
    for x in xs:
        # Outer dark trim bezel flush with ceiling
        details.poly(
            [(x - 0.72, y - 0.32, H - 0.01), (x + 0.72, y - 0.32, H - 0.01),
             (x + 0.72, y + 0.32, H - 0.01), (x - 0.72, y + 0.32, H - 0.01)],
            M_frame, toward=(x, y, 0),
        )
        # Dual lengthwise glowing fluorescent bays separated by a central metallic reflector spine
        for dy0, dy1 in ((-0.26, -0.035), (0.035, 0.26)):
            emit.poly(
                [(x - 0.66, y + dy0, H - 0.022), (x + 0.66, y + dy0, H - 0.022),
                 (x + 0.66, y + dy1, H - 0.022), (x - 0.66, y + dy1, H - 0.022)],
                M_trof, toward=(x, y, 0),
            )
        # Central aluminum spine + 3 subtle cross louver ribs
        details.poly(
            [(x - 0.66, y - 0.035, H - 0.026), (x + 0.66, y - 0.035, H - 0.026),
             (x + 0.66, y + 0.035, H - 0.026), (x - 0.66, y + 0.035, H - 0.026)],
            M_alum, toward=(x, y, 0),
        )
        for lx in (-0.33, 0.0, 0.33):
            details.poly(
                [(x + lx - 0.014, y - 0.26, H - 0.028), (x + lx + 0.014, y - 0.26, H - 0.028),
                 (x + lx + 0.014, y + 0.26, H - 0.028), (x + lx - 0.014, y + 0.26, H - 0.028)],
                M_alum, toward=(x, y, 0),
            )
# Small rectangular recessed wall-washer downlights clearly visible in the 1.45m strip between outer beams and slanted walls
# Exactly 3 evenly spaced lights between every two pilasters (per window bay) — zero lights colliding with pilasters
DL_Y = (yc_s + 0.58, yc_n - 0.58)
DL_X = [u0 + (u1 - u0) * (j + 0.5) / 3.0 for (u0, u1) in bays for j in range(3)]
for y in DL_Y:
    is_north = y > y_shift
    # Aim higher into the upper slanted wall with a tighter source radius so the wash is noticeably brighter
    # right near the ceiling fixture (creamy-warm hotspot) and falls off softly down the concrete panel!
    aim_y = 0.80 if is_north else -0.80
    dl_mat = M_dl_win if is_north else M_dl_opp
    for i, x in enumerate(DL_X):
        for rx, ry, z, b, m in ((0.12, 0.065, H - 0.02, emit, dl_mat), (0.15, 0.09, H - 0.01, details, M_frame)):
            b.poly([(x - rx, y - ry, z), (x + rx, y - ry, z), (x + rx, y + ry, z), (x - rx, y + ry, z)], m, toward=(x, y, 0))
        spot(f'DL{"N" if is_north else "S"}{i}', (x, y, H - 0.05), (0.0, aim_y, -1.0), 185, (1.0, 0.82, 0.58), 92, 1.0, 0.11)

# ---------------------------------------------------------------- build objects
ob_shell, ob_floor, ob_details, ob_emit = shell.build(), floor.build(), details.build(), emit.build()
lc = bpy.data.collections.get('Lights') or bpy.data.collections.new('Lights')
if lc.name not in scene.collection.children:
    scene.collection.children.link(lc)
for ob in lights:
    lc.objects.link(ob)

# floor UV: exact 0..1 over the quad
uv = ob_floor.data.uv_layers.new(name='LM')
for loop in ob_floor.data.loops:
    co = ob_floor.data.vertices[loop.vertex_index].co
    uv.data[loop.index].uv = ((co.x + L2) / (2 * L2), (co.y + W2) / (2 * W2))

# world: black, all light comes from the fixtures and the windows
w = scene.world or bpy.data.worlds.new('World')
scene.world = w
try:
    w.use_nodes = True
except Exception:
    pass
bg = next((n for n in w.node_tree.nodes if n.type == 'BACKGROUND'), None)
if bg:
    bg.inputs[1].default_value = 0.0

# preview cameras (roughly the film angles)
def cam(name, loc, target, lens=22):
    cd = bpy.data.cameras.new(name)
    cd.lens, cd.sensor_width = lens, 36
    ob = bpy.data.objects.new(name, cd)
    ob.location = loc
    ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(ob)
    return ob

cam('CamWindows', (1, -2.8, 1.0), (0, 6.4, 2.5))
cam('CamLength', (-13.5, -0.4, 1.1), (16, 0, 2.2))
cam('CamSteel', (-3.5, -3.5, 0.7), (-16, 4.2, 2.8), 24)
cam('CamStairs', (11.0, -0.5, 1.5), (5.5, -10.5, 1.8), 24)
scene.camera = bpy.data.objects['CamWindows']
print('garage built:', len(ob_shell.data.polygons), 'shell faces,', len(lights), 'lights')
