"""The street, built and rendered with Blender. Everything in it is made by this script, no outside models or pictures.

  blender -b -P studio/street.py -- look out.png              a quick picture with everything lit
  blender -b -P studio/street.py -- passes out/ 3840 96       one picture per lamp, for the site to mix

X runs along the street, Y away from the camera, Z up. House fronts stand at y = 0. Metres.
"""

import math
import random
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else ["look", "look.png"]
random.seed(4)
rng = np.random.default_rng(4)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


# ---- materials ----

def material(name, build):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    out = tree.nodes.new("ShaderNodeOutputMaterial")

    def node(kind, **inputs):
        made = tree.nodes.new("ShaderNode" + kind)
        for key, value in inputs.items():
            target = made.inputs[int(key[1:])] if key[0] == "_" and key[1:].isdigit() else made.inputs[key.replace("_", " ")]
            if hasattr(value, "links") or hasattr(value, "is_output"):
                tree.links.new(value, target)
            else:
                target.default_value = value
        return made

    tree.links.new(build(node, tree), out.inputs["Surface"])
    return mat


def rgb(r, g, b):
    return (r, g, b, 1)


def ramp(node, tree, value, *stops):
    made = node("ValToRGB", Fac=value)
    elements = made.color_ramp.elements
    while len(elements) < len(stops):
        elements.new(0.5)
    for element, (at, color) in zip(elements, stops):
        element.position = at
        element.color = color
    return made.outputs["Color"]


def noise(node, scale, detail=6.0, rough=0.6, vector=None, stretch=None):
    where = vector or node("NewGeometry").outputs["Position"]
    if stretch:
        mapping = node("Mapping", Vector=where)
        mapping.inputs["Scale"].default_value = stretch
        where = mapping.outputs["Vector"]
    return node("TexNoise", Vector=where, Scale=scale, Detail=detail, Roughness=rough).outputs[0]


def math_node(node, tree, operation, a, b=0.5):
    made = tree.nodes.new("ShaderNodeMath")
    made.operation = operation
    for slot, value in enumerate((a, b)):
        if hasattr(value, "is_output"):
            tree.links.new(value, made.inputs[slot])
        else:
            made.inputs[slot].default_value = value
    return made.outputs[0]


def mix(node, tree, fac, a, b, blend="MIX"):
    made = tree.nodes.new("ShaderNodeMix")
    made.data_type = "RGBA"
    made.blend_type = blend
    for slot, value in ((0, fac), (6, a), (7, b)):
        if hasattr(value, "is_output"):
            tree.links.new(value, made.inputs[slot])
        else:
            made.inputs[slot].default_value = value
    return made.outputs[2]


def weather(node, tree, color):
    """Rain streaks from above, splashes from below, and the uneven fade of old paint."""
    position = node("SeparateXYZ", Vector=node("NewGeometry").outputs["Position"])
    streaks = noise(node, 1.0, 5, 0.65, stretch=(3.2, 3.2, 0.35))
    color = mix(node, tree, ramp(node, tree, streaks, (0.42, rgb(0, 0, 0)), (0.75, rgb(0.55, 0.55, 0.55))), color, rgb(0.05, 0.045, 0.04))
    patches = noise(node, 0.55, 8, 0.7)
    color = mix(node, tree, ramp(node, tree, patches, (0.35, rgb(0.28, 0.28, 0.28)), (0.62, rgb(0, 0, 0))), color, rgb(0.10, 0.095, 0.085))
    height = math_node(node, tree, "ADD", position.outputs["Z"], math_node(node, tree, "MULTIPLY", noise(node, 2.2), 0.9))
    foot = ramp(node, tree, math_node(node, tree, "MULTIPLY", height, 0.5), (0.18, rgb(0.62, 0.62, 0.62)), (0.62, rgb(0, 0, 0)))
    return mix(node, tree, foot, color, rgb(0.035, 0.034, 0.03))


def plaster(name, color):
    def build(node, tree):
        fine = noise(node, 38, 8, 0.7)
        coarse = noise(node, 3.0, 6, 0.6)
        bump = node("Bump", Strength=0.22, Distance=0.012, Height=fine)
        wide = node("Bump", Strength=0.5, Distance=0.03, Height=coarse, Normal=bump.outputs["Normal"])
        shade = mix(node, tree, coarse, tuple(c * 0.78 for c in color[:3]) + (1,), color)
        return node("BsdfPrincipled", Base_Color=weather(node, tree, shade), Roughness=0.82, Normal=wide.outputs["Normal"]).outputs[0]
    return material(name, build)


def brick(name, first, second, mortar):
    def build(node, tree):
        position = node("SeparateXYZ", Vector=node("NewGeometry").outputs["Position"])
        flat = node("CombineXYZ", X=math_node(node, tree, "ADD", position.outputs["X"], position.outputs["Y"]), Y=position.outputs["Z"])
        bricks = node("TexBrick", Vector=flat.outputs[0], Color1=first, Color2=second, Mortar=mortar, Scale=1.0, Mortar_Size=0.0065, Mortar_Smooth=0.25, Bias=-0.1, Brick_Width=0.215, Row_Height=0.068)
        grain = noise(node, 55, 5, 0.7)
        color = mix(node, tree, 0.35, bricks.outputs["Color"], ramp(node, tree, noise(node, 9, 4), (0.3, rgb(0.35, 0.3, 0.3)), (0.7, rgb(1.3, 1.2, 1.1))), "MULTIPLY")
        rough = node("Bump", Strength=0.25, Distance=0.004, Height=grain)
        joints = node("Bump", Strength=0.9, Distance=0.009, Height=math_node(node, tree, "SUBTRACT", 1.0, bricks.outputs["Fac"]), Normal=rough.outputs["Normal"])
        return node("BsdfPrincipled", Base_Color=weather(node, tree, color), Roughness=0.78, Normal=joints.outputs["Normal"]).outputs[0]
    return material(name, build)


def stone(name, color, rough=0.7):
    def build(node, tree):
        grain = noise(node, 22, 8, 0.7)
        shade = mix(node, tree, noise(node, 2.4), tuple(c * 0.6 for c in color[:3]) + (1,), color)
        bump = node("Bump", Strength=0.3, Distance=0.008, Height=grain)
        rounded = node("Bevel", Radius=0.012, Normal=bump.outputs["Normal"])
        return node("BsdfPrincipled", Base_Color=weather(node, tree, shade), Roughness=rough, Normal=rounded.outputs["Normal"]).outputs[0]
    return material(name, build)


def paint(name, color, rough=0.38):
    def build(node, tree):
        grain = noise(node, 14, 5, 0.6, stretch=(6, 6, 0.6))
        bump = node("Bump", Strength=0.12, Distance=0.004, Height=grain)
        rounded = node("Bevel", Radius=0.005, Normal=bump.outputs["Normal"])
        shade = mix(node, tree, ramp(node, tree, grain, (0.35, rgb(0.35, 0.35, 0.35)), (0.65, rgb(0, 0, 0))), color, tuple(c * 0.55 for c in color[:3]) + (1,))
        return node("BsdfPrincipled", Base_Color=shade, Roughness=rough, Normal=rounded.outputs["Normal"], Coat_Weight=0.25, Coat_Roughness=0.2).outputs[0]
    return material(name, build)


def metal(name, color, rough):
    def build(node, tree):
        bump = node("Bump", Strength=0.2, Distance=0.003, Height=noise(node, 60, 4))
        return node("BsdfPrincipled", Base_Color=color, Metallic=0.85, Roughness=rough, Normal=bump.outputs["Normal"]).outputs[0]
    return material(name, build)


