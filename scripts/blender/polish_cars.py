"""Headless Blender 4.0 car polish pipeline for Highway 1 Breakout 2.0.

Unifies all 7 real-world player cars so:
- Long axis is Blender Y, front nose points to Blender -Y (exports to glTF +Z).
- Real-world length matches TARGET_LENGTHS exactly.
- Centered at X=0, Y=0, with exact wheel bottom contact at Z=0.000 (glTF minY=0.000).
- Gentle DECIMATE on meshes > 160,000 tris targeting ~105K-125K tris.
- Smooth shading + Weighted Normal modifier (Blender 4.0 safe; no use_auto_smooth).
- Canonical PBR material slots (no transmission glitches, matte black rubber tires,
  satin alloy rims, distinct emissive headlights & taillights, preserved decals/badges).
- Clean separated wheel pivot empties (wheel_fl, wheel_fr, wheel_rl, wheel_rr) when available.
"""

import json
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
RAW_DIR = os.path.join(ROOT_DIR, "scripts", "raw-cars")
UNPACKED_DIR = os.path.join(RAW_DIR, "_unpacked")
OUT_DIR = os.path.join(ROOT_DIR, "public", "assets", "cars")
META_OUT = os.path.join(RAW_DIR, "_blender_meta.json")

DECIMATE_TRIGGER_TRIS = 160_000
DECIMATE_TARGET_TRIS = 115_000

# Verified via Blender headlight/taillight/grille/wheel geometry inspection:
# export_yup=True maps Blender (X, Y, Z) -> glTF (X, Z, -Y).
# Therefore Blender -Y nose exports to glTF +Z nose (CAR_GLTF_FORWARD = '+Z').
CAR_CONFIGS = {
    "ferrari_458": {
        "target_length": 4.53,
        "rot_z_deg": 180.0,  # raw Projector_Glass & wheel_fl/fr sit at Blender +Y
        "plate_front_y": 0.42,
        "plate_rear_y": 0.56,
        "exhaust_offsets": [
            [-0.14, 0.34, 2.22],
            [0.0, 0.34, 2.23],
            [0.14, 0.34, 2.22],
        ],
    },
    "porsche_911_4s": {
        "target_length": 4.52,
        "rot_z_deg": 0.0,  # raw lights/logo sit at Blender -Y
        "plate_front_y": 0.38,
        "plate_rear_y": 0.48,
        "exhaust_offsets": [
            [-0.58, 0.30, 2.18],
            [0.58, 0.30, 2.18],
        ],
    },
    "porsche_930_turbo": {
        "target_length": 4.29,
        "rot_z_deg": 0.0,  # raw 930_lights_refraction sits at Blender -Y
        "plate_front_y": 0.42,
        "plate_rear_y": 0.50,
        "exhaust_offsets": [[-0.48, 0.28, 2.08]],
    },
    "lamborghini_urus": {
        "target_length": 5.11,
        "rot_z_deg": 0.0,  # raw Logo/LightsFrontLed/FL_TiresGum sit at Blender -Y
        "plate_front_y": 0.58,
        "plate_rear_y": 0.90,
        "exhaust_offsets": [
            [-0.68, 0.36, 2.48],
            [-0.54, 0.36, 2.48],
            [0.54, 0.36, 2.48],
            [0.68, 0.36, 2.48],
        ],
    },
    "bmw_m5_f90": {
        "target_length": 4.96,
        "rot_z_deg": 0.0,  # raw GrilleA/Front amber sit at Blender -Y, OuterRed/exhaust at +Y
        "plate_front_y": 0.46,
        "plate_rear_y": 0.72,
        "exhaust_offsets": [
            [-0.66, 0.32, 2.40],
            [0.66, 0.32, 2.40],
        ],
    },
    "bmw_m3_gtr": {
        "target_length": 4.61,
        "rot_z_deg": 0.0,  # raw Grid_02 grille sits at Blender -Y, red_glass & GT wing at +Y
        "plate_front_y": 0.38,
        "plate_rear_y": 0.62,
        "exhaust_offsets": [
            [-0.52, 0.30, 2.24],
            [0.52, 0.30, 2.24],
        ],
    },
    "datsun_240z": {
        "target_length": 4.12,
        "rot_z_deg": 0.0,  # raw long hood at -Y, red_glass round taillights at +Y
        "plate_front_y": 0.36,
        "plate_rear_y": 0.46,
        "exhaust_offsets": [[0.42, 0.25, 2.02]],
    },
}


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_bsdf_input(bsdf, name, value):
    sock = bsdf.inputs.get(name)
    if sock is not None:
        sock.default_value = value


