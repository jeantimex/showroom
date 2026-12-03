"""Build the secondary UVs used by the static wall and column light atlases."""
import bpy
import math

WALL = 'Cube'
COLUMNS = [f'Cylinder.{i:03d}' for i in range(13, 23)]

# Ordering and directions match the inward-facing capture cameras.
WALLS = [
    ((0, 26.866, 3.402), (0, 1, 0), 46.888),
    ((23.444, 0, 3.402), (1, 0, 0), 53.732),
    ((0, -26.866, 3.402), (0, -1, 0), 46.888),
    ((-23.444, 0, 3.402), (-1, 0, 0), 53.732),
]

def ensure_baked_uvs():
    ob = bpy.data.objects[WALL]
    mesh = ob.data
    layer = mesh.uv_layers.get('GarageLight') or mesh.uv_layers.new(name='GarageLight')
    for face in mesh.polygons:
        n = face.normal
        if abs(n.x) > abs(n.y):
            side = 1 if n.x > 0 else 3
        else:
            side = 0 if n.y > 0 else 2
        center, direction, width = WALLS[side]
        # Rendered atlas includes a border around each wall for stable filtering.
        for loop_index in face.loop_indices:
            p = ob.matrix_world @ mesh.vertices[mesh.loops[loop_index].vertex_index].co
            axis = direction[1] * p.x - direction[0] * p.y
            u = 0.5 + axis / (width + 0.1)
            v = 0.5 + (p.z - center[2]) / 7.0
            layer.data[loop_index].uv = (u, (3 - side + v) / 4)
    for index, name in enumerate(COLUMNS):
        ob = bpy.data.objects[name]
        if ob.data.users > 1:
            ob.data = ob.data.copy()
        mesh = ob.data
        layer = mesh.uv_layers.get('GarageLight') or mesh.uv_layers.new(name='GarageLight')
        low, high = ob.bound_box[0][2], ob.bound_box[6][2]
        for face in mesh.polygons:
            points = [mesh.vertices[mesh.loops[i].vertex_index].co for i in face.loop_indices]
            angles = [(math.atan2(p.y, p.x) / (2 * math.pi)) % 1 for p in points]
            seam = max(angles) - min(angles) > 0.5
            for i, p, a in zip(face.loop_indices, points, angles):
                if abs(face.normal.z) > 0.99:
                    # Top/bottom caps lie outside the visible room.
                    layer.data[i].uv = (0.001, 0.001)
                else:
                    if seam and a < 0.5:
                        a += 1
                    u = (index % 5 + 0.008 + 0.984 * a) / 5
                    v = (index // 5 + 0.008 + 0.984 * (p.z - low) / (high - low)) / 2
                    layer.data[i].uv = (u, v)
        mesh.uv_layers.active_index = 0
    bpy.data.objects[WALL].data.uv_layers.active_index = 0
