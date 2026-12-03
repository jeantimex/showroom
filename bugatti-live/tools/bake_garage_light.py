"""Capture shadowed wall radiance, floor irradiance and the cylindrical post atlas."""
import bpy
import math
import os
import sys
import tempfile
from pathlib import Path
from mathutils import Vector
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parent))
from garage_uv import COLUMNS, WALLS, ensure_baked_uvs

assets = Path(__file__).resolve().parents[1] / 'public' / 'assets'
work = Path(tempfile.mkdtemp(prefix='chiron-light-'))
scene = bpy.context.scene
scene.render.engine='CYCLES'
prefs=bpy.context.preferences.addons['cycles'].preferences
try:
    prefs.compute_device_type='OPTIX'
    prefs.refresh_devices()
    if any(d.type=='OPTIX' for d in prefs.devices):
        for d in prefs.devices:
            d.use = d.type == 'OPTIX'
        scene.cycles.device='GPU'
except TypeError:
    pass
scene.cycles.samples=48
scene.cycles.use_denoising=True
scene.render.resolution_percentage=100
scene.render.film_transparent=False
scene.render.use_sequencer=False
scene.view_settings.view_transform='Standard'
scene.view_settings.look='None'
scene.view_settings.exposure=-2
scene.view_settings.gamma=1
scene.render.image_settings.file_format='JPEG'
scene.render.image_settings.quality=95
scene.render.image_settings.color_mode='RGB'
cam=scene.camera
hero_position=tuple(cam.matrix_world.translation)
cam.data.dof.use_dof=False
cam.data.type='ORTHO'

def show_camera_targets(names):
    for ob in list(scene.objects):
        if ob.type in {'MESH','CURVE','SURFACE','FONT'}:
            ob.visible_camera = ob.name in names

def render(path):
    scene.render.filepath=str(path)
    bpy.ops.render.render(write_still=True)

def set_dimensions(width, height):
    scene.render.resolution_x=width
    scene.render.resolution_y=height

def cpu_image(name, width, height, rgb):
    image=bpy.data.images.new(name,width,height,alpha=True,float_buffer=False)
    pixels=np.zeros((height,width,4), dtype=np.float32)
    pixels[:,:,:3]=rgb
    pixels[:,:,3]=1
    image.pixels.foreach_set(pixels.ravel())
    image.filepath_raw=str(assets / name)
    image.file_format='JPEG'
    image.save(quality=95)