def unlink_bsdf_input(mat, bsdf, name):
    sock = bsdf.inputs.get(name)
    if sock is None or not mat.use_nodes:
        return
    for link in list(mat.node_tree.links):
        if link.to_socket == sock:
            mat.node_tree.links.remove(link)


def make_canonical_materials():
    """Creates canonical PBR materials tailored for Blender 4.0 Principled BSDF."""
    mats = {}

    def build_principled(
        name,
        base_color,
        metallic=0.0,
        roughness=0.5,
        coat_weight=0.0,
        coat_roughness=0.05,
        specular_ior=0.5,
        alpha=1.0,
        emission_color=None,
        emission_strength=0.0,
    ):
        existing = bpy.data.materials.get(name)
        if existing:
            bpy.data.materials.remove(existing, do_unlink=True)
        mat = bpy.data.materials.new(name=name)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        out.location = (400, 0)
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.location = (0, 0)
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

        set_bsdf_input(bsdf, "Base Color", base_color)
        set_bsdf_input(bsdf, "Metallic", metallic)
        set_bsdf_input(bsdf, "Roughness", roughness)
        set_bsdf_input(bsdf, "Coat Weight", coat_weight)
        set_bsdf_input(bsdf, "Coat Roughness", coat_roughness)
        set_bsdf_input(bsdf, "Specular IOR Level", specular_ior)
        set_bsdf_input(bsdf, "Transmission Weight", 0.0)
        set_bsdf_input(bsdf, "Alpha", alpha)
        if emission_color is not None and emission_strength > 0.0:
            set_bsdf_input(bsdf, "Emission Color", emission_color)
            set_bsdf_input(bsdf, "Emission Strength", emission_strength)

        if alpha < 0.999:
            mat.blend_method = "BLEND"
            if hasattr(mat, "shadow_method"):
                mat.shadow_method = "NONE"
            mat.use_backface_culling = False
        else:
            mat.blend_method = "OPAQUE"

        return mat

    mats["mat_body_paint"] = build_principled(
        "mat_body_paint",
        base_color=(0.62, 0.04, 0.05, 1.0),
        metallic=0.45,
        roughness=0.16,
        coat_weight=1.0,
        coat_roughness=0.045,
    )
    mats["mat_glass_dark"] = build_principled(
        "mat_glass_dark",
        base_color=(0.02, 0.03, 0.05, 1.0),
        metallic=0.14,
        roughness=0.05,
        coat_weight=1.0,
        coat_roughness=0.03,
        alpha=0.88,
    )
    mats["mat_tire_rubber"] = build_principled(
        "mat_tire_rubber",
        base_color=(0.02, 0.022, 0.025, 1.0),
        metallic=0.0,
        roughness=0.93,
        specular_ior=0.18,
    )
    mats["mat_rim_alloy"] = build_principled(
        "mat_rim_alloy",
        base_color=(0.66, 0.69, 0.73, 1.0),
        metallic=0.82,
        roughness=0.22,
    )
    mats["mat_caliper_red"] = build_principled(
        "mat_caliper_red",
        base_color=(0.72, 0.04, 0.05, 1.0),
        metallic=0.35,
        roughness=0.28,
        coat_weight=0.8,
        coat_roughness=0.08,
    )
    mats["mat_headlight_emissive"] = build_principled(
        "mat_headlight_emissive",
        base_color=(0.95, 0.97, 1.0, 1.0),
        metallic=0.1,
        roughness=0.10,
        coat_weight=1.0,
        coat_roughness=0.04,
        emission_color=(1.0, 0.95, 0.84, 1.0),
        emission_strength=1.2,
    )
    mats["mat_taillight_emissive"] = build_principled(
        "mat_taillight_emissive",
        base_color=(0.45, 0.02, 0.03, 1.0),
        metallic=0.1,
        roughness=0.16,
        coat_weight=1.0,
        coat_roughness=0.05,
        emission_color=(1.0, 0.07, 0.11, 1.0),
        emission_strength=1.4,
    )
    mats["mat_plate_backer"] = build_principled(
        "mat_plate_backer",
        base_color=(0.045, 0.05, 0.06, 1.0),
        metallic=0.22,
        roughness=0.72,
    )
    mats["mat_dark_metal"] = build_principled(
        "mat_dark_metal",
        base_color=(0.24, 0.26, 0.29, 1.0),
        metallic=0.75,
        roughness=0.34,
    )
    return mats


