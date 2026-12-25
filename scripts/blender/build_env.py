#!/usr/bin/env python3
"""
Highway 1 Breakout 2.0 — Headless Blender 4.0 Environmental Asset Factory.

Procedurally sculpts 15 beveled, textured PBR 3D assets (2 iconic California
landmarks, 6 coastal town buildings/canopy, 3 botanicals, 4 rocks/street props),
grounds every asset cleanly in glTF Y-up space, exports to public/assets/env/*.glb,
optimizes with `npx gltf-transform` (dedup, prune), and emits
public/assets/env-manifest.json matching `EnvManifest` in src/types/contracts.ts.

Run:
    blender --background --python scripts/blender/build_env.py
"""

from __future__ import annotations

import datetime
import json
import math
import os
import random
import shutil
import struct
import subprocess
import sys
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

REPO_ROOT = Path(__file__).resolve().parents[2]
ENV_OUT_DIR = REPO_ROOT / "public" / "assets" / "env"
MANIFEST_PATH = REPO_ROOT / "public" / "assets" / "env-manifest.json"
TEX_DIR = Path("/tmp/hwy1_env_tex")
RAW_GLB_DIR = Path("/tmp/hwy1_env_raw")


# ---------------------------------------------------------------------------
# 1. Procedural PIL Texture Factory (invoked via system python3)
# ---------------------------------------------------------------------------

TEXTURE_GEN_SCRIPT = r'''
import math
import os
import random
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)

FONT_BOLD_CANDIDATES = [
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
]
FONT_SERIF_CANDIDATES = [
    "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSerifBold.ttf",
]


def load_font(size: int, serif: bool = False):
    cands = FONT_SERIF_CANDIDATES if serif else FONT_BOLD_CANDIDATES
    for p in cands:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def clamp(v, lo=0, hi=255):
    return max(lo, min(hi, int(v)))


def draw_centered_text(draw, text, cx, cy, font, fill, stroke_fill=None, stroke_width=0):
    bbox = draw.textbbox((0, 0), text, font=font, stroke_width=stroke_width)
    w = bbox[2] - bbox[0]
    h = bbox[3] - bbox[1]
    draw.text(
        (cx - w / 2 - bbox[0], cy - h / 2 - bbox[1]),
        text,
        font=font,
        fill=fill,
        stroke_fill=stroke_fill,
        stroke_width=stroke_width,
    )


def gen_pier_planks():
    rng = random.Random(101)
    w, h = 512, 512
    img = Image.new("RGB", (w, h), (138, 120, 98))
    rough = Image.new("L", (w, h), 215)
    d = ImageDraw.Draw(img)
    dr = ImageDraw.Draw(rough)
    rows = 8
    rh = h // rows
    for r in range(rows):
        y0 = r * rh
        tone = rng.randint(-18, 16)
        base_r = clamp(144 + tone)
        base_g = clamp(124 + tone * 0.9)
        base_b = clamp(99 + tone * 0.8)
        d.rectangle([0, y0, w, y0 + rh - 2], fill=(base_r, base_g, base_b))
        dr.rectangle([0, y0, w, y0 + rh - 2], fill=clamp(208 + rng.randint(-16, 18)))
        # Grain streaks
        for _ in range(42):
            gy = y0 + rng.randint(2, rh - 5)
            gv = rng.randint(-18, 14)
            d.line(
                [(0, gy), (w, gy + rng.randint(-2, 2))],
                fill=(clamp(base_r + gv), clamp(base_g + gv), clamp(base_b + gv)),
                width=rng.randint(1, 2),
            )
        # Occasional board butt joint + twin nail heads
        joint_x = (r * 173 + 90) % w
        d.line([(joint_x, y0), (joint_x, y0 + rh - 2)], fill=(54, 44, 34), width=3)
        for nx in (joint_x - 10, joint_x + 10):
            for ny in (y0 + 16, y0 + rh - 18):
                d.ellipse([nx % w - 2, ny - 2, nx % w + 2, ny + 2], fill=(48, 46, 44))
        # Plank seam
        d.rectangle([0, y0 + rh - 3, w, y0 + rh], fill=(48, 39, 30))
        dr.rectangle([0, y0 + rh - 3, w, y0 + rh], fill=250)
    img.filter(ImageFilter.SMOOTH_MORE).save(OUT / "pier_planks_diff.png")
    rough.save(OUT / "pier_planks_rough.png")


def gen_concrete():
    rng = random.Random(202)
    w, h = 512, 512
    img = Image.new("RGB", (w, h), (206, 198, 186))
    d = ImageDraw.Draw(img)
    px = img.load()
    for y in range(h):
        band = int(5 * math.sin(y * 0.045) + 3 * math.sin(y * 0.19))
        for x in range(w):
            n = rng.randint(-8, 8) + int(4 * math.sin(x * 0.03 + y * 0.02))
            v = band + n
            px[x, y] = (clamp(206 + v), clamp(199 + v), clamp(186 + v))
    # Architectural formwork seams & tie holes
    for sy in (128, 256, 384):
        d.line([(0, sy), (w, sy)], fill=(158, 150, 138), width=2)
    for sx in (128, 256, 384):
        d.line([(sx, 0), (sx, h)], fill=(166, 158, 146), width=1)
    for sy in (64, 192, 320, 448):
        for sx in (64, 192, 320, 448):
            d.ellipse([sx - 3, sy - 3, sx + 3, sy + 3], fill=(138, 131, 120))
    img.save(OUT / "concrete_diff.png")


def gen_stucco(name, rgb, seed):
    rng = random.Random(seed)
    w, h = 256, 256
    img = Image.new("RGB", (w, h), rgb)
    px = img.load()
    for y in range(h):
        for x in range(w):
            wave = 4.5 * math.sin(x * 0.09) * math.cos(y * 0.08)
            n = rng.randint(-7, 7) + wave
            px[x, y] = (clamp(rgb[0] + n), clamp(rgb[1] + n), clamp(rgb[2] + n))
    img.filter(ImageFilter.GaussianBlur(0.5)).save(OUT / name)


def gen_awning(name, c1, c2, stripes=8):
    w, h = 512, 256
    img = Image.new("RGB", (w, h), c1)
    d = ImageDraw.Draw(img)
    sw = w / stripes
    for i in range(stripes):
        col = c1 if i % 2 == 0 else c2
        d.rectangle([int(i * sw), 0, int((i + 1) * sw) + 1, h], fill=col)
    # Subtle woven shading gradient toward lower edge
    for y in range(h):
        shade = int(28 * (y / h) ** 1.6)
        if shade > 0:
            d.line([(0, y), (w, y)], fill=None)
    ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    do = ImageDraw.Draw(ov)
    for y in range(h):
        a = int(38 * (y / h))
        do.line([(0, y), (w, y)], fill=(18, 22, 28, a))
    # Bottom trim accent stripe
    do.rectangle([0, h - 18, w, h - 12], fill=(255, 248, 232, 160))
    img = Image.alpha_composite(img.convert("RGBA"), ov).convert("RGB")
    img.save(OUT / name)


def gen_pier_arch_sign():
    w, h = 1024, 320
    img = Image.new("RGB", (w, h), (20, 62, 118))
    d = ImageDraw.Draw(img)
    # Coastal gradient backdrop
    for y in range(h):
        t = y / h
        r = clamp(16 + 24 * t)
        g = clamp(58 + 56 * (1 - abs(t - 0.5) * 2))
        b = clamp(128 + 42 * (1 - t))
        d.line([(0, y), (w, y)], fill=(r, g, b))
    # Double neon border frame
    d.rounded_rectangle([14, 14, w - 14, h - 14], radius=28, outline=(255, 198, 92), width=10)
    d.rounded_rectangle([32, 32, w - 32, h - 32], radius=20, outline=(112, 234, 255), width=5)
    # Sunset stripes crest
    for i, col in enumerate([(255, 122, 82), (255, 180, 72), (255, 228, 120)]):
        d.rectangle([160, 238 + i * 10, w - 160, 246 + i * 10], fill=col)
    draw_centered_text(
        d, "SANTA MONICA PIER", w / 2, 122, load_font(78),
        fill=(255, 250, 236), stroke_fill=(10, 32, 68), stroke_width=6
    )
    draw_centered_text(
        d, "YACHT HARBOR  •  PACIFIC PARK  •  EST. 1909", w / 2, 206, load_font(28),
        fill=(255, 224, 122), stroke_fill=(12, 36, 72), stroke_width=2
    )
    img.save(OUT / "pier_arch_sign.png")


def gen_banner_sign(name, bg, border, title, subtitle, title_col, sub_col):
    w, h = 768, 224
    img = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([10, 10, w - 10, h - 10], radius=18, outline=border, width=8)
    d.rounded_rectangle([24, 24, w - 24, h - 24], radius=12, outline=sub_col, width=3)
    ty = 94 if subtitle else h / 2
    draw_centered_text(d, title, w / 2, ty, load_font(62), fill=title_col)
    if subtitle:
        draw_centered_text(d, subtitle, w / 2, 166, load_font(28), fill=sub_col)
    img.save(OUT / name)


def gen_ferris_medallion():
    s = 512
    img = Image.new("RGB", (s, s), (18, 92, 138))
    d = ImageDraw.Draw(img)
    d.ellipse([12, 12, s - 12, s - 12], fill=(20, 108, 152), outline=(255, 204, 88), width=16)
    d.ellipse([42, 42, s - 42, s - 42], outline=(255, 112, 146), width=8)
    # Sun rays
    cx, cy = s / 2, s / 2
    for i in range(12):
        ang = i * math.pi / 6
        x2 = cx + math.cos(ang) * 195
        y2 = cy + math.sin(ang) * 195
        d.line([(cx, cy), (x2, y2)], fill=(38, 138, 178), width=14)
    d.ellipse([88, 88, s - 88, s - 88], fill=(16, 62, 104), outline=(255, 244, 214), width=6)
    draw_centered_text(d, "PACIFIC", cx, cy - 42, load_font(64), fill=(255, 240, 160))
    draw_centered_text(d, "PARK", cx, cy + 36, load_font(76), fill=(255, 126, 106))
    img.save(OUT / "ferris_medallion.png")


def gen_gas_totem():
    w, h = 384, 768
    img = Image.new("RGB", (w, h), (22, 54, 76))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, w, 170], fill=(232, 92, 34))
    d.rectangle([0, 170, w, 186], fill=(255, 218, 96))
    draw_centered_text(d, "COAST", w / 2, 62, load_font(64), fill=(255, 252, 240))
    draw_centered_text(d, "76", w / 2, 128, load_font(66), fill=(255, 232, 126))
    rows = [
        ("UNLEADED", "5.49", (244, 248, 250)),
        ("PLUS", "5.79", (244, 248, 250)),
        ("PREMIUM", "5.99", (255, 224, 120)),
        ("DIESEL", "5.89", (134, 236, 166)),
    ]
    for i, (lbl, price, pcol) in enumerate(rows):
        y0 = 216 + i * 126
        d.rounded_rectangle([24, y0, w - 24, y0 + 104], radius=12, fill=(14, 24, 34), outline=(72, 118, 146), width=3)
        draw_centered_text(d, lbl, 118, y0 + 52, load_font(26), fill=(210, 224, 236))
        draw_centered_text(d, price, 286, y0 + 52, load_font(54), fill=pcol)
    img.save(OUT / "gas_totem_sign.png")


def gen_gas_canopy_stripe():
    w, h = 512, 128
    img = Image.new("RGB", (w, h), (238, 240, 242))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, w, 34], fill=(20, 108, 134))
    d.rectangle([0, 34, w, 72], fill=(238, 92, 34))
    d.rectangle([0, 72, w, 86], fill=(255, 212, 82))
    d.rectangle([0, 86, w, h], fill=(244, 244, 240))
    img.save(OUT / "gas_canopy_stripe.png")


def gen_shingles():
    rng = random.Random(303)
    w, h = 512, 512
    img = Image.new("RGB", (w, h), (86, 62, 46))
    d = ImageDraw.Draw(img)
    rows = 12
    rh = h // rows
    for r in range(rows):
        y0 = r * rh
        x = -(r % 2) * 24
        while x < w:
            sw = rng.randint(36, 62)
            t = rng.randint(-20, 22)
            col = (clamp(96 + t), clamp(70 + t * 0.8), clamp(52 + t * 0.6))
            d.rectangle([x + 1, y0 + 1, x + sw - 1, y0 + rh - 2], fill=col)
            d.line([(x + 1, y0 + rh - 2), (x + sw - 1, y0 + rh - 2)], fill=(42, 30, 22), width=2)
            x += sw
    img.save(OUT / "cottage_shingles.png")


def gen_carmel_stone():
    rng = random.Random(404)
    w, h = 512, 512
    img = Image.new("RGB", (w, h), (138, 130, 114))
    d = ImageDraw.Draw(img)
    y = 0
    row = 0
    while y < h:
        rh = rng.randint(34, 58)
        x = -(row % 2) * 32
        while x < w:
            sw = rng.randint(58, 108)
            t = rng.randint(-24, 24)
            col = (clamp(178 + t), clamp(166 + t * 0.9), clamp(142 + t * 0.8))
            d.rounded_rectangle([x + 3, y + 3, x + sw - 3, y + rh - 3], radius=8, fill=col)
            x += sw
        y += rh
        row += 1
    img.save(OUT / "carmel_stone.png")


def gen_wood_cedar():
    rng = random.Random(505)
    w, h = 256, 256
    img = Image.new("RGB", (w, h), (132, 86, 52))
    d = ImageDraw.Draw(img)
    for y in range(h):
        g = rng.randint(-12, 12) + int(8 * math.sin(y * 0.25))
        d.line([(0, y), (w, y)], fill=(clamp(132 + g), clamp(86 + g * 0.7), clamp(52 + g * 0.5)))
    img.save(OUT / "wood_cedar.png")


def gen_bark(name, rgb, seed, horizontal=False):
    rng = random.Random(seed)
    w, h = 256, 256
    img = Image.new("RGB", (w, h), rgb)
    d = ImageDraw.Draw(img)
    for _ in range(280):
        t = rng.randint(-26, 22)
        col = (clamp(rgb[0] + t), clamp(rgb[1] + t * 0.9), clamp(rgb[2] + t * 0.8))
        if horizontal:
            y = rng.randint(0, h - 1)
            d.line([(0, y), (w, y + rng.randint(-4, 4))], fill=col, width=rng.randint(2, 5))
        else:
            x = rng.randint(0, w - 1)
            d.line([(x, 0), (x + rng.randint(-8, 8), h)], fill=col, width=rng.randint(1, 4))
    img.filter(ImageFilter.SMOOTH).save(OUT / name)


def gen_granite():
    rng = random.Random(606)
    w, h = 256, 256
    img = Image.new("RGB", (w, h), (142, 136, 126))
    px = img.load()
    for y in range(h):
        strata = int(16 * math.sin(y * 0.08 + 0.6 * math.sin(y * 0.03)))
        for x in range(w):
            sp = rng.randint(-22, 20)
            lichen = 12 if (math.sin(x * 0.11 + y * 0.07) > 0.86 and rng.random() > 0.5) else 0
            r = clamp(142 + strata + sp - lichen * 0.3)
            g = clamp(136 + strata + sp + lichen)
            b = clamp(126 + strata + sp - lichen * 0.4)
            px[x, y] = (r, g, b)
    img.filter(ImageFilter.SMOOTH).save(OUT / "granite_rock.png")


def gen_street_sign():
    w, h = 512, 128
    img = Image.new("RGB", (w, h), (18, 108, 66))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([6, 6, w - 6, h - 6], radius=14, outline=(245, 248, 245), width=6)
    draw_centered_text(d, "OCEAN AVE", w / 2, h / 2, load_font(62), fill=(248, 252, 248))
    img.save(OUT / "signal_street_sign.png")


gen_pier_planks()
gen_concrete()
gen_stucco("stucco_cream.png", (226, 214, 194), 11)
gen_stucco("stucco_coral.png", (214, 146, 120), 12)
gen_stucco("stucco_teal.png", (142, 188, 186), 13)
gen_stucco("stucco_warm.png", (218, 198, 168), 14)
gen_awning("awning_red_white.png", (196, 46, 48), (246, 242, 232), stripes=8)
gen_awning("awning_teal_cream.png", (28, 126, 134), (246, 240, 224), stripes=8)
gen_awning("awning_coral_cream.png", (222, 102, 68), (248, 242, 228), stripes=8)
gen_pier_arch_sign()
gen_banner_sign("arcade_sign.png", (22, 46, 92), (255, 194, 72), "PLAYLAND ARCADE", "GAMES  •  PRIZES  •  FUN", (255, 246, 212), (96, 232, 255))
gen_banner_sign("diner_sign.png", (164, 38, 42), (252, 244, 224), "PIER DINER", "BURGERS  •  SHAKES  •  FRIES", (255, 250, 236), (255, 212, 106))
gen_banner_sign("motel_sign.png", (18, 92, 108), (255, 152, 108), "OCEANVIEW MOTEL", "VACANCY   •   POOL   •   OCEAN", (255, 250, 236), (116, 246, 238))
gen_banner_sign("cafe_sign.png", (38, 72, 66), (238, 196, 132), "PACIFIC CAFE", "ESPRESSO  •  PATIO  •  BAKERY", (252, 246, 234), (255, 206, 138))
gen_banner_sign("market_sign.png", (24, 68, 92), (242, 120, 48), "COAST MARKET", "OPEN 24 HOURS  •  COLD DRINKS", (255, 252, 244), (255, 220, 126))
gen_banner_sign("carmel_sign.png", (52, 42, 34), (218, 184, 124), "CARMEL BAKERY", "ARTISAN BREAD  •  EST. 1938", (252, 242, 214), (222, 192, 136))
gen_banner_sign("hotel_sign.png", (28, 42, 62), (214, 186, 132), "COAST SUITES", "OCEANFRONT LOFTS", (248, 244, 232), (194, 214, 232))
gen_ferris_medallion()
gen_gas_totem()
gen_gas_canopy_stripe()
gen_shingles()
gen_carmel_stone()
gen_wood_cedar()
gen_bark("palm_bark.png", (118, 98, 76), 701, horizontal=True)
gen_bark("cypress_bark.png", (102, 92, 82), 702, horizontal=False)
gen_granite()
gen_street_sign()
print("TEX_GEN_OK", len(list(OUT.glob("*.png"))))
'''


