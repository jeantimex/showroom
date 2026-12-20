"""Bake static garage surfaces and export grouped geometry for the runtime lighting pass.

Blender 5.2 background export from the supplied Underground Garage Scene."""

import math
import sys
from pathlib import Path

import bpy as b
from mathutils import Matrix

out = Path(sys.argv[-1])
scene = b.context.scene
car = set(b.data.collections["car"].objects)
for o in car:
    o.hide_render = True
camera = scene.camera
camera.data.type = "ORTHO"
scene.render.engine = "CYCLES"
scene.cycles.samples = 12
scene.cycles.max_bounces = 4
scene.cycles.use_denoising = True
prefs = b.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "OPTIX"
prefs.get_devices()
if any(d.type == "OPTIX" for d in prefs.devices):
    for d in prefs.devices:
        d.use = d.type == "OPTIX"
    scene.cycles.device = "GPU"
scene.render.image_settings.file_format = "JPEG"
scene.render.image_settings.quality = 94
scene.render.resolution_percentage = 100
scene.render.use_border = False
scene.use_nodes = False


def render(name, pos, angle, span, width, height):
    camera.location = pos
    camera.rotation_euler = (angle, 0, 0)
    camera.data.ortho_scale = span
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.filepath = str(out / ("garage-" + name + ".jpg"))
    b.ops.render.render(write_still=True)


render("wall", (0, 26.65, 3.4), math.pi / 2, 24, 4096, 1160)
# Keep direct illumination and grime but leave view-dependent gloss to Three.js.
for n in b.data.materials["wet road.001"].node_tree.nodes:
    if n.type == "BSDF_PRINCIPLED":
        for key, value in [("Roughness", 0.88), ("Metallic", 0), ("Specular IOR Level", 0)]:
            for link in list(n.inputs[key].links):
                b.data.materials["wet road.001"].node_tree.links.remove(link)
            n.inputs[key].default_value = value
render("floor", (3.6684, 13.897, 3.85), 0, 24, 3072, 3072)

# Group static meshes by finish and bake the original transforms into metres.
b.ops.object.select_all(action="DESELECT")
b.context.view_layer.update()
groups = {}
for obj in list(scene.objects):
    if (
        obj.type != "MESH"
        or obj in car
        or obj.name.startswith(("scrib", "Blinking"))
        or obj.name in ("Cube", "Plane.016")
    ):
        continue
    for modifier in obj.modifiers:
        if modifier.type == "BEVEL":
            modifier.segments = 1
        if modifier.type == "SUBSURF":
            modifier.show_viewport = False
    if len(obj.data.polygons) > 2000 and obj.name.startswith(("pipe.", "BezierCurve")):
        dec = obj.modifiers.new("Web detail", "DECIMATE")
        dec.ratio = 0.045
    evaluated = obj.evaluated_get(b.context.evaluated_depsgraph_get())
    mesh = evaluated.data
    transform = (
        Matrix.Scale(4.73 / 6.8871, 4)
        @ Matrix.Translation((-3.6684, -13.897, 0))
        @ obj.matrix_world
    )
    mapping = {}
    for face in mesh.polygons:
        name = (
            mesh.materials[face.material_index].name
            if mesh.materials and mesh.materials[face.material_index]
            else ""
        )
        key = {
            "light": "tube",
            "light2": "tube",
            "concrete": "green",
            "concrete.006": "cement",
            "ladders mat": "ladder",
            "M_WorkShop_01": "rubber",
            "car shader_2": "paint",
        }.get(name, "steel")
        verts, faces = groups.setdefault(key, ([], []))
        ids = []
        for index in face.vertices:
            if (index, key) not in mapping:
                mapping[index, key] = len(verts)
                verts.append(transform @ mesh.vertices[index].co)
            ids.append(mapping[index, key])
        faces.append(ids)
for key, (verts, faces) in groups.items():
    mesh = b.data.meshes.new(key)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.dissolve_limit(bm, angle_limit=0.09, verts=list(bm.verts), edges=list(bm.edges))
    if key in ("steel", "paint", "tube"):
        for f in bm.faces:
            f.smooth = True
        for e in bm.edges:
            if e.is_manifold:
                e.smooth = e.calc_face_angle() < 0.6
    bm.to_mesh(mesh)
    bm.free()
    obj = b.data.objects.new("garage-" + key, mesh)
    scene.collection.objects.link(obj)
    obj.select_set(True)
    print(key, len(faces))
b.ops.export_scene.gltf(
    filepath=str(out / "garage.glb"),
    export_format="GLB",
    use_selection=True,
    export_materials="NONE",
    export_animations=False,
    export_texcoords=False,
    export_normals=True,
)