def wet_stone(name, dark, light, rough):
    def build(node, tree):
        each = node("NewGeometry").outputs["Random Per Island"]
        color = mix(node, tree, each, dark, light)
        color = mix(node, tree, 0.5, color, ramp(node, tree, noise(node, 16, 6), (0.3, rgb(0.5, 0.5, 0.5)), (0.7, rgb(1.25, 1.2, 1.15))), "MULTIPLY")
        bump = node("Bump", Strength=0.45, Distance=0.006, Height=noise(node, 34, 7, 0.65))
        film = node("Bump", Strength=0.10, Distance=0.004, Height=noise(node, 9, 3))
        return node("BsdfPrincipled", Base_Color=color, Roughness=rough, Normal=bump.outputs["Normal"], Coat_Weight=0.9, Coat_Roughness=0.09, Coat_IOR=1.33, Coat_Normal=film.outputs["Normal"]).outputs[0]
    return material(name, build)


def see_through(name, ior, tint=rgb(1, 1, 1), wave=0.0, scale=3.0, rough=0.0):
    """A thin sheet: reflects like glass or water, lets everything else straight through."""
    def build(node, tree):
        normal = node("Bump", Strength=wave, Distance=0.02, Height=noise(node, scale, 3)).outputs["Normal"] if wave else node("NewGeometry").outputs["Normal"]
        fresnel = node("Fresnel", IOR=ior, Normal=normal)
        shine = node("BsdfAnisotropic", Color=rgb(1, 1, 1), Roughness=rough, Normal=normal)
        clear = node("BsdfTransparent", Color=tint)
        return node("MixShader", Fac=fresnel.outputs[0], _1=clear.outputs[0], _2=shine.outputs[0]).outputs[0]
    return material(name, build)


def glow(name, color, strength):
    return material(name, lambda node, tree: node("Emission", Color=color, Strength=strength).outputs[0])


def room(name):
    """What a lit window shows: a warm room, brighter where its lamp hangs."""
    def build(node, tree):
        each = node("NewGeometry").outputs["Random Per Island"]
        spots = noise(node, 0.62, 1)
        color = ramp(node, tree, spots, (0.30, rgb(0.55, 0.16, 0.025)), (0.52, rgb(0.95, 0.40, 0.10)), (0.72, rgb(1.0, 0.62, 0.27)))
        bright = ramp(node, tree, each, (0.0, rgb(0.22, 0.22, 0.22)), (0.45, rgb(0.62, 0.62, 0.62)), (1.0, rgb(1.25, 1.25, 1.25)))
        return node("Emission", Color=mix(node, tree, 1.0, color, bright, "MULTIPLY"), Strength=1.0).outputs[0]
    return material(name, build)


def cloth(name, color):
    def build(node, tree):
        through = node("BsdfTranslucent", Color=color)
        front = node("BsdfDiffuse", Color=color)
        return node("MixShader", Fac=0.5, _1=front.outputs[0], _2=through.outputs[0]).outputs[0]
    return material(name, build)


def leaf(name, dark, light):
    def build(node, tree):
        color = mix(node, tree, node("NewGeometry").outputs["Random Per Island"], dark, light)
        front = node("BsdfPrincipled", Base_Color=color, Roughness=0.42)
        through = node("BsdfTranslucent", Color=color)
        return node("MixShader", Fac=0.3, _1=front.outputs[0], _2=through.outputs[0]).outputs[0]
    return material(name, build)


SAND = stone("sandstone", rgb(0.42, 0.36, 0.28))
PALE = stone("pale stone", rgb(0.55, 0.52, 0.46))
GRANITE = wet_stone("granite", rgb(0.09, 0.095, 0.10), rgb(0.17, 0.17, 0.175), 0.34)
COBBLE = wet_stone("cobble", rgb(0.028, 0.030, 0.035), rgb(0.105, 0.098, 0.092), 0.30)
WATER = see_through("water", 1.33, rgb(0.72, 0.74, 0.76), wave=0.05, scale=2.6)
GLASS = see_through("window glass", 1.55, rgb(0.9, 0.93, 0.92), wave=0.035, scale=2.2)
LAMP_GLASS = see_through("lamp glass", 1.35, rgb(0.97, 0.95, 0.9))
IRON = metal("iron", rgb(0.018, 0.019, 0.021), 0.42)
BRASS = metal("brass", rgb(0.60, 0.38, 0.12), 0.28)
LEAD = metal("lead", rgb(0.10, 0.11, 0.12), 0.5)
ROOM = room("room")
CURTAIN = cloth("curtain", rgb(0.70, 0.62, 0.50))
IVY = leaf("ivy", rgb(0.012, 0.035, 0.010), rgb(0.05, 0.10, 0.028))
FLOWER = leaf("flowers", rgb(0.35, 0.03, 0.03), rgb(0.60, 0.16, 0.08))
TILE = stone("clay tile", rgb(0.20, 0.075, 0.045), 0.62)
SLATE = stone("slate", rgb(0.055, 0.062, 0.075), 0.45)
WHITE = paint("white paint", rgb(0.62, 0.59, 0.52))
HULK = material("far roofs", lambda node, tree: node("BsdfDiffuse", Color=rgb(0.03, 0.035, 0.045)).outputs[0])


# ---- geometry, collected per material and turned into meshes at the end ----

class Shapes:
    def __init__(self, name):
        self.name = name
        self.parts = {}

    def add(self, mat, verts, faces):
        points, polygons = self.parts.setdefault(mat.name, ([], []))
        base = len(points)
        points.extend(verts)
        polygons.extend(tuple(base + i for i in face) for face in faces)

    def box(self, mat, x0, x1, y0, y1, z0, z1):
        self.add(mat, [(x, y, z) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)],
                 [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)])

    def beam(self, mat, a, b, thick, y0, y1):
        """A bar along the segment a-b in the plane of the front, `thick` to its left."""
        (ax, az), (bx, bz) = a, b
        length = math.hypot(bx - ax, bz - az)
        nx, nz = -(bz - az) / length * thick, (bx - ax) / length * thick
        ring = [(ax, az), (bx, bz), (bx + nx, bz + nz), (ax + nx, az + nz)]
        self.add(mat, [(x, y, z) for y in (y0, y1) for x, z in ring], [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)])

    def sheet(self, mat, outline, holes, y, depth):
        """A wall: an outline with holes, facing the camera, with the thickness of the wall shown inside every hole."""
        loops = [outline] + holes
        flat = [point for loop in loops for point in loop]
        faces = [tuple(face) for face in tessellate_polygon([[Vector((x, z, 0)) for x, z in loop] for loop in loops])]
        fixed = []
        for a, b, c in faces:
            (ax, az), (bx, bz), (cx, cz) = flat[a], flat[b], flat[c]
            fixed.append((a, b, c) if (bx - ax) * (cz - az) - (bz - az) * (cx - ax) > 0 else (a, c, b))
        self.add(mat, [(x, y, z) for x, z in flat], fixed)
        for loop in loops:
            n = len(loop)
            self.add(mat, [(x, y, z) for x, z in loop] + [(x, y + depth, z) for x, z in loop], [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)])

    def lathe(self, mat, profile, at, sides=24):
        x, y, z = at
        verts = [(x + r * math.cos(2 * math.pi * s / sides), y + r * math.sin(2 * math.pi * s / sides), z + h) for r, h in profile for s in range(sides)]
        self.add(mat, verts, [(i * sides + s, i * sides + (s + 1) % sides, (i + 1) * sides + (s + 1) % sides, (i + 1) * sides + s) for i in range(len(profile) - 1) for s in range(sides)])

    def tube(self, mat, path, radius, sides=8):
        verts, faces = [], []
        for i, point in enumerate(path):
            point = Vector(point)
            along = (Vector(path[min(i + 1, len(path) - 1)]) - Vector(path[max(i - 1, 0)])).normalized()
            side = along.cross(Vector((0, 0, 1)) if abs(along.z) < 0.9 else Vector((1, 0, 0))).normalized()
            up = side.cross(along)
            for s in range(sides):
                angle = 2 * math.pi * s / sides
                verts.append(tuple(point + radius * (math.cos(angle) * side + math.sin(angle) * up)))
        for i in range(len(path) - 1):
            for s in range(sides):
                faces.append((i * sides + s, i * sides + (s + 1) % sides, (i + 1) * sides + (s + 1) % sides, (i + 1) * sides + s))
        self.add(mat, verts, faces)

    def leaves(self, mat, spots, size):
        for x, y, z in spots:
            turn, tip = random.uniform(0, 2 * math.pi), random.uniform(-0.7, 0.7)
            s = size * random.uniform(0.6, 1.3)
            a = Vector((math.cos(turn), tip * 0.5, math.sin(turn))) * s
            b = Vector((-math.sin(turn), random.uniform(-0.6, 0.2), math.cos(turn))) * s * 0.62
            c = Vector((x, y, z))
            self.add(mat, [tuple(c - a), tuple(c + b * 0.9 - a * 0.1), tuple(c + a), tuple(c - b * 0.9 - a * 0.1)], [(0, 1, 2, 3)])

    def finish(self, smooth=()):
        for name, (points, polygons) in self.parts.items():
            mesh = bpy.data.meshes.new(f"{self.name} {name}")
            mesh.from_pydata(points, [], polygons)
            mesh.materials.append(bpy.data.materials[name])
            if name in smooth:
                mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
            thing = bpy.data.objects.new(mesh.name, mesh)
            scene.collection.objects.link(thing)