def mesh_world_bounds(objs):
    mins = [1e18, 1e18, 1e18]
    maxs = [-1e18, -1e18, -1e18]
    found = False
    for obj in objs:
        if obj.type != "MESH" or not obj.data or len(obj.data.vertices) == 0:
            continue
        mw = obj.matrix_world
        for v in obj.data.vertices:
            p = mw @ v.co
            if p.x < mins[0]:
                mins[0] = p.x
            if p.y < mins[1]:
                mins[1] = p.y
            if p.z < mins[2]:
                mins[2] = p.z
            if p.x > maxs[0]:
                maxs[0] = p.x
            if p.y > maxs[1]:
                maxs[1] = p.y
            if p.z > maxs[2]:
                maxs[2] = p.z
            found = True
    if not found:
        return None
    return Vector(mins), Vector(maxs)


def remove_non_car_objects():
    """Deletes embedded cameras, lights, and flat ground/shadow planes."""
    removed = []
    bpy.context.view_layer.update()

    # Pass 1: cameras & lights
    for obj in list(bpy.data.objects):
        if obj.type in ("CAMERA", "LIGHT", "LIGHT_PROBE", "SPEAKER"):
            removed.append(f"{obj.name} ({obj.type})")
            bpy.data.objects.remove(obj, do_unlink=True)

    # Pass 2: measure car length scale to detect oversized/flat ground shadow planes
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    all_b = mesh_world_bounds(meshes)
    if all_b:
        overall_span = max(all_b[1].x - all_b[0].x, all_b[1].y - all_b[0].y, 0.001)
    else:
        overall_span = 1.0

    for obj in list(meshes):
        mesh = obj.data
        if not mesh or len(mesh.vertices) == 0:
            removed.append(f"{obj.name} (empty)")
            bpy.data.objects.remove(obj, do_unlink=True)
            continue
        mesh.calc_loop_triangles()
        ntris = len(mesh.loop_triangles)
        b = mesh_world_bounds([obj])
        if not b:
            continue
        dx = b[1].x - b[0].x
        dy = b[1].y - b[0].y
        dz = b[1].z - b[0].z
        ln = obj.name.lower()
        flat_plane = dz < overall_span * 0.006 and max(dx, dy) > overall_span * 0.45 and ntris <= 16
        named_ground = (
            any(k in ln for k in ("shadow", "ground", "floor", "backdrop"))
            and dz < overall_span * 0.03
        )
        if flat_plane or named_ground or (ln == "plane_0" and ntris <= 8):
            removed.append(f"{obj.name} (plane tris={ntris} dz={dz:.4f})")
            bpy.data.objects.remove(obj, do_unlink=True)

    return removed


def bake_world_transforms_to_meshes(meshes):
    """Detaches meshes while preserving world matrices, applies rotation/scale, cleans empties."""
    # Record world matrices first
    world_mats = {obj: obj.matrix_world.copy() for obj in meshes}
    for obj in meshes:
        obj.parent = None
        obj.matrix_world = world_mats[obj]

    bpy.context.view_layer.update()

    # Make single-user mesh data so applying transforms on shared meshes never conflicts
    seen_data = set()
    for obj in meshes:
        if obj.data.name in seen_data:
            obj.data = obj.data.copy()
        seen_data.add(obj.data.name)

    # Bake full matrix directly into vertex positions (preserves exact world coords & normals cleanly)
    for obj in meshes:
        mw = obj.matrix_world.copy()
        obj.data.transform(mw)
        obj.matrix_world = Matrix.Identity(4)
        obj.data.update()

    # Remove old empties left unused (we'll recreate clean wheel_fl/fr/rl/rr empties later)
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)


def identify_wheel_groups(car_id, meshes_before_detach):
    """Returns dict mapping quadrant key -> set of mesh object names BEFORE baking empties."""
    groups = {"fl": set(), "fr": set(), "rl": set(), "rr": set()}

    if car_id == "ferrari_458":
        # Ferrari has exact wheel_fl/fr/rl/rr empties (we'll re-verify quadrant after rotation)
        for obj in meshes_before_detach:
            p = obj.parent
            while p:
                pl = p.name.lower()
                if pl in ("wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"):
                    groups[pl[-2:]].add(obj.name)
                    break
                p = p.parent
    elif car_id == "bmw_m5_f90":
        for obj in meshes_before_detach:
            p = obj.parent
            while p:
                pl = p.name.lower()
                if "3dwheel front l" in pl:
                    groups["fl"].add(obj.name)
                    break
                if "3dwheel front r" in pl:
                    groups["fr"].add(obj.name)
                    break
                if "3dwheel rear l" in pl:
                    groups["rl"].add(obj.name)
                    break
                if "3dwheel rear r" in pl:
                    groups["rr"].add(obj.name)
                    break
                p = p.parent
    elif car_id == "lamborghini_urus":
        # Group tire + wheel hub + outer rim (leave offset brake calipers stationary)
        mapping = {
            "FL_TiresGum_0": "fl",
            "Whl_HD_FL_004_Universal_Wheel_0": "fl",
            "wheel003_020_Chrome_0": "fl",
            "FR_TiresGum_0": "fr",
            "Whl_HD_FL_004_1_Universal_Wheel_0": "fr",
            "wheel003_020_1_Chrome_0": "fr",
            "RL_TiresGum_0": "rl",
            "Whl_HD_FL_004_2_Universal_Wheel_0": "rl",
            "wheel003_020_2_Chrome_0": "rl",
            "RR_TiresGum_0": "rr",
            "Whl_HD_FL_004_3_Universal_Wheel_0": "rr",
            "wheel003_020_3_Chrome_0": "rr",
        }
        for obj in meshes_before_detach:
            if obj.name in mapping:
                groups[mapping[obj.name]].add(obj.name)

    return groups


