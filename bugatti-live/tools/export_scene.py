"""Run in Blender with the downloaded garage open. Export in its original world coordinates."""
import bpy
import numpy as np
from pathlib import Path
import tempfile

if not bpy.app.background:
    raise RuntimeError('Run this export in a separate Blender background process.')

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public' / 'assets'
CACHE = Path(tempfile.gettempdir()) / 'bugatti-live-bake-v3'
CACHE.mkdir(exist_ok=True)
OUT.mkdir(exist_ok=True, parents=True)
scene = bpy.context.scene
car = set(bpy.data.collections['car'].all_objects)
for obj in scene.objects:
    obj['sourceName'] = obj.name
    if obj in car:
        obj['isCar'] = True

scene.render.engine = 'CYCLES'
scene.cycles.samples = 1
scene.render.bake.margin = 8
prefs = bpy.context.preferences.addons['cycles'].preferences
try:
    prefs.compute_device_type = 'OPTIX'
    prefs.refresh_devices()
    for dev in prefs.devices:
        dev.use = dev.type == 'OPTIX'
    if any(d.use for d in prefs.devices):
        scene.cycles.device = 'GPU'
except TypeError:
    pass


def set_active(obj):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def surface(material):
    tree = material.node_tree
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output)
    shader = next((n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if shader is None:
        shader = tree.nodes.new('ShaderNodeBsdfPrincipled')
    return tree, output, shader


def bake_channel(obj, material, channel, name, size, uv):
    path = CACHE / (name + '.png')
    if path.is_file():
        image = bpy.data.images.load(str(path), check_existing=True)
        image.colorspace_settings.name = 'sRGB' if channel == 'Base Color' else 'Non-Color'
        return image
    tree, output, shader = surface(material)
    original = output.inputs['Surface'].links[0].from_socket
    image = bpy.data.images.new(name, width=size, height=size, alpha=False)
    if channel != 'Base Color':
        image.colorspace_settings.name = 'Non-Color'
    target = tree.nodes.new('ShaderNodeTexImage')
    target.image = image
    tree.nodes.active = target
    emission = tree.nodes.new('ShaderNodeEmission')
    source = shader.inputs[channel]
    if channel != 'Normal':
        if source.is_linked:
            tree.links.new(source.links[0].from_socket, emission.inputs['Color'])
        else:
            value = source.default_value
            emission.inputs[0].default_value = (value,value,value,1) if isinstance(value,float) else value
        tree.links.new(emission.outputs[0], output.inputs['Surface'])
    set_active(obj)
    tree.nodes.active = target
    bpy.ops.object.bake(type='NORMAL' if channel == 'Normal' else 'EMIT', uv_layer=uv)
    image.filepath_raw = str(path)
    image.file_format = 'PNG'
    image.save()
    tree.nodes.remove(emission)
    tree.nodes.remove(target)
    tree.links.new(original, output.inputs['Surface'])
    return image


def use_map(tree, image, uv_node):
    node = tree.nodes.new('ShaderNodeTexImage')
    node.image = image
    tree.links.new(uv_node.outputs[0], node.inputs[0])
    return node


# Bake the procedural asphalt in original object space. The second UV projects its
# top faces across the entire image, independently of the artist's mapping nodes.
road = bpy.data.objects['Plane.016']
road_mat = road.data.materials[0]
uv = road.data.uv_layers.new(name='RoadSurface')
for poly in road.data.polygons:
    for index in poly.loop_indices:
        vert = road.data.vertices[road.data.loops[index].vertex_index]
        point = road.matrix_world @ vert.co
        uv.data[index].uv = ((point.x + 24) / 47.65, (point.y + 29.77) / 57.56) if point.z > 0 else (0,0)
road.data.uv_layers.active_index = 0
road.data.uv_layers[0].active_render = True
road_maps = {ch: bake_channel(road, road_mat, ch, 'asphalt-' + ch.replace(' ', '-'), 2048, 'RoadSurface')
             for ch in ['Base Color', 'Roughness', 'Normal']}
tree, output, shader = surface(road_mat)
uv_node = tree.nodes.new('ShaderNodeUVMap')
uv_node.uv_map = 'RoadSurface'
for ch, image in road_maps.items():
    tex = use_map(tree, image, uv_node)
    src = tex.outputs['Color']
    if ch == 'Normal':
        normal = tree.nodes.new('ShaderNodeNormalMap')
        normal.uv_map = 'RoadSurface'
        tree.links.new(src, normal.inputs['Color'])
        src = normal.outputs['Normal']
    tree.links.new(src, shader.inputs[ch])

# Each graffiti object cuts a different piece out of the same four decal sheets.
# Bake each entire sheet on a temporary quad to preserve every cutout.
bpy.ops.mesh.primitive_plane_add()
quad = bpy.context.object
for material in [m for m in bpy.data.materials if m.name.startswith('scribb')]:
    quad.data.materials.clear()
    quad.data.materials.append(material)
    color = bake_channel(quad, material, 'Base Color', material.name + '-rgb', 1024, 'UVMap')
    alpha = bake_channel(quad, material, 'Alpha', material.name + '-alpha', 1024, 'UVMap')
    packed = bpy.data.images.new(material.name+'-rgba', width=1024, height=1024, alpha=True)
    rgba = np.empty(1024*1024*4, dtype=np.float32)
    opacity = np.empty_like(rgba)
    color.pixels.foreach_get(rgba)
    alpha.pixels.foreach_get(opacity)
    rgba[3::4] = opacity[::4]
    packed.pixels.foreach_set(rgba)
    packed.pack()
    tree, output, shader = surface(material)
    uv_node = tree.nodes.new('ShaderNodeUVMap')
    uv_node.uv_map='UVMap'
    tex = use_map(tree, packed, uv_node)
    tree.links.new(tex.outputs['Color'],shader.inputs['Base Color'])
    tree.links.new(tex.outputs['Alpha'],shader.inputs['Alpha'])
    tree.links.new(shader.outputs[0],output.inputs['Surface'])
bpy.data.objects.remove(quad,do_unlink=True)

# Use glTF-compatible BSDFs for Cycles layered paint and tinted lamp lenses.
for name in ['CSR2_CarPaint','CSR2_Coloured','GlassClear','GlassRed','Blinking Light','Plastic Casing']:
    mat = bpy.data.materials[name]
    tree, output, shader = surface(mat)
    tree.links.new(shader.outputs[0], output.inputs['Surface'])
    def set_value(key, value):
        for link in list(shader.inputs[key].links):
            tree.links.remove(link)
        shader.inputs[key].default_value = value
    if name.startswith('CSR2_'):
        set_value('Roughness', .16 if name.endswith('CarPaint') else .20)
        set_value('Coat Weight', 1.0)
        set_value('Coat Roughness', .06)
        set_value('Metallic', .30 if name.endswith('CarPaint') else .16)
        if name.endswith('Coloured'):
            set_value('Base Color', (.006,.008,.011,1))
    elif name == 'Blinking Light':
        set_value('Base Color',(1,.22,.008,1))
        set_value('Emission Color',(1,.22,.008,1))
        set_value('Emission Strength',6)
    else:
        set_value('Base Color',(.32,.007,.003,1) if name=='GlassRed' else (.075,.09,.10,1))
        set_value('Alpha',.23 if name=='GlassRed' else .10)
        set_value('Roughness',.075)
        set_value('Coat Weight',1)
        set_value('Coat Roughness',.045)
        mat.surface_render_method = 'BLENDED'
for material in bpy.data.materials:
    if not material.node_tree:
        continue
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type == 'TEX_IMAGE' and node.image and not node.image.packed_file and node.image.source == 'FILE' and not Path(bpy.path.abspath(node.image.filepath)).is_file():
            for socket in node.outputs:
                for link in list(socket.links):
                    tree.links.remove(link)

# Most garage triangles belong to bolts and pipework at ceiling height.
# Simplify just those background props; leave every vehicle surface intact.
for obj in scene.objects:
    if obj.type == 'MESH' and obj.name.startswith(('pipe.', 'Plane.003', 'Plane.010')):
        modifier = obj.modifiers.new('Distant garage details', 'DECIMATE')
        modifier.ratio = .22 if obj.name.startswith('pipe.') else .35

for image in bpy.data.images:
    if image.name.startswith(('ladders_', 'PistonTextures', 'scratched-plastic')) and image.size[0] > 1024:
        image.scale(1024,max(1,round(image.size[1]*1024/image.size[0])))
        image.pack()

uv_script = Path(__file__).with_name('garage_uv.py')
if uv_script.exists():
    import sys
    sys.path.insert(0,str(uv_script.parent))
    import garage_uv
    garage_uv.ensure_baked_uvs()
bpy.ops.export_scene.gltf(filepath=str(CACHE/'scene.glb'), export_apply=True, export_cameras=True,
    export_animations=False, use_renderable=True, export_lights=False, export_extras=True,
    export_image_format='WEBP', export_image_quality=92, export_vertex_color='NONE',
    export_skins=False, export_morph=False, export_draco_mesh_compression_enable=False)


# The Blender exporter emits identical buffer ranges for duplicated pipe runs
# and instanced props after modifier evaluation. Share those exact data bytes.
import hashlib
import json
import struct
from os import replace

with (CACHE/'scene.glb').open('rb') as source:
    magic, version, length, json_length, json_chunk = struct.unpack('<4sIIII', source.read(20))
    gltf = json.loads(source.read(json_length))
    binary_length, binary_chunk = struct.unpack('<II', source.read(8))
    binary = source.read(binary_length)
offsets = {}
packed = bytearray()
for view in gltf['bufferViews']:
    offset = view.get('byteOffset', 0)
    payload = binary[offset:offset + view['byteLength']]
    key = hashlib.sha256(payload).digest()
    if key not in offsets:
        packed.extend(bytes(-len(packed) % 4))
        offsets[key] = len(packed)
        packed.extend(payload)
    view['byteOffset'] = offsets[key]

# Export only app-specific extras; original authoring add-on metadata may include local paths.
for category in ['scenes', 'nodes', 'meshes', 'materials', 'images', 'cameras']:
    for item in gltf.get(category, []):
        fields = item.pop('extras', {})
        kept = {k:fields[k] for k in ('sourceName', 'isCar') if k in fields}
        if kept:
            item['extras'] = kept
for material in gltf['materials']:
    specular = material.get('extensions', {}).get('KHR_materials_specular', {})
    if 'specularColorFactor' in specular:
        specular['specularColorFactor'] = [min(1, max(0,v)) for v in specular['specularColorFactor']]
gltf['buffers'][0]['byteLength'] = len(packed)
packed.extend(bytes(-len(packed)%4))
definition = json.dumps(gltf, separators=(',', ':')).encode()
definition += b' ' * (-len(definition)%4)
dest = OUT/'scene.building'
with dest.open('wb') as handle:
    handle.write(struct.pack('<4sIIII', magic, version, len(packed)+len(definition)+28,len(definition),json_chunk))
    handle.write(definition)
    handle.write(struct.pack('<II',len(packed),binary_chunk))
    handle.write(packed)
replace(dest,OUT/'scene.glb')

# Some Windows Blender builds crash in native shutdown after glTF WebP export.
# All resources are already closed and the atomic rename has succeeded here.
import os
import sys
print('Wrote', OUT/'scene.glb', flush=True)
sys.stderr.flush()
os._exit(0)