def arc(cx, cz, rx, rz, start, end, steps):
    return [(cx + rx * math.cos(math.radians(start + (end - start) * i / steps)), cz + rz * math.sin(math.radians(start + (end - start) * i / steps))) for i in range(steps + 1)]


# ---- pieces of a house ----

def rectangle(x0, x1, z0, z1):
    return [(x0, z0), (x0, z1), (x1, z1), (x1, z0)]


def window(s, x, z, w, h, trim, frame, panes=(2, 3), shutters=None, box=False, surround=True):
    """`x` is the middle, `z` the sill. Returns the hole for the wall."""
    x0, x1, z1 = x - w / 2, x + w / 2, z + h
    if surround:
        s.box(trim, x0 - 0.13, x0, -0.035, 0.05, z, z1)
        s.box(trim, x1, x1 + 0.13, -0.035, 0.05, z, z1)
        s.box(trim, x0 - 0.17, x1 + 0.17, -0.05, 0.05, z1, z1 + 0.17)
        s.box(trim, x0 - 0.20, x1 + 0.20, -0.085, 0.05, z1 + 0.17, z1 + 0.225)
    s.box(trim, x0 - 0.18, x1 + 0.18, -0.12, 0.10, z - 0.09, z)

    y0, y1 = 0.11, 0.17
    for a, b, c, d in ((x0, x0 + 0.065, z, z1), (x1 - 0.065, x1, z, z1), (x0, x1, z, z + 0.075), (x0, x1, z1 - 0.065, z1)):
        s.box(frame, a, b, y0, y1, c, d)
    columns, rows = panes
    for i in range(1, columns):
        at = x0 + w * i / columns
        wide = 0.032 if i * 2 == columns else 0.014
        s.box(frame, at - wide, at + wide, y0 + 0.008, y1 - 0.01, z, z1)
    for i in range(1, rows):
        at = z + h * i / rows
        s.box(frame, x0, x1, y0 + 0.012, y1 - 0.015, at - 0.014, at + 0.014)
    s.add(GLASS, [(x0, 0.145, z), (x1, 0.145, z), (x1, 0.145, z1), (x0, 0.145, z1)], [(0, 1, 2, 3)])

    s.add(ROOM, [(x0 - 0.3, 0.45, z - 0.2), (x1 + 0.3, 0.45, z - 0.2), (x1 + 0.3, 0.45, z1 + 0.2), (x0 - 0.3, 0.45, z1 + 0.2)], [(0, 1, 2, 3)])
    habit = random.random()
    if habit < 0.22:
        # A blind, let down some way.
        low = z + h * random.uniform(0.35, 0.8)
        s.add(CURTAIN, [(x0, 0.24, low), (x1, 0.24, low), (x1, 0.24, z1), (x0, 0.24, z1)], [(0, 1, 2, 3)])
        s.box(frame, x0, x1, 0.23, 0.25, low - 0.02, low + 0.01)
    elif habit < 0.42:
        # Half curtains on a rail, the way kitchens have them.
        high = z + h * 0.52
        s.box(BRASS, x0, x1, 0.23, 0.242, high, high + 0.012)
        verts = [(x0 + w * i / 40, 0.25 + 0.02 * math.sin(i * 1.3), height) for i in range(41) for height in (z, high)]
        s.add(CURTAIN, verts, [(i * 2, i * 2 + 2, i * 2 + 3, i * 2 + 1) for i in range(40)])
    if random.random() < 0.4:
        at = random.uniform(x0 + 0.2, x1 - 0.2)
        s.lathe(TILE, [(0.0, 0.0), (0.06, 0.0), (0.085, 0.14), (0.09, 0.15)], (at, 0.24, z + 0.02), 12)
        s.leaves(IVY, [(at + random.gauss(0, 0.075), 0.24 + random.gauss(0, 0.03), z + 0.20 + abs(random.gauss(0, 0.12))) for _ in range(70)], 0.05)
    for side in (-1, 1) if habit >= 0.42 else ():
        drawn = random.uniform(0.10, 0.40) * w
        tied = random.uniform(0.62, 1.0)
        steps = 26
        edge = x0 if side < 0 else x1
        verts = []
        for i in range(steps + 1):
            t = i / steps
            fold = 0.035 * math.sin(t * 30 + side) + 0.012 * math.sin(t * 71)
            for height, pull in ((z, 0.5 + tied * 0.5), (z + h * 0.35, tied), (z1, 1.12)):
                verts.append((edge - side * drawn * t * pull, 0.27 + fold, height))
        s.add(CURTAIN, verts, [(i * 3 + r, i * 3 + 3 + r, i * 3 + 4 + r, i * 3 + 1 + r) for i in range(steps) for r in range(2)])

    if shutters:
        for side in (-1, 1):
            a = x0 - 0.15 - w * 0.5 if side < 0 else x1 + 0.15
            b = a + w * 0.5
            s.box(shutters, a, a + 0.055, -0.065, -0.02, z, z1)
            s.box(shutters, b - 0.055, b, -0.065, -0.02, z, z1)
            for at in (z, z + h * 0.48, z1 - 0.07):
                s.box(shutters, a, b, -0.065, -0.02, at, at + 0.07)
            at = z + 0.10
            while at < z1 - 0.09:
                s.add(shutters, [(a + 0.05, -0.06, at), (b - 0.05, -0.06, at), (b - 0.05, -0.022, at + 0.045), (a + 0.05, -0.022, at + 0.045)], [(0, 1, 2, 3)])
                at += 0.045
    if box:
        s.box(IRON, x0 - 0.02, x1 + 0.02, -0.34, -0.12, z - 0.03, z + 0.13)
        spots = [(random.uniform(x0, x1), random.uniform(-0.38, -0.10), z + 0.13 + abs(random.gauss(0, 0.10))) for _ in range(420)]
        s.leaves(IVY, spots, 0.032)
        s.leaves(FLOWER, [(px, py - 0.02, pz + 0.03) for px, py, pz in random.sample(spots, 85)], 0.026)
    return rectangle(x0, x1, z, z1)


