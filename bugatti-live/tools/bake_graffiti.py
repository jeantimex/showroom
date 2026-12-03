"""Capture the original paint layers once for the north wall material."""
import math
from pathlib import Path

import bpy

scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 32
scene.cycles.use_denoising = True
for obj in scene.objects:
    if obj.type in {'MESH', 'CURVE', 'SURFACE', 'FONT'}:
        obj.visible_camera = obj.name.startswith('scribb')

camera = scene.camera
camera.data.type = 'ORTHO'
camera.data.ortho_scale = 20
camera.data.dof.use_dof = False
camera.location = (1, 20, 3)
camera.rotation_euler = (math.pi / 2, 0, 0)
scene.render.resolution_x = 4000
scene.render.resolution_y = 1600
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.use_sequencer = False
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.view_settings.view_transform = 'Standard'
scene.view_settings.look = 'None'
scene.view_settings.exposure = -2
scene.view_settings.gamma = 1
scene.render.filepath = str(Path(__file__).resolve().parents[1] / 'public/assets/wall-paint.png')
bpy.ops.render.render(write_still=True)
