"""Build the display LUT using Blender's shipped OCIO configuration."""
import argparse
from pathlib import Path
import numpy as np
import PyOpenColorIO as ocio

parser = argparse.ArgumentParser()
parser.add_argument("config", help="Path to Blender's colormanagement/config.ocio")
args = parser.parse_args()
cfg = ocio.Config.CreateFromFile(args.config)
look = ocio.LookTransform(src="scene_linear", dst="scene_linear", looks="High Contrast")
display = ocio.DisplayViewTransform(src="scene_linear", display="sRGB", view="Filmic")
group = ocio.GroupTransform()
group.appendTransform(look)
group.appendTransform(display)
cpu = cfg.getProcessor(group).getDefaultCPUProcessor()
size = 48
axis = np.expm1(np.linspace(0, np.log1p(256 * 256), size)) / 256
b, g, r = np.meshgrid(axis, axis, axis, indexing="ij")
pixels = np.stack([r, g, b], axis=-1).astype(np.float32).reshape(-1, 3)
cpu.applyRGB(pixels)
rgba = np.full((len(pixels), 4), 255, dtype=np.uint8)
rgba[:, :3] = (np.clip(pixels, 0, 1) * 255).round().astype(np.uint8)
rgba.tofile(Path(__file__).parent / "public/assets/filmic-high-contrast.rgba")