def cat(s, x, z):
    """Somebody has to watch the street."""
    y = 0.30
    s.lathe(HULK, [(0.0, 0.0), (0.105, 0.01), (0.115, 0.08), (0.085, 0.20), (0.055, 0.28), (0.0, 0.31)], (x, y, z), 16)
    s.lathe(HULK, [(0.0, -0.062), (0.045, -0.045), (0.066, 0.0), (0.050, 0.045), (0.0, 0.062)], (x + 0.012, y, z + 0.335), 16)
    for side in (-1, 1):
        s.add(HULK, [(x + 0.012 + side * 0.060, y, z + 0.355), (x + 0.012 + side * 0.012, y, z + 0.385), (x + 0.012 + side * 0.052, y, z + 0.445)], [(0, 1, 2)])
    s.tube(HULK, [(x - 0.08 - 0.10 * math.sin(t * 2.2), y - 0.02, z + 0.03 - 0.16 * t) for t in np.linspace(0, 1, 9)], 0.017)


def door(s, x, w, h, color, trim, arched=False, double=False, step=0.30):
    """Stands on `step`. Returns the hole for the wall."""
    x0, x1, z0, z1 = x - w / 2, x + w / 2, step, step + h
    top = z1 + 0.52
    s.box(GRANITE, x0 - 0.42, x1 + 0.42, -0.85, 0.12, -0.1, step * 0.5)
    s.box(GRANITE, x0 - 0.20, x1 + 0.20, -0.46, 0.12, -0.1, step)

    y = 0.13
    for a, b in ((x0, x0 + 0.08), (x1 - 0.08, x1)):
        s.box(trim, a, b, y - 0.04, y + 0.06, z0, top)
    s.box(trim, x0, x1, y - 0.05, y + 0.06, z1, z1 + 0.08)
    leaves = [(x0 + 0.08, x - 0.004), (x + 0.004, x1 - 0.08)] if double else [(x0 + 0.08, x1 - 0.08)]
    for a, b in leaves:
        s.box(color, a, b, y + 0.02, y + 0.06, z0, z1)
        rail = 0.095
        for c, d in ((a, a + rail), (b - rail, b)):
            s.box(color, c, d, y, y + 0.03, z0, z1)
        for at in (z0, z0 + h * 0.36, z0 + h * 0.62, z1 - rail):
            s.box(color, a, b, y, y + 0.03, at, at + (0.17 if at == z0 else rail))
        for low, high in ((z0 + 0.22, z0 + h * 0.36 - 0.05), (z0 + h * 0.36 + 0.145, z0 + h * 0.62 - 0.05), (z0 + h * 0.62 + 0.145, z1 - 0.145)):
            s.box(color, a + rail + 0.045, b - rail - 0.045, y + 0.004, y + 0.03, low, high)
    knob = x1 - 0.20 if not double else x + 0.09
    s.lathe(BRASS, [(0.0, -0.034), (0.024, -0.026), (0.034, 0.0), (0.024, 0.026), (0.0, 0.034)], (knob, y - 0.045, z0 + h * 0.47), 14)
    s.box(BRASS, x - 0.13, x + 0.13, y - 0.008, y + 0.01, z0 + h * 0.40, z0 + h * 0.40 + 0.055)

    for i in range(5):
        at = x0 + 0.08 + (w - 0.16) * i / 4
        s.box(trim, at - 0.011, at + 0.011, y - 0.01, y + 0.03, z1 + 0.08, top)
    s.add(GLASS, [(x0, y + 0.01, z1), (x1, y + 0.01, z1), (x1, y + 0.01, top), (x0, y + 0.01, top)], [(0, 1, 2, 3)])
    s.add(ROOM, [(x0 - 0.1, 0.8, z1 - 0.1), (x1 + 0.1, 0.8, z1 - 0.1), (x1 + 0.1, 0.8, top + 0.1), (x0 - 0.1, 0.8, top + 0.1)], [(0, 1, 2, 3)])

    if arched:
        rise = w * 0.32
        crown = arc(x, top, w / 2, rise, 180, 0, 14)
        for a, b in zip(crown, crown[1:]):
            s.beam(trim, a, b, 0.17, -0.05, 0.05)
        s.box(trim, x0 - 0.17, x0, -0.05, 0.05, step * 0.5, top)
        s.box(trim, x1, x1 + 0.17, -0.05, 0.05, step * 0.5, top)
        s.add(ROOM, [(x0, 0.8, top), (x1, 0.8, top), (x1, 0.8, top + rise), (x0, 0.8, top + rise)], [(0, 1, 2, 3)])
        s.add(GLASS, [(px, y + 0.01, pz) for px, pz in crown], [tuple(range(len(crown)))[::-1]])
        for angle in (35, 65, 90, 115, 145):
            s.beam(trim, (x, top), (x + w / 2 * math.cos(math.radians(angle)), top + rise * math.sin(math.radians(angle))), 0.018, y - 0.01, y + 0.03)
        return [(x0, step * 0.5)] + crown + [(x1, step * 0.5)]

    s.box(trim, x0 - 0.20, x0, -0.07, 0.05, step * 0.5, top)
    s.box(trim, x1, x1 + 0.20, -0.07, 0.05, step * 0.5, top)
    s.box(trim, x0 - 0.26, x1 + 0.26, -0.10, 0.05, top, top + 0.20)
    s.box(trim, x0 - 0.34, x1 + 0.34, -0.22, 0.05, top + 0.20, top + 0.27)
    return rectangle(x0, x1, step * 0.5, top)


def lantern(s, x, z, reach=0.78):
    """An iron lantern on a bracket. Its light belongs to one house only."""
    y = -reach
    s.lathe(IRON, [(0.0, 0.0), (0.075, 0.0), (0.075, 0.02), (0.0, 0.03)], (x, -0.01, z + 0.55), 12)
    s.box(IRON, x - 0.035, x + 0.035, -0.03, 0.0, z - 0.25, z + 0.68)
    sweep = [(x, -0.02 - reach * t, z + 0.40 + 0.34 * math.sin(math.pi * t * 0.5)) for t in np.linspace(0, 1, 14)]
    s.tube(IRON, sweep, 0.018)
    curl = [(x, -0.02 - 0.42 * t, z - 0.18 + 0.60 * t ** 0.6) for t in np.linspace(0, 1, 12)]
    s.tube(IRON, curl, 0.012)
    spiral = [(x, -0.24 - (0.13 - 0.026 * a) * math.cos(a), z + 0.30 + (0.13 - 0.026 * a) * math.sin(a)) for a in np.linspace(0, 4.4, 22)]
    s.tube(IRON, spiral, 0.010)
    s.tube(IRON, [(x, y, z + 0.76), (x, y, z + 0.52)], 0.011)

    low, high, bottom, top = 0.105, 0.175, z - 0.04, z + 0.36
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    for i, (a, b) in enumerate(corners):
        c, d = corners[(i + 1) % 4]
        s.tube(IRON, [(x + a * low, y + b * low, bottom), (x + a * high, y + b * high, top)], 0.010, 6)
        s.tube(IRON, [(x + a * low, y + b * low, bottom), (x + c * low, y + d * low, bottom)], 0.011, 6)
        s.tube(IRON, [(x + a * high, y + b * high, top), (x + c * high, y + d * high, top)], 0.013, 6)
        s.add(LAMP_GLASS, [(x + a * low, y + b * low, bottom), (x + c * low, y + d * low, bottom), (x + c * high, y + d * high, top), (x + a * high, y + b * high, top)], [(0, 1, 2, 3)])
    eave = high + 0.035
    s.add(IRON, [(x + a * eave, y + b * eave, top) for a, b in corners] + [(x + a * 0.05, y + b * 0.05, top + 0.13) for a, b in corners],
          [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7), (3, 2, 1, 0)])
    s.lathe(IRON, [(0.045, 0.12), (0.055, 0.17), (0.03, 0.20), (0.022, 0.24), (0.0, 0.25)], (x, y, top), 12)
    s.lathe(IRON, [(0.0, -0.09), (0.018, -0.07), (0.03, -0.03), (0.10, 0.0), (0.0, 0.005)], (x, y, bottom), 12)
    s.tube(BRASS, [(x, y, bottom), (x, y, bottom + 0.12)], 0.014)
    return (x, y, bottom + 0.19)


