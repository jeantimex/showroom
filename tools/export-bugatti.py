"""Convert the Chiron source to glTF with material names used by the runtime preset.

Run in background Blender on the supplied garage scene, with -- <textures-dir> <output.glb>."""

import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

textures, output = map(Path, sys.argv[sys.argv.index("--") + 1 :])
objects = [
    o
    for o in bpy.data.collections["car"].objects
    if o.type == "MESH" and o.name != "_CSB" and not o.name.endswith("GlassInside")
]
bpy.ops.object.select_all(action="DESELECT")
# Work on the source's explicit left/right parts, without the redundant mirror modifiers.
for obj in objects:
    obj.select_set(True)
    obj.modifiers.clear()

# The source points down -Y, which exports as +Z in glTF.
bounds = [o.matrix_world @ v.co for o in objects for v in o.data.vertices]
lo, hi = [Vector(tuple(fn(axis) for axis in zip(*bounds, strict=False))) for fn in (min, max)]
origin = (hi + lo) * 0.5
origin.z = lo.z
scale = 4.73 / (hi.y - lo.y)
transform = Matrix.Scale(scale, 4) @ Matrix.Translation(-origin)
for obj in objects:
    obj.matrix_world = transform @ obj.matrix_world
bpy.context.view_layer.update()
for obj in objects:
    if obj.name.startswith(("Wheel_", "Caliper")):
        vs = [obj.matrix_world @ v.co for v in obj.data.vertices]
        print(obj.name, [(round(min(a), 5), round(max(a), 5)) for a in zip(*vs, strict=False)])
        if obj.name.startswith("Wheel_"):
            obj.location.z -= min(p.z for p in vs)
print("Size", (hi - lo) * scale)

# Rebuild portable glTF material graphs. Runtime finishes supply coat, glass and lights.
groups = {
    "CSR2_Carbon1": "Carbon_Fiber_001",
    "CSR2_Interior": "Interior",
    "CSR2_InteriorZone2A": "Interior",
    "CSR2_InteriorZone2": "Interior",
    "bottons": "Interior",
    "miter": "Interior",
    "CSR2_CalliperBadge": "CalliperBadge",
    "CSR2_Badge": "Badge",
    **{"CSR2_Grille" + str(n): "Grille" + str(n) for n in (1, 2, 3)},
    **{"CSR2_Wheel1A_" + part: "Wheel1A" for part in ("Rotor", "Tire", "Rim")},
    **{
        key: "Light"
        for key in ("headlight", "brake park light", "brake light", "Park light", "CSR2_Light")
    },
}


def image(nodes, file, data=False):
    node = nodes.new("ShaderNodeTexImage")
    node.image = bpy.data.images.load(str(textures / file), check_existing=True)
    if data:
        node.image.colorspace_settings.name = "Non-Color"
    return node.outputs["Color"]


for mat in sorted({s.material for o in objects for s in o.material_slots}, key=lambda m: m.name):
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    nodes.clear()
    bs = nodes.new("ShaderNodeBsdfPrincipled")
    link(bs.outputs[0], nodes.new("ShaderNodeOutputMaterial").inputs["Surface"])
    bs.inputs["Base Color"].default_value = (0.025, 0.026, 0.029, 1)
    bs.inputs["Roughness"].default_value = 0.42
    mat.use_backface_culling = True
    group = groups.get(mat.name)
    if not group:
        continue
    if group == "Carbon_Fiber_001":
        link(image(nodes, group + "_basecolor.jpg"), bs.inputs["Base Color"])
        link(image(nodes, group + "_roughness.jpg", True), bs.inputs["Roughness"])
        continue
    link(image(nodes, group + "_diff.png"), bs.inputs["Base Color"])
    if group in ("Badge", "CalliperBadge", "Grille1", "Grille3", "Interior"):
        mat.surface_render_method = "DITHERED"
        link(image(nodes, group + "_opac.png", True), bs.inputs["Alpha"])
    normal = ("Wheel1" if group == "Wheel1A" else group) + "_nrml.png"
    if (textures / normal).exists():
        bump = nodes.new("ShaderNodeNormalMap")
        link(image(nodes, normal, True), bump.inputs["Color"])
        link(bump.outputs[0], bs.inputs["Normal"])
    if group == "Light" or mat.name in ("miter", "bottons"):
        link(image(nodes, group + "_emissive.png"), bs.inputs["Emission Color"])
        bs.inputs["Emission Strength"].default_value = 1

bpy.ops.export_scene.gltf(
    filepath=str(output),
    export_format="GLB",
    use_selection=True,
    export_animations=False,
    export_skins=False,
    export_morph=False,
    export_extras=False,
    export_yup=True,
    export_materials="EXPORT",
    export_normals=True,
    export_texcoords=True,
)
