"""Builds, bakes Cycles HDR lightmaps + 360 HDR envmap, renders previews, and exports garage.glb.

Run headless:
  blender --background --python blender/bake_and_export.py
"""
import os
import sys
import math
import bpy
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
BUILD_SCRIPT = os.path.join(ROOT, 'blender', 'build_garage.py')
ASSETS_DIR = os.path.join(ROOT, 'public', 'assets')
PREVIEWS_DIR = os.path.join(ROOT, 'blender', 'previews')
os.makedirs(ASSETS_DIR, exist_ok=True)
os.makedirs(PREVIEWS_DIR, exist_ok=True)

# 1. Run build_garage.py
with open(BUILD_SCRIPT, 'r', encoding='utf-8') as f:
    exec(compile(f.read(), BUILD_SCRIPT, 'exec'), {'__name__': '__main__'})

scene = bpy.context.scene
ob_shell = bpy.data.objects['Shell']
ob_floor = bpy.data.objects['Floor']
ob_details = bpy.data.objects['Details']
ob_emit = bpy.data.objects['Emit']

# Add subtle cyan floor accent LEDs near the +X glazed door (as seen in reference image 0)
L2, W2, H = 16.0, 8.0, 4.8


def add_door_floor_leds():
    m_led = bpy.data.materials.new('floor_led')
    try:
        m_led.use_nodes = True
    except Exception:
        pass
    nt = m_led.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    em = nt.nodes.new('ShaderNodeEmission')
    em.inputs[0].default_value = (0.18, 0.78, 1.0, 1.0)
    em.inputs[1].default_value = 18.0
    nt.links.new(em.outputs[0], out.inputs[0])

    me = ob_emit.data
    me.materials.append(m_led)
    mat_idx = len(me.materials) - 1

    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    # Two rows of recessed cyan LEDs along the +X door threshold / approach
    positions = []
    for k in range(5):
        y = -1.2 + 0.6 * k
        positions.append((L2 - 0.55, y))
    for k in range(4):
        x = L2 - 1.3 - 0.75 * k
        positions.append((x, -1.55))
        positions.append((x, 1.55))
    r = 0.032
    segs = 12
    for cx, cy in positions:
        verts = [
            bm.verts.new((cx + r * math.cos(2 * math.pi * s / segs),
                          cy + r * math.sin(2 * math.pi * s / segs),
                          0.004))
            for s in range(segs)
        ]
        f = bm.faces.new(verts)
        f.material_index = mat_idx
    bm.to_mesh(me)
    bm.free()
    me.update()


add_door_floor_leds()


# 2. Generate clean dual UV maps:
#    index 0: 'UVMap' (world-space metric projection, 1 UV unit = 4.0m) for tiled PBR textures
#    index 1: 'LM'    (unique non-overlapping 0..1 UVs) for baked Cycles lightmap
def generate_world_uv(ob, scale=4.0, uv_name='UVMap'):
    me = ob.data
    if uv_name in me.uv_layers:
        uv_layer = me.uv_layers[uv_name]
    else:
        uv_layer = me.uv_layers.new(name=uv_name)
    for poly in me.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            if az >= ax and az >= ay:
                u, v = co.x / scale, co.y / scale
            elif ay >= ax:
                u, v = co.x / scale, co.z / scale
            else:
                u, v = co.y / scale, co.z / scale
            uv_layer.data[li].uv = (u, v)
    return uv_layer


def rebuild_floor_uvs(ob):
    me = ob.data
    while len(me.uv_layers) > 0:
        me.uv_layers.remove(me.uv_layers[0])
    # index 0: UVMap (4m x 4m tiled PBR)
    uv0 = me.uv_layers.new(name='UVMap')
    for loop in me.loops:
        co = me.vertices[loop.vertex_index].co
        uv0.data[loop.index].uv = ((co.x + L2) / 4.0, (co.y + W2) / 4.0)
    # index 1: LM (0..1 exact over floor)
    uv1 = me.uv_layers.new(name='LM')
    for loop in me.loops:
        co = me.vertices[loop.vertex_index].co
        uv1.data[loop.index].uv = ((co.x + L2) / (2.0 * L2), (co.y + W2) / (2.0 * W2))
    me.uv_layers.active = uv0


def rebuild_shell_uvs(ob):
    me = ob.data
    while len(me.uv_layers) > 0:
        me.uv_layers.remove(me.uv_layers[0])
    uv0 = generate_world_uv(ob, scale=4.0, uv_name='UVMap')
    uv1 = me.uv_layers.new(name='LM')
    me.uv_layers.active = uv1
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(
        angle_limit=math.radians(66.0),
        island_margin=0.008,
        area_weight=0.0,
        correct_aspect=True,
        scale_to_bounds=False,
    )
    bpy.ops.object.mode_set(mode='OBJECT')
    me.uv_layers.active = uv0


rebuild_floor_uvs(ob_floor)
rebuild_shell_uvs(ob_shell)

# Smooth-shade the curved metallic tunnel wall and curved ramp roadway so there are no facets
smooth_slots = {
    i for i, s in enumerate(ob_shell.material_slots)
    if s.material and s.material.name in ('steel', 'ramp_road')
}
if smooth_slots:
    for poly in ob_shell.data.polygons:
        if poly.material_index in smooth_slots:
            poly.use_smooth = True

generate_world_uv(ob_details, scale=2.0, uv_name='UVMap')
generate_world_uv(ob_emit, scale=2.0, uv_name='UVMap')


