/**
 * GTA 6 Vice Beach / Miami Ocean Drive — Curated High-Detail CC0 3D Environment Asset Manifest
 *
 * All 16 `.glb` files in `public/models/env/` are 100% self-contained binary glTF 2.0:
 * - External textures (`colormap.png`, `variation-a.png`, `citybits_texture.png`) are packed inline inside bufferViews.
 * - Zero `EXT_meshopt_compression` or `KHR_draco_mesh_compression` runtime decoder dependencies.
 * - Total bundle size across all 16 models: ~1.49 MB (< 4 MB budget).
 * - URLs are relative to `public/index.html` (`./models/env/xxx.glb`), matching `GLTFLoader` usage in `game.js`.
 */

export const ENV_MODELS = {
  // ==========================================================================
  // 1. Buildings — Beachfront Hotels, Art Deco Resorts & Coastal Villas (4)
  // ==========================================================================
  hotel_skyline_tower: {
    url: "./models/env/hotel_skyline_tower.glb",
    category: "buildings",
    recommendedHeight: 22.0,
    nativeSize: { x: 1.28, y: 4.08, z: 1.388 },
    label: "海滨摩天玻璃幕墙地标酒店",
    facingHint: "Front curtain-wall facade faces +Z natively.",
    credit: "Kenney City Kit Commercial (building-skyscraper-c, CC0 1.0)",
    license: "CC0-1.0",
  },
  hotel_artdeco_resort: {
    url: "./models/env/hotel_artdeco_resort.glb",
    category: "buildings",
    recommendedHeight: 13.8,
    nativeSize: { x: 2.32, y: 2.48, z: 1.82 },
    label: "迈阿密暖粉装饰艺术迎宾度假酒店",
    facingHint: "Front ribbon windows face +Z; porte-cochere canopy extends -X.",
    credit: "Kenney City Kit Commercial (building-n, Variation A Pastel Palette, CC0 1.0)",
    license: "CC0-1.0",
  },
  hotel_mint_balcony: {
    url: "./models/env/hotel_mint_balcony.glb",
    category: "buildings",
    recommendedHeight: 11.5,
    nativeSize: { x: 2.159, y: 4.213, z: 2.508 },
    label: "南滩薄荷青绿立体雕花阳台精品酒店",
    facingHint: "Sculpted 3D balconies and front entrance door face +Z natively.",
    credit: "Quaternius Buildings Pack 3 (3Story_Balcony_Mat, CC0 1.0)",
    license: "CC0-1.0",
  },
  villa_sunset_beach: {
    url: "./models/env/villa_sunset_beach.glb",
    category: "buildings",
    recommendedHeight: 7.4,
    nativeSize: { x: 1.286, y: 1.034, z: 1.028 },
    label: "落日海岸暖橙海蓝顶双层度假别墅",
    facingHint: "Front entrance and multi-gable porch face +Z natively.",
    credit: "Kenney City Kit Suburban (building-type-c, Variation A Coastal Palette, CC0 1.0)",
    license: "CC0-1.0",
  },

  // ==========================================================================
  // 2. Palms — High-Detail 3D Tropical Coconut & Royal Palm Trees (2)
  // ==========================================================================
  palm_royal_coconut: {
    url: "./models/env/palm_royal_coconut.glb",
    category: "palms",
    recommendedHeight: 8.2,
    nativeSize: { x: 2.877, y: 3.929, z: 2.514 },
    label: "高大皇家椰果棕榈树（多层立体羽叶+椰子簇）",
    facingHint: "360-degree radial frond crown; randomize rotation.y freely.",
    credit: "Quaternius Nature Pack (PalmTree_3, CC0 1.0)",
    license: "CC0-1.0",
  },
  palm_beach_curved: {
    url: "./models/env/palm_beach_curved.glb",
    category: "palms",
    recommendedHeight: 6.8,
    nativeSize: { x: 2.88, y: 4.251, z: 3.216 },
    label: "弯干热带海滩椰子树（厚实立体弧形树冠）",
    facingHint: "Curved trunk leans gently; rotate toward road for Ocean Drive canopy arch.",
    credit: "Kenney Pirate Kit (palm-detailed-bend, CC0 1.0)",
    license: "CC0-1.0",
  },

  // ==========================================================================
  // 3. Trees — Lush Volumetric Roadside Canopy Trees (1)
  // ==========================================================================
  tree_emerald_canopy: {
    url: "./models/env/tree_emerald_canopy.glb",
    category: "trees",
    recommendedHeight: 5.8,
    nativeSize: { x: 0.884, y: 1.068, z: 0.919 },
    label: "饱满多球冠翠绿海滨行道树",
    facingHint: "360-degree multi-cluster foliage crown; randomize rotation.y freely.",
    credit: "KayKit City Builder Bits (tree_E, Kay Lousberg, CC0 1.0)",
    license: "CC0-1.0",
  },

  // ==========================================================================
  // 4. Streetlights — Modern Curved Highway & Boulevard Lights (2)
  // ==========================================================================
  streetlight_curved_double: {
    url: "./models/env/streetlight_curved_double.glb",
    category: "streetlights",
    recommendedHeight: 6.8,
    nativeSize: { x: 0.05, y: 0.675, z: 0.4 },
    label: "双臂流线弯杆现代海滨公路路灯",
    facingHint: "Twin arms span along Z natively; set rotation.y = Math.PI * 0.5 to span across X.",
    credit: "Kenney City Kit Roads (light-curved-double, CC0 1.0)",
    license: "CC0-1.0",
  },
  streetlight_curved_single: {
    url: "./models/env/streetlight_curved_single.glb",
    category: "streetlights",
    recommendedHeight: 6.2,
    nativeSize: { x: 0.05, y: 0.675, z: 0.225 },
    label: "单臂流线弯杆现代海滨大道街灯",
    facingHint: "Single arm extends along -Z natively; use rotation.y = -Math.PI * 0.5 (left curb) or +Math.PI * 0.5 (right curb) to overhang road.",
    credit: "Kenney City Kit Roads (light-curved, CC0 1.0)",
    license: "CC0-1.0",
  },

  // ==========================================================================
  // 5. Parked Cars — Curbside Sports Cars, Luxury SUV, Police & Taxi (4)
  // ==========================================================================
  car_hatchback_sports: {
    url: "./models/env/car_hatchback_sports.glb",
    category: "parkedCars",
    recommendedHeight: 1.48,
    nativeSize: { x: 1.3, y: 1.1, z: 2.85 },
    label: "薄荷绿海滨运动轿跑",
    facingHint: "Aligned along Z axis natively; headlights face +Z.",
    credit: "Kenney Car Kit (hatchback-sports, CC0 1.0)",
    license: "CC0-1.0",
  },
  car_suv_luxury: {
    url: "./models/env/car_suv_luxury.glb",
    category: "parkedCars",
    recommendedHeight: 1.76,
    nativeSize: { x: 1.5, y: 1.3, z: 2.85 },
    label: "香槟金海滨豪华 SUV",
    facingHint: "Aligned along Z axis natively; headlights face +Z.",
    credit: "Kenney Car Kit (suv-luxury, CC0 1.0)",
    license: "CC0-1.0",
  },
  car_police_cruiser: {
    url: "./models/env/car_police_cruiser.glb",
    category: "parkedCars",
    recommendedHeight: 1.58,
    nativeSize: { x: 1.5, y: 1.3, z: 3.1 },
    label: "迈阿密海滨红蓝警灯巡逻警车",
    facingHint: "Aligned along Z axis natively; headlights & push-bumper face +Z.",
    credit: "Kenney Car Kit (police, CC0 1.0)",
    license: "CC0-1.0",
  },
  car_miami_taxi: {
    url: "./models/env/car_miami_taxi.glb",
    category: "parkedCars",
    recommendedHeight: 1.62,
    nativeSize: { x: 1.5, y: 1.5, z: 2.75 },
    label: "迈阿密明黄顶牌海滨出租车",
    facingHint: "Aligned along Z axis natively; headlights face +Z.",
    credit: "Kenney Car Kit (taxi, CC0 1.0)",
    license: "CC0-1.0",
  },

  // ==========================================================================
  // 6. Highway & Beachfront Streetscape Props (3)
  // ==========================================================================
  highway_gantry_sign: {
    url: "./models/env/highway_gantry_sign.glb",
    category: "props",
    recommendedHeight: 6.4,
    nativeSize: { x: 0.132, y: 0.822, z: 1.0 },
    label: "跨路高速龙门架双联指示牌",
    facingHint: "Gantry span runs along Z natively and sign boards face -X; set rotation.y = Math.PI * 0.5 to span across highway X facing +Z.",
    credit: "Kenney City Kit Roads (sign-highway-detailed, CC0 1.0)",
    license: "CC0-1.0",
  },
  highway_guardrail: {
    url: "./models/env/highway_guardrail.glb",
    category: "props",
    recommendedHeight: 0.95,
    nativeSize: { x: 1.0, y: 0.28, z: 0.05 },
    label: "现代双层金属波形公路护栏",
    facingHint: "Rail spans along X natively; set rotation.y = Math.PI * 0.5 to run parallel to road Z.",
    credit: "Kenney Racing Kit (railDouble, CC0 1.0)",
    license: "CC0-1.0",
  },
  beach_parasol_set: {
    url: "./models/env/beach_parasol_set.glb",
    category: "props",
    recommendedHeight: 2.45,
    nativeSize: { x: 0.346, y: 0.45, z: 0.4 },
    label: "海滨露天咖啡遮阳伞餐桌座",
    facingHint: "Octagonal cafe table with tropical teal parasol; 360-degree symmetric.",
    credit: "Kenney City Kit Commercial (detail-parasol-b, CC0 1.0)",
    license: "CC0-1.0",
  },
};

export const ENV_MODELS_BY_CATEGORY = Object.entries(ENV_MODELS).reduce(
  (acc, [key, meta]) => {
    if (!acc[meta.category]) acc[meta.category] = [];
    acc[meta.category].push(key);
    return acc;
  },
  {
    buildings: [],
    palms: [],
    trees: [],
    streetlights: [],
    parkedCars: [],
    props: [],
  }
);

export default ENV_MODELS;