def gable(kind, x0, x1, eaves, top):
    """The upper edge of a front, from the right eaves to the left."""
    middle, w = (x0 + x1) / 2, x1 - x0
    if kind == "flat":
        return [(x1, eaves), (x0, eaves)]
    half = []
    if kind == "step":
        steps = 5
        run, rise = (w / 2 - 0.42) / steps, (top - eaves) / (steps + 0.5)
        at, z = x0, eaves
        for _ in range(steps):
            half += [(at, z), (at, z + rise)]
            at, z = at + run, z + rise
        half += [(at, z), (at, top)]
    elif kind == "spout":
        half = [(x0, eaves), (x0 + 0.02, eaves + 0.25), (middle - 0.42, top - 0.75), (middle - 0.42, top)]
    elif kind == "neck":
        neck = w * 0.24
        half = [(x0, eaves), (x0, eaves + 0.30)] + [(x0 + 0.15 + (w / 2 - neck - 0.15) * t, eaves + 0.30 + (top - eaves - 1.35) * t ** 2.6) for t in np.linspace(0, 1, 12)] + [(middle - neck, top - 0.55)] + arc(middle, top - 0.55, neck, 0.55, 180, 95, 8)
    elif kind == "bell":
        half = [(x0, eaves), (x0, eaves + 0.22)]
        for t in np.linspace(0, 1, 26):
            half.append((x0 + 0.06 + (w / 2 - 0.62) * (0.5 - 0.5 * math.cos(math.pi * t)) ** 0.85, eaves + 0.22 + (top - eaves - 0.75) * (0.55 * t + 0.45 * t ** 2.4)))
        half += arc(middle, top - 0.53, 0.56, 0.53, 178, 95, 8)
    return [(x0 + x1 - x, z) for x, z in half] + half[::-1]


def roof(s, x0, x1, eaves, height, mat):
    """Tiles facing the street, for houses without a gable."""
    slope = height * 0.62
    rows, columns = int(math.hypot(height, slope) / 0.24), int((x1 - x0) / 0.21)
    sides = 6
    verts, faces = [], []
    for row in range(rows):
        t0, t1 = row / rows, (row + 1.18) / rows
        for column in range(columns):
            cx = x0 + (column + 0.5) * (x1 - x0) / columns
            base = len(verts)
            lift = random.uniform(0, 0.012)
            for t, up in ((t0, 0.035 + lift), (t1, 0.0)):
                for k in range(sides + 1):
                    angle = math.pi * k / sides
                    verts.append((cx - 0.115 * math.cos(angle), 0.10 + slope * t - (up + 0.05 * math.sin(angle)) * 0.85, eaves + height * t + (up + 0.05 * math.sin(angle)) * 0.52))
            faces += [(base + k, base + k + 1, base + sides + 2 + k, base + sides + 1 + k) for k in range(sides)]
    s.add(mat, verts, faces)
    s.box(LEAD, x0, x1, slope - 0.05, slope + 0.12, eaves + height - 0.03, eaves + height + 0.09)
    s.add(HULK, [(x0, 0.12, eaves - 0.05), (x1, 0.12, eaves - 0.05), (x1, slope + 0.1, eaves + height - 0.08), (x0, slope + 0.1, eaves + height - 0.08)], [(0, 1, 2, 3)])


def dormer(s, x, z, depth, trim, frame):
    w, h = 0.92, 1.12
    s.box(trim, x - w / 2 - 0.12, x - w / 2, depth, depth + 1.3, z, z + h)
    s.box(trim, x + w / 2, x + w / 2 + 0.12, depth, depth + 1.3, z, z + h)
    s.add(LEAD, [(x - w / 2 - 0.25, depth - 0.16, z + h), (x + w / 2 + 0.25, depth - 0.16, z + h), (x, depth - 0.16, z + h + 0.52),
                 (x - w / 2 - 0.25, depth + 1.6, z + h), (x + w / 2 + 0.25, depth + 1.6, z + h), (x, depth + 1.6, z + h + 0.52)],
          [(0, 1, 2), (0, 2, 5, 3), (1, 4, 5, 2), (0, 3, 4, 1)])
    for a, b, c, d in ((-w / 2, -w / 2 + 0.06, 0, h), (w / 2 - 0.06, w / 2, 0, h), (-w / 2, w / 2, 0, 0.07), (-w / 2, w / 2, h - 0.06, h), (-0.03, 0.03, 0, h), (-w / 2, w / 2, h * 0.5 - 0.013, h * 0.5 + 0.013)):
        s.box(frame, x + a, x + b, depth + 0.02, depth + 0.08, z + c, z + d)
    s.add(GLASS, [(x - w / 2, depth + 0.05, z), (x + w / 2, depth + 0.05, z), (x + w / 2, depth + 0.05, z + h), (x - w / 2, depth + 0.05, z + h)], [(0, 1, 2, 3)])
    s.add(ROOM, [(x - w / 2, depth + 0.075, z), (x + w / 2, depth + 0.075, z), (x + w / 2, depth + 0.075, z + h), (x - w / 2, depth + 0.075, z + h)], [(0, 1, 2, 3)])


def chimney(s, x, y, z, h, mat):
    s.box(mat, x - 0.36, x + 0.36, y, y + 0.55, z, z + h)
    s.box(SAND, x - 0.43, x + 0.43, y - 0.07, y + 0.62, z + h, z + h + 0.11)
    for dx in (-0.17, 0.17):
        s.lathe(TILE, [(0.09, 0.0), (0.075, 0.30), (0.095, 0.33), (0.095, 0.38), (0.06, 0.38)], (x + dx, y + 0.27, z + h + 0.10), 14)


def planter(s, x, y, size, mat=IRON):
    s.box(mat, x - size, x + size, y - size, y + size, 0.02, size * 1.9)
    centre, radius = size * 1.9 + size * 1.25, size * 1.35
    spots = []
    for _ in range(2600):
        v = Vector((random.gauss(0, 1), random.gauss(0, 1), random.gauss(0, 1))).normalized() * radius * random.uniform(0.86, 1.04)
        spots.append((x + v.x, y + v.y, centre + v.z))
    s.lathe(HULK, [(0.0, -radius * 0.9), (radius * 0.62, -radius * 0.62), (radius * 0.88, 0), (radius * 0.62, radius * 0.62), (0.0, radius * 0.9)], (x, y, centre), 14)
    s.leaves(IVY, spots, 0.022)


# ---- the seven houses ----

BOARD_LOW, BOARD_HIGH = 3.47, 3.86
BOARD = material("signboard", lambda node, tree: node("BsdfDiffuse", Color=rgb(0.035, 0.035, 0.035)).outputs[0])

OX = brick("ox-red brick", rgb(0.24, 0.070, 0.042), rgb(0.15, 0.046, 0.032), rgb(0.27, 0.24, 0.20))
TAR = brick("tarred brick", rgb(0.050, 0.044, 0.044), rgb(0.030, 0.028, 0.030), rgb(0.12, 0.115, 0.11))
BUFF = brick("buff brick", rgb(0.34, 0.22, 0.125), rgb(0.25, 0.155, 0.090), rgb(0.33, 0.29, 0.23))
CREAM = plaster("cream plaster", rgb(0.56, 0.47, 0.33))
OCHRE = plaster("ochre plaster", rgb(0.52, 0.30, 0.11))
ROSE = plaster("rose plaster", rgb(0.47, 0.25, 0.18))
SMOKE = plaster("smoke plaster", rgb(0.25, 0.28, 0.31))