# 3. Configure Cycles on CPU with OpenImageDenoise (fast on 16-core CPU and sandbox-safe)
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.use_denoising = True
scene.cycles.denoiser = 'OPENIMAGEDENOISE'
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.02
scene.cycles.max_bounces = 8
scene.cycles.diffuse_bounces = 4
scene.cycles.glossy_bounces = 4
scene.cycles.transmission_bounces = 4
scene.cycles.sample_clamp_indirect = 10.0

scene.view_settings.view_transform = 'AgX'
try:
    scene.view_settings.look = 'AgX - Medium High Contrast'
except Exception:
    pass
scene.view_settings.exposure = -0.35

print('Cycles configured: engine=CYCLES, device=CPU, denoiser=OPENIMAGEDENOISE')


# 4. Render quick preview stills from the 3 film angles
scene.render.resolution_x = 1024
scene.render.resolution_y = 512
scene.render.resolution_percentage = 100
scene.cycles.samples = 48
scene.render.image_settings.file_format = 'PNG'

for cam_name in ('CamWindows', 'CamLength', 'CamSteel', 'CamStairs'):
    scene.camera = bpy.data.objects[cam_name]
    scene.render.filepath = os.path.join(PREVIEWS_DIR, f'{cam_name}.png')
    bpy.ops.render.render(write_still=True)
    print(f'Rendered preview: {cam_name}.png')


# 5. Render 360 equirectangular HDR environment map from garage center (for PMREM reflections & future cars)
env_cam_data = bpy.data.cameras.new('EnvCam')
env_cam_data.type = 'PANO'
try:
    env_cam_data.panorama_type = 'EQUIRECTANGULAR'
except Exception:
    env_cam_data.cycles.panorama_type = 'EQUIRECTANGULAR'
env_cam = bpy.data.objects.new('EnvCam', env_cam_data)
env_cam.location = (0.0, 0.0, 1.45)
env_cam.rotation_euler = (math.radians(90.0), 0.0, math.radians(-90.0))
scene.collection.objects.link(env_cam)

scene.camera = env_cam
scene.render.resolution_x = 1536
scene.render.resolution_y = 768
scene.cycles.samples = 64
scene.render.image_settings.file_format = 'HDR'
env_path = os.path.join(ASSETS_DIR, 'env_garage.hdr')
scene.render.filepath = env_path
bpy.ops.render.render(write_still=True)
print(f'Rendered 360 HDR envmap: {env_path}')

# Remove temporary env camera
bpy.data.objects.remove(env_cam, do_unlink=True)
bpy.data.cameras.remove(env_cam_data, do_unlink=True)


# 6. Bake HDR Cycles DIFFUSE irradiance lightmaps (Direct + Indirect, Color=False)
def bake_lightmap(ob, width, height, samples, out_path):
    img_name = f'LM_{ob.name}'
    img = bpy.data.images.new(img_name, width=width, height=height, alpha=False, float_buffer=True)

    # Set LM as active UV for baking
    lm_uv = ob.data.uv_layers['LM']
    ob.data.uv_layers.active = lm_uv

    # Add temporary Image Texture node to every material on ob and make it active
    temp_nodes = []
    for slot in ob.material_slots:
        m = slot.material
        if not m or not m.node_tree:
            continue
        nt = m.node_tree
        node = nt.nodes.new('ShaderNodeTexImage')
        node.image = img
        for n in nt.nodes:
            n.select = False
        node.select = True
        nt.nodes.active = node
        temp_nodes.append((nt, node))

    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob

    scene.cycles.samples = samples
    scene.render.bake.use_pass_direct = True
    scene.render.bake.use_pass_indirect = True
    scene.render.bake.use_pass_color = False
    scene.render.bake.margin = 16
    scene.render.bake.use_clear = True

    print(f'Baking {ob.name} lightmap ({width}x{height}, {samples} samples)...')
    bpy.ops.object.bake(type='DIFFUSE')

    img.filepath_raw = out_path
    img.file_format = 'HDR'
    img.save()
    print(f'Saved HDR lightmap: {out_path}')

    # Cleanup temp bake nodes and restore UVMap as active
    for nt, node in temp_nodes:
        nt.nodes.remove(node)
    bpy.data.images.remove(img)
    ob.data.uv_layers.active = ob.data.uv_layers['UVMap']


bake_lightmap(ob_shell, 2048, 2048, 128, os.path.join(ASSETS_DIR, 'lm_shell.hdr'))
bake_lightmap(ob_floor, 1024, 512, 128, os.path.join(ASSETS_DIR, 'lm_floor.hdr'))


# 7. Save .blend file and export clean garage.glb
blend_path = os.path.join(ROOT, 'blender', 'stark_garage.blend')
bpy.ops.wm.save_as_mainfile(filepath=blend_path)
print(f'Saved blend file: {blend_path}')

# Select only geometry objects for GLB export
bpy.ops.object.select_all(action='DESELECT')
for ob in (ob_shell, ob_floor, ob_details, ob_emit):
    ob.select_set(True)

glb_path = os.path.join(ASSETS_DIR, 'garage.glb')
bpy.ops.export_scene.gltf(
    filepath=glb_path,
    export_format='GLB',
    use_selection=True,
    export_yup=True,
    export_texcoords=True,
    export_normals=True,
    export_materials='EXPORT',
    export_cameras=False,
    export_lights=False,
)
print(f'Exported GLB: {glb_path}')