def generate_textures() -> None:
    if TEX_DIR.exists():
        shutil.rmtree(TEX_DIR)
    TEX_DIR.mkdir(parents=True, exist_ok=True)
    helper = TEX_DIR / "_gen_tex.py"
    helper.write_text(TEXTURE_GEN_SCRIPT, encoding="utf-8")
    py_bin = shutil.which("python3") or "/usr/bin/python3"
    res = subprocess.run([py_bin, str(helper), str(TEX_DIR)], capture_output=True, text=True, check=True)
    print(res.stdout.strip())


# ---------------------------------------------------------------------------
# 2. Blender 4.0 Scene, Material & BMesh Helpers
# ---------------------------------------------------------------------------

_IMAGE_CACHE: Dict[str, bpy.types.Image] = {}


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _IMAGE_CACHE.clear()
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def load_tex(filename: str, non_color: bool = False) -> bpy.types.Image:
    key = f"{filename}:{non_color}"
    if key in _IMAGE_CACHE and _IMAGE_CACHE[key].name in bpy.data.images:
        return _IMAGE_CACHE[key]
    path = TEX_DIR / filename
    img = bpy.data.images.load(str(path), check_existing=False)
    img.name = filename.replace(".png", "") + ("_nc" if non_color else "")
    img.colorspace_settings.name = "Non-Color" if non_color else "sRGB"
    img.pack()
    _IMAGE_CACHE[key] = img
    return img