GREEN = paint("bottle green", rgb(0.018, 0.060, 0.042))
RED = paint("signal red", rgb(0.42, 0.018, 0.018))
NAVY = paint("navy", rgb(0.018, 0.034, 0.075))
OAK = paint("oak", rgb(0.13, 0.062, 0.026), 0.45)
BLACK = paint("black paint", rgb(0.015, 0.015, 0.017), 0.3)
SAGE = paint("sage", rgb(0.115, 0.155, 0.115))

HOUSES = [
    dict(w=5.8, wall=OX, trim=SAND, frame=WHITE, gable="step", eaves=6.5, top=10.1, door=GREEN, door_at=-1.65, lamp=-0.55, windows=[(1.45, 2)], upper=3, attic=1),
    dict(w=5.2, wall=CREAM, trim=PALE, frame=WHITE, gable="bell", eaves=6.3, top=9.5, door=NAVY, door_at=1.45, lamp=0.42, windows=[(-1.15, 2)], upper=2, attic=1, shutters=SAGE),
    dict(w=6.8, wall=SMOKE, trim=PALE, frame=WHITE, gable="flat", eaves=6.75, top=9.3, door=OAK, door_at=0.0, lamp=1.38, windows=[(-2.25, 1), (2.45, 1)], upper=3, dormers=2, arched=True, double=True),
    dict(w=5.3, wall=TAR, trim=PALE, frame=WHITE, gable="neck", eaves=6.6, top=10.9, door=RED, door_at=-1.45, lamp=-0.42, windows=[(1.20, 2)], upper=2, attic=1),
    dict(w=6.2, wall=OCHRE, trim=SAND, frame=WHITE, gable="spout", eaves=6.4, top=10.0, door=BLACK, door_at=1.75, lamp=0.62, windows=[(-1.35, 2)], upper=3, attic=1, shutters=GREEN),
    dict(w=5.6, wall=BUFF, trim=SAND, frame=WHITE, gable="step", eaves=6.9, top=10.7, door=NAVY, door_at=-1.55, lamp=-0.48, windows=[(1.35, 2)], upper=2, attic=1, ivy=True),
    dict(w=6.6, wall=ROSE, trim=PALE, frame=WHITE, gable="flat", eaves=6.35, top=9.0, door=GREEN, door_at=1.85, lamp=0.75, windows=[(-1.55, 2)], upper=3, dormers=2, shutters=SAGE),
]

STREET_WIDTH = sum(h["w"] for h in HOUSES)
lamps = []
edges = []


def build_house(number, x0, spec):
    s = Shapes(f"house {number}")
    w, eaves, top = spec["w"], spec["eaves"], spec["top"]
    x1, middle = x0 + w, x0 + w / 2
    trim, frame = spec["trim"], spec["frame"]
    holes = [door(s, middle + spec["door_at"], 1.42 if spec.get("double") else 1.08, 2.25, spec["door"], trim, spec.get("arched", False), spec.get("double", False))]

    for at, count in spec["windows"]:
        for i in range(count):
            offset = (i - (count - 1) / 2) * 1.34
            holes.append(window(s, middle + at + offset, 1.02, 0.98, 1.72, trim, frame, (2, 4)))
    n = spec["upper"]
    spread = w / n
    for i in range(n):
        narrow = 0.86 if spec.get("shutters") and n == 3 else 1.0
        holes.append(window(s, x0 + spread * (i + 0.5), 4.02, narrow, 1.62, trim, frame, (2, 3), spec.get("shutters"), box=(number + i) % 3 == 0, surround=not spec.get("shutters")))
    if spec.get("attic"):
        holes.append(window(s, middle, eaves + 0.75, 0.82, 1.15, trim, frame, (2, 2)))
    if number == 3:
        cat(s, x0 + spread * 1.5 + 0.12, 4.02)

    edge = gable(spec["gable"], x0, x1, eaves, top)
    s.sheet(spec["wall"], [(x0, -0.1), (x1, -0.1)] + edge, holes, 0.0, 0.34)
    s.box(trim, x0, x1, -0.05, 0.05, -0.1, 0.42)
    if spec["gable"] == "flat":
        for low, high, out in ((-0.42, -0.30, 0.07), (-0.30, -0.10, 0.05), (-0.10, 0.02, 0.22), (0.02, 0.12, 0.34)):
            s.box(trim, x0 - out * 0.4, x1 + out * 0.4, -out, 0.30, eaves + low, eaves + high)
        for i in range(int(w / 0.42)):
            at = x0 + 0.21 + i * 0.42
            s.box(trim, at - 0.055, at + 0.055, -0.19, 0.0, eaves - 0.24, eaves - 0.10)
        roof(s, x0, x1, eaves + 0.10, top - eaves, SLATE if spec["wall"] is SMOKE else TILE)
        for i in range(spec.get("dormers", 0)):
            dormer(s, x0 + w * (i + 0.5) / spec["dormers"], eaves + 0.50, 0.16, trim, frame)
        chimney(s, x0 + 0.75, 1.6, top - 0.6, 1.35, spec["wall"])
    else:
        for a, b in zip(edge, edge[1:]):
            if math.dist(a, b) > 0.02:
                s.beam(trim, b, a, -0.105, -0.075, 0.42)
        s.box(trim, x0, x1, -0.055, 0.03, eaves - 0.28, eaves - 0.15)
        tip = max(edge, key=lambda point: point[1])[1]
        s.lathe(trim, [(0.10, 0.0), (0.07, 0.10), (0.13, 0.20), (0.14, 0.30), (0.08, 0.42), (0.0, 0.46)], (middle, 0.17, tip + 0.02), 16)
        chimney(s, x1 - 0.85, 2.2, eaves + 1.0, 2.2, spec["wall"])
        deep = 8
        s.add(TILE, [(x0, 0.3, eaves), (middle, 0.3, top - 0.7), (middle, deep, top - 0.7), (x0, deep, eaves), (x1, 0.3, eaves), (x1, deep, eaves)], [(0, 1, 2, 3), (1, 4, 5, 2)])
    # The signboard. The site writes the builder's name on it, so it has one even colour all along.
    s.box(BOARD, x0 + 0.22, x1 - 0.30, -0.055, 0.02, BOARD_LOW, BOARD_HIGH)
    s.box(trim, x0, x1, -0.10, 0.03, BOARD_HIGH, BOARD_HIGH + 0.055)
    s.box(trim, x0, x1, -0.075, 0.03, BOARD_LOW - 0.045, BOARD_LOW)

    pipe = x1 - 0.13
    s.tube(LEAD, [(pipe, -0.10, eaves - 0.35), (pipe, -0.10, 0.35), (pipe, -0.20, 0.18)], 0.048, 10)
    for z in (1.4, 3.3, 5.2):
        s.lathe(LEAD, [(0.049, 0), (0.063, 0.005), (0.063, 0.045), (0.049, 0.05)], (pipe, -0.10, z), 10)

    if spec.get("ivy"):
        spots = []
        for _ in range(15000):
            t = random.random()
            spots.append((x1 - 0.12 - abs(random.gauss(0, 0.16 + 0.95 * t ** 1.6)), -0.02 - random.random() * (0.05 + 0.10 * t), 0.15 + 6.2 * t + random.gauss(0, 0.12)))
        s.leaves(IVY, [p for p in spots if p[0] > x0 + 1.5 and not any(min(q[0] for q in hole) - 0.05 < p[0] < max(q[0] for q in hole) + 0.05 and min(q[1] for q in hole) < p[2] < max(q[1] for q in hole) for hole in holes)], 0.055)
    at = middle + spec["door_at"]
    if number in (1, 4, 6):
        for side in (-1, 1):
            planter(s, at + side * (1.02 if number != 1 else 0.98), -0.62, 0.19)

    lamps.append(lantern(s, middle + spec["lamp"], 2.72))
    edges.append((x0, x1))
    s.finish(smooth=("iron", "brass", "lead", "curtain"))