def normalize_transform(car_id, meshes, target_length, rot_z_deg):
    """Aligns nose -> Blender -Y (glTF +Z), scales to exact length, centers XY, grounds minZ=0."""
    bpy.context.view_layer.update()
    b0 = mesh_world_bounds(meshes)
    size0 = b0[1] - b0[0]

    # Ensure long axis is Blender Y
    auto_rot = 0.0
    if size0.x > size0.y:
        auto_rot = 90.0

    total_rot = math.radians(auto_rot + rot_z_deg)
    if abs(total_rot) > 1e-6:
        rot_m = Matrix.Rotation(total_rot, 4, "Z")
        for obj in meshes:
            obj.data.transform(rot_m)
            obj.data.update()

    b1 = mesh_world_bounds(meshes)
    size1 = b1[1] - b1[0]
    scale_factor = target_length / max(1e-6, size1.y)
    scale_m = Matrix.Scale(scale_factor, 4)
    for obj in meshes:
        obj.data.transform(scale_m)
        obj.data.update()

    b2 = mesh_world_bounds(meshes)
    cx = (b2[0].x + b2[1].x) * 0.5
    cy = (b2[0].y + b2[1].y) * 0.5
    min_z = b2[0].z
    shift_m = Matrix.Translation((-cx, -cy, -min_z))
    for obj in meshes:
        obj.data.transform(shift_m)
        obj.data.update()


def reground_exact_zero(meshes):
    b = mesh_world_bounds(meshes)
    cx = (b[0].x + b[1].x) * 0.5
    cy = (b[0].y + b[1].y) * 0.5
    min_z = b[0].z
    if abs(cx) > 1e-5 or abs(cy) > 1e-5 or abs(min_z) > 1e-5:
        shift_m = Matrix.Translation((-cx, -cy, -min_z))
        for obj in meshes:
            obj.data.transform(shift_m)
            obj.data.update()


def count_tris(meshes):
    total = 0
    for obj in meshes:
        if obj.type == "MESH" and obj.data:
            obj.data.calc_loop_triangles()
            total += len(obj.data.loop_triangles)
    return total