def make_mat(
    name: str,
    color: Tuple[float, float, float] = (0.8, 0.8, 0.8),
    roughness: float = 0.65,
    metallic: float = 0.0,
    specular: float = 0.5,
    coat: float = 0.0,
    coat_rough: float = 0.08,
    emission: Optional[Tuple[float, float, float]] = None,
    emission_strength: float = 0.0,
    tex: Optional[str] = None,
    rough_tex: Optional[str] = None,
    tex_scale: Tuple[float, float] = (1.0, 1.0),
    tex_tint: Optional[Tuple[float, float, float]] = None,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (500, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (180, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_rough
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = 0.0

    mapping_node = None
    if (tex or rough_tex) and (tex_scale != (1.0, 1.0)):
        tc = nt.nodes.new("ShaderNodeTexCoord")
        tc.location = (-680, 0)
        mapping_node = nt.nodes.new("ShaderNodeMapping")
        mapping_node.location = (-480, 0)
        mapping_node.inputs["Scale"].default_value = (tex_scale[0], tex_scale[1], 1.0)
        nt.links.new(tc.outputs["UV"], mapping_node.inputs["Vector"])

    if tex:
        tnode = nt.nodes.new("ShaderNodeTexImage")
        tnode.location = (-260, 160)
        tnode.image = load_tex(tex, non_color=False)
        if mapping_node:
            nt.links.new(mapping_node.outputs["Vector"], tnode.inputs["Vector"])
        if tex_tint:
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.location = (-10, 160)
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs["B"].default_value = (*tex_tint, 1.0)
            nt.links.new(tnode.outputs["Color"], mix.inputs["A"])
            nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
        else:
            nt.links.new(tnode.outputs["Color"], bsdf.inputs["Base Color"])

        if emission_strength > 0.0 and emission is None:
            nt.links.new(tnode.outputs["Color"], bsdf.inputs["Emission Color"])
            bsdf.inputs["Emission Strength"].default_value = emission_strength

    if rough_tex:
        rnode = nt.nodes.new("ShaderNodeTexImage")
        rnode.location = (-260, -140)
        rnode.image = load_tex(rough_tex, non_color=True)
        if mapping_node:
            nt.links.new(mapping_node.outputs["Vector"], rnode.inputs["Vector"])
        nt.links.new(rnode.outputs["Color"], bsdf.inputs["Roughness"])

    if emission is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    return mat


def make_glass_mat(name: str = "mat_window_glass") -> bpy.types.Material:
    """Dark glossy NON-transmissive coastal architectural glazing."""
    return make_mat(
        name,
        color=(0.04, 0.09, 0.14),
        roughness=0.06,
        metallic=0.22,
        specular=0.9,
        coat=1.0,
        coat_rough=0.03,
    )


def make_warm_glass_mat(name: str = "mat_window_warm", strength: float = 1.35) -> bpy.types.Material:
    return make_mat(
        name,
        color=(0.95, 0.72, 0.42),
        roughness=0.14,
        metallic=0.05,
        coat=0.8,
        coat_rough=0.06,
        emission=(1.0, 0.74, 0.36),
        emission_strength=strength,
    )


def get_uv_layer(bm: bmesh.types.BMesh):
    return bm.loops.layers.uv.get("UVMap") or bm.loops.layers.uv.new("UVMap")


def box_uv_faces(bm: bmesh.types.BMesh, faces, scale: float = 0.25) -> None:
    uv = get_uv_layer(bm)
    for f in faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv].uv = (co.x * scale, co.y * scale)
            elif ax >= ay and ax >= az:
                loop[uv].uv = (co.y * scale, co.z * scale)
            else:
                loop[uv].uv = (co.x * scale, co.z * scale)


def bm_add_box(
    bm: bmesh.types.BMesh,
    center: Sequence[float],
    size: Sequence[float],
    mat_idx: int = 0,
    bevel: float = 0.0,
    bevel_segs: int = 1,
    rot: Optional[Sequence[float]] = None,
    uv_scale: Optional[float] = 0.28,
):
    sx, sy, sz = size
    mat = Matrix.Translation(Vector(center))
    if rot:
        mat = mat @ Euler(rot, "XYZ").to_matrix().to_4x4()
    mat = mat @ Matrix.Diagonal((sx, sy, sz, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = res["verts"]
    vert_set = set(verts)
    faces = list({f for v in verts for f in v.link_faces if all(fv in vert_set for fv in f.verts)})
    if bevel > 0.0:
        edges = list({e for f in faces for e in f.edges})
        b_res = bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel,
            segments=bevel_segs,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
        bevel_verts = [v for v in b_res["verts"] if v.is_valid]
        faces = list({f for v in bevel_verts for f in v.link_faces if f.is_valid} | {g for g in b_res["faces"] if isinstance(g, bmesh.types.BMFace) and g.is_valid})
    for f in faces:
        f.material_index = mat_idx
        f.smooth = False
    if uv_scale is not None:
        box_uv_faces(bm, faces, uv_scale)
    return faces


def bm_add_cyl(
    bm: bmesh.types.BMesh,
    p0: Sequence[float],
    p1: Sequence[float],
    r0: float,
    r1: Optional[float] = None,
    segs: int = 12,
    mat_idx: int = 0,
    cap: bool = True,
    smooth: bool = True,
    uv_scale: Optional[float] = 0.35,
):
    if r1 is None:
        r1 = r0
    v0 = Vector(p0)
    v1 = Vector(p1)
    vec = v1 - v0
    length = vec.length
    if length < 1e-5:
        return []
    z_axis = vec.normalized()
    up = Vector((0, 0, 1)) if abs(z_axis.z) < 0.99 else Vector((1, 0, 0))
    x_axis = up.cross(z_axis).normalized()
    y_axis = z_axis.cross(x_axis).normalized()
    rot_m = Matrix((x_axis, y_axis, z_axis)).transposed().to_4x4()
    mid = (v0 + v1) * 0.5
    xform = Matrix.Translation(mid) @ rot_m
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=cap,
        cap_tris=False,
        segments=segs,
        radius1=r0,
        radius2=r1,
        depth=length,
        matrix=xform,
    )
    vert_set = set(res["verts"])
    faces = list({f for v in res["verts"] for f in v.link_faces if all(fv in vert_set for fv in f.verts)})
    for f in faces:
        f.material_index = mat_idx
        f.smooth = smooth and (len(f.verts) == 4)
    if uv_scale is not None:
        box_uv_faces(bm, faces, uv_scale)
    return faces


def bm_add_sign_quad(
    bm: bmesh.types.BMesh,
    center: Sequence[float],
    width: float,
    height: float,
    facing: str = "+X",
    mat_idx: int = 0,
    tilt_rad: float = 0.0,
):
    """Creates a single planar UV-mapped (0..1) signage quad facing a cardinal axis."""
    uv = get_uv_layer(bm)
    hw, hh = width * 0.5, height * 0.5
    cx, cy, cz = center
    if facing == "+X":
        # Viewer standing at +X looking toward -X: left is -Y, right is +Y
        pts = [(0, -hw, -hh), (0, hw, -hh), (0, hw, hh), (0, -hw, hh)]
    elif facing == "-X":
        # Viewer standing at -X looking toward +X: left is +Y, right is -Y
        pts = [(0, hw, -hh), (0, -hw, -hh), (0, -hw, hh), (0, hw, hh)]
    elif facing == "-Y":
        pts = [(-hw, 0, -hh), (hw, 0, -hh), (hw, 0, hh), (-hw, 0, hh)]
    else:  # "+Y"
        pts = [(hw, 0, -hh), (-hw, 0, -hh), (-hw, 0, hh), (hw, 0, hh)]
    rot = Euler((0, tilt_rad, 0), "XYZ").to_matrix() if tilt_rad else Matrix.Identity(3)
    verts = [bm.verts.new(Vector((cx, cy, cz)) + rot @ Vector(p)) for p in pts]
    f = bm.faces.new(verts)
    f.material_index = mat_idx
    f.smooth = False
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop, uv_co in zip(f.loops, uvs):
        loop[uv].uv = uv_co
    return f


def bm_add_awning(
    bm: bmesh.types.BMesh,
    x_wall: float,
    y0: float,
    y1: float,
    z_top: float,
    depth: float,
    drop: float,
    mat_idx: int,
    trim_mat_idx: int,
    facing: str = "-X",
):
    """Curved sloped striped canvas awning projecting outward along facing axis."""
    uv = get_uv_layer(bm)
    sgn = -1.0 if facing == "-X" else 1.0
    n_seg = 6
    width = abs(y1 - y0)
    rings = []
    for i in range(n_seg + 1):
        t = i / n_seg
        x = x_wall + sgn * depth * (t ** 0.92)
        z = z_top - drop * (t ** 1.45)
        v_a = bm.verts.new((x, y0, z))
        v_b = bm.verts.new((x, y1, z))
        rings.append((v_a, v_b, t))
    for i in range(n_seg):
        a0, b0, t0 = rings[i]
        a1, b1, t1 = rings[i + 1]
        verts = [a0, b0, b1, a1] if sgn < 0 else [b0, a0, a1, b1]
        f = bm.faces.new(verts)
        f.material_index = mat_idx
        f.smooth = True
        u_rep = max(1.0, width / 3.2)
        uvs = [(0, 1 - t0), (u_rep, 1 - t0), (u_rep, 1 - t1), (0, 1 - t1)]
        for loop, uv_co in zip(f.loops, uvs):
            loop[uv].uv = uv_co
    # Front valance skirt
    a_end, b_end, _ = rings[-1]
    val_h = 0.28
    va = bm.verts.new((a_end.co.x, y0, a_end.co.z - val_h))
    vb = bm.verts.new((b_end.co.x, y1, b_end.co.z - val_h))
    fv = bm.faces.new([a_end, b_end, vb, va] if sgn < 0 else [b_end, a_end, va, vb])
    fv.material_index = mat_idx
    fv.smooth = False
    u_rep = max(1.0, width / 3.2)
    for loop, uv_co in zip(fv.loops, [(0, 0.16), (u_rep, 0.16), (u_rep, 0.0), (0, 0.0)]):
        loop[uv].uv = uv_co
    # Side triangular cheek caps
    v_back_a = bm.verts.new((x_wall, y0, z_top - drop))
    v_back_b = bm.verts.new((x_wall, y1, z_top - drop))
    for v_top, v_out, v_bk in ((rings[0][0], a_end, v_back_a), (rings[0][1], b_end, v_back_b)):
        ft = bm.faces.new([v_top, v_bk, v_out])
        ft.material_index = trim_mat_idx
        box_uv_faces(bm, [ft], 0.5)
    # Wrought-iron bracket struts
    for by in (y0 + 0.25, y1 - 0.25):
        bm_add_cyl(bm, (x_wall, by, z_top - drop - 0.35), (x_wall + sgn * depth * 0.85, by, z_top - drop + 0.02), 0.025, 0.025, 6, trim_mat_idx)


def bm_add_displaced_blob(
    bm: bmesh.types.BMesh,
    center: Sequence[float],
    radii: Sequence[float],
    subdivisions: int,
    seed: int,
    mat_idx: int,
    amp: float = 0.28,
    strata: float = 0.0,
    rot: Optional[Sequence[float]] = None,
    uv_scale: float = 0.45,
):
    rng = random.Random(seed)
    res = bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=1.0)
    verts = res["verts"]
    px, py, pz = rng.uniform(0, 6.28), rng.uniform(0, 6.28), rng.uniform(0, 6.28)
    f1, f2, f3 = rng.uniform(1.8, 3.1), rng.uniform(2.5, 4.4), rng.uniform(3.2, 5.5)
    rot_m = Euler(rot, "XYZ").to_matrix() if rot else Matrix.Identity(3)
    c_vec = Vector(center)
    rx, ry, rz = radii
    for v in verts:
        p = v.co
        n1 = math.sin(p.x * f1 + px) * math.cos(p.y * f2 + py)
        n2 = math.sin(p.z * f3 + pz) * math.cos(p.x * f2 - p.y * f1)
        n3 = math.cos(p.y * f3 + p.z * f1 + px)
        disp = 1.0 + amp * (0.52 * n1 + 0.32 * n2 + 0.16 * n3)
        if strata > 0.0:
            disp += strata * math.sin(p.z * 7.5 + 0.7 * n1)
        # Flatten bottom slightly for grounded rocks / wind-swept canopy bottoms
        zf = p.z * (0.72 if p.z < 0 and strata > 0 else 1.0)
        local = Vector((p.x * rx * disp, p.y * ry * disp, zf * rz * disp))
        v.co = c_vec + rot_m @ local
    vset = set(verts)
    faces = list({f for v in verts for f in v.link_faces if all(fv in vset for fv in f.verts)})
    for f in faces:
        f.material_index = mat_idx
        f.smooth = True
    box_uv_faces(bm, faces, uv_scale)
    return faces


def bm_add_tube_path(
    bm: bmesh.types.BMesh,
    points: List[Vector],
    radii: List[float],
    segs: int,
    mat_idx: int,
    cap_end: bool = True,
    smooth: bool = True,
    uv_v_scale: float = 0.5,
):
    uv = get_uv_layer(bm)
    rings = []
    acc_len = 0.0
    for i, (pt, r) in enumerate(zip(points, radii)):
        if i > 0:
            acc_len += (pt - points[i - 1]).length
        if i == 0:
            tan = (points[1] - points[0]).normalized()
        elif i == len(points) - 1:
            tan = (points[-1] - points[-2]).normalized()
        else:
            tan = (points[i + 1] - points[i - 1]).normalized()
        ref = Vector((0, 0, 1)) if abs(tan.z) < 0.92 else Vector((1, 0, 0))
        u_ax = ref.cross(tan).normalized()
        v_ax = tan.cross(u_ax).normalized()
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            co = pt + (u_ax * math.cos(a) + v_ax * math.sin(a)) * r
            ring.append(bm.verts.new(co))
        rings.append((ring, acc_len))
    for i in range(len(rings) - 1):
        r0, l0 = rings[i]
        r1, l1 = rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new([r0[s], r0[sn], r1[sn], r1[s]])
            f.material_index = mat_idx
            f.smooth = smooth
            u0, u1 = s / segs, (s + 1) / segs
            for loop, uvc in zip(f.loops, [(u0, l0 * uv_v_scale), (u1, l0 * uv_v_scale), (u1, l1 * uv_v_scale), (u0, l1 * uv_v_scale)]):
                loop[uv].uv = uvc
    if cap_end and len(rings[-1][0]) >= 3:
        fc = bm.faces.new(rings[-1][0])
        fc.material_index = mat_idx
        fc.smooth = False
        box_uv_faces(bm, [fc], 0.5)
    return rings


def finalize_obj(
    name: str,
    bm: bmesh.types.BMesh,
    mats: List[bpy.types.Material],
    location: Tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in mats:
        mesh.materials.append(m)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    return obj


def gltf_bounds_and_tris(objs: List[bpy.types.Object]) -> Tuple[int, Dict]:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total_tris = 0
    gmin = [float("inf")] * 3
    gmax = [float("-inf")] * 3
    for obj in objs:
        if obj.type != "MESH":
            continue
        ev = obj.evaluated_get(depsgraph)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        total_tris += len(me.loop_triangles)
        mw = obj.matrix_world
        for v in me.vertices:
            w = mw @ v.co
            # Blender (x, y, z) -> glTF (x, z, -y)
            gx, gy, gz = w.x, w.z, -w.y
            if gx < gmin[0]: gmin[0] = gx
            if gy < gmin[1]: gmin[1] = gy
            if gz < gmin[2]: gmin[2] = gz
            if gx > gmax[0]: gmax[0] = gx
            if gy > gmax[1]: gmax[1] = gy
            if gz > gmax[2]: gmax[2] = gz
        ev.to_mesh_clear()
    gmin_r = [round(v, 3) for v in gmin]
    gmax_r = [round(v, 3) for v in gmax]
    size_r = [round(gmax[i] - gmin[i], 3) for i in range(3)]
    return total_tris, {"min": gmin_r, "max": gmax_r, "size": size_r}


def export_and_optimize(
    asset_id: str,
    category: str,
    display_name: str,
    animated_nodes: Optional[List[str]] = None,
) -> Dict:
    RAW_GLB_DIR.mkdir(parents=True, exist_ok=True)
    ENV_OUT_DIR.mkdir(parents=True, exist_ok=True)
    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    tris, bounds = gltf_bounds_and_tris(mesh_objs)

    raw_path = RAW_GLB_DIR / f"{asset_id}.glb"
    final_path = ENV_OUT_DIR / f"{asset_id}.glb"
    tmp_dedup = RAW_GLB_DIR / f"{asset_id}.dedup.glb"

    bpy.ops.export_scene.gltf(
        filepath=str(raw_path),
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_cameras=False,
        export_lights=False,
        export_image_format="AUTO",
    )

    # Optimize cleanly with gltf-transform (dedup + prune, no Draco for universal compat)
    subprocess.run(
        ["npx", "--no-install", "gltf-transform", "dedup", str(raw_path), str(tmp_dedup)],
        cwd=str(REPO_ROOT),
        check=True,
        capture_output=True,
        text=True,
    )
    subprocess.run(
        ["npx", "--no-install", "gltf-transform", "prune", str(tmp_dedup), str(final_path)],
        cwd=str(REPO_ROOT),
        check=True,
        capture_output=True,
        text=True,
    )

    size_bytes = final_path.stat().st_size
    entry: Dict = {
        "id": asset_id,
        "category": category,
        "name": display_name,
        "modelPath": f"assets/env/{asset_id}.glb",
        "triangles": int(tris),
        "sizeBytes": int(size_bytes),
        "bounds": bounds,
        "blenderBuilt": True,
    }
    if animated_nodes:
        entry["animatedNodes"] = animated_nodes
    print(f"[BUILT] {asset_id:24s} | {category:10s} | {tris:6d} tris | {size_bytes / 1024:7.1f} KB | minY={bounds['min'][1]:.3f} size={bounds['size']}")
    return entry


# ---------------------------------------------------------------------------
# 3. Asset Builders
# ---------------------------------------------------------------------------

def build_santa_monica_pier() -> Dict:
    """
    Entrance at X=0, extends West to X=-168, width 24m (Z in [-12, +12]),
    flared Pacific Park plaza (Z in [-16, +16]), top deck strictly at Y=0.0,
    pilings down to Y=-22.0. FerrisWheelRotor hub strictly at (-131, 23, 0).
    """
    clear_scene()
    m_plank = make_mat("mat_pier_plank", roughness=0.82, tex="pier_planks_diff.png", rough_tex="pier_planks_rough.png")
    m_timber = make_mat("mat_pier_timber", color=(0.24, 0.19, 0.15), roughness=0.9)
    m_piling = make_mat("mat_pier_piling", color=(0.18, 0.15, 0.12), roughness=0.92)
    m_rail = make_mat("mat_pier_rail_white", color=(0.90, 0.89, 0.86), roughness=0.45)
    m_iron = make_mat("mat_pier_iron", color=(0.12, 0.14, 0.17), roughness=0.42, metallic=0.72)
    m_globe = make_mat("mat_pier_lamp_glow", color=(1.0, 0.94, 0.78), roughness=0.18, emission=(1.0, 0.85, 0.56), emission_strength=3.2)
    m_arch = make_mat("mat_pier_arch_cream", color=(0.92, 0.88, 0.79), roughness=0.52, tex="stucco_cream.png")
    m_terra = make_mat("mat_pier_terracotta", color=(0.74, 0.34, 0.24), roughness=0.62)
    m_arch_sign = make_mat("mat_pier_arch_sign", roughness=0.25, tex="pier_arch_sign.png", emission_strength=1.15)
    m_neon_cyan = make_mat("mat_neon_cyan", color=(0.35, 0.92, 1.0), roughness=0.15, emission=(0.25, 0.88, 1.0), emission_strength=4.2)
    m_neon_pink = make_mat("mat_neon_pink", color=(1.0, 0.34, 0.62), roughness=0.15, emission=(1.0, 0.24, 0.54), emission_strength=4.0)
    m_neon_gold = make_mat("mat_neon_gold", color=(1.0, 0.82, 0.34), roughness=0.15, emission=(1.0, 0.76, 0.22), emission_strength=3.4)
    m_arcade_wall = make_mat("mat_arcade_wall", color=(0.86, 0.80, 0.68), roughness=0.72, tex="stucco_cream.png")
    m_arcade_teal = make_mat("mat_arcade_teal", color=(0.16, 0.48, 0.52), roughness=0.48)
    m_awn_red = make_mat("mat_awn_red", roughness=0.78, tex="awning_red_white.png")
    m_awn_teal = make_mat("mat_awn_teal", roughness=0.78, tex="awning_teal_cream.png")
    m_win_dark = make_glass_mat("mat_pier_win_dark")
    m_win_warm = make_warm_glass_mat("mat_pier_win_warm", strength=1.55)
    m_arcade_sign = make_mat("mat_arcade_sign", roughness=0.25, tex="arcade_sign.png", emission_strength=1.35)
    m_diner_sign = make_mat("mat_diner_sign", roughness=0.25, tex="diner_sign.png", emission_strength=1.25)
    m_steel_w = make_mat("mat_ferris_white", color=(0.88, 0.90, 0.92), roughness=0.34, metallic=0.65)
    m_steel_t = make_mat("mat_ferris_teal", color=(0.10, 0.56, 0.66), roughness=0.36, metallic=0.58)
    m_medallion = make_mat("mat_ferris_medallion", roughness=0.22, tex="ferris_medallion.png", emission_strength=1.2)
    m_conc = make_mat("mat_pier_concrete", roughness=0.84, tex="concrete_diff.png")

    gond_mats = [
        make_mat("mat_gond_red", color=(0.82, 0.14, 0.18), roughness=0.3, coat=0.7),
        make_mat("mat_gond_yellow", color=(0.94, 0.72, 0.14), roughness=0.3, coat=0.7),
        make_mat("mat_gond_teal", color=(0.10, 0.62, 0.68), roughness=0.3, coat=0.7),
        make_mat("mat_gond_orange", color=(0.92, 0.36, 0.12), roughness=0.3, coat=0.7),
        make_mat("mat_gond_blue", color=(0.14, 0.34, 0.78), roughness=0.3, coat=0.7),
    ]
    bulb_mats = [
        make_mat("mat_bulb_warm", color=(1.0, 0.92, 0.72), emission=(1.0, 0.88, 0.58), emission_strength=4.5, roughness=0.2),
        make_mat("mat_bulb_cyan", color=(0.4, 0.95, 1.0), emission=(0.3, 0.9, 1.0), emission_strength=4.2, roughness=0.2),
        make_mat("mat_bulb_magenta", color=(1.0, 0.38, 0.68), emission=(1.0, 0.3, 0.62), emission_strength=4.2, roughness=0.2),
    ]

    static_mats = [
        m_plank, m_timber, m_piling, m_rail, m_iron, m_globe, m_arch, m_terra,
        m_arch_sign, m_neon_cyan, m_neon_pink, m_neon_gold, m_arcade_wall, m_arcade_teal,
        m_awn_red, m_awn_teal, m_win_dark, m_win_warm, m_arcade_sign, m_diner_sign,
        m_steel_w, m_steel_t, m_medallion, m_conc,
    ]
    bm = bmesh.new()

    # --- Deck top strictly at Z = 0.0 ---
    # Main stem (-168..0, width 24m)
    bm_add_box(bm, (-84.0, 0.0, -0.22), (168.0, 24.0, 0.44), mat_idx=0, uv_scale=0.14)
    # Flared Pacific Park deck (-156..-106, width 33m)
    bm_add_box(bm, (-131.0, 0.0, -0.23), (50.0, 33.0, 0.44), mat_idx=0, bevel=0.2, uv_scale=0.14)
    # Edge bumper curbs
    for y_side in (-11.75, 11.75):
        bm_add_box(bm, (-53.0, y_side, 0.14), (106.0, 0.5, 0.28), mat_idx=1, bevel=0.05)
        bm_add_box(bm, (-162.0, y_side, 0.14), (12.0, 0.5, 0.28), mat_idx=1, bevel=0.05)
    for y_side in (-16.25, 16.25):
        bm_add_box(bm, (-131.0, y_side, 0.14), (50.0, 0.5, 0.28), mat_idx=1, bevel=0.05)
    bm_add_box(bm, (-167.75, 0.0, 0.14), (0.5, 24.0, 0.28), mat_idx=1, bevel=0.05)

    # Transverse crossbeams & longitudinal stringers underneath
    for x in range(-4, -169, -8):
        w = 32.0 if -156 <= x <= -106 else 23.4
        bm_add_box(bm, (float(x), 0.0, -0.78), (0.55, w, 0.68), mat_idx=1)
        # Underwater pilings down to Z = -22.0
        if x % 16 == -4 or x == -164:
            ys = [-14.0, -7.0, 0.0, 7.0, 14.0] if w > 28 else [-10.2, -5.1, 0.0, 5.1, 10.2]
            for py in ys:
                bm_add_cyl(bm, (float(x), py, -22.0), (float(x), py, -0.45), 0.36, 0.33, segs=8, mat_idx=2)
            # X-bracing between outer pilings
            bm_add_cyl(bm, (float(x), ys[0], -11.0), (float(x), ys[1], -1.0), 0.14, 0.14, segs=6, mat_idx=1)
            bm_add_cyl(bm, (float(x), ys[1], -11.0), (float(x), ys[0], -1.0), 0.14, 0.14, segs=6, mat_idx=1)
            bm_add_cyl(bm, (float(x), ys[-2], -11.0), (float(x), ys[-1], -1.0), 0.14, 0.14, segs=6, mat_idx=1)
            bm_add_cyl(bm, (float(x), ys[-1], -11.0), (float(x), ys[-2], -1.0), 0.14, 0.14, segs=6, mat_idx=1)
    for sy in (-10.2, -5.1, 0.0, 5.1, 10.2):
        bm_add_box(bm, (-84.0, sy, -0.52), (166.0, 0.38, 0.3), mat_idx=1)

    # --- White coastal railings ---
    def add_rail_run(x0, y0, x1, y1, posts_step=4.0):
        vec = Vector((x1 - x0, y1 - y0, 0))
        length = vec.length
        steps = max(2, int(round(length / posts_step)))
        bm_add_cyl(bm, (x0, y0, 1.08), (x1, y1, 1.08), 0.075, 0.075, 6, mat_idx=3, smooth=False)
        bm_add_cyl(bm, (x0, y0, 0.62), (x1, y1, 0.62), 0.045, 0.045, 6, mat_idx=3, smooth=False)
        bm_add_cyl(bm, (x0, y0, 0.32), (x1, y1, 0.32), 0.045, 0.045, 6, mat_idx=3, smooth=False)
        for i in range(steps + 1):
            t = i / steps
            px = x0 + (x1 - x0) * t
            py = y0 + (y1 - y0) * t
            bm_add_box(bm, (px, py, 0.58), (0.16, 0.16, 1.16), mat_idx=3, bevel=0.02)

    for sgn in (-1.0, 1.0):
        add_rail_run(-6.0, sgn * 11.6, -106.0, sgn * 11.6)
        add_rail_run(-106.0, sgn * 11.6, -106.0, sgn * 16.1, posts_step=2.5)
        add_rail_run(-106.0, sgn * 16.1, -156.0, sgn * 16.1)
        add_rail_run(-156.0, sgn * 16.1, -156.0, sgn * 11.6, posts_step=2.5)
        add_rail_run(-156.0, sgn * 11.6, -167.6, sgn * 11.6)
    add_rail_run(-167.6, -11.6, -167.6, 11.6)

    # --- Vintage globe pier lamps ---
    for lx in (-16, -36, -56, -76, -96, -114, -138, -158):
        ly_abs = 15.6 if -156 <= lx <= -106 else 11.2
        for sgn in (-1.0, 1.0):
            ly = sgn * ly_abs
            bm_add_cyl(bm, (lx, ly, 0.0), (lx, ly, 0.65), 0.24, 0.16, 8, mat_idx=4)
            bm_add_cyl(bm, (lx, ly, 0.65), (lx, ly, 4.15), 0.11, 0.075, 8, mat_idx=4)
            bm_add_cyl(bm, (lx, ly, 4.10), (lx, ly, 4.26), 0.14, 0.18, 8, mat_idx=11)
            bm_add_displaced_blob(bm, (lx, ly, 4.52), (0.30, 0.30, 0.30), 2, 10, mat_idx=5, amp=0.0)

    # --- Iconic Neon-Trimmed Arched SANTA MONICA PIER Entrance Gateway at X = -3.8 ---
    gx = -3.8
    for sgn in (-1.0, 1.0):
        py = sgn * 9.8
        bm_add_box(bm, (gx, py, 0.7), (2.2, 2.2, 1.4), mat_idx=23, bevel=0.12)
        bm_add_box(bm, (gx, py, 4.8), (1.55, 1.55, 7.0), mat_idx=6, bevel=0.09)
        bm_add_box(bm, (gx, py, 8.55), (1.9, 1.9, 0.55), mat_idx=7, bevel=0.06)
        bm_add_box(bm, (gx, py, 9.2), (1.3, 1.3, 0.8), mat_idx=6, bevel=0.06)
        bm_add_displaced_blob(bm, (gx, py, 9.95), (0.42, 0.42, 0.42), 2, 12, mat_idx=5, amp=0.0)
        # Vertical neon pylon accent strips
        bm_add_cyl(bm, (gx + 0.82, py, 1.6), (gx + 0.82, py, 8.1), 0.055, 0.055, 6, mat_idx=9)
        bm_add_cyl(bm, (gx - 0.82, py, 1.6), (gx - 0.82, py, 8.1), 0.055, 0.055, 6, mat_idx=9)

    # Parabolic arch ribs & soffit fascia
    n_arch = 22
    arch_pts = []
    for i in range(n_arch + 1):
        t = i / n_arch
        y = -9.6 + 19.2 * t
        u = (t - 0.5) * 2.0
        z = 7.4 + 4.8 * (1.0 - u * u)
        arch_pts.append(Vector((gx, y, z)))
    for i in range(n_arch):
        p0, p1 = arch_pts[i], arch_pts[i + 1]
        mid = (p0 + p1) * 0.5
        ang = math.atan2(p1.z - p0.z, p1.y - p0.y)
        seg_len = (p1 - p0).length + 0.14
        bm_add_box(bm, (mid.x, mid.y, mid.z), (1.28, seg_len, 0.85), mat_idx=6, bevel=0.06, rot=(ang, 0, 0))
        # Neon tubes flanking top & bottom edges of arch
        bm_add_cyl(bm, p0 + Vector((0.68, 0, 0.42)), p1 + Vector((0.68, 0, 0.42)), 0.065, 0.065, 6, mat_idx=10)
        bm_add_cyl(bm, p0 + Vector((-0.68, 0, 0.42)), p1 + Vector((-0.68, 0, 0.42)), 0.065, 0.065, 6, mat_idx=10)
        bm_add_cyl(bm, p0 + Vector((0.68, 0, -0.40)), p1 + Vector((0.68, 0, -0.40)), 0.055, 0.055, 6, mat_idx=9)
        bm_add_cyl(bm, p0 + Vector((-0.68, 0, -0.40)), p1 + Vector((-0.68, 0, -0.40)), 0.055, 0.055, 6, mat_idx=9)
        if i % 2 == 1:
            bm_add_displaced_blob(bm, (mid.x, mid.y, mid.z - 0.55), (0.14, 0.14, 0.14), 1, 20, mat_idx=11, amp=0.0)

    # Double-sided main recessed signage plaque
    bm_add_box(bm, (gx, 0.0, 9.6), (0.68, 13.8, 3.6), mat_idx=7, bevel=0.08)
    bm_add_sign_quad(bm, (gx + 0.36, 0.0, 9.6), 13.2, 3.25, facing="+X", mat_idx=8)
    bm_add_sign_quad(bm, (gx - 0.36, 0.0, 9.6), 13.2, 3.25, facing="-X", mat_idx=8)
    bm_add_cyl(bm, (gx, -9.2, 7.6), (gx, -6.8, 9.6), 0.11, 0.11, 6, mat_idx=4)
    bm_add_cyl(bm, (gx, 9.2, 7.6), (gx, 6.8, 9.6), 0.11, 0.11, 6, mat_idx=4)

    # --- Playland Arcade Pavilion (South side: Y in [-10.8, -2.6], X in [-76, -34]) ---
    bm_add_box(bm, (-55.0, -6.7, 3.1), (42.0, 8.2, 6.2), mat_idx=12, bevel=0.10, uv_scale=0.18)
    bm_add_box(bm, (-55.0, -6.7, 6.45), (42.6, 8.7, 0.55), mat_idx=13, bevel=0.06)
    bm_add_box(bm, (-55.0, -6.7, 7.1), (16.0, 8.6, 1.05), mat_idx=12, bevel=0.08)
    bm_add_box(bm, (-55.0, -6.7, 7.75), (16.8, 9.0, 0.3), mat_idx=7, bevel=0.04)
    # Recessed bay windows on North (boardwalk) and East (plaza-facing) sides
    for wx in range(-71, -37, 6):
        bm_add_box(bm, (float(wx), -2.54, 2.2), (3.8, 0.16, 2.6), mat_idx=17 if (wx % 12 != 0) else 16)
        bm_add_box(bm, (float(wx), -2.42, 3.55), (4.1, 0.32, 0.18), mat_idx=3)
        bm_add_box(bm, (float(wx), -2.42, 0.85), (4.1, 0.32, 0.18), mat_idx=3)
    bm_add_awning(bm, -34.0, -9.8, -3.6, 3.65, 2.2, 0.9, mat_idx=14, trim_mat_idx=4, facing="+X")
    # Arcade glowing marquee sign facing +X and +Y boardwalk
    bm_add_box(bm, (-55.0, -2.25, 5.25), (11.8, 0.42, 2.7), mat_idx=4, bevel=0.05)
    bm_add_sign_quad(bm, (-55.0, -2.02, 5.25), 11.2, 2.45, facing="+Y", mat_idx=18)
    bm_add_box(bm, (-33.75, -6.7, 5.2), (0.42, 6.2, 1.8), mat_idx=4, bevel=0.05)
    bm_add_sign_quad(bm, (-33.52, -6.7, 5.2), 5.8, 1.6, facing="+X", mat_idx=18)
    # Boardwalk awnings on Arcade facing boardwalk
    for ay0, ay1, am in ((-73.0, -61.0, 14), (-60.0, -49.0, 15), (-48.0, -37.0, 14)):
        bm_add_box(bm, ((ay0 + ay1) * 0.5, -1.55, 3.65), (ay1 - ay0 - 0.2, 2.1, 0.14), mat_idx=am, rot=(-0.38, 0, 0), uv_scale=0.35)

    # --- Pier Diner / Bait Shop (North side: Y in [3.2, 10.6], X in [-84, -60]) ---
    bm_add_box(bm, (-72.0, 6.9, 2.7), (24.0, 7.4, 5.4), mat_idx=6, bevel=0.10, uv_scale=0.2)
    bm_add_box(bm, (-72.0, 6.9, 5.65), (24.6, 7.9, 0.5), mat_idx=7, bevel=0.05)
    for wx in (-79.0, -72.0, -65.0):
        bm_add_box(bm, (wx, 3.14, 2.1), (4.6, 0.16, 2.5), mat_idx=17)
        bm_add_box(bm, (wx, 3.04, 0.8), (4.9, 0.28, 0.18), mat_idx=3)
    bm_add_box(bm, (-72.0, 2.85, 4.75), (8.6, 0.4, 2.1), mat_idx=4, bevel=0.05)
    bm_add_sign_quad(bm, (-72.0, 2.63, 4.75), 8.2, 1.85, facing="-Y", mat_idx=19)
    bm_add_box(bm, (-59.75, 6.9, 4.75), (0.4, 5.8, 1.7), mat_idx=4, bevel=0.05)
    bm_add_sign_quad(bm, (-59.53, 6.9, 4.75), 5.4, 1.5, facing="+X", mat_idx=19)
    # Benches along central boardwalk
    for bx in (-22.0, -44.0, -66.0, -90.0):
        bm_add_box(bm, (bx, 0.8, 0.48), (2.4, 0.62, 0.10), mat_idx=1, bevel=0.02)
        bm_add_box(bm, (bx, 1.08, 0.82), (2.4, 0.08, 0.52), mat_idx=1, rot=(-0.18, 0, 0))
        for dx in (-0.95, 0.95):
            bm_add_box(bm, (bx + dx, 0.8, 0.24), (0.12, 0.58, 0.48), mat_idx=4)

    # --- Pacific Park Ferris Wheel Static A-frame Support Legs at (-131, 0, 23) ---
    fx, fy, fz = -131.0, 0.0, 23.0
    for sx in (-3.6, 3.6):
        # Concrete plinths
        bm_add_box(bm, (fx + sx, -11.5, 0.45), (2.2, 2.2, 0.9), mat_idx=23, bevel=0.08)
        bm_add_box(bm, (fx + sx, 11.5, 0.45), (2.2, 2.2, 0.9), mat_idx=23, bevel=0.08)
        # Main inclined A-frame legs
        bm_add_cyl(bm, (fx + sx, -11.5, 0.7), (fx + sx, -0.3, fz), 0.48, 0.34, 10, mat_idx=20)
        bm_add_cyl(bm, (fx + sx, 11.5, 0.7), (fx + sx, 0.3, fz), 0.48, 0.34, 10, mat_idx=20)
        # Horizontal tie struts
        for frac in (0.35, 0.68):
            ty = 11.5 * (1.0 - frac)
            tz = 0.7 + (fz - 0.7) * frac
            bm_add_cyl(bm, (fx + sx, -ty, tz), (fx + sx, ty, tz), 0.18, 0.18, 8, mat_idx=21)
    # Central axle shaft + static PACIFIC PARK hub medallions
    bm_add_cyl(bm, (fx - 4.2, fy, fz), (fx + 4.2, fy, fz), 0.55, 0.55, 14, mat_idx=4)
    for sx, face in ((3.85, "+X"), (-3.85, "-X")):
        bm_add_cyl(bm, (fx + sx - 0.25, fy, fz), (fx + sx + 0.25, fy, fz), 2.8, 2.8, 24, mat_idx=21)
        bm_add_sign_quad(bm, (fx + sx + (0.28 if face == "+X" else -0.28), fy, fz), 5.0, 5.0, facing=face, mat_idx=22)

    # Small ticket booth & kiosk near Ferris wheel entrance
    bm_add_box(bm, (-108.0, -7.8, 1.8), (3.4, 3.4, 3.6), mat_idx=13, bevel=0.06)
    bm_add_box(bm, (-108.0, -7.8, 3.8), (4.2, 4.2, 0.45), mat_idx=7, bevel=0.05)
    bm_add_box(bm, (-106.25, -7.8, 2.0), (0.14, 2.2, 1.4), mat_idx=17)

    finalize_obj("SantaMonicaPierStatic", bm, static_mats)

    # --- Separate Rotating Object: FerrisWheelRotor (origin strictly at hub center!) ---
    rotor_mats = [m_steel_w, m_steel_t, m_iron] + gond_mats + bulb_mats
    bmr = bmesh.new()
    R_OUT = 17.2
    R_IN = 14.2
    W_HALF = 2.05
    N_SPOKES = 16
    N_SEG = 48

    # Dual concentric steel rims (both East +X and West -X faces)
    for sx in (-W_HALF, W_HALF):
        for r, rad_t, mi in ((R_OUT, 0.24, 0), (R_IN, 0.18, 1)):
            for i in range(N_SEG):
                a0 = 2.0 * math.pi * i / N_SEG
                a1 = 2.0 * math.pi * (i + 1) / N_SEG
                p0 = (sx, math.cos(a0) * r, math.sin(a0) * r)
                p1 = (sx, math.cos(a1) * r, math.sin(a1) * r)
                bm_add_cyl(bmr, p0, p1, rad_t, rad_t, 6, mat_idx=mi)
        # Inner hub flange ring
        for i in range(16):
            a0 = 2.0 * math.pi * i / 16
            a1 = 2.0 * math.pi * (i + 1) / 16
            p0 = (sx, math.cos(a0) * 3.1, math.sin(a0) * 3.1)
            p1 = (sx, math.cos(a1) * 3.1, math.sin(a1) * 3.1)
            bm_add_cyl(bmr, p0, p1, 0.16, 0.16, 6, mat_idx=1)

    # Rim transverse lacing & perimeter LED bulbs
    for i in range(N_SEG):
        a0 = 2.0 * math.pi * i / N_SEG
        a1 = 2.0 * math.pi * ((i + 1) % N_SEG) / N_SEG
        y0, z0 = math.cos(a0) * R_OUT, math.sin(a0) * R_OUT
        yi, zi = math.cos(a0) * R_IN, math.sin(a0) * R_IN
        if i % 2 == 0:
            bm_add_cyl(bmr, (-W_HALF, y0, z0), (W_HALF, y0, z0), 0.10, 0.10, 5, mat_idx=0)
            bm_add_cyl(bmr, (-W_HALF, yi, zi), (-W_HALF, y0, z0), 0.08, 0.08, 5, mat_idx=1)
            bm_add_cyl(bmr, (W_HALF, yi, zi), (W_HALF, y0, z0), 0.08, 0.08, 5, mat_idx=1)
        # Glowing bulbs on both East and West outer rims
        bmi = 8 + (i % 3)
        for sx in (-W_HALF - 0.30, W_HALF + 0.30):
            bm_add_displaced_blob(bmr, (sx, y0, z0), (0.24, 0.24, 0.24), 1, i, mat_idx=bmi, amp=0.0)
            if i % 2 == 0:
                bm_add_displaced_blob(bmr, (sx, yi, zi), (0.18, 0.18, 0.18), 1, i + 50, mat_idx=8 + ((i + 1) % 3), amp=0.0)

    # 16 paired radial spokes + colorful hanging gondolas
    for k in range(N_SPOKES):
        a = 2.0 * math.pi * k / N_SPOKES
        cy, cz = math.cos(a), math.sin(a)
        for sx in (-W_HALF, W_HALF):
            bm_add_cyl(bmr, (sx, cy * 2.9, cz * 2.9), (sx, cy * R_OUT, cz * R_OUT), 0.11, 0.09, 6, mat_idx=0)
            # Mid-chord spoke brace
            bm_add_displaced_blob(bmr, (sx + (0.22 if sx > 0 else -0.22), cy * 9.0, cz * 9.0), (0.16, 0.16, 0.16), 1, k, mat_idx=8 + (k % 3), amp=0.0)
        # Gondola pivot bar at R_MID = 15.8
        gy, gz = cy * 15.8, cz * 15.8
        bm_add_cyl(bmr, (-W_HALF, gy, gz), (W_HALF, gy, gz), 0.12, 0.12, 6, mat_idx=2)
        gm = 3 + (k % len(gond_mats))
        # Rounded capsule-like gondola body (centered on local radial bar so silhouette always reads full)
        bm_add_box(bmr, (0.0, gy, gz), (2.75, 1.95, 1.55), mat_idx=gm, bevel=0.22, bevel_segs=2, uv_scale=0.35)
        # Canopy roof rim & side accent band
        bm_add_box(bmr, (0.0, gy, gz + 0.88), (2.92, 2.15, 0.22), mat_idx=0, bevel=0.06)
        bm_add_box(bmr, (0.0, gy, gz - 0.12), (2.82, 2.02, 0.22), mat_idx=8, bevel=0.02)

    # Strictly preserve origin at hub center (-131, 0, 23) -> glTF (-131, 23, 0)!
    finalize_obj("FerrisWheelRotor", bmr, rotor_mats, location=(fx, fy, fz))

    return export_and_optimize(
        "santa_monica_pier",
        "landmark",
        "Santa Monica Pier & Pacific Park",
        animated_nodes=["FerrisWheelRotor"],
    )


def build_bixby_bridge() -> Dict:
    """
    1932 Art-Deco open-spandrel concrete parabolic arch bridge.
    400m span along Z (Blender Y in [-200, +200]), 28m wide clear carriageway
    (X in [-14, +14]), total deck width 33.6m (X in [-16.8, +16.8]).
    Structural deck slab top recessed to Y = -0.06 so zero z-fighting with PCH.
    Arch ribs descend to Y = -44.0m.
    """
    clear_scene()
    m_conc = make_mat("mat_bixby_concrete", color=(0.86, 0.83, 0.77), roughness=0.82, tex="concrete_diff.png")
    m_conc_dk = make_mat("mat_bixby_concrete_dark", color=(0.68, 0.65, 0.60), roughness=0.88, tex="concrete_diff.png", tex_tint=(0.78, 0.76, 0.73))
    m_bronze = make_mat("mat_bixby_bronze", color=(0.24, 0.19, 0.14), roughness=0.45, metallic=0.72)
    m_lantern = make_mat("mat_bixby_lantern", color=(1.0, 0.9, 0.68), emission=(1.0, 0.8, 0.44), emission_strength=2.6, roughness=0.2)
    mats = [m_conc, m_conc_dk, m_bronze, m_lantern]
    bm = bmesh.new()

    HALF_SPAN = 110.0  # Main arch clear span = 220m
    TOTAL_HALF = 200.0  # Total bridge length = 400m
    ARCH_CROWN_Z = -2.2
    ARCH_SPRING_Z = -42.0

    def arch_z(y: float) -> float:
        u = y / HALF_SPAN
        return ARCH_CROWN_Z + (ARCH_SPRING_Z - ARCH_CROWN_Z) * (u * u)

    # 1. Under-deck structural concrete slab (top strictly -0.06 so PCH asphalt sits flush above!)
    bm_add_box(bm, (0.0, 0.0, -0.76), (33.6, 400.0, 1.40), mat_idx=1, uv_scale=0.06)
    # Raised fascia curbs & sidewalks flanking ±14.0..±16.8
    for sgn in (-1.0, 1.0):
        bm_add_box(bm, (sgn * 15.4, 0.0, -0.45), (2.8, 400.0, 1.38), mat_idx=0, bevel=0.06, uv_scale=0.08)
        bm_add_box(bm, (sgn * 16.95, 0.0, -0.58), (0.55, 400.0, 1.65), mat_idx=0, bevel=0.05, uv_scale=0.08)
        # Dentil cornice brackets along underside of fascia every 4m
        for y in range(-196, 197, 4):
            bm_add_box(bm, (sgn * 16.25, float(y), -1.60), (1.35, 0.42, 0.55), mat_idx=0, bevel=0.04)

    # 2. Dual parabolic open concrete arch ribs (X = ±10.8m)
    N_ARCH = 36
    for sgn in (-1.0, 1.0):
        rx = sgn * 10.8
        for i in range(N_ARCH):
            y0 = -HALF_SPAN + (2.0 * HALF_SPAN) * (i / N_ARCH)
            y1 = -HALF_SPAN + (2.0 * HALF_SPAN) * ((i + 1) / N_ARCH)
            z0, z1 = arch_z(y0), arch_z(y1)
            ym, zm = 0.5 * (y0 + y1), 0.5 * (z0 + z1)
            ang = math.atan2(z1 - z0, y1 - y0)
            seg_len = math.hypot(y1 - y0, z1 - z0) + 0.25
            u = abs(ym) / HALF_SPAN
            rib_w = 2.0 + 1.15 * u * u
            rib_h = 2.2 + 1.65 * u * u
            bm_add_box(bm, (rx, ym, zm), (rib_w, seg_len, rib_h), mat_idx=0, bevel=0.08, rot=(ang, 0, 0), uv_scale=0.08)
    # Transverse wind struts tying the twin arch ribs
    for y in (-96, -72, -48, -24, 0, 24, 48, 72, 96):
        z = arch_z(float(y))
        bm_add_box(bm, (0.0, float(y), z), (20.2, 1.45, 1.35), mat_idx=1, bevel=0.06, uv_scale=0.08)

    # 3. Vertical tapered spandrel columns + transverse cross-beams
    for y in range(-96, 97, 12):
        az = arch_z(float(y))
        top_z = -1.25
        h = top_z - az
        if h < 1.2:
            continue
        cz = 0.5 * (az + top_z)
        for sgn in (-1.0, 1.0):
            col_w = 1.45
            bm_add_box(bm, (sgn * 10.8, float(y), cz), (col_w, 1.25, h), mat_idx=0, bevel=0.07, uv_scale=0.09)
            # Outer auxiliary spandrel strut on flanks near ±15.2 for rich visual depth
            bm_add_box(bm, (sgn * 15.0, float(y), top_z - 0.65), (1.05, 1.1, 1.3), mat_idx=0, bevel=0.05)
            # Flared corbel capital
            bm_add_box(bm, (sgn * 10.8, float(y), top_z - 0.55), (2.2, 2.0, 0.9), mat_idx=0, bevel=0.07)
        if h > 5.0:
            bm_add_box(bm, (0.0, float(y), top_z - 1.0), (22.0, 0.95, 1.1), mat_idx=1, bevel=0.04)
        if h > 16.0:
            bm_add_box(bm, (0.0, float(y), cz), (21.6, 0.85, 0.9), mat_idx=1, bevel=0.04)

    # 4. Massive Fluted Art-Deco Abutment Pylons (Towers) at Y = ±112m, X = ±15.6m
    for sy in (-1.0, 1.0):
        py = sy * 112.0
        # Submerged canyon abutment pier connecting arch springlines
        bm_add_box(bm, (0.0, py, -24.0), (29.5, 9.2, 40.0), mat_idx=1, bevel=0.14, uv_scale=0.05)
        for sx in (-1.0, 1.0):
            px = sx * 15.8
            # Lower pier shaft descending to Y = -44
            bm_add_box(bm, (px, py, -22.0), (4.6, 8.2, 44.0), mat_idx=0, bevel=0.12, uv_scale=0.06)
            # Stepped Art-Deco tower rising +10.2m above roadway deck
            bm_add_box(bm, (px, py, 3.6), (3.8, 5.4, 7.2), mat_idx=0, bevel=0.10, uv_scale=0.08)
            bm_add_box(bm, (px, py, 8.1), (3.1, 4.3, 2.2), mat_idx=0, bevel=0.09, uv_scale=0.08)
            bm_add_box(bm, (px, py, 9.75), (2.2, 3.1, 1.25), mat_idx=0, bevel=0.08, uv_scale=0.08)
            # Vertical Art-Deco fluted pilasters on outer & inner pylon faces
            for dy in (-1.5, 0.0, 1.5):
                bm_add_box(bm, (px + sx * 1.98, py + dy, 3.8), (0.36, 0.62, 6.8), mat_idx=0, bevel=0.04)
            # Warm bronze road-level lantern sconce
            bm_add_box(bm, (px - sx * 2.02, py, 3.6), (0.35, 0.65, 1.1), mat_idx=2, bevel=0.04)
            bm_add_box(bm, (px - sx * 2.22, py, 3.6), (0.18, 0.45, 0.85), mat_idx=3)

    # 5. Approach Viaduct Piers (beyond ±112m out to ±200m)
    for sy in (-1.0, 1.0):
        for dist in (136.0, 160.0, 184.0):
            py = sy * dist
            depth = 34.0 - (dist - 136.0) * 0.42
            for sx in (-1.0, 1.0):
                bm_add_box(bm, (sx * 10.8, py, -depth * 0.5 - 0.8), (2.2, 2.2, depth), mat_idx=0, bevel=0.09, uv_scale=0.07)
            bm_add_box(bm, (0.0, py, -depth * 0.35 - 0.8), (20.8, 1.2, 1.4), mat_idx=1, bevel=0.05)

    # 6. Open Art-Deco Balustrade Railings (full 400m on ±16.1m)
    for sx in (-1.0, 1.0):
        rx = sx * 16.15
        # Low plinth curb + top chamfered handrail
        bm_add_box(bm, (rx, 0.0, 0.34), (0.58, 400.0, 0.28), mat_idx=0, bevel=0.03)
        bm_add_box(bm, (rx, 0.0, 1.38), (0.62, 400.0, 0.20), mat_idx=0, bevel=0.04)
        # Main square balustrade posts every 8m
        for y in range(-200, 201, 8):
            bm_add_box(bm, (rx, float(y), 0.90), (0.76, 0.76, 1.32), mat_idx=0, bevel=0.05)
            bm_add_box(bm, (rx, float(y), 1.62), (0.86, 0.86, 0.14), mat_idx=0, bevel=0.03)
        # Open vertical concrete balusters every 2m (skipping post positions & tower footprints)
        for y in range(-198, 199, 2):
            if y % 8 == 0 or (109 <= abs(y) <= 115):
                continue
            bm_add_box(bm, (rx, float(y), 0.86), (0.34, 0.32, 0.88), mat_idx=0, bevel=0.03)

    finalize_obj("BixbyCreekBridge", bm, mats)
    return export_and_optimize("bixby_bridge", "landmark", "Bixby Creek Bridge (1932)")


def build_motel() -> Dict:
    """2-story retro coastal motel, front facade facing -X, grounded at Y=0."""
    clear_scene()
    m_stucco = make_mat("mat_motel_stucco", roughness=0.78, tex="stucco_cream.png")
    m_accent = make_mat("mat_motel_teal", color=(0.14, 0.56, 0.58), roughness=0.58)
    m_coral = make_mat("mat_motel_coral", color=(0.82, 0.36, 0.26), roughness=0.62)
    m_conc = make_mat("mat_motel_conc", roughness=0.84, tex="concrete_diff.png")
    m_iron = make_mat("mat_motel_iron", color=(0.14, 0.16, 0.18), roughness=0.45, metallic=0.72)
    m_glass = make_glass_mat("mat_motel_glass")
    m_warm = make_warm_glass_mat("mat_motel_warm", strength=1.2)
    m_awn = make_mat("mat_motel_awn", roughness=0.78, tex="awning_teal_cream.png")
    m_sign = make_mat("mat_motel_sign", roughness=0.22, tex="motel_sign.png", emission_strength=1.45)
    m_neon = make_mat("mat_motel_neon", color=(1.0, 0.38, 0.54), emission=(1.0, 0.3, 0.48), emission_strength=3.6, roughness=0.2)
    mats = [m_stucco, m_accent, m_coral, m_conc, m_iron, m_glass, m_warm, m_awn, m_sign, m_neon]
    bm = bmesh.new()

    # Ground apron slab
    bm_add_box(bm, (0.0, 0.0, 0.06), (12.6, 28.6, 0.12), mat_idx=3, bevel=0.04)
    # Main 2-story body (pushed slightly +X so exterior walkway runs along -X)
    bm_add_box(bm, (1.4, 0.0, 3.8), (8.6, 25.8, 7.6), mat_idx=0, bevel=0.08, uv_scale=0.22)
    # Curved/stepped retro parapet cornice
    bm_add_box(bm, (1.4, 0.0, 7.85), (9.2, 26.4, 0.55), mat_idx=1, bevel=0.06)
    bm_add_box(bm, (1.4, 0.0, 8.22), (9.4, 26.6, 0.22), mat_idx=3, bevel=0.04)
    bm_add_box(bm, (1.4, -8.5, 8.55), (8.8, 7.6, 0.65), mat_idx=0, bevel=0.06)
    bm_add_box(bm, (1.4, -8.5, 8.95), (9.1, 7.9, 0.22), mat_idx=2, bevel=0.04)

    # 2nd floor exterior walkway balcony along -X front
    bm_add_box(bm, (-3.95, 0.0, 3.72), (2.3, 25.8, 0.28), mat_idx=3, bevel=0.04)
    # Support columns for balcony
    for y in (-12.4, -6.2, 0.0, 6.2, 12.4):
        bm_add_cyl(bm, (-4.85, y, 0.12), (-4.85, y, 3.60), 0.14, 0.14, 8, mat_idx=4)
        bm_add_cyl(bm, (-4.85, y, 3.86), (-4.85, y, 7.6), 0.12, 0.12, 8, mat_idx=4)
    # Canopy overhang over 2nd floor walkway
    bm_add_box(bm, (-3.95, 0.0, 7.62), (2.5, 26.0, 0.26), mat_idx=1, bevel=0.04)
    # Balcony steel railing
    bm_add_cyl(bm, (-4.95, -12.7, 4.82), (-4.95, 12.7, 4.82), 0.045, 0.045, 6, mat_idx=4)
    bm_add_cyl(bm, (-4.95, -12.7, 4.34), (-4.95, 12.7, 4.34), 0.03, 0.03, 6, mat_idx=4)
    for bi in range(-12, 13):
        bm_add_cyl(bm, (-4.95, float(bi), 3.86), (-4.95, float(bi), 4.82), 0.025, 0.025, 5, mat_idx=4)

    # Exterior staircase at +Y end (Wait: Blender +Y = glTF -Z)
    bm_add_box(bm, (-3.95, 13.7, 3.72), (2.3, 1.8, 0.24), mat_idx=3, bevel=0.03)
    for step in range(14):
        t = step / 13.0
        sy = 12.9 - t * 3.8
        sx = -5.55
        sz = 0.24 + t * 3.45
        bm_add_box(bm, (sx, sy, sz), (1.35, 0.34, 0.09), mat_idx=3)
    bm_add_cyl(bm, (-6.15, 13.1, 0.9), (-6.15, 9.1, 4.5), 0.04, 0.04, 6, mat_idx=4)
    bm_add_cyl(bm, (-4.95, 13.1, 0.9), (-4.95, 9.1, 4.5), 0.04, 0.04, 6, mat_idx=4)

    # 5 room bays on both floors (recessed windows, sills, accent doors, striped awnings)
    for i, ry in enumerate((-9.6, -4.8, 0.0, 4.8, 9.6)):
        for floor, fz in ((0, 0.12), (1, 3.86)):
            # Window with protruding 3D frame & sill
            wm = 6 if (i + floor) % 2 == 0 else 5
            bm_add_box(bm, (-2.94, ry - 0.95, fz + 1.65), (0.14, 1.85, 1.45), mat_idx=wm)
            bm_add_box(bm, (-2.99, ry - 0.95, fz + 0.88), (0.28, 2.05, 0.12), mat_idx=3)
            bm_add_box(bm, (-2.99, ry - 0.95, fz + 2.42), (0.24, 2.05, 0.12), mat_idx=1)
            # Room door (colorful teal/coral alternating)
            dm = 2 if (i + floor) % 2 == 0 else 1
            bm_add_box(bm, (-2.93, ry + 0.95, fz + 1.08), (0.12, 0.96, 2.12), mat_idx=dm, bevel=0.02)
            bm_add_box(bm, (-2.98, ry + 0.95, fz + 2.18), (0.20, 1.12, 0.12), mat_idx=4)
            # Striped awning on ground floor
            if floor == 0:
                bm_add_awning(bm, -2.9, ry - 1.95, ry + 1.85, fz + 2.85, 1.45, 0.62, mat_idx=7, trim_mat_idx=4, facing="-X")

    # Side & rear windows so motel looks finished from 360°
    for sy in (-12.92, 12.92):
        for fz in (1.75, 5.45):
            bm_add_box(bm, (1.4, sy, fz), (3.4, 0.14, 1.4), mat_idx=5)
            bm_add_box(bm, (1.4, sy + (0.1 if sy > 0 else -0.1), fz - 0.74), (3.6, 0.24, 0.12), mat_idx=3)
    for ry in (-8.0, 0.0, 8.0):
        bm_add_box(bm, (5.72, ry, 5.45), (0.14, 2.2, 1.4), mat_idx=5)

    # Rooftop HVAC units
    for hy in (-4.0, 5.5):
        bm_add_box(bm, (2.2, hy, 8.08), (1.7, 1.4, 0.95), mat_idx=3, bevel=0.05)
        bm_add_box(bm, (2.2, hy, 8.58), (1.1, 1.1, 0.12), mat_idx=4)

    # Iconic roadside pole marquee neon sign at (-X, -Z) corner -> Blender (-5.6, -13.2)
    bm_add_cyl(bm, (-5.4, -12.6, 0.12), (-5.4, -12.6, 8.6), 0.18, 0.15, 10, mat_idx=4)
    bm_add_cyl(bm, (-5.4, -10.8, 0.12), (-5.4, -10.8, 8.6), 0.18, 0.15, 10, mat_idx=4)
    bm_add_box(bm, (-5.4, -11.7, 7.6), (0.48, 4.6, 1.75), mat_idx=4, bevel=0.06)
    bm_add_sign_quad(bm, (-5.66, -11.7, 7.6), 4.25, 1.5, facing="-X", mat_idx=8)
    bm_add_sign_quad(bm, (-5.14, -11.7, 7.6), 4.25, 1.5, facing="+X", mat_idx=8)
    bm_add_cyl(bm, (-5.4, -13.9, 8.52), (-5.4, -9.5, 8.52), 0.06, 0.06, 6, mat_idx=9)
    bm_add_cyl(bm, (-5.4, -13.9, 6.68), (-5.4, -9.5, 6.68), 0.06, 0.06, 6, mat_idx=9)

    finalize_obj("BuildingMotel", bm, mats)
    return export_and_optimize("building_motel", "building", "Oceanview Coastal Motel")


def build_cafe() -> Dict:
    """Beachfront cafe with timber pergola, striped awning, bay windows, patio tables & umbrellas."""
    clear_scene()
    m_stucco = make_mat("mat_cafe_stucco", roughness=0.78, tex="stucco_cream.png")
    m_wood = make_mat("mat_cafe_cedar", roughness=0.74, tex="wood_cedar.png")
    m_dark = make_mat("mat_cafe_dark", color=(0.14, 0.22, 0.20), roughness=0.52)
    m_conc = make_mat("mat_cafe_conc", roughness=0.84, tex="concrete_diff.png")
    m_awn = make_mat("mat_cafe_awn", roughness=0.76, tex="awning_coral_cream.png")
    m_warm = make_warm_glass_mat("mat_cafe_warm", strength=1.5)
    m_glass = make_glass_mat("mat_cafe_glass")
    m_sign = make_mat("mat_cafe_sign", roughness=0.25, tex="cafe_sign.png", emission_strength=1.2)
    m_leaf = make_mat("mat_cafe_leaf", color=(0.24, 0.42, 0.20), roughness=0.82)
    m_umb = make_mat("mat_cafe_umb", color=(0.94, 0.88, 0.76), roughness=0.78)
    m_umb2 = make_mat("mat_cafe_umb2", color=(0.18, 0.56, 0.58), roughness=0.78)
    mats = [m_stucco, m_wood, m_dark, m_conc, m_awn, m_warm, m_glass, m_sign, m_leaf, m_umb, m_umb2]
    bm = bmesh.new()

    # Patio deck apron
    bm_add_box(bm, (0.0, 0.0, 0.06), (13.6, 18.2, 0.12), mat_idx=3, bevel=0.04)
    # Cafe building body on +X half
    bm_add_box(bm, (2.6, 0.0, 2.5), (7.6, 16.4, 5.0), mat_idx=0, bevel=0.08, uv_scale=0.24)
    # Deep overhanging fascia & wood soffit band
    bm_add_box(bm, (2.4, 0.0, 5.18), (8.6, 17.4, 0.48), mat_idx=2, bevel=0.06)
    bm_add_box(bm, (2.4, 0.0, 5.56), (8.9, 17.6, 0.28), mat_idx=1, bevel=0.04)
    # Parapet raised sign header facing -X
    bm_add_box(bm, (-1.45, 0.0, 5.72), (0.65, 9.2, 1.35), mat_idx=2, bevel=0.05)
    bm_add_sign_quad(bm, (-1.80, 0.0, 5.72), 8.6, 1.2, facing="-X", mat_idx=7)

    # Warm glowing bay windows & mullioned doors on -X front
    for wy in (-5.2, 0.0, 5.2):
        bm_add_box(bm, (-1.24, wy, 1.95), (0.16, 3.6, 2.7), mat_idx=5)
        bm_add_box(bm, (-1.34, wy, 0.56), (0.34, 3.9, 0.18), mat_idx=2)
        for dy in (-1.2, 0.0, 1.2):
            bm_add_box(bm, (-1.30, wy + dy, 1.95), (0.12, 0.09, 2.7), mat_idx=2)
        bm_add_box(bm, (-1.30, wy, 2.35), (0.12, 3.7, 0.09), mat_idx=2)
    # Wide striped coral/cream awning over service windows
    bm_add_awning(bm, -1.2, -7.8, 7.8, 3.95, 2.1, 0.85, mat_idx=4, trim_mat_idx=2, facing="-X")

    # Timber pergola overhang across the -X patio
    for py in (-7.6, -2.5, 2.5, 7.6):
        bm_add_box(bm, (-5.8, py, 0.42), (0.58, 0.58, 0.60), mat_idx=3, bevel=0.04)
        bm_add_box(bm, (-5.8, py, 2.12), (0.24, 0.24, 3.15), mat_idx=1, bevel=0.02)
    bm_add_box(bm, (-5.8, 0.0, 3.72), (0.26, 16.0, 0.34), mat_idx=1, bevel=0.03)
    for ry in [y * 0.95 for y in range(-8, 9)]:
        bm_add_box(bm, (-3.6, ry, 3.96), (5.0, 0.12, 0.22), mat_idx=1, bevel=0.02)

    # Outdoor patio tables, chairs & octagonal umbrellas
    for i, (tx, ty) in enumerate(((-4.0, -5.2), (-4.0, 0.0), (-4.0, 5.2))):
        # Pedestal table
        bm_add_cyl(bm, (tx, ty, 0.12), (tx, ty, 0.78), 0.055, 0.055, 8, mat_idx=2)
        bm_add_cyl(bm, (tx, ty, 0.12), (tx, ty, 0.18), 0.34, 0.30, 10, mat_idx=2)
        bm_add_cyl(bm, (tx, ty, 0.78), (tx, ty, 0.84), 0.64, 0.64, 14, mat_idx=1)
        # Paired chairs
        for dy in (-0.95, 0.95):
            bm_add_cyl(bm, (tx, ty + dy, 0.46), (tx, ty + dy, 0.50), 0.24, 0.24, 8, mat_idx=2)
            bm_add_cyl(bm, (tx, ty + dy, 0.12), (tx, ty + dy, 0.46), 0.04, 0.04, 6, mat_idx=2)
            bm_add_box(bm, (tx, ty + dy * 1.18, 0.72), (0.38, 0.06, 0.42), mat_idx=2)
        # Umbrella on outer two tables
        if i in (0, 2):
            um = 9 if i == 0 else 10
            bm_add_cyl(bm, (tx - 0.15, ty, 0.84), (tx - 0.15, ty, 2.75), 0.04, 0.04, 6, mat_idx=2)
            bm_add_cyl(bm, (tx - 0.15, ty, 2.38), (tx - 0.15, ty, 2.95), 1.45, 0.08, 8, mat_idx=um, smooth=False)

    # Planter boxes along patio edge
    for py in (-7.2, -2.5, 2.5, 7.2):
        bm_add_box(bm, (-6.2, py, 0.40), (0.68, 1.35, 0.58), mat_idx=1, bevel=0.03)
        bm_add_displaced_blob(bm, (-6.2, py - 0.3, 0.86), (0.34, 0.34, 0.28), 1, int(py * 10) + 5, mat_idx=8, amp=0.22)
        bm_add_displaced_blob(bm, (-6.2, py + 0.3, 0.90), (0.32, 0.36, 0.30), 1, int(py * 10) + 9, mat_idx=8, amp=0.22)

    finalize_obj("BuildingCafe", bm, mats)
    return export_and_optimize("building_cafe", "building", "Pacific Beachfront Cafe")


def build_gas_station() -> Dict:
    """Cantilevered illuminated canopy, 6 fuel pump islands, convenience store, price totem."""
    clear_scene()
    m_conc = make_mat("mat_gas_conc", roughness=0.86, tex="concrete_diff.png")
    m_white = make_mat("mat_gas_white", color=(0.91, 0.91, 0.89), roughness=0.42)
    m_teal = make_mat("mat_gas_teal", color=(0.08, 0.42, 0.52), roughness=0.46)
    m_orange = make_mat("mat_gas_orange", color=(0.92, 0.34, 0.12), roughness=0.42)
    m_yellow = make_mat("mat_gas_yellow", color=(0.94, 0.72, 0.14), roughness=0.45)
    m_iron = make_mat("mat_gas_iron", color=(0.14, 0.16, 0.18), roughness=0.42, metallic=0.72)
    m_led = make_mat("mat_gas_led", color=(1.0, 0.98, 0.92), emission=(1.0, 0.96, 0.86), emission_strength=3.6, roughness=0.15)
    m_glass = make_glass_mat("mat_gas_glass")
    m_warm = make_warm_glass_mat("mat_gas_warm", strength=1.45)
    m_stripe = make_mat("mat_gas_stripe", roughness=0.35, tex="gas_canopy_stripe.png")
    m_totem = make_mat("mat_gas_totem", roughness=0.25, tex="gas_totem_sign.png", emission_strength=1.2)
    m_market = make_mat("mat_gas_market", roughness=0.25, tex="market_sign.png", emission_strength=1.35)
    mats = [m_conc, m_white, m_teal, m_orange, m_yellow, m_iron, m_led, m_glass, m_warm, m_stripe, m_totem, m_market]
    bm = bmesh.new()

    # Forecourt concrete pad
    bm_add_box(bm, (0.0, 0.0, 0.04), (22.6, 26.0, 0.08), mat_idx=0, bevel=0.03)

    # Illuminated canopy covering west forecourt (-3.6, 0, 5.2..6.35)
    cx = -3.4
    bm_add_box(bm, (cx, 0.0, 5.65), (10.6, 19.6, 0.95), mat_idx=1, bevel=0.08)
    # Racing stripe fascia panels around all 4 canopy edges
    for face, pos, fw in (
        ("-X", (cx - 5.32, 0.0, 5.65), 19.5),
        ("+X", (cx + 5.32, 0.0, 5.65), 19.5),
        ("-Y", (cx, -9.82, 5.65), 10.5),
        ("+Y", (cx, 9.82, 5.65), 10.5),
    ):
        bm_add_sign_quad(bm, pos, fw, 0.90, facing=face, mat_idx=9)
    # Recessed LED soffit light panels under canopy
    for lx in (-6.2, -3.4, -0.6):
        for ly in (-6.2, -2.1, 2.1, 6.2):
            bm_add_box(bm, (lx, ly, 5.15), (1.35, 1.35, 0.08), mat_idx=6)

    # 4 heavy clad canopy columns
    for kx in (-5.6, -1.2):
        for ky in (-4.4, 4.4):
            bm_add_box(bm, (kx, ky, 2.65), (0.64, 0.64, 5.2), mat_idx=1, bevel=0.05)
            bm_add_box(bm, (kx, ky, 0.55), (0.76, 0.76, 0.95), mat_idx=2, bevel=0.04)

    # 6 fuel pump islands (2 rows of 3) on raised concrete curbs
    for row_x in (-6.0, -0.8):
        for py in (-6.0, 0.0, 6.0):
            bm_add_box(bm, (row_x, py, 0.17), (1.35, 3.3, 0.18), mat_idx=0, bevel=0.06)
            # Twin crash bollards per island
            for by in (py - 1.4, py + 1.4):
                bm_add_cyl(bm, (row_x, by, 0.24), (row_x, by, 1.05), 0.10, 0.10, 8, mat_idx=4)
            # Dispenser housing
            bm_add_box(bm, (row_x, py, 1.16), (0.58, 0.92, 1.78), mat_idx=1, bevel=0.05)
            bm_add_box(bm, (row_x, py, 1.98), (0.66, 1.02, 0.24), mat_idx=3, bevel=0.03)
            bm_add_box(bm, (row_x, py, 1.54), (0.62, 0.74, 0.42), mat_idx=5)  # Screen panel
            bm_add_cyl(bm, (row_x, py + 0.52, 1.55), (row_x, py + 0.68, 0.95), 0.032, 0.032, 6, mat_idx=5)  # Hose

    # Convenience Store behind canopy (+X side)
    bm_add_box(bm, (7.0, 0.0, 2.35), (7.6, 18.8, 4.6), mat_idx=1, bevel=0.08)
    bm_add_box(bm, (6.8, 0.0, 4.78), (8.2, 19.4, 0.56), mat_idx=2, bevel=0.05)
    bm_add_box(bm, (6.8, 0.0, 5.14), (8.3, 19.5, 0.18), mat_idx=3, bevel=0.03)
    bm_add_sign_quad(bm, (2.68, 0.0, 4.78), 7.8, 0.85, facing="-X", mat_idx=11)
    # Storefront windows & doors
    for wy in (-6.0, -2.2, 2.2, 6.0):
        bm_add_box(bm, (3.18, wy, 1.75), (0.14, 2.8, 2.5), mat_idx=8 if abs(wy) < 4 else 7)
    bm_add_box(bm, (3.16, 0.0, 1.35), (0.18, 1.85, 2.55), mat_idx=5)
    bm_add_box(bm, (3.12, 0.0, 1.35), (0.12, 1.55, 2.35), mat_idx=8)
    # Ice box & rooftop HVAC
    bm_add_box(bm, (2.75, -8.0, 0.92), (0.85, 1.65, 1.65), mat_idx=1, bevel=0.04)
    bm_add_box(bm, (7.2, 2.5, 5.58), (1.8, 2.2, 0.85), mat_idx=5, bevel=0.04)

    # Price Totem Sign at (-X, -Z) corner -> Blender (-9.8, -11.4)
    bm_add_box(bm, (-9.8, -11.4, 0.45), (0.95, 2.75, 0.82), mat_idx=0, bevel=0.06)
    bm_add_box(bm, (-9.8, -11.4, 3.35), (0.68, 2.45, 5.15), mat_idx=2, bevel=0.06)
    bm_add_sign_quad(bm, (-10.16, -11.4, 3.35), 2.30, 4.90, facing="-X", mat_idx=10)
    bm_add_sign_quad(bm, (-9.44, -11.4, 3.35), 2.30, 4.90, facing="+X", mat_idx=10)

    finalize_obj("BuildingGasStation", bm, mats)
    return export_and_optimize("building_gas_station", "building", "Coast 76 Gas Station & Market")


def build_carmel_cottage() -> Dict:
    """European storybook Carmel boutique with steep shingled gable roof, stone chimney, shutters, flower boxes."""
    clear_scene()
    m_stucco = make_mat("mat_carmel_plaster", roughness=0.82, tex="stucco_warm.png")
    m_stone = make_mat("mat_carmel_stone", roughness=0.9, tex="carmel_stone.png")
    m_shingle = make_mat("mat_carmel_shingle", roughness=0.86, tex="cottage_shingles.png")
    m_timber = make_mat("mat_carmel_timber", color=(0.24, 0.16, 0.10), roughness=0.78, tex="wood_cedar.png", tex_tint=(0.65, 0.56, 0.48))
    m_sage = make_mat("mat_carmel_sage", color=(0.30, 0.44, 0.34), roughness=0.64)
    m_warm = make_warm_glass_mat("mat_carmel_warm", strength=1.55)
    m_sign = make_mat("mat_carmel_sign", roughness=0.3, tex="carmel_sign.png", emission_strength=0.9)
    m_flower1 = make_mat("mat_flower_pink", color=(0.86, 0.34, 0.52), roughness=0.75)
    m_flower2 = make_mat("mat_flower_lav", color=(0.62, 0.46, 0.82), roughness=0.75)
    m_leaf = make_mat("mat_flower_leaf", color=(0.22, 0.40, 0.20), roughness=0.82)
    m_copper = make_mat("mat_carmel_copper", color=(0.34, 0.48, 0.42), roughness=0.45, metallic=0.6)
    mats = [m_stucco, m_stone, m_shingle, m_timber, m_sage, m_warm, m_sign, m_flower1, m_flower2, m_leaf, m_copper]
    bm = bmesh.new()

    # Stone foundation plinth & cobblestone wainscoting
    bm_add_box(bm, (0.0, 0.0, 0.65), (9.6, 12.6, 1.30), mat_idx=1, bevel=0.06, uv_scale=0.3)
    # Upper storybook plaster body
    bm_add_box(bm, (0.0, 0.0, 3.15), (9.2, 12.2, 3.70), mat_idx=0, bevel=0.07, uv_scale=0.25)

    # Steeply pitched storybook gable roof (ridge along Y)
    roof_pts = [
        Vector((-5.25, -6.9, 4.70)), Vector((0.0, -6.9, 9.15)), Vector((5.25, -6.9, 4.70)),
        Vector((-5.25, 6.9, 4.70)), Vector((0.0, 6.9, 9.15)), Vector((5.25, 6.9, 4.70)),
    ]
    rv = [bm.verts.new(p) for p in roof_pts]
    f_l = bm.faces.new([rv[0], rv[3], rv[4], rv[1]])
    f_r = bm.faces.new([rv[1], rv[4], rv[5], rv[2]])
    f_gl = bm.faces.new([rv[0], rv[1], rv[2]])
    f_gr = bm.faces.new([rv[5], rv[4], rv[3]])
    for f in (f_l, f_r):
        f.material_index = 2
        box_uv_faces(bm, [f], 0.25)
    for f in (f_gl, f_gr):
        f.material_index = 0
        box_uv_faces(bm, [f], 0.25)
    # Copper ridge cap
    bm_add_cyl(bm, (0.0, -6.95, 9.18), (0.0, 6.95, 9.18), 0.14, 0.14, 6, mat_idx=10)
    # Thick timber bargeboards on gable ends
    for sy in (-6.82, 6.82):
        bm_add_cyl(bm, (-5.35, sy, 4.62), (0.0, sy, 9.25), 0.16, 0.16, 4, mat_idx=3, smooth=False)
        bm_add_cyl(bm, (5.35, sy, 4.62), (0.0, sy, 9.25), 0.16, 0.16, 4, mat_idx=3, smooth=False)
    # Half-timber framing strips on walls
    for tz in (1.35, 3.05, 4.78):
        bm_add_box(bm, (-4.64, 0.0, tz), (0.12, 12.2, 0.20), mat_idx=3)
    for ty in (-5.9, -2.0, 2.0, 5.9):
        bm_add_box(bm, (-4.64, ty, 3.05), (0.12, 0.20, 3.6), mat_idx=3)

    # Cross-gable front entrance porch facing -X
    bm_add_box(bm, (-5.05, 0.0, 1.55), (1.45, 3.2, 3.1), mat_idx=0, bevel=0.05)
    pr_pts = [
        Vector((-5.95, -1.95, 3.1)), Vector((-5.95, 0.0, 4.9)), Vector((-5.95, 1.95, 3.1)),
        Vector((-3.8, -1.95, 3.1)), Vector((-3.8, 0.0, 4.9)), Vector((-3.8, 1.95, 3.1)),
    ]
    pv = [bm.verts.new(p) for p in pr_pts]
    for q in ((0, 3, 4, 1), (1, 4, 5, 2)):
        fp = bm.faces.new([pv[i] for i in q])
        fp.material_index = 2
        box_uv_faces(bm, [fp], 0.3)
    fg = bm.faces.new([pv[0], pv[1], pv[2]])
    fg.material_index = 0
    box_uv_faces(bm, [fg], 0.3)
    # Heavy oak arched door
    bm_add_box(bm, (-5.78, 0.0, 1.25), (0.16, 1.38, 2.35), mat_idx=3, bevel=0.03)
    bm_add_box(bm, (-5.84, 0.0, 1.68), (0.12, 0.65, 0.72), mat_idx=5)

    # Tapered Carmel stone chimney on +Y gable wall
    bm_add_box(bm, (0.6, 6.45, 2.8), (2.2, 1.35, 5.6), mat_idx=1, bevel=0.08, uv_scale=0.35)
    bm_add_box(bm, (0.6, 6.45, 7.1), (1.55, 1.05, 3.6), mat_idx=1, bevel=0.07, uv_scale=0.35)
    bm_add_box(bm, (0.6, 6.45, 9.05), (1.82, 1.28, 0.32), mat_idx=1, bevel=0.04)
    bm_add_cyl(bm, (0.3, 6.45, 9.2), (0.3, 6.45, 9.75), 0.22, 0.19, 8, mat_idx=3)
    bm_add_cyl(bm, (0.9, 6.45, 9.2), (0.9, 6.45, 9.65), 0.20, 0.17, 8, mat_idx=3)

    # Projecting bay windows + sage shutters + flower boxes overflowing with blooms
    for wy in (-3.9, 3.9):
        bm_add_box(bm, (-4.92, wy, 2.35), (0.72, 2.25, 1.85), mat_idx=3, bevel=0.04)
        bm_add_box(bm, (-5.28, wy, 2.35), (0.10, 1.92, 1.52), mat_idx=5)
        bm_add_box(bm, (-5.32, wy, 2.35), (0.08, 0.08, 1.55), mat_idx=3)
        bm_add_box(bm, (-5.32, wy, 2.35), (0.08, 1.95, 0.08), mat_idx=3)
        # Sage wooden shutters
        for sy in (wy - 1.38, wy + 1.38):
            bm_add_box(bm, (-4.68, sy, 2.35), (0.10, 0.48, 1.72), mat_idx=4, bevel=0.02)
        # Carved flower box + bright blossoms
        bm_add_box(bm, (-5.12, wy, 1.28), (0.48, 2.15, 0.34), mat_idx=3, bevel=0.02)
        for fi, fy in enumerate((-0.72, -0.22, 0.26, 0.74)):
            bm_add_displaced_blob(bm, (-5.18, wy + fy, 1.56), (0.24, 0.26, 0.20), 1, fi + 11, mat_idx=9, amp=0.2)
            bm_add_displaced_blob(bm, (-5.24, wy + fy, 1.66), (0.16, 0.16, 0.14), 1, fi + 31, mat_idx=7 if fi % 2 == 0 else 8, amp=0.18)

    # Hanging wrought-iron blade sign facing out
    bm_add_cyl(bm, (-4.6, -2.5, 3.65), (-6.4, -2.5, 3.65), 0.04, 0.04, 6, mat_idx=3)
    bm_add_box(bm, (-5.75, -2.5, 3.05), (1.35, 0.12, 0.78), mat_idx=3, bevel=0.02)
    bm_add_sign_quad(bm, (-5.75, -2.57, 3.05), 1.25, 0.68, facing="-Y", mat_idx=6)
    bm_add_sign_quad(bm, (-5.75, -2.43, 3.05), 1.25, 0.68, facing="+Y", mat_idx=6)

    finalize_obj("BuildingCarmelCottage", bm, mats)
    return export_and_optimize("building_carmel_cottage", "building", "Carmel Storybook Cottage Bakery")


def build_beach_hotel() -> Dict:
    """3-story stepped coastal suites with arched ground colonnade, recessed terraces & glass railings."""
    clear_scene()
    m_stucco = make_mat("mat_hotel_stucco", roughness=0.76, tex="stucco_cream.png")
    m_sand = make_mat("mat_hotel_sand", color=(0.76, 0.70, 0.62), roughness=0.8)
    m_bronze = make_mat("mat_hotel_bronze", color=(0.18, 0.16, 0.15), roughness=0.38, metallic=0.75)
    m_glass = make_glass_mat("mat_hotel_glass")
    m_warm = make_warm_glass_mat("mat_hotel_warm", strength=1.3)
    m_cedar = make_mat("mat_hotel_cedar", roughness=0.72, tex="wood_cedar.png")
    m_sign = make_mat("mat_hotel_sign", roughness=0.25, tex="hotel_sign.png", emission_strength=1.2)
    mats = [m_stucco, m_sand, m_bronze, m_glass, m_warm, m_cedar, m_sign]
    bm = bmesh.new()

    # Ground plinth
    bm_add_box(bm, (0.0, 0.0, 0.08), (15.4, 26.4, 0.16), mat_idx=1, bevel=0.04)

    # --- Tier 1: Ground floor arched colonnade (Z in [0.16, 4.6]) ---
    bm_add_box(bm, (1.6, 0.0, 2.38), (10.6, 25.0, 4.44), mat_idx=0, bevel=0.08, uv_scale=0.18)
    # Recessed lobby warm glazing behind colonnade
    for wy in (-9.6, -4.8, 0.0, 4.8, 9.6):
        bm_add_box(bm, (-3.72, wy, 2.1), (0.14, 3.2, 3.3), mat_idx=4 if wy != 4.8 else 3)
    # 6 colonnade piers + arched spandrel lintels along X = -6.2
    pier_ys = (-12.0, -7.2, -2.4, 2.4, 7.2, 12.0)
    for py in pier_ys:
        bm_add_box(bm, (-5.9, py, 2.25), (1.35, 1.15, 4.25), mat_idx=1, bevel=0.07)
        bm_add_box(bm, (-5.9, py, 3.35), (1.55, 1.38, 0.28), mat_idx=1, bevel=0.04)
    # Arched spandrel fascia across each bay
    for i in range(len(pier_ys) - 1):
        y0, y1 = pier_ys[i], pier_ys[i + 1]
        ym = 0.5 * (y0 + y1)
        bm_add_box(bm, (-5.9, ym, 4.28), (1.28, 3.85, 0.65), mat_idx=0, bevel=0.05)
        for s in range(6):
            a0 = math.pi * (s / 6.0)
            a1 = math.pi * ((s + 1) / 6.0)
            am = 0.5 * (a0 + a1)
            ay = ym + math.cos(am) * 1.85
            az = 2.65 + math.sin(am) * 1.25
            bm_add_box(bm, (-5.9, ay, az), (1.22, 1.12, 0.42), mat_idx=0, rot=(am - math.pi * 0.5, 0, 0), bevel=0.03)

    # --- Tier 2: Stepped Suites with Recessed Terraces & Glass Railings (Z in [4.6, 9.2]) ---
    bm_add_box(bm, (-0.1, 0.0, 4.78), (13.4, 25.8, 0.42), mat_idx=1, bevel=0.06)
    bm_add_box(bm, (2.2, 0.0, 6.95), (9.0, 24.4, 4.25), mat_idx=0, bevel=0.08, uv_scale=0.18)
    for wy in (-9.2, -3.1, 3.1, 9.2):
        bm_add_box(bm, (-2.34, wy, 6.65), (0.14, 4.4, 3.1), mat_idx=3 if wy == 3.1 else 4)
        bm_add_box(bm, (-2.42, wy, 6.65), (0.12, 0.12, 3.15), mat_idx=2)
    # Continuous glass balcony railing along X = -6.4
    bm_add_box(bm, (-6.35, 0.0, 5.62), (0.08, 25.2, 1.12), mat_idx=3)
    bm_add_box(bm, (-6.35, 0.0, 6.20), (0.16, 25.4, 0.09), mat_idx=2)
    for py in (-12.4, -6.2, 0.0, 6.2, 12.4):
        bm_add_box(bm, (-6.35, py, 5.62), (0.16, 0.16, 1.22), mat_idx=2)
    # Divider privacy fins
    for py in (-6.2, 0.0, 6.2):
        bm_add_box(bm, (-4.35, py, 6.95), (3.8, 0.28, 3.9), mat_idx=0, bevel=0.04)

    # --- Tier 3: Penthouse Loft Tier with Cedar Louver Pergola (Z in [9.2, 14.2]) ---
    bm_add_box(bm, (1.4, 0.0, 9.25), (10.4, 24.8, 0.44), mat_idx=1, bevel=0.06)
    bm_add_box(bm, (3.4, 0.0, 11.45), (6.4, 18.6, 4.10), mat_idx=0, bevel=0.08, uv_scale=0.18)
    for wy in (-6.0, 0.0, 6.0):
        bm_add_box(bm, (0.18, wy, 11.25), (0.14, 4.8, 3.05), mat_idx=4 if wy == 0 else 3)
    # Rooftop glass guardrail on tier 3 terrace
    bm_add_box(bm, (-3.45, 0.0, 10.05), (0.08, 24.2, 1.05), mat_idx=3)
    bm_add_box(bm, (-3.45, 0.0, 10.60), (0.16, 24.4, 0.09), mat_idx=2)
    # Cantilevered cedar sunshade pergola over penthouse deck
    bm_add_box(bm, (3.4, 0.0, 13.72), (7.2, 19.4, 0.44), mat_idx=1, bevel=0.06)
    for ry in range(-8, 9, 2):
        bm_add_box(bm, (-1.4, float(ry), 13.68), (3.4, 0.14, 0.26), mat_idx=5)
    # Illuminated hotel crest sign facing -X
    bm_add_box(bm, (0.25, 0.0, 14.25), (0.45, 6.8, 1.25), mat_idx=2, bevel=0.05)
    bm_add_sign_quad(bm, (0.0, 0.0, 14.25), 6.4, 1.1, facing="-X", mat_idx=6)

    finalize_obj("BuildingBeachHotel", bm, mats)
    return export_and_optimize("building_beach_hotel", "building", "Coast Suites Beach Hotel")


def build_parking_canopy_lamp() -> Dict:
    """Oceanfront timber pergola parking shade bay + coastal architectural streetlamp."""
    clear_scene()
    m_cedar = make_mat("mat_perg_cedar", roughness=0.74, tex="wood_cedar.png")
    m_conc = make_mat("mat_perg_conc", roughness=0.84, tex="concrete_diff.png")
    m_iron = make_mat("mat_perg_iron", color=(0.13, 0.15, 0.17), roughness=0.42, metallic=0.76)
    m_glow = make_mat("mat_perg_glow", color=(1.0, 0.94, 0.78), emission=(1.0, 0.86, 0.56), emission_strength=3.4, roughness=0.18)
    mats = [m_cedar, m_conc, m_iron, m_glow]
    bm = bmesh.new()

    # 4 chamfered timber posts on concrete piers
    for px in (-1.8, 1.8):
        for py in (-4.2, 4.2):
            bm_add_box(bm, (px, py, 0.42), (0.58, 0.58, 0.84), mat_idx=1, bevel=0.05)
            bm_add_box(bm, (px, py, 2.02), (0.26, 0.26, 2.52), mat_idx=0, bevel=0.03)
    # Notched double carry beams
    for px in (-1.8, 1.8):
        bm_add_box(bm, (px, 0.0, 3.22), (0.42, 9.6, 0.34), mat_idx=0, bevel=0.03)
    # 11 transverse sloped rafters + shade slats
    for i in range(11):
        ry = -4.5 + i * 0.9
        bm_add_box(bm, (0.0, ry, 3.50), (5.2, 0.12, 0.24), mat_idx=0, bevel=0.02)
    for sx in (-2.1, -1.4, -0.7, 0.0, 0.7, 1.4, 2.1):
        bm_add_box(bm, (sx, 0.0, 3.68), (0.14, 9.8, 0.08), mat_idx=0)

    # Adjacent coastal architectural streetlamp (Y = -5.1, X = -2.2)
    lx, ly = -2.2, -5.05
    bm_add_cyl(bm, (lx, ly, 0.0), (lx, ly, 0.48), 0.24, 0.16, 8, mat_idx=2)
    bm_add_cyl(bm, (lx, ly, 0.48), (lx, ly, 4.45), 0.11, 0.075, 10, mat_idx=2)
    # Gooseneck arch arm reaching West (-X)
    pts = [Vector((lx, ly, 4.35)), Vector((lx - 0.35, ly, 4.82)), Vector((lx - 0.95, ly, 4.92)), Vector((lx - 1.38, ly, 4.65))]
    bm_add_tube_path(bm, pts, [0.065, 0.055, 0.05, 0.045], 8, mat_idx=2)
    # Hooded luminaire & glowing warm lens
    bm_add_cyl(bm, (lx - 1.38, ly, 4.50), (lx - 1.38, ly, 4.68), 0.36, 0.14, 12, mat_idx=2)
    bm_add_displaced_blob(bm, (lx - 1.38, ly, 4.46), (0.20, 0.20, 0.12), 2, 7, mat_idx=3, amp=0.0)

    finalize_obj("ParkingCanopyLamp", bm, mats)
    return export_and_optimize("parking_canopy_lamp", "building", "Parking Timber Pergola & Coastal Lamp")


def build_palm_california_fan() -> Dict:
    """
    Authentic Washingtonia robusta: gently curving segmented ringed trunk (~11m),
    layered drooping dry frond skirt, and 28 sculpted arched tapered drooping palm fronds.
    ZERO flat Lego planks!
    """
    clear_scene()
    m_trunk = make_mat("mat_palm_trunk", roughness=0.92, tex="palm_bark.png")
    m_skirt = make_mat("mat_palm_skirt", color=(0.48, 0.36, 0.22), roughness=0.94)
    m_frond_a = make_mat("mat_palm_frond_a", color=(0.24, 0.42, 0.17), roughness=0.68)
    m_frond_b = make_mat("mat_palm_frond_b", color=(0.30, 0.48, 0.20), roughness=0.66)
    mats = [m_trunk, m_skirt, m_frond_a, m_frond_b]
    bm = bmesh.new()

    rng = random.Random(77)
    H = 10.6
    N_RINGS = 26
    trunk_pts: List[Vector] = []
    trunk_rad: List[float] = []
    for i in range(N_RINGS + 1):
        t = i / N_RINGS
        z = t * H
        lean_x = 0.72 * math.sin(t * math.pi * 0.68) + 0.18 * (t ** 2)
        lean_y = -0.34 * math.sin(t * math.pi * 0.85)
        flare = 0.18 * math.exp(-t * 11.0)
        ring_bump = 0.025 if i % 2 == 0 else -0.012
        r = max(0.18, 0.32 * (1.0 - 0.38 * t) + flare + ring_bump)
        trunk_pts.append(Vector((lean_x, lean_y, z)))
        trunk_rad.append(r)
    bm_add_tube_path(bm, trunk_pts, trunk_rad, segs=10, mat_idx=0, cap_end=True, smooth=True, uv_v_scale=0.65)
    crown = trunk_pts[-1]

    def add_curved_frond(origin: Vector, yaw: float, elev_start: float, droop: float, length: float, width: float, mat_idx: int, is_skirt: bool = False):
        dir_xy = Vector((math.cos(yaw), math.sin(yaw), 0.0))
        side = Vector((-math.sin(yaw), math.cos(yaw), 0.0))
        segs = 6 if is_skirt else 9
        # Stem + arched serrated leaflet fan ribbon with central V-fold & thin underside
        prev_tl = prev_tc = prev_tr = None
        prev_bl = prev_bc = prev_br = None
        thick = 0.022 if is_skirt else 0.032
        for i in range(segs + 1):
            t = i / segs
            r_dist = length * t
            z_off = r_dist * math.tan(elev_start) - droop * (t ** 2.0) * length
            if is_skirt:
                r_dist = 0.28 + 0.55 * math.sin(t * math.pi * 0.6)
                z_off = -length * t
            c = origin + dir_xy * r_dist + Vector((0, 0, z_off))
            if is_skirt:
                w = max(0.03, width * math.sin(t * math.pi * 0.85 + 0.2) * (1.0 - 0.35 * t))
            else:
                # Tapered spear-fan profile (slender petiole then lush fan tapering to arched tip)
                w = 0.06 if t < 0.2 else width * (max(0.0, math.sin((t - 0.14) / 0.86 * math.pi)) ** 0.72)
                w = max(0.03, w)
            v_drop = -0.16 * w if not is_skirt else -0.05 * w
            p_l = c - side * w + Vector((0, 0, v_drop))
            p_c = c + Vector((0, 0, 0.04 if not is_skirt else 0.0))
            p_r = c + side * w + Vector((0, 0, v_drop))
            th_vec = Vector((0, 0, -thick)) if not is_skirt else -dir_xy * thick
            tl = bm.verts.new(p_l)
            tc = bm.verts.new(p_c)
            tr = bm.verts.new(p_r)
            bl = bm.verts.new(p_l + th_vec)
            bc = bm.verts.new(p_c + th_vec)
            br = bm.verts.new(p_r + th_vec)
            if prev_tc is not None:
                faces = [
                    bm.faces.new([prev_tl, prev_tc, tc, tl]),
                    bm.faces.new([prev_tc, prev_tr, tr, tc]),
                    bm.faces.new([prev_bc, prev_bl, bl, bc]),
                    bm.faces.new([prev_br, prev_bc, bc, br]),
                ]
                for f in faces:
                    f.material_index = mat_idx
                    f.smooth = True
                    box_uv_faces(bm, [f], 0.5)
            prev_tl, prev_tc, prev_tr = tl, tc, tr
            prev_bl, prev_bc, prev_br = bl, bc, br

    # Dry golden-brown frond beard skirt right below crown
    skirt_origin = trunk_pts[-3]
    for i in range(16):
        yaw = (2.0 * math.pi * i / 16) + rng.uniform(-0.08, 0.08)
        add_curved_frond(skirt_origin + Vector((0, 0, rng.uniform(-0.3, 0.2))), yaw, -0.5, 0.6, rng.uniform(1.6, 2.3), 0.34, mat_idx=1, is_skirt=True)

    # 28 live sculpted arching fan fronds in 3 phyllotaxis tiers
    tiers = [
        (8, 0.72, 0.52, 2.9, 0.68, 3),    # Upper rising sunlit crown
        (10, 0.36, 0.64, 3.6, 0.82, 2),   # Mid flaring sweeping fronds
        (10, 0.08, 0.72, 3.3, 0.78, 2),   # Lower gracefully drooping fronds
    ]
    for idx_t, (cnt, el, dr, ln, wd, mi) in enumerate(tiers):
        for i in range(cnt):
            yaw = (2.0 * math.pi * i / cnt) + idx_t * 0.42 + rng.uniform(-0.14, 0.14)
            add_curved_frond(
                crown + Vector((0, 0, 0.15 - idx_t * 0.18)),
                yaw,
                el + rng.uniform(-0.08, 0.08),
                dr + rng.uniform(-0.06, 0.08),
                ln + rng.uniform(-0.25, 0.35),
                wd + rng.uniform(-0.08, 0.08),
                mat_idx=mi,
                is_skirt=False,
            )

    finalize_obj("PalmCaliforniaFan", bm, mats)
    return export_and_optimize("palm_california_fan", "vegetation", "California Fan Palm")


def build_cypress_monterey() -> Dict:
    """
    Gnarled branching wind-swept Monterey Cypress with multi-layered sculpted
    irregular organic foliage clusters (ZERO mushroom pancake discs!).
    """
    clear_scene()
    m_bark = make_mat("mat_cypress_bark", roughness=0.92, tex="cypress_bark.png")
    m_fol_dk = make_mat("mat_cypress_dark", color=(0.12, 0.22, 0.13), roughness=0.88)
    m_fol_lt = make_mat("mat_cypress_olive", color=(0.19, 0.31, 0.17), roughness=0.84)
    mats = [m_bark, m_fol_dk, m_fol_lt]
    bm = bmesh.new()

    rng = random.Random(88)
    # Flared buttressed root spurs grounded solidly at Z = 0
    for i in range(5):
        a = 2.0 * math.pi * i / 5 + 0.3
        bm_add_tube_path(
            bm,
            [Vector((math.cos(a) * 1.1, math.sin(a) * 1.1, 0.0)), Vector((math.cos(a) * 0.55, math.sin(a) * 0.55, 0.65)), Vector((0.0, 0.0, 1.45))],
            [0.14, 0.24, 0.32],
            7, mat_idx=0,
        )
    # Twisted wind-swept main trunk leaning slightly East (+X away from Pacific wind)
    trunk = [
        Vector((0.0, 0.0, 0.0)),
        Vector((0.18, -0.08, 1.4)),
        Vector((0.65, 0.22, 2.9)),
        Vector((0.92, 0.05, 4.3)),
        Vector((1.35, -0.18, 5.7)),
    ]
    bm_add_tube_path(bm, trunk, [0.52, 0.42, 0.34, 0.26, 0.17], segs=9, mat_idx=0, uv_v_scale=0.5)

    # 5 primary gnarled limbs reaching asymmetrically (+X biased by coastal wind)
    branches = [
        (trunk[2], Vector((2.3, 1.3, 4.4)), Vector((3.8, 1.9, 5.2)), 0.22),
        (trunk[2], Vector((-1.1, -1.2, 4.6)), Vector((-2.2, -1.7, 5.4)), 0.20),
        (trunk[3], Vector((2.5, -1.1, 5.8)), Vector((4.2, -1.5, 6.4)), 0.18),
        (trunk[3], Vector((-0.5, 1.5, 6.1)), Vector((-1.3, 2.2, 6.9)), 0.16),
        (trunk[4], Vector((2.0, 0.2, 7.1)), Vector((2.8, 0.4, 7.7)), 0.15),
    ]
    tips: List[Tuple[Vector, float]] = []
    for p0, p1, p2, r0 in branches:
        bm_add_tube_path(bm, [p0, p1, p2], [r0, r0 * 0.68, r0 * 0.36], 7, mat_idx=0)
        tips.append((p2, 1.0))
        # Forked secondary twigs
        for sgn in (-1, 1):
            sub_end = p1.lerp(p2, 0.72) + Vector((rng.uniform(0.3, 1.1), sgn * rng.uniform(0.7, 1.3), rng.uniform(0.4, 1.0)))
            bm_add_tube_path(bm, [p1, sub_end], [r0 * 0.46, r0 * 0.22], 6, mat_idx=0)
            tips.append((sub_end, 0.78))

    # Multi-layered sculpted irregular organic cypress foliage tufts
    seed_i = 1
    for tip, sc in tips:
        # Cluster 2-3 overlapping irregular tufts per branch tip (NOT flat discs!)
        n_cl = 3 if sc > 0.9 else 2
        for k in range(n_cl):
            off = Vector((rng.uniform(-0.8, 1.0), rng.uniform(-0.9, 0.9), rng.uniform(-0.25, 0.55)))
            rx = rng.uniform(1.05, 1.65) * sc
            ry = rng.uniform(0.95, 1.55) * sc
            rz = rng.uniform(0.62, 1.02) * sc
            mi = 2 if (k == 0 or off.z > 0.15) else 1
            bm_add_displaced_blob(
                bm,
                tip + off,
                (rx, ry, rz),
                subdivisions=2,
                seed=seed_i * 17,
                mat_idx=mi,
                amp=0.34,
                strata=0.06,
                rot=(rng.uniform(-0.2, 0.2), rng.uniform(-0.25, 0.25), rng.uniform(0, 3.14)),
            )
            seed_i += 1
    # Crown crest tuft
    bm_add_displaced_blob(bm, (1.6, 0.1, 8.2), (1.8, 1.5, 1.05), 2, 991, mat_idx=2, amp=0.32)

    finalize_obj("CypressMonterey", bm, mats)
    return export_and_optimize("cypress_monterey", "vegetation", "Monterey Cypress Tree")


def build_coastal_rock_cluster() -> Dict:
    """Stratified displaced granite coastal boulder cluster grounded at Y=0."""
    clear_scene()
    m_rock = make_mat("mat_granite_rock", roughness=0.90, tex="granite_rock.png")
    m_rock_dk = make_mat("mat_granite_dark", roughness=0.94, tex="granite_rock.png", tex_tint=(0.76, 0.74, 0.70))
    bm = bmesh.new()

    specs = [
        ((0.0, 0.0, 0.72), (1.95, 1.55, 1.25), 3, 101, 0, (0.08, -0.14, 0.4)),
        ((1.85, 0.55, 0.42), (1.35, 1.15, 0.85), 2, 202, 1, (-0.1, 0.18, 1.2)),
        ((-1.65, -0.62, 0.48), (1.42, 1.18, 0.92), 2, 303, 0, (0.12, 0.10, -0.7)),
        ((0.65, -1.45, 0.28), (1.05, 0.88, 0.62), 2, 404, 1, (0.0, 0.0, 2.0)),
        ((-0.75, 1.38, 0.30), (0.98, 0.82, 0.58), 2, 505, 0, (0.05, -0.08, 0.9)),
    ]
    for pos, rad, subdiv, sd, mi, rot in specs:
        bm_add_displaced_blob(bm, pos, rad, subdiv, sd, mi, amp=0.28, strata=0.14, rot=rot, uv_scale=0.35)

    # Shift strictly so lowest vertex sits at Blender Z = 0.0
    min_z = min(v.co.z for v in bm.verts)
    for v in bm.verts:
        v.co.z -= min_z
    finalize_obj("CoastalRockCluster", bm, [m_rock, m_rock_dk])
    return export_and_optimize("coastal_rock_cluster", "prop", "Coastal Granite Boulder Cluster")


def build_coastal_shrub() -> Dict:
    """Multi-clump California coastal sage scrub bush grounded at Y=0."""
    clear_scene()
    m_wood = make_mat("mat_shrub_wood", color=(0.28, 0.22, 0.17), roughness=0.92)
    m_sage = make_mat("mat_shrub_sage", color=(0.30, 0.40, 0.28), roughness=0.88)
    m_olive = make_mat("mat_shrub_olive", color=(0.20, 0.31, 0.19), roughness=0.86)
    m_dry = make_mat("mat_shrub_dry", color=(0.42, 0.41, 0.26), roughness=0.90)
    bm = bmesh.new()
    rng = random.Random(55)

    for i in range(11):
        a = 2.0 * math.pi * i / 11 + rng.uniform(-0.2, 0.2)
        dist = rng.uniform(0.12, 0.68)
        px, py = math.cos(a) * dist, math.sin(a) * dist
        pz = rng.uniform(0.26, 0.56)
        bm_add_cyl(bm, (0.0, 0.0, 0.0), (px * 0.85, py * 0.85, pz * 0.72), 0.055, 0.028, 5, mat_idx=0)
        mi = 1 if i % 3 == 0 else (2 if i % 3 == 1 else 3)
        bm_add_displaced_blob(
            bm, (px, py, pz),
            (rng.uniform(0.32, 0.52), rng.uniform(0.28, 0.48), rng.uniform(0.22, 0.38)),
            subdivisions=2, seed=i * 23 + 7, mat_idx=mi, amp=0.34,
        )
    min_z = min(v.co.z for v in bm.verts)
    for v in bm.verts:
        v.co.z -= min_z
    finalize_obj("CoastalShrub", bm, [m_wood, m_sage, m_olive, m_dry])
    return export_and_optimize("coastal_shrub", "vegetation", "California Coastal Sage Scrub")


def build_traffic_signal() -> Dict:
    """Cantilevered mast-arm intersection signal pole with 3-lens signal heads & streetlamp."""
    clear_scene()
    m_steel = make_mat("mat_sig_steel", color=(0.48, 0.51, 0.54), roughness=0.40, metallic=0.78)
    m_housing = make_mat("mat_sig_yellow", color=(0.86, 0.64, 0.12), roughness=0.45)
    m_visor = make_mat("mat_sig_visor", color=(0.08, 0.09, 0.10), roughness=0.55)
    m_red = make_mat("mat_sig_red", color=(1.0, 0.16, 0.12), emission=(1.0, 0.12, 0.08), emission_strength=4.2, roughness=0.15)
    m_amber = make_mat("mat_sig_amber", color=(1.0, 0.68, 0.10), emission=(1.0, 0.60, 0.08), emission_strength=3.2, roughness=0.15)
    m_green = make_mat("mat_sig_green", color=(0.14, 0.96, 0.44), emission=(0.10, 0.92, 0.38), emission_strength=4.2, roughness=0.15)
    m_lamp = make_mat("mat_sig_lamp", color=(1.0, 0.96, 0.86), emission=(1.0, 0.92, 0.74), emission_strength=3.6, roughness=0.15)
    m_sign = make_mat("mat_sig_street", roughness=0.28, tex="signal_street_sign.png")
    mats = [m_steel, m_housing, m_visor, m_red, m_amber, m_green, m_lamp, m_sign]
    bm = bmesh.new()

    # Bolted octagonal base plate + tapered main pole
    bm_add_cyl(bm, (0, 0, 0.0), (0, 0, 0.08), 0.38, 0.38, 8, mat_idx=0)
    for k in range(4):
        a = k * math.pi * 0.5 + math.pi * 0.25
        bm_add_cyl(bm, (math.cos(a) * 0.28, math.sin(a) * 0.28, 0.08), (math.cos(a) * 0.28, math.sin(a) * 0.28, 0.15), 0.035, 0.035, 6, mat_idx=2)
    bm_add_cyl(bm, (0, 0, 0.08), (0, 0, 6.75), 0.19, 0.13, 10, mat_idx=0)
    # Gusset collar + cantilevered mast arm reaching West (-X)
    bm_add_box(bm, (-0.18, 0.0, 5.75), (0.52, 0.34, 0.72), mat_idx=0, bevel=0.03)
    arm_pts = [Vector((0.0, 0.0, 5.82)), Vector((-2.6, 0.0, 6.08)), Vector((-5.4, 0.0, 6.18)), Vector((-7.8, 0.0, 6.12))]
    bm_add_tube_path(bm, arm_pts, [0.13, 0.105, 0.085, 0.068], 8, mat_idx=0)

    # Upper luminaire arm + hooded LED cobrahead
    lum_pts = [Vector((0.0, 0.0, 6.65)), Vector((-0.6, 0.0, 7.65)), Vector((-1.9, 0.0, 8.28)), Vector((-2.6, 0.0, 8.32))]
    bm_add_tube_path(bm, lum_pts, [0.065, 0.055, 0.048, 0.044], 8, mat_idx=0)
    bm_add_box(bm, (-2.75, 0.0, 8.32), (0.68, 0.34, 0.16), mat_idx=0, bevel=0.03)
    bm_add_box(bm, (-2.75, 0.0, 8.22), (0.52, 0.24, 0.06), mat_idx=6)

    # Helper to mount a 3-lens signal head with curved sun visors
    def add_signal_head(cx: float, cy: float, cz: float, green_lit: bool = True):
        bm_add_box(bm, (cx, cy, cz), (0.42, 0.34, 1.12), mat_idx=1, bevel=0.03)
        bm_add_box(bm, (cx, cy, cz), (0.58, 0.28, 1.24), mat_idx=2, bevel=0.02)  # Backplate border
        lens_specs = ((0.33, 3), (0.0, 4), (-0.33, 5))
        for dz, mi in lens_specs:
            # Dual front (-Y -> +Z) & back (+Y -> -Z) lenses so clear from both highway directions
            for sy in (-1.0, 1.0):
                bm_add_cyl(bm, (cx, cy + sy * 0.16, cz + dz), (cx, cy + sy * 0.20, cz + dz), 0.125, 0.125, 10, mat_idx=mi if (mi != 4 or not green_lit) else 2)
                # Hood visor ring around lens
                bm_add_cyl(bm, (cx, cy + sy * 0.16, cz + dz + 0.05), (cx, cy + sy * 0.34, cz + dz + 0.05), 0.135, 0.135, 8, mat_idx=2, cap=False)

    add_signal_head(-4.1, 0.0, 5.45, green_lit=True)
    bm_add_cyl(bm, (-4.1, 0.0, 6.02), (-4.1, 0.0, 6.16), 0.04, 0.04, 6, mat_idx=0)
    add_signal_head(-7.1, 0.0, 5.38, green_lit=True)
    bm_add_cyl(bm, (-7.1, 0.0, 5.95), (-7.1, 0.0, 6.12), 0.04, 0.04, 6, mat_idx=0)
    add_signal_head(-0.34, 0.0, 3.25, green_lit=True)

    # Caltrans green street blade sign on mast arm
    bm_add_box(bm, (-2.05, 0.0, 6.06), (1.72, 0.08, 0.44), mat_idx=0, bevel=0.01)
    bm_add_sign_quad(bm, (-2.05, -0.05, 6.06), 1.66, 0.40, facing="-Y", mat_idx=7)
    bm_add_sign_quad(bm, (-2.05, 0.05, 6.06), 1.66, 0.40, facing="+Y", mat_idx=7)

    finalize_obj("TrafficSignal", bm, mats)
    return export_and_optimize("traffic_signal", "prop", "Caltrans Mast-Arm Traffic Signal")


def build_road_cone() -> Dict:
    """Reflective orange Caltrans traffic cone with weighted square rubber base and dual white collars."""
    clear_scene()
    m_base = make_mat("mat_cone_rubber", color=(0.04, 0.045, 0.05), roughness=0.92)
    m_orange = make_mat("mat_cone_orange", color=(0.98, 0.28, 0.03), roughness=0.38, coat=0.35)
    m_white = make_mat("mat_cone_reflect", color=(0.94, 0.95, 0.96), roughness=0.18, emission=(0.95, 0.96, 1.0), emission_strength=0.35)
    bm = bmesh.new()

    bm_add_box(bm, (0.0, 0.0, 0.022), (0.38, 0.38, 0.044), mat_idx=0, bevel=0.012)
    # Tapered cone frustum segmented cleanly for sharp white collar bands
    bm_add_cyl(bm, (0, 0, 0.044), (0, 0, 0.34), 0.145, 0.098, 18, mat_idx=1)
    bm_add_cyl(bm, (0, 0, 0.34), (0, 0, 0.415), 0.099, 0.087, 18, mat_idx=2)   # Lower collar
    bm_add_cyl(bm, (0, 0, 0.415), (0, 0, 0.49), 0.086, 0.074, 18, mat_idx=1)
    bm_add_cyl(bm, (0, 0, 0.49), (0, 0, 0.62), 0.075, 0.054, 18, mat_idx=2)    # Upper wide collar
    bm_add_cyl(bm, (0, 0, 0.62), (0, 0, 0.74), 0.053, 0.036, 18, mat_idx=1)

    finalize_obj("RoadCone", bm, [m_base, m_orange, m_white])
    return export_and_optimize("road_cone", "prop", "Caltrans Traffic Cone")


def build_delineator_post() -> Dict:
    """White roadside flexible delineator post with bolted base and dual amber/white reflector bands."""
    clear_scene()
    m_base = make_mat("mat_delin_base", color=(0.06, 0.065, 0.07), roughness=0.9)
    m_post = make_mat("mat_delin_white", color=(0.93, 0.94, 0.95), roughness=0.38)
    m_amber = make_mat("mat_delin_amber", color=(1.0, 0.62, 0.06), emission=(1.0, 0.56, 0.04), emission_strength=0.65, roughness=0.18)
    m_refl = make_mat("mat_delin_refl", color=(0.96, 0.98, 1.0), emission=(0.95, 0.97, 1.0), emission_strength=0.45, roughness=0.15)
    bm = bmesh.new()

    bm_add_cyl(bm, (0, 0, 0.0), (0, 0, 0.032), 0.095, 0.088, 10, mat_idx=0)
    bm_add_cyl(bm, (0, 0, 0.032), (0, 0, 0.76), 0.042, 0.040, 14, mat_idx=1)
    bm_add_cyl(bm, (0, 0, 0.76), (0, 0, 0.84), 0.041, 0.041, 14, mat_idx=3)    # White reflector
    bm_add_cyl(bm, (0, 0, 0.84), (0, 0, 0.90), 0.040, 0.040, 14, mat_idx=1)
    bm_add_cyl(bm, (0, 0, 0.90), (0, 0, 1.00), 0.041, 0.041, 14, mat_idx=2)    # Amber reflector
    bm_add_cyl(bm, (0, 0, 1.00), (0, 0, 1.08), 0.040, 0.036, 14, mat_idx=1)

    finalize_obj("DelineatorPost", bm, [m_base, m_post, m_amber, m_refl])
    return export_and_optimize("delineator_post", "prop", "Roadside Flexible Delineator Post")


# ---------------------------------------------------------------------------
# 4. Main Pipeline
# ---------------------------------------------------------------------------

def main() -> None:
    print("=== Highway 1 Breakout 2.0 — Blender 4.0 Env Asset Factory ===")
    print("Blender version:", bpy.app.version_string)
    generate_textures()

    builders = [
        build_santa_monica_pier,
        build_bixby_bridge,
        build_motel,
        build_cafe,
        build_gas_station,
        build_carmel_cottage,
        build_beach_hotel,
        build_parking_canopy_lamp,
        build_palm_california_fan,
        build_cypress_monterey,
        build_coastal_rock_cluster,
        build_coastal_shrub,
        build_traffic_signal,
        build_road_cone,
        build_delineator_post,
    ]

    manifest_assets: List[Dict] = []
    for fn in builders:
        manifest_assets.append(fn())

    manifest = {
        "version": "2.0.0",
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z"),
        "blenderVersion": bpy.app.version_string,
        "assets": manifest_assets,
    }
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"=== Wrote {MANIFEST_PATH} ({len(manifest_assets)} assets) ===")


if __name__ == "__main__":
    main()
