"""Turns the renders into the pictures the site mixes: light as one grey channel per lamp, colour once for all lamps.

  blender -b -P studio/pack.py -- passes/ png/      then      node studio/pack.js png/
"""

import sys

import bpy
import numpy as np

source, target = sys.argv[sys.argv.index("--") + 1:][:2]
LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)
rng = np.random.default_rng(1)

# Light is stored on a log curve: log2(1 + k * light) / log2(1 + k * top). The shader has the same numbers.
CURVES = {"dusk": (0.16, 400.0), "lamp": (4.0, 128.0), "rooms": (1.7, 64.0)}


def load(name):
    picture = bpy.data.images.load(f"{source}/{name}.exr")
    w, h = picture.size
    pixels = np.empty(w * h * 4, np.float32)
    picture.pixels.foreach_get(pixels)
    bpy.data.images.remove(picture)
    return pixels.reshape(h, w, 4)


def squeeze(light, curve):
    top, k = CURVES[curve]
    return np.log2(1 + k * np.clip(light, 0, top)) / np.log2(1 + k * top)


def save(name, channels):
    h, w = channels.shape[:2]
    pixels = np.ones((h, w, 4), np.float32)
    if channels.ndim == 2:
        channels = np.repeat(channels[:, :, None], 3, axis=2)
    # A little noise before rounding to 8 bits keeps slow gradients from turning into steps.
    pixels[:, :, :channels.shape[2]] = np.clip(channels + (rng.random(channels.shape, np.float32) - 0.5) / 255, 0, 1)
    picture = bpy.data.images.new(name, w, h, alpha=True)
    picture.colorspace_settings.name = "Non-Color"
    picture.pixels.foreach_set(pixels.ravel())
    picture.filepath_raw = f"{target}/{name}.png"
    picture.file_format = "PNG"
    picture.save()
    bpy.data.images.remove(picture)


def halve(a):
    return (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2]) / 4


dusk = load("dusk")
save("dusk", squeeze(dusk[:, :, :3], "dusk"))
save("mask", dusk[:, :, 3])

far = halve(load("far"))
save("far", np.dstack([squeeze(far[:, :, :3] / np.maximum(far[:, :, 3:], 1e-3), "dusk"), far[:, :, 3]]))

rooms = load("rooms")[:, :, :3]
light = rooms @ LUMA
save("rooms", squeeze(light, "rooms"))
for low, high in ((0.002, 0.01), (0.01, 0.05), (0.05, 0.2), (0.2, 0.5), (0.5, 0.9), (0.9, 1.3)):
    part = rooms[(light > low) & (light < high)]
    color = part.mean(axis=0)
    print("ROOM COLOUR", low, high, [round(float(v), 3) for v in color / (color @ LUMA)])

total = np.zeros_like(rooms)
for i in range(7):
    lamp = load(f"lamp{i}")[:, :, :3]
    save(f"lamp{i}", squeeze(lamp @ LUMA, "lamp"))
    total += np.minimum(lamp, 4)
total = halve(total)
light = (total @ LUMA)[:, :, None]
overall = (total.reshape(-1, 3).mean(axis=0) / (total.reshape(-1, 3).mean(axis=0) @ LUMA)).astype(np.float32)
print("LAMP COLOUR", [round(float(v), 3) for v in overall])
# Where hardly any lamp reaches, the quotient is noise: fall back to the average colour there.
trust = np.clip(light / 0.004, 0, 1)
tint = total / np.maximum(light, 1e-5) * trust + overall * (1 - trust)
save("tint", np.sqrt(np.clip(tint / 4, 0, 1)))