x = -STREET_WIDTH / 2
for number, spec in enumerate(HOUSES):
    build_house(number, x, spec)
    x += spec["w"]


# ---- the street ----

def lie(x, y):
    """The ground is old: it dips, and the dips hold water."""
    return (0.024 * np.sin(x * 0.55 + 1.3 * np.sin(y * 0.33)) + 0.020 * np.sin(y * 0.71 + x * 0.21 + 2.0) + 0.013 * np.sin(x * 1.7 - y * 1.1)) - 0.016


def stones(name, mat, centres, half, height, tilt, dome):
    """Rounded blocks, each one its own shape. `half` holds half the size of every block in x and y."""
    profile = [(1.00, 0.0), (1.00, 0.62), (0.955, 0.84), (0.80, 0.965), (0.45, 1.0)]
    corner = 4
    ring = []
    for q in range(4):
        for k in range(corner):
            angle = math.pi / 2 * (q + k / (corner - 1))
            sx, sy = (1 if q in (0, 3) else -1), (1 if q < 2 else -1)
            ring.append((sx * 0.62 + 0.38 * math.cos(angle), sy * 0.62 + 0.38 * math.sin(angle)))
    ring = np.array(ring)
    m, n = len(ring), len(centres)
    levels = np.array([(scale, up) for scale, up in profile])
    shape = np.concatenate([np.column_stack([ring * scale, np.full(m, up)]) for scale, up in levels] + [np.array([[0, 0, 1.0 + dome]])])
    size = np.column_stack([half, np.full(n, height)])
    verts = shape[None, :, :] * size[:, None, :]
    verts[:, :, :2] *= 1 + rng.normal(0, 0.035, (n, len(shape), 1))
    turn = rng.normal(0, 0.045, n)
    cos, sin = np.cos(turn)[:, None], np.sin(turn)[:, None]
    vx, vy = verts[:, :, 0] * cos - verts[:, :, 1] * sin, verts[:, :, 0] * sin + verts[:, :, 1] * cos
    lean = rng.normal(0, tilt, (n, 2))
    vz = verts[:, :, 2] - height + vx * lean[:, :1] + vy * lean[:, 1:]
    points = np.stack([vx + centres[:, :1], vy + centres[:, 1:2], vz + centres[:, 2:3]], axis=2).reshape(-1, 3)

    faces = []
    for level in range(len(profile) - 1):
        for k in range(m):
            faces.append((level * m + k, level * m + (k + 1) % m, (level + 1) * m + (k + 1) % m, (level + 1) * m + k))
    last, tip = (len(profile) - 1) * m, len(profile) * m
    quads = np.array(faces)
    triangles = np.array([(last + k, last + (k + 1) % m, tip) for k in range(m)])
    shift = np.arange(n)[:, None, None] * len(shape)
    loops = np.concatenate([(quads[None] + shift).reshape(-1), (triangles[None] + shift).reshape(-1)])
    counts = np.concatenate([np.full(len(quads) * n, 4), np.full(len(triangles) * n, 3)])

    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set("co", points.astype(np.float32).ravel())
    mesh.loops.add(len(loops))
    mesh.loops.foreach_set("vertex_index", loops.astype(np.int32))
    mesh.polygons.add(len(counts))
    mesh.polygons.foreach_set("loop_start", np.concatenate([[0], np.cumsum(counts)[:-1]]).astype(np.int32))
    mesh.polygons.foreach_set("use_smooth", np.ones(len(counts), dtype=bool))
    mesh.update()
    mesh.validate()
    mesh.materials.append(mat)
    scene.collection.objects.link(bpy.data.objects.new(name, mesh))


CAMERA_Y, CAMERA_Z, FRAME = -50.0, 3.2, 46.0

curb = -2.35
rows = []
y = curb - 0.16
while y > CAMERA_Y + 12:
    reach = FRAME / 2 * (y - CAMERA_Y) / -CAMERA_Y + 1.2
    deep = 0.125 + 0.012 * rng.random()
    xs, widths = [], []
    at = -reach - rng.random() * 0.2
    while at < reach:
        wide = rng.uniform(0.13, 0.21)
        xs.append(at + wide / 2)
        widths.append(wide)
        at += wide
    rows.append(np.column_stack([xs, np.full(len(xs), y - deep / 2) + rng.normal(0, 0.006, len(xs)), np.array(widths) / 2 - 0.006, np.full(len(xs), deep / 2 - 0.006)]))
    y -= deep
field = np.concatenate(rows)
height = lie(field[:, 0], field[:, 1]) + rng.normal(0, 0.0065, len(field))
stones("cobbles", COBBLE, np.column_stack([field[:, :2], height]), field[:, 2:], 0.11, 0.030, 0.05)

half = STREET_WIDTH / 2 + 6
slabs = []
for row, (near, far) in enumerate(((curb + 0.30, -1.55), (-1.55, -0.80), (-0.80, 0.1))):
    at = -half - row * 0.4
    while at < half:
        wide = rng.uniform(0.75, 1.25)
        slabs.append((at + wide / 2, (near + far) / 2, 0.10 + rng.normal(0, 0.004), wide / 2 - 0.006, (far - near) / 2 - 0.006))
        at += wide
slabs = np.array(slabs)
stones("pavement", GRANITE, slabs[:, :3], slabs[:, 3:], 0.12, 0.004, 0.0)
curbs = np.array([(-half + i * 1.05, curb + 0.14, 0.11 + rng.normal(0, 0.003)) for i in range(int(2 * half / 1.05))])
stones("curb", GRANITE, curbs, np.tile([0.518, 0.145], (len(curbs), 1)), 0.22, 0.003, 0.0)

ground = Shapes("ground")
ground.add(HULK, [(-60, CAMERA_Y, -0.13), (60, CAMERA_Y, -0.13), (60, 40, -0.13), (-60, 40, -0.13)], [(0, 1, 2, 3)])
ground.add(WATER, [(-60, CAMERA_Y, -0.030), (60, CAMERA_Y, -0.030), (60, curb, -0.030), (-60, curb, -0.030)], [(0, 1, 2, 3)])
for i, at in enumerate(np.linspace(-19.2, 19.2, 9)):
    ground.lathe(IRON, [(0.13, 0.0), (0.13, 0.05), (0.095, 0.08), (0.085, 0.42), (0.075, 0.70), (0.10, 0.73), (0.10, 0.77), (0.065, 0.80), (0.085, 0.86), (0.075, 0.93), (0.0, 0.97)], (at, curb + 0.42, 0.10), 20)
# Behind the row: the roofs of the next street, and one tower to know the town by. A layer of its own, so that it
# can lag behind when the view moves.
far = Shapes("far")
for at, wide, high in ((-27, 9, 7.0), (-19.5, 6, 11.0), (-9.0, 8, 10.2), (1.5, 7, 11.8), (9, 6, 10.9), (17.5, 9, 11.6), (27, 9, 7.6)):
    far.add(SLATE, [(at - wide / 2, 16, 0), (at + wide / 2, 16, 0), (at + wide / 2, 16, high - wide * 0.36), (at, 16, high), (at - wide / 2, 16, high - wide * 0.36)], [(0, 1, 2, 3, 4)])
TOWER_X, TOWER_Y, CLOCK_Z = 13.3, 36.0, 15.2
half = 1.75
far.box(BUFF, TOWER_X - half, TOWER_X + half, TOWER_Y, TOWER_Y + 2 * half, 0, 18.4)
for side in (-1, 1):
    far.box(SAND, TOWER_X + side * half - 0.24, TOWER_X + side * half + 0.24, TOWER_Y - 0.14, TOWER_Y + 0.4, 0, 18.4)
for z, out, tall in ((11.6, 0.22, 0.28), (13.1, 0.16, 0.18), (17.3, 0.16, 0.18), (18.4, 0.42, 0.38)):
    far.box(SAND, TOWER_X - half - out, TOWER_X + half + out, TOWER_Y - out, TOWER_Y + 2 * half + out, z, z + tall)