# The underside has a repeated array and bevels. Project the original shaded surface
# in world space, so every repeated ceiling bay keeps its own lighting.
show_camera_targets({'Plane.003','Plane.010'})
cam.location=(0,0,4.0)
cam.rotation_euler=(math.pi,0,0)
cam.data.ortho_scale=64
set_dimensions(2048,2048)
render(assets/'ceiling-radiance.jpg')
if '--columns' not in sys.argv:
    # The supplied concrete wall is fully metallic. Normal-incidence orthographs
    # would move its wide glossy lobes. Sample it from the original hero camera.
    show_camera_targets({'Cube'})
    reference = hero_position
    cam.location = reference
    cam.rotation_euler=(math.pi/2,0,0)
    cam.data.type='PANO'
    cam.data.panorama_type='EQUIRECTANGULAR'
    set_dimensions(6144,3072)
    f=work/'walls-panoramic.jpg'
    render(f)
    im=bpy.data.images.load(str(f),check_existing=False)
    pw,ph=im.size
    panorama=np.empty(pw*ph*4,dtype=np.float32)
    im.pixels.foreach_get(panorama)
    panorama=panorama.reshape(ph,pw,4)
    bpy.data.images.remove(im)
    captures=[]
    h,w=448,3072
    atlas_u,atlas_v=np.meshgrid((np.arange(w,dtype=np.float32)+0.5)/w-.5,(np.arange(h,dtype=np.float32)+0.5)/h-.5)
    for center,direction,width in WALLS:
        dx=center[0]+direction[1]*atlas_u*(width+.1)-reference[0]
        dy=center[1]-direction[0]*atlas_u*(width+.1)-reference[1]
        dz=center[2]+atlas_v*7-reference[2]
        x=(.5+np.arctan2(dx,dy)/(2*np.pi))*pw-.5
        y=(.5+np.arctan2(dz,np.sqrt(dx*dx+dy*dy))/np.pi)*ph-.5
        x0=np.floor(x).astype(np.int32)
        y0=np.clip(np.floor(y).astype(np.int32),0,ph-2)
        rx=(x-x0)[:,:,None]
        ry=(y-y0)[:,:,None]
        low=panorama[y0,x0%pw,:3]*(1-rx)+panorama[y0,(x0+1)%pw,:3]*rx
        high=panorama[y0+1,x0%pw,:3]*(1-rx)+panorama[y0+1,(x0+1)%pw,:3]*rx
        captures.append((low*(1-ry)+high*ry).astype(np.float32))
    cpu_image('wall-radiance.jpg',w,h*4,np.concatenate(captures[::-1],axis=0))
    cam.data.type='ORTHO'
    if '--walls' in sys.argv:
        print('Updated wall radiance atlas.')
        sys.exit(0)
    floor=bpy.data.objects['Plane.016']
    show_camera_targets({floor.name})
    old=floor.data.materials[0]
    floor_mat=old.copy()
    floor.data.materials[0]=floor_mat
    tree=floor_mat.node_tree
    output=next(n for n in tree.nodes if n.type=='OUTPUT_MATERIAL')
    orig=output.inputs['Surface'].links[0].from_socket
    mix=tree.nodes.new('ShaderNodeMixShader')
    lp=tree.nodes.new('ShaderNodeLightPath')
    diff=tree.nodes.new('ShaderNodeBsdfDiffuse')
    diff.inputs['Color'].default_value=(1,1,1,1)
    tree.links.new(lp.outputs['Is Camera Ray'],mix.inputs[0])
    tree.links.new(orig,mix.inputs[1])
    tree.links.new(diff.outputs[0],mix.inputs[2])
    tree.links.new(mix.outputs[0],output.inputs['Surface'])
    cam.location=(0,0,2.5)
    cam.rotation_euler=(0,0,0)
    cam.data.ortho_scale=64
    set_dimensions(2048,2048)
    render(assets/'floor-irradiance.jpg')
    floor.data.materials[0]=old

# Bake with white-atlas cells shared by the columns. Keep original UVs active for shader inputs.
show_camera_targets({o.name for o in scene.objects})
ensure_baked_uvs()
bpy.ops.object.select_all(action='DESELECT')
cols=[bpy.data.objects[n] for n in COLUMNS]
for ob in cols:
    ob.select_set(True)
bpy.context.view_layer.objects.active=cols[0]
tex=bpy.data.images.new('Column radiance',2048,1024,float_buffer=True)
for mat in set(m for o in cols for m in o.data.materials):
    n=mat.node_tree.nodes.new('ShaderNodeTexImage')
    n.image=tex
    mat.node_tree.nodes.active=n
scene.cycles.samples=240
bpy.ops.object.bake(type='DIFFUSE',pass_filter={'DIRECT','INDIRECT','COLOR'},uv_layer='GarageLight',margin=3,margin_type='EXTEND')
# Baking bypasses the scene render denoiser. A small joint bilateral filter suppresses
# isolated samples while retaining the paint boundary and broad directional falloff.
w, h = tex.size
rgba = np.empty(w*h*4,dtype=np.float32)
tex.pixels.foreach_get(rgba)
rgba = rgba.reshape(h,w,4)
rgb = rgba[:,:,:3]
intensity = np.log1p(np.maximum(rgb.mean(axis=-1),0)*40)
accum = np.zeros_like(rgb)
weights = np.zeros_like(intensity)
for dy in range(-3,4):
    for dx in range(-3,4):
        other = np.roll(intensity,(dy,dx),axis=(0,1))
        weight = np.exp(-(dx*dx+dy*dy)/7 - np.square(other-intensity)/0.055)
        accum += np.roll(rgb,(dy,dx),axis=(0,1)) * weight[:,:,None]
        weights += weight
rgba[:,:,:3] = accum / weights[:,:,None]
tex.pixels.foreach_set(rgba.ravel())
tex.save_render(str(assets/'column-radiance.jpg'),scene=scene)
