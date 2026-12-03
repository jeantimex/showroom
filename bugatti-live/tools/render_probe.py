"""Run from Blender with the original underground garage open."""
import bpy
import math
from pathlib import Path
from mathutils import Vector

assets = Path(__file__).resolve().parents[1] / 'public' / 'assets'
scene = bpy.context.scene
prefs = bpy.context.preferences.addons['cycles'].preferences
try:
    prefs.compute_device_type = 'OPTIX'
    prefs.refresh_devices()
    gpu = [d for d in prefs.devices if d.type == 'OPTIX']
    if gpu:
        for d in prefs.devices:
            d.use = d in gpu
        scene.cycles.device = 'GPU'
except TypeError:
    pass

scene.render.engine = 'CYCLES'
scene.render.resolution_percentage = 100
scene.render.use_sequencer = False
scene.cycles.samples = 80
scene.cycles.use_denoising = True
cam = scene.camera
cam.data.dof.use_dof = False

for ob in list(bpy.data.collections['car'].all_objects):
    ob.hide_render = True
cam.location = (3.67, 13.7, 1.20)
cam.rotation_euler = (math.pi / 2, 0, 0)
cam.data.type = 'PANO'
cam.data.panorama_type = 'EQUIRECTANGULAR'
scene.render.resolution_x, scene.render.resolution_y = 3072, 1536
scene.render.image_settings.file_format = 'HDR'
scene.render.film_transparent = False
scene.render.filepath = str(assets / 'garage-probe.hdr')
bpy.ops.render.render(write_still=True)