def decimate_if_needed(meshes):
    total = count_tris(meshes)
    if total <= DECIMATE_TRIGGER_TRIS:
        return total, False

    # Protect tiny meshes (< 200 tris: badges, logos, decals, plates, LEDs)
    protected = 0
    eligible = []
    for obj in meshes:
        obj.data.calc_loop_triangles()
        t = len(obj.data.loop_triangles)
        if t < 200:
            protected += t
        else:
            eligible.append((obj, t))

    eligible_total = sum(t for _, t in eligible)
    if eligible_total <= 0:
        return total, False

    desired_eligible = max(20_000, DECIMATE_TARGET_TRIS - protected)
    ratio = min(0.95, max(0.14, desired_eligible / eligible_total))
    print(f"    Decimating {total:,} tris -> target ~{DECIMATE_TARGET_TRIS:,} (ratio={ratio:.3f})")

    bpy.ops.object.select_all(action="DESELECT")
    for obj, t in eligible:
        # Preserve silhouette slightly better on medium-small parts
        part_ratio = ratio if t >= 2000 else min(0.85, max(ratio, 0.45))
        mod = obj.modifiers.new(name="PolishDecimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = part_ratio
        mod.use_collapse_triangulate = True
        if len(obj.data.materials) > 1:
            mod.delimit = {"MATERIAL", "UV"}
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        obj.select_set(False)

    new_total = count_tris(meshes)
    return new_total, True


def sanitize_preserved_material(mat):
    """Strips transmission glitches from any preserved decal/interior/trim material."""
    if not mat or not mat.use_nodes or not mat.node_tree:
        return
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            unlink_bsdf_input(mat, n, "Transmission Weight")
            set_bsdf_input(n, "Transmission Weight", 0.0)
            r_inp = n.inputs.get("Roughness")
            if r_inp and not r_inp.is_linked and r_inp.default_value < 0.05:
                r_inp.default_value = 0.08
    if mat.blend_method == "OPAQUE":
        return
    # Avoid weird transparent interior/trim unless alpha is actually used
    has_alpha_link = False
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            a = n.inputs.get("Alpha")
            if a and (a.is_linked or a.default_value < 0.99):
                has_alpha_link = True
    if not has_alpha_link:
        mat.blend_method = "OPAQUE"


def ensure_slot(mesh, mat):
    for i, m in enumerate(mesh.materials):
        if m == mat:
            return i
    mesh.materials.append(mat)
    return len(mesh.materials) - 1


def split_material_by_y(obj, target_mat_name, neg_y_mat, pos_y_mat):
    """Splits polygons sharing one material into front (-Y) vs rear (+Y) canonical materials."""
    mesh = obj.data
    src_idx = None
    for i, m in enumerate(mesh.materials):
        if m and m.name == target_mat_name:
            src_idx = i
            break
    if src_idx is None:
        return False

    neg_idx = ensure_slot(mesh, neg_y_mat)
    pos_idx = ensure_slot(mesh, pos_y_mat)
    neg_count = 0
    pos_count = 0
    for p in mesh.polygons:
        if p.material_index == src_idx:
            if p.center.y < 0.0:
                p.material_index = neg_idx
                neg_count += 1
            else:
                p.material_index = pos_idx
                pos_count += 1
    mesh.update()
    print(f"    Split {target_mat_name} on {obj.name}: front(-Y)={neg_count}, rear(+Y)={pos_count}")
    return (neg_count + pos_count) > 0


def map_material_for_car(car_id, obj_name, mat_name, mats):
    """Returns canonical material override for (car_id, obj_name, mat_name), or None to preserve."""
    on = obj_name.lower()
    mn = mat_name.lower()

    if car_id == "ferrari_458":
        if mn == "body_color":
            return mats["mat_body_paint"]
        if mn == "glass_gray":
            return mats["mat_glass_dark"]
        if mn == "tires":
            return mats["mat_tire_rubber"]
        if mn == "taillight_glass":
            return mats["mat_taillight_emissive"]
        if mn in ("projector_glass", "turn_signal_led"):
            return mats["mat_headlight_emissive"]
        if on.startswith("rim_") or on.startswith("wheel"):
            if mn in ("metal_chrome", "metal_gray"):
                return mats["mat_rim_alloy"]
        if mn == "metal_chrome":
            return mats["mat_rim_alloy"]
        return None

    if car_id == "porsche_911_4s":
        if mn in ("paint", "coat"):
            return mats["mat_body_paint"]
        if mn == "window":
            return mats["mat_glass_dark"]
        if mn == "rubber":
            return mats["mat_tire_rubber"]
        if mn == "silver":
            return mats["mat_rim_alloy"]
        if mn == "material.001":
            return mats["mat_caliper_red"]
        if mn == "license":
            return mats["mat_plate_backer"]
        if mn == "lights":
            return mats["mat_headlight_emissive"]
        if mn == "glass":
            return mats["mat_headlight_emissive"]
        if mn == "tex_shiny":
            if on in ("plane.001_0", "boot.003_0"):
                return mats["mat_taillight_emissive"]
            if "bumper_front" in on:
                return mats["mat_headlight_emissive"]
            return mats["mat_taillight_emissive"]
        return None

    if car_id == "porsche_930_turbo":
        if mn == "paint":
            return mats["mat_body_paint"]
        if mn == "glass":
            return mats["mat_glass_dark"]
        if mn == "930_tire":
            return mats["mat_tire_rubber"]
        if mn == "930_rim":
            return mats["mat_rim_alloy"]
        if mn == "930_lights_refraction":
            return mats["mat_headlight_emissive"]
        return None

    if car_id == "lamborghini_urus":
        if on == "glass_003_glass_0":
            return mats["mat_glass_dark"]
        if on in ("glass_001_lightsglassfront_0", "lights_009_lightsfrontled_0"):
            return mats["mat_headlight_emissive"]
        if on in (
            "glass_004_lightsglassfront_0",
            "glass_005_lightsglassback_0",
            "lights_021_emitbrake_0",
            "silver_003_breaksredpaint_0",
        ):
            return mats["mat_taillight_emissive"]
        if mn == "whitecar":
            return mats["mat_body_paint"]
        if mn == "tiresgum":
            return mats["mat_tire_rubber"]
        if mn in ("rimschrome", "chrome", "chromeblurred"):
            return mats["mat_rim_alloy"]
        if mn == "emitbrake":
            return mats["mat_taillight_emissive"]
        if mn == "lightsfrontled":
            return mats["mat_headlight_emissive"]
        if mn == "breaksredpaint":
            return mats["mat_taillight_emissive"]
        if mn == "breakdiscs":
            return mats["mat_dark_metal"]
        return None

    if car_id == "bmw_m5_f90":
        if mn == "bm_carpaint_max1":
            return mats["mat_body_paint"]
        if mn == "bm_glass_windowfront_low1":
            return mats["mat_glass_dark"]
        if "3dwheel1a_material" in mn or mn == "bm_opaque_rubberrough_max1":
            return mats["mat_tire_rubber"]
        if mn in ("bm_rim_main_max1", "bm_rim_secondary_max1", "bm_rim_notint_max1"):
            return mats["mat_rim_alloy"]
        if mn in ("bm_lightglassnormal_outerred_low1", "bm_lightglass_red_low1"):
            return mats["mat_taillight_emissive"]
        if on == "object_100":
            return mats["mat_taillight_emissive"]
        if on in ("object_277", "object_280", "object_292", "object_295"):
            return mats["mat_headlight_emissive"]
        if mn == "bm_lightglassnormal_clear_low1":
            return mats["mat_headlight_emissive"]
        return None

    if car_id == "bmw_m3_gtr":
        if mn == "mmat_carpaint_blue1":
            return mats["mat_body_paint"]
        if mn == "mmat_glass_013":
            return mats["mat_glass_dark"]
        if mn == "tire":
            return mats["mat_tire_rubber"]
        if mn == "red_glass":
            return mats["mat_taillight_emissive"]
        if on in ("object_20", "object_23", "object_26", "object_29"):
            return mats["mat_caliper_red"]
        if on in ("object_133", "object_136", "object_74", "object_77"):
            return mats["mat_rim_alloy"]
        if on == "object_53":
            return mats["mat_headlight_emissive"]
        if on == "object_115":
            return mats["mat_taillight_emissive"]
        if mn == "mmat_lights_014":
            return mats["mat_headlight_emissive"]
        return None

    if car_id == "datsun_240z":
        if mn == "paint":
            return mats["mat_body_paint"]
        if mn == "glass":
            return mats["mat_glass_dark"]
        if mn == "tire":
            return mats["mat_tire_rubber"]
        if mn == "alloy":
            return mats["mat_rim_alloy"]
        if mn == "red_glass":
            return mats["mat_taillight_emissive"]
        if mn == "license":
            return mats["mat_plate_backer"]
        return None

    return None


def apply_materials(car_id, meshes, mats):
    # First perform any front/rear polygon splits on merged single-mesh cars
    if car_id == "porsche_930_turbo":
        for obj in meshes:
            split_material_by_y(
                obj, "930_lights", mats["mat_headlight_emissive"], mats["mat_taillight_emissive"]
            )
    elif car_id == "datsun_240z":
        for obj in meshes:
            split_material_by_y(
                obj, "headlights", mats["mat_headlight_emissive"], mats["mat_rim_alloy"]
            )

    canonical_set = set(mats.values())

    for obj in meshes:
        mesh = obj.data
        for idx in range(len(mesh.materials)):
            orig = mesh.materials[idx]
            if orig is None or orig in canonical_set:
                continue
            replacement = map_material_for_car(car_id, obj.name, orig.name, mats)
            if replacement is not None:
                mesh.materials[idx] = replacement
            else:
                sanitize_preserved_material(orig)

        # Clean unused material slots on this mesh while preserving polygon material indices
        # (NOTE: mesh.materials.clear() resets all polygon material_index values to 0 in Blender!)
        used_indices = {p.material_index for p in mesh.polygons}
        if used_indices and len(used_indices) < len(mesh.materials):
            new_mats = []
            remap = {}
            for old_i, m in enumerate(mesh.materials):
                if old_i in used_indices and m is not None:
                    remap[old_i] = len(new_mats)
                    new_mats.append(m)
            remapped_indices = [remap.get(p.material_index, 0) for p in mesh.polygons]
            mesh.materials.clear()
            for m in new_mats:
                mesh.materials.append(m)
            mesh.polygons.foreach_set("material_index", remapped_indices)
        mesh.update()

    # Collect active material slots across all meshes
    used_mats = set()
    for obj in meshes:
        for p in obj.data.polygons:
            if p.material_index < len(obj.data.materials):
                m = obj.data.materials[p.material_index]
                if m:
                    used_mats.add(m.name)

    def pick(target):
        return sorted([m for m in used_mats if m == target])

    return {
        "paint": pick("mat_body_paint"),
        "glass": pick("mat_glass_dark"),
        "tire": pick("mat_tire_rubber"),
        "rim": pick("mat_rim_alloy"),
        "headlight": pick("mat_headlight_emissive"),
        "taillight": pick("mat_taillight_emissive"),
        "all": sorted(used_mats),
    }


def apply_smooth_and_weighted_normals(meshes):
    """Applies smooth shading + Weighted Normal modifier safely in Blender 4.0."""
    bpy.ops.object.select_all(action="DESELECT")
    for obj in meshes:
        mesh = obj.data
        if len(mesh.polygons) == 0:
            continue

        # Blender 4.0 safe: direct polygon smooth flag (no deprecated use_auto_smooth)
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        mesh.update()

        mat_names = {m.name for m in mesh.materials if m}
        is_body_or_rim = (
            "mat_body_paint" in mat_names
            or "mat_glass_dark" in mat_names
            or "mat_rim_alloy" in mat_names
        )
        if is_body_or_rim and len(mesh.polygons) >= 60:
            try:
                mod = obj.modifiers.new(name="WeightedNormal", type="WEIGHTED_NORMAL")
                mod.mode = "FACE_AREA"
                mod.weight = 50
                mod.keep_sharp = True
                bpy.context.view_layer.objects.active = obj
                obj.select_set(True)
                bpy.ops.object.modifier_apply(modifier=mod.name)
                obj.select_set(False)
            except Exception as exc:
                print(f"    [WARN] WeightedNormal skipped on {obj.name}: {exc}")
                obj.select_set(False)


def rebuild_wheel_pivots(car_id, meshes, raw_wheel_groups):
    """Creates clean identity-rotated empties wheel_fl/fr/rl/rr at exact post-scale hub centers."""
    mesh_by_name = {o.name: o for o in meshes}
    wheel_nodes = {"fl": [], "fr": [], "rl": [], "rr": []}

    # Re-verify quadrant from actual post-rotation Blender coordinates!
    # Blender nose is -Y -> glTF +Z; Blender +X is driver LEFT when facing -Y?
    # Wait: cross(forward=(0,-1,0), up=(0,0,1)) = (-1, 0, 0) -> RIGHT is -X, LEFT is +X!
    # In glTF (+Z forward, +Y up): cross(forward=(0,0,1), up=(0,1,0)) = (-1,0,0) -> RIGHT is -X, LEFT is +X!
    # Both agree: +X = Left, -X = Right, -Y (glTF +Z) = Front, +Y (glTF -Z) = Rear!
    assigned = {}
    for orig_key, name_set in raw_wheel_groups.items():
        objs = [mesh_by_name[n] for n in name_set if n in mesh_by_name]
        if not objs:
            continue
        b = mesh_world_bounds(objs)
        if not b:
            continue
        hub = (b[0] + b[1]) * 0.5
        is_front = hub.y < 0.0
        is_left = hub.x >= 0.0
        qkey = ("f" if is_front else "r") + ("l" if is_left else "r")
        assigned[qkey] = (hub, objs)

    for qkey in ("fl", "fr", "rl", "rr"):
        if qkey not in assigned:
            continue
        hub, objs = assigned[qkey]
        empty_name = f"wheel_{qkey}"
        empty = bpy.data.objects.new(empty_name, None)
        empty.empty_display_type = "PLAIN_AXES"
        empty.empty_display_size = 0.25
        empty.location = hub
        bpy.context.collection.objects.link(empty)
        bpy.context.view_layer.update()

        inv_parent = empty.matrix_world.inverted()
        for obj in objs:
            mw = obj.matrix_world.copy()
            obj.parent = empty
            obj.matrix_parent_inverse = inv_parent
            obj.matrix_world = mw

        wheel_nodes[qkey] = [empty_name]
        print(f"    Wheel {empty_name}: hub={[round(c,3) for c in hub]}, parts={len(objs)}")

    return wheel_nodes


def blender_to_gltf_vec(v):
    """Blender (X, Y, Z) -> glTF Y-up (X, Z, -Y)."""
    return [round(float(v.x), 4), round(float(v.z), 4), round(float(-v.y), 4)]


def compute_orientation_check(meshes):
    """Verifies front headlights sit at glTF +Z and rear taillights sit at glTF -Z."""
    hl_zs, tl_zs = [], []
    for obj in meshes:
        mesh = obj.data
        for p in mesh.polygons:
            if p.material_index >= len(mesh.materials):
                continue
            m = mesh.materials[p.material_index]
            if not m:
                continue
            gltf_z = -float(p.center.y)
            if m.name == "mat_headlight_emissive":
                hl_zs.append(gltf_z)
            elif m.name == "mat_taillight_emissive":
                tl_zs.append(gltf_z)

    hl_mean = round(sum(hl_zs) / len(hl_zs), 3) if hl_zs else None
    tl_mean = round(sum(tl_zs) / len(tl_zs), 3) if tl_zs else None
    ok = (hl_mean is not None and hl_mean > 0.5) and (tl_mean is not None and tl_mean < -0.5)
    return {
        "headlightMeanGltfZ": hl_mean,
        "taillightMeanGltfZ": tl_mean,
        "noseIsPlusZ": ok,
    }


def polish_car(car_id, cfg):
    unpacked_path = os.path.join(UNPACKED_DIR, f"{car_id}.glb")
    raw_path = unpacked_path if os.path.exists(unpacked_path) else os.path.join(RAW_DIR, f"{car_id}.glb")
    if not os.path.exists(raw_path):
        raise FileNotFoundError(f"Missing raw GLB for {car_id}: {raw_path}")

    print(f"\n=== Polishing {car_id} from {os.path.relpath(raw_path, ROOT_DIR)} ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=raw_path)
    bpy.context.view_layer.update()

    removed = remove_non_car_objects()
    if removed:
        print(f"    Removed non-car objects: {removed}")

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    raw_tris = count_tris(meshes)
    raw_wheel_groups = identify_wheel_groups(car_id, meshes)

    bake_world_transforms_to_meshes(meshes)
    normalize_transform(car_id, meshes, cfg["target_length"], cfg["rot_z_deg"])

    final_tris, was_decimated = decimate_if_needed(meshes)
    mats = make_canonical_materials()
    mat_slots = apply_materials(car_id, meshes, mats)
    apply_smooth_and_weighted_normals(meshes)
    reground_exact_zero(meshes)

    final_tris = count_tris(meshes)
    wheel_nodes = rebuild_wheel_pivots(car_id, meshes, raw_wheel_groups)

    orient = compute_orientation_check(meshes)
    print(f"    Orientation check: {orient}")
    if not orient["noseIsPlusZ"]:
        raise RuntimeError(f"[{car_id}] Orientation verification FAILED: {orient}")

    # Remove orphan data blocks before export
    bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)

    b_bl = mesh_world_bounds(meshes)
    # glTF Y-up conversion: minX=bl_minX, minY=bl_minZ, minZ=-bl_maxY, maxZ=-bl_minY
    gltf_min = [round(float(b_bl[0].x), 4), round(float(b_bl[0].z), 4), round(float(-b_bl[1].y), 4)]
    gltf_max = [round(float(b_bl[1].x), 4), round(float(b_bl[1].z), 4), round(float(-b_bl[0].y), 4)]
    gltf_size = [round(gltf_max[i] - gltf_min[i], 4) for i in range(3)]

    os.makedirs(OUT_DIR, exist_ok=True)
    out_glb = os.path.join(OUT_DIR, f"{car_id}.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_lights=False,
        export_cameras=False,
    )

    size_bytes = os.path.getsize(out_glb)
    print(
        f"    Exported {car_id}.glb: {raw_tris:,} -> {final_tris:,} tris (decimated={was_decimated}) | "
        f"{size_bytes / 1024:.1f} KB | size={gltf_size} | minY={gltf_min[1]:.4f}"
    )

    return {
        "id": car_id,
        "rawTriangles": raw_tris,
        "triangles": final_tris,
        "decimated": was_decimated,
        "exportedBytes": size_bytes,
        "bounds": {
            "min": gltf_min,
            "max": gltf_max,
            "size": gltf_size,
        },
        "wheelNodes": wheel_nodes,
        "materialSlots": {
            "paint": mat_slots["paint"],
            "glass": mat_slots["glass"],
            "tire": mat_slots["tire"],
            "rim": mat_slots["rim"],
            "headlight": mat_slots["headlight"],
            "taillight": mat_slots["taillight"],
        },
        "allMaterials": mat_slots["all"],
        "plateMount": {
            "front": [0.0, cfg["plate_front_y"], round(gltf_max[2] + 0.015, 4)],
            "rear": [0.0, cfg["plate_rear_y"], round(gltf_min[2] - 0.015, 4)],
        },
        "exhaustOffsets": cfg["exhaust_offsets"],
        "orientationCheck": orient,
    }


def main():
    meta = {
        "blenderVersion": bpy.app.version_string,
        "cars": {},
    }
    for car_id, cfg in CAR_CONFIGS.items():
        meta["cars"][car_id] = polish_car(car_id, cfg)

    os.makedirs(RAW_DIR, exist_ok=True)
    with open(META_OUT, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    print(f"\nWrote Blender metadata to {META_OUT}")


if __name__ == "__main__":
    main()