centre = (TOWER_X, TOWER_Y + half)
far.lathe(HULK, [(1.52, 0), (1.52, 0.35), (1.30, 0.45), (1.30, 2.5), (1.62, 2.6), (1.62, 2.85)], (*centre, 18.78), 8)
for k in range(8):
    angle = math.pi / 4 * k + math.pi / 8
    px, py = centre[0] + 1.36 * math.cos(angle), centre[1] + 1.36 * math.sin(angle)
    far.tube(SAND, [(px, py, 19.1), (px, py, 21.3)], 0.13, 8)
far.lathe(LEAD, [(1.72, 0.0), (1.50, 0.35), (1.28, 0.95), (1.18, 1.5), (0.72, 1.95), (0.55, 2.3), (0.62, 2.45), (0.40, 2.9), (0.16, 5.4), (0.05, 7.6), (0.0, 7.7)], (*centre, 21.6), 8)
far.lathe(BRASS, [(0.0, 0.0), (0.16, 0.10), (0.16, 0.20), (0.0, 0.30)], (*centre, 29.2), 12)
# The dial faces the street. Its light and its hands are the site's.
dial = [(TOWER_X + 1.18 * math.cos(a), TOWER_Y - 0.10, CLOCK_Z + 1.18 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 49)[:-1]]
far.add(PALE, dial, [tuple(range(48))])
far.tube(BRASS, [(TOWER_X + 1.24 * math.cos(a), TOWER_Y - 0.12, CLOCK_Z + 1.24 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 49)], 0.075)
far.finish()
for side in (-1, 1):
    edge = side * (STREET_WIDTH / 2)
    ground.box(OX if side < 0 else BUFF, min(edge, edge + side * 7), max(edge, edge + side * 7), 3.4, 3.8, 0, 7.4)
ground.finish(smooth=("iron",))


# ---- light, camera, render ----

world = bpy.data.worlds.new("dusk")
scene.world = world
world.use_nodes = True
tree = world.node_tree
tree.nodes.clear()
direction = tree.nodes.new("ShaderNodeTexCoord")
split = tree.nodes.new("ShaderNodeSeparateXYZ")
tree.links.new(direction.outputs["Generated"], split.inputs[0])
fade = tree.nodes.new("ShaderNodeValToRGB")
fade.color_ramp.elements[0].position = 0.0
fade.color_ramp.elements[0].color = (0.110, 0.165, 0.270, 1)
fade.color_ramp.elements[1].position = 0.55
fade.color_ramp.elements[1].color = (0.020, 0.045, 0.125, 1)
tree.links.new(split.outputs["Z"], fade.inputs[0])
sky = tree.nodes.new("ShaderNodeBackground")
tree.links.new(fade.outputs[0], sky.inputs["Color"])
tree.links.new(sky.outputs[0], tree.nodes.new("ShaderNodeOutputWorld").inputs["Surface"])

moon = bpy.data.objects.new("moon", bpy.data.lights.new("moon", "SUN"))
moon.data.energy = 0.10
moon.data.color = (0.62, 0.76, 1.0)
moon.data.angle = math.radians(3)
moon.rotation_euler = (math.radians(52), 0, math.radians(-38))
scene.collection.objects.link(moon)

lights = []
for i, place in enumerate(lamps):
    light = bpy.data.objects.new(f"lamp {i}", bpy.data.lights.new(f"lamp {i}", "POINT"))
    light.location = place
    light.data.energy = 210
    light.data.color = (1.0, 0.50, 0.17)
    light.data.shadow_soft_size = 0.045
    scene.collection.objects.link(light)
    mantle = Shapes(f"mantle {i}")
    mantle.lathe(glow(f"mantle {i}", rgb(1.0, 0.62, 0.26), 160.0), [(0.0, -0.075), (0.028, -0.055), (0.040, -0.01), (0.034, 0.045), (0.012, 0.085), (0.0, 0.095)], place, 14)
    mantle.finish(smooth=(f"mantle {i}",))
    bulb = bpy.data.objects[f"mantle {i} mantle {i}"]
    bulb.visible_shadow = False
    bulb.visible_diffuse = False
    lights.append((light, bulb))

camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
camera.location = (0, CAMERA_Y, CAMERA_Z)
camera.rotation_euler = (math.radians(90), 0, 0)
camera.data.sensor_width = 36
camera.data.lens = 36 * -CAMERA_Y / FRAME
camera.data.shift_y = 0.0787
camera.data.clip_end = 300
scene.collection.objects.link(camera)
scene.camera = camera

preferences = bpy.context.preferences.addons["cycles"].preferences
preferences.compute_device_type = "OPTIX"
preferences.get_devices()
for device in preferences.devices:
    device.use = device.type == "OPTIX"
scene.render.engine = "CYCLES"
scene.cycles.device = "GPU"
scene.cycles.use_denoising = True
scene.cycles.denoiser = "OPENIMAGEDENOISE"
scene.cycles.denoising_use_gpu = True
scene.cycles.max_bounces = 6
scene.cycles.diffuse_bounces = 3
scene.cycles.transparent_max_bounces = 12
scene.cycles.sample_clamp_indirect = 6
scene.cycles.caustics_reflective = False
scene.cycles.caustics_refractive = False
scene.render.film_transparent = True
scene.render.resolution_percentage = 100
scene.view_settings.view_transform = "AgX"


def layers(near, beyond):
    """Which part of the town the camera sees. The other part still shows up in the puddles."""
    for thing in scene.objects:
        if thing.type == "MESH":
            is_far = thing.name.startswith("far ")
            thing.visible_camera = beyond if is_far else near


def show(ambient, lit, rooms):
    """Choose what shines: the evening sky, a list of lamps, the rooms behind the windows."""
    sky.inputs["Strength"].default_value = 1.0 if ambient else 0.0
    moon.hide_render = not ambient
    for i, (light, bulb) in enumerate(lights):
        light.hide_render = i not in lit
        bulb.hide_render = i not in lit
    for item in ROOM.node_tree.nodes:
        if item.type == "EMISSION":
            item.inputs["Strength"].default_value = 2.2 if rooms else 0.0


def shoot(path, width, samples, exr=False):
    scene.render.resolution_x = width
    scene.render.resolution_y = width * 9 // 16
    scene.cycles.samples = samples
    scene.render.image_settings.file_format = "OPEN_EXR" if exr else "PNG"
    if exr:
        scene.render.image_settings.color_depth = "16"
        scene.render.image_settings.exr_codec = "DWAA"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


if args[0] == "look":
    everything = range(len(lights)) if len(args) < 5 else [int(i) for i in args[4].split(",") if i]
    show(True, list(everything), True)
    if len(args) > 5:
        # A close look: x, z and the width of the part to see.
        cx, cz, wide = (float(v) for v in args[5].split(","))
        camera.data.lens = 36 * -CAMERA_Y / wide
        camera.data.shift_x = cx / wide
        camera.data.shift_y = (cz - CAMERA_Z) / wide
    shoot(args[1], int(args[2]) if len(args) > 2 else 1280, int(args[3]) if len(args) > 3 else 48)
else:
    folder, width, samples = args[1], int(args[2]), int(args[3])
    show(True, [], False)
    layers(False, True)
    shoot(f"{folder}/far.exr", width, samples, True)
    layers(True, False)
    shoot(f"{folder}/dusk.exr", width, samples, True)
    show(False, [], True)
    shoot(f"{folder}/rooms.exr", width, samples, True)
    for i in range(len(lights)):
        show(False, [i], False)
        shoot(f"{folder}/lamp{i}.exr", width, samples, True)

print("lamps", [tuple(round(v, 3) for v in place) for place in lamps])
print("edges", [tuple(round(v, 3) for v in pair) for pair in edges])
