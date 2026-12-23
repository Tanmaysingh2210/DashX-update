/**
 * Reusable Procedural Architectural Prototype Library for DashX 3D City.
 * Completely independent of activity data — uses shared CanvasTexture facade
 * maps, proportional UV scaling, deterministic seed-based structural & rooftop
 * variation, and InstancedMesh-ready component transforms.
 */

import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Quaternion,
  Shape,
  Vector3,
} from "three";
import { createFacadeTextureSuite } from "./facadeTextures.js";

export const PROTOTYPE_CATALOG = [
  {
    id: "glass",
    name: "Glass Skyscraper",
    category: "Type A · Curved Curtain Wall",
    summary: "Wider double-stepped podium, recessed sky-terrace waist, stepped crown & sloped glass roof with comms mast.",
    defaultSize: { width: 2.0, depth: 2.0, height: 7.8 },
  },
  {
    id: "stepped",
    name: "Stepped Skyscraper",
    category: "Type B · Cascading Setbacks",
    summary: "Cascading setback tiers with recessed upper corner bays, diagonally sloped glass penthouse & twin apex spires.",
    defaultSize: { width: 2.35, depth: 2.1, height: 8.6 },
  },
  {
    id: "fin",
    name: "Vertical-Fin Tower",
    category: "Type C · Recessed Fin Bays",
    summary: "Wider louvered corporate podium, stepped upper setback floor, vertical metal fins & screened rooftop chiller deck.",
    defaultSize: { width: 2.2, depth: 1.95, height: 6.4 },
  },
  {
    id: "modular",
    name: "Modular Tech Hub",
    category: "Type D · Cantilevered Campus",
    summary: "Clean horizontal campus blocks on structural columns with simple raised rooftop pod & louver bank.",
    defaultSize: { width: 2.75, depth: 2.2, height: 4.1 },
  },
  {
    id: "landmark",
    name: "Futuristic Landmark Tower",
    category: "Type E · Exoskeleton Spire",
    summary: "Wide octagonal plaza podium, recessed sky-deck, faceted pyramidal crown, mechanical collar & pinnacle spire.",
    defaultSize: { width: 2.5, depth: 2.5, height: 10.2 },
  },
];

/**
 * Deterministic integer hash from buildingId & seed (zero Math.random()).
 */
function hashInt(seed = 0, buildingId = 0, salt = 1) {
  let h = ((seed + 17) * 374761393 + (buildingId + 31) * 668265263 + salt * 1274126177) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Shared architectural material suite: matte basalt, dark steel, brushed metallic trim,
 * 5 style-specific CanvasTexture facade glass materials, and restrained accent glow.
 * Accepts an existing `textureSuite` so multi-platform cities share GPU textures.
 */
export function createArchitecturalMaterials(
  accentHex = "#c084fc",
  { textureSuite: sharedTextures = null, dimmed = false, emissiveScale = 1.0 } = {}
) {
  const accent = new Color(accentHex);
  const ownsTextures = !sharedTextures;
  const textureSuite = sharedTextures || createFacadeTextureSuite();
  const dimFactor = dimmed ? 0.45 : 1.0;

  const makeMat = (slot, mat) => {
    mat.userData.matSlot = slot;
    return mat;
  };

  const foundation = makeMat(
    "foundation",
    new MeshStandardMaterial({
      color: new Color("#131024").multiplyScalar(dimFactor),
      roughness: 0.86,
      metalness: 0.16,
    })
  );

  const darkShell = makeMat(
    "darkShell",
    new MeshStandardMaterial({
      color: new Color("#17132c").multiplyScalar(dimFactor),
      roughness: 0.62,
      metalness: 0.34,
    })
  );

  const frameSteel = makeMat(
    "frameSteel",
    new MeshStandardMaterial({
      color: new Color("#262048").multiplyScalar(dimFactor),
      roughness: 0.34,
      metalness: 0.72,
    })
  );

  const brushedMetal = makeMat(
    "brushedMetal",
    new MeshStandardMaterial({
      color: new Color("#7870ab").multiplyScalar(dimFactor),
      roughness: 0.24,
      metalness: 0.86,
    })
  );

  const spandrel = makeMat(
    "spandrel",
    new MeshStandardMaterial({
      color: new Color("#0c0a17").multiplyScalar(dimFactor),
      roughness: 0.72,
      metalness: 0.28,
    })
  );

  const floorLight = makeMat(
    "floorLight",
    new MeshStandardMaterial({
      color: dimmed ? new Color("#18132d") : accent.clone(),
      emissive: dimmed ? new Color("#000000") : accent.clone(),
      emissiveIntensity: dimmed ? 0 : 0.62 * emissiveScale,
      roughness: 0.3,
      metalness: 0.14,
    })
  );

  const softGlow = makeMat(
    "softGlow",
    new MeshStandardMaterial({
      color: dimmed ? new Color("#1a1530") : accent.clone().lerp(new Color("#ffffff"), 0.22),
      emissive: dimmed ? new Color("#000000") : accent.clone(),
      emissiveIntensity: dimmed ? 0 : 0.82 * emissiveScale,
      roughness: 0.26,
      metalness: 0.12,
    })
  );

  const makeFacadeGlassMat = (styleKey, emissiveStrength) => {
    const maps = textureSuite.styles[styleKey];
    return makeMat(
      `facade_${styleKey}`,
      new MeshPhysicalMaterial({
        color: new Color(maps ? (dimmed ? "#4a4368" : "#ffffff") : "#141c3c"),
        map: maps?.map || null,
        roughnessMap: maps?.roughnessMap || null,
        emissiveMap: maps?.emissiveMap || null,
        emissive: dimmed ? new Color("#000000") : accent.clone(),
        emissiveIntensity: dimmed ? 0 : (maps ? emissiveStrength : 0.08) * emissiveScale,
        roughness: maps ? 0.92 : 0.14,
        metalness: dimmed ? 0.25 : 0.52,
        clearcoat: dimmed ? 0.18 : 0.94,
        clearcoatRoughness: 0.08,
        reflectivity: 0.9,
      })
    );
  };

  const facades = {
    glass: makeFacadeGlassMat("glass", 0.72),
    stepped: makeFacadeGlassMat("stepped", 0.6),
    fin: makeFacadeGlassMat("fin", 0.58),
    modular: makeFacadeGlassMat("modular", 0.6),
    landmark: makeFacadeGlassMat("landmark", 0.7),
  };

  const list = [
    foundation,
    darkShell,
    frameSteel,
    brushedMetal,
    spandrel,
    floorLight,
    softGlow,
    ...Object.values(facades),
  ];

  const bySlot = Object.fromEntries(list.map((m) => [m.userData.matSlot, m]));

  return {
    foundation,
    darkShell,
    frameSteel,
    brushedMetal,
    spandrel,
    glass: facades.glass,
    facades,
    floorLight,
    softGlow,
    bySlot,
    setAccent(hex) {
      const next = new Color(hex);
      floorLight.color.copy(next);
      floorLight.emissive.copy(next);
      softGlow.color.copy(next).lerp(new Color("#ffffff"), 0.25);
      softGlow.emissive.copy(next);
      Object.values(facades).forEach((m) => {
        m.emissive.copy(next);
      });
    },
    dispose() {
      list.forEach((m) => m.dispose());
      if (ownsTextures) {
        textureSuite.dispose();
      }
    },
  };
}

/**
 * Scales BoxGeometry UVs proportionally to real wall width/height and keeps ±Y roofs
 * mapped to dark spandrel corners cleanly.
 */
function makeFacadeBoxGeo(w, h, d, tileW = 2.0, tileH = 4.2) {
  const geo = new BoxGeometry(w, h, d);
  geo.translate(0, h * 0.5, 0);

  const uv = geo.getAttribute("uv");
  const norm = geo.getAttribute("normal");
  if (uv && norm) {
    for (let i = 0; i < uv.count; i += 1) {
      const nx = Math.abs(norm.getX(i));
      const ny = Math.abs(norm.getY(i));
      if (ny > 0.5) {
        uv.setXY(i, 0.015, 0.015);
      } else if (nx > 0.5) {
        uv.setXY(i, uv.getX(i) * (d / tileW), uv.getY(i) * (h / tileH));
      } else {
        uv.setXY(i, uv.getX(i) * (w / tileW), uv.getY(i) * (h / tileH));
      }
    }
    uv.needsUpdate = true;
  }
  return geo;
}

/**
 * Seam-free tri-planar UVs per triangle on curved ExtrudeGeometry, sloped crowns,
 * and octagonal shafts.
 */
function normalizeCurvedWallUVs(rawGeo, spanWidth, tileScale = 1.0, tileH = 4.2) {
  const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
  const pos = geo.getAttribute("position");
  const uv = geo.getAttribute("uv");
  const norm = geo.getAttribute("normal");
  if (!pos || !uv || !norm) return geo;

  const invW = 1 / Math.max(0.2, spanWidth);
  for (let i = 0; i < pos.count; i += 3) {
    const ny = (norm.getY(i) + norm.getY(i + 1) + norm.getY(i + 2)) / 3;
    if (Math.abs(ny) > 0.72) {
      uv.setXY(i, 0.015, 0.015);
      uv.setXY(i + 1, 0.015, 0.015);
      uv.setXY(i + 2, 0.015, 0.015);
      continue;
    }

    const nx = (norm.getX(i) + norm.getX(i + 1) + norm.getX(i + 2)) / 3;
    const nz = (norm.getZ(i) + norm.getZ(i + 1) + norm.getZ(i + 2)) / 3;
    const useZ = Math.abs(nx) > Math.abs(nz);

    for (let k = 0; k < 3; k += 1) {
      const idx = i + k;
      const coord = useZ ? pos.getZ(idx) : pos.getX(idx);
      const u = (coord * invW + 0.5) * tileScale;
      const v = pos.getY(idx) / tileH;
      uv.setXY(idx, u, v);
    }
  }
  uv.needsUpdate = true;
  if (geo !== rawGeo) rawGeo.dispose();
  return geo;
}

/**
 * Generates an architectural diagonally sloped crown prism (flush base at y = 0, centered XZ).
 */
function makeSlopedRoofGeo(w, hLow, hHigh, d, flipSlope = false) {
  const hw = w * 0.5;
  const shape = new Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(hw, flipSlope ? hLow : hHigh);
  shape.lineTo(-hw, flipSlope ? hHigh : hLow);
  shape.closePath();

  const geo = new ExtrudeGeometry(shape, {
    depth: d,
    bevelEnabled: false,
    steps: 1,
  });
  geo.translate(0, 0, -d * 0.5);
  return normalizeCurvedWallUVs(geo, Math.max(w, d), 0.9, 4.0);
}

function createRoundedRectShape(w, d, r) {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const cr = Math.min(r, hw * 0.45, hd * 0.45);
  const shape = new Shape();

  shape.moveTo(-hw + cr, -hd);
  shape.lineTo(hw - cr, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + cr);
  shape.lineTo(hw, hd - cr);
  shape.quadraticCurveTo(hw, hd, hw - cr, hd);
  shape.lineTo(-hw + cr, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - cr);
  shape.lineTo(-hw, -hd + cr);
  shape.quadraticCurveTo(-hw, -hd, -hw + cr, -hd);

  return shape;
}

function createExtrudedRoundedPrism(w, d, h, radius, bevel = 0) {
  const shape = createRoundedRectShape(w, d, radius);
  const geo = new ExtrudeGeometry(shape, {
    depth: h,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: bevel > 0 ? 2 : 0,
    curveSegments: 8,
    steps: 1,
  });
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

function makeBoxMeshGeo(w, h, d) {
  const g = new BoxGeometry(w, h, d);
  g.translate(0, h * 0.5, 0);
  return g;
}

function addPart(
  group,
  disposables,
  geo,
  mat,
  { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, cast = true, receive = true } = {}
) {
  disposables.push(geo);
  const mesh = new Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  group.add(mesh);
  return mesh;
}

const TMP_POS = new Vector3();
const TMP_QUAT = new Quaternion();
const TMP_SCALE = new Vector3();
const UP_AXIS = new Vector3(0, 1, 0);

function pushInstance(bucket, { x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, ry = 0 }) {
  TMP_POS.set(x, y + sy * 0.5, z);
  TMP_QUAT.setFromAxisAngle(UP_AXIS, ry);
  TMP_SCALE.set(sx, sy, sz);
  bucket.push(new Matrix4().compose(TMP_POS, TMP_QUAT, TMP_SCALE));
}

function createInstanceBuckets() {
  return {
    fins: [],
    separators: [],
    louvers: [],
    mullions: [],
    cornerLights: [],
  };
}

/**
 * Adds visible slim communication antenna(s) at rooftop elevation.
 */
function addAntennaCluster(group, disposables, materials, { x = 0, y, z = 0, count = 1, height = 0.72, spread = 0.22 }) {
  for (let i = 0; i < count; i += 1) {
    const offset = count === 1 ? 0 : (i === 0 ? -spread * 0.5 : spread * 0.5);
    const mastH = i === 0 ? height : height * 0.72;
    const mastGeo = new CylinderGeometry(0.012, 0.026, mastH, 6);
    mastGeo.translate(0, mastH * 0.5, 0);
    addPart(group, disposables, mastGeo, materials.brushedMetal, {
      x: x + offset,
      y,
      z: z - offset * 0.4,
    });
    addPart(group, disposables, makeBoxMeshGeo(0.042, 0.055, 0.042), materials.softGlow, {
      x: x + offset,
      y: y + mastH,
      z: z - offset * 0.4,
      cast: false,
    });
  }
}

/**
 * 1. Glass Skyscraper
 * Wider stepped podium with corner piers, curved lower/upper shafts separated by a
 * recessed sky-terrace waist, stepped crown level, diagonal glass roof & comms mast.
 */
export function createGlassSkyscraper({
  width = 2.0,
  depth = 2.0,
  height = 7.8,
  materials,
  seed = 0,
  buildingId = 1,
}) {
  const group = new Group();
  const disposables = [];
  const instances = createInstanceBuckets();

  const hA = hashInt(seed, buildingId, 11);
  const hB = hashInt(seed, buildingId, 23);
  const flipSlope = hA % 2 === 1;
  const hasDoubleAntenna = hB % 2 === 0;
  const hasCrownPenthouse = (hA >> 2) % 2 === 0;

  // Wider architectural podium with colonnade piers
  const podiumH = 0.54;
  addPart(group, disposables, makeBoxMeshGeo(width * 1.24, 0.2, depth * 1.24), materials.foundation);
  addPart(group, disposables, makeBoxMeshGeo(width * 1.12, 0.3, depth * 1.12), materials.frameSteel, { y: 0.2 });
  pushInstance(instances.cornerLights, {
    y: podiumH - 0.05,
    sx: width * 1.14,
    sy: 0.035,
    sz: depth * 1.14,
  });

  [-0.46, 0.46].forEach((px) => {
    [-0.46, 0.46].forEach((pz) => {
      pushInstance(instances.mullions, {
        x: px * width * 1.12,
        y: 0.2,
        z: pz * depth * 1.12,
        sx: 0.08,
        sy: 0.32,
        sz: 0.08,
      });
    });
  });

  // Main curved glass tower + recessed sky-terrace waist + stepped upper crown
  const roofBudget = 1.05;
  const bodyH = Math.max(2.6, height - podiumH - roofBudget);
  const lowerH = bodyH * 0.54;
  const recessH = 0.26;
  const upperH = bodyH * 0.46 - recessH;

  const lowerGeo = normalizeCurvedWallUVs(
    createExtrudedRoundedPrism(width * 0.96, depth * 0.96, lowerH, width * 0.22, 0.01),
    width * 0.96,
    1.0,
    4.0
  );
  addPart(group, disposables, lowerGeo, materials.facades.glass, { y: podiumH });

  // Recessed sky-terrace notch with steel perimeter collar
  const seamY = podiumH + lowerH;
  addPart(
    group,
    disposables,
    createExtrudedRoundedPrism(width * 0.78, depth * 0.78, recessH, width * 0.18),
    materials.spandrel,
    { y: seamY }
  );
  pushInstance(instances.separators, {
    y: seamY + recessH - 0.04,
    sx: width * 0.94,
    sy: 0.05,
    sz: depth * 0.94,
  });

  const upperY = seamY + recessH;
  const upperGeo = normalizeCurvedWallUVs(
    createExtrudedRoundedPrism(width * 0.85, depth * 0.85, upperH, width * 0.2, 0.01),
    width * 0.85,
    0.9,
    4.0
  );
  addPart(group, disposables, upperGeo, materials.facades.glass, { y: upperY });

  // Stepped upper crown floor setback
  const stepY = upperY + upperH;
  const stepW = width * 0.68;
  const stepD = depth * 0.68;
  const stepH = 0.34;
  addPart(
    group,
    disposables,
    normalizeCurvedWallUVs(
      createExtrudedRoundedPrism(stepW, stepD, stepH, stepW * 0.22),
      stepW,
      0.8,
      4.0
    ),
    materials.facades.glass,
    { y: stepY }
  );
  pushInstance(instances.separators, {
    y: stepY,
    sx: stepW + 0.08,
    sy: 0.055,
    sz: stepD + 0.08,
  });

  // Instanced curtain-wall mullions & vertical corner edge lighting
  [-0.24, 0, 0.24].forEach((offset) => {
    pushInstance(instances.mullions, {
      x: offset * width * 0.8, y: podiumH, z: depth * 0.465, sx: 0.036, sy: lowerH, sz: 0.04,
    });
    pushInstance(instances.mullions, {
      x: offset * width * 0.8, y: podiumH, z: -depth * 0.465, sx: 0.036, sy: lowerH, sz: 0.04,
    });
    pushInstance(instances.mullions, {
      x: width * 0.465, y: podiumH, z: offset * depth * 0.8, sx: 0.04, sy: lowerH, sz: 0.036,
    });
    pushInstance(instances.mullions, {
      x: -width * 0.465, y: podiumH, z: offset * depth * 0.8, sx: 0.04, sy: lowerH, sz: 0.036,
    });
  });

  [1, -1].forEach((sx) => {
    pushInstance(instances.cornerLights, {
      x: sx * width * 0.38,
      y: podiumH + 0.25,
      z: sx * depth * 0.38,
      sx: 0.025,
      sy: lowerH * 0.9,
      sz: 0.025,
    });
  });

  // Sloped geometric glass-and-steel rooftop + mechanical housing + comms masts
  const crownY = stepY + stepH;
  const slopeLow = 0.2;
  const slopeHigh = 0.56;
  addPart(
    group,
    disposables,
    makeSlopedRoofGeo(stepW * 0.92, slopeLow, slopeHigh, stepD * 0.88, flipSlope),
    materials.facades.glass,
    { y: crownY }
  );

  if (hasCrownPenthouse) {
    addPart(group, disposables, makeBoxMeshGeo(stepW * 0.36, 0.2, stepD * 0.36), materials.frameSteel, {
      x: flipSlope ? stepW * 0.14 : -stepW * 0.14,
      y: crownY,
      z: 0,
    });
  }

  addAntennaCluster(group, disposables, materials, {
    x: flipSlope ? -stepW * 0.26 : stepW * 0.26,
    y: crownY + slopeHigh - 0.04,
    z: -stepD * 0.16,
    count: hasDoubleAntenna ? 2 : 1,
    height: 0.68,
    spread: 0.2,
  });

  group.userData = { prototypeId: "glass", disposables, instances };
  return group;
}

/**
 * 2. Stepped Skyscraper
 * Cascading setback tiers inspired by stepped glass towers: wider plaza podium,
 * recessed upper notches, diagonally sloped glass crown, parapet screens & apex spires.
 */
export function createSteppedSkyscraper({
  width = 2.35,
  depth = 2.1,
  height = 8.6,
  materials,
  seed = 0,
  buildingId = 2,
}) {
  const group = new Group();
  const disposables = [];
  const instances = createInstanceBuckets();

  const hA = hashInt(seed, buildingId, 37);
  const mirrorX = hA % 2 === 1 ? -1 : 1;
  const hasMechDeck = ((hA >> 1) % 2) === 0;

  // Wider two-tier plaza foundation with corner framing piers
  const podiumH = 0.56;
  addPart(group, disposables, makeBoxMeshGeo(width * 1.22, 0.2, depth * 1.22), materials.foundation);
  addPart(group, disposables, makeBoxMeshGeo(width * 1.08, 0.34, depth * 1.08), materials.frameSteel, { y: 0.2 });

  const tiers = [
    { wFrac: 0.96, dFrac: 0.94, hFrac: 0.27, ox: 0, oz: 0 },
    { wFrac: 0.78, dFrac: 0.82, hFrac: 0.46, ox: 0.09, oz: -0.05 },
    { wFrac: 0.62, dFrac: 0.68, hFrac: 0.66, ox: 0.16, oz: -0.1 },
    { wFrac: 0.46, dFrac: 0.54, hFrac: 0.84, ox: 0.23, oz: -0.15 },
    { wFrac: 0.32, dFrac: 0.4, hFrac: 1.0, ox: 0.29, oz: -0.2 },
  ];

  const roofAllowance = 1.08;
  const usableH = Math.max(3.2, height - podiumH - roofAllowance);

  tiers.forEach((tier, idx) => {
    const bw = width * tier.wFrac;
    const bd = depth * tier.dFrac;
    const bh = usableH * tier.hFrac;
    const px = mirrorX * tier.ox * width;
    const pz = tier.oz * depth;

    addPart(group, disposables, makeFacadeBoxGeo(bw, bh, bd, 1.9, 4.0), materials.facades.stepped, {
      x: px, y: podiumH, z: pz,
    });

    [-0.49, 0, 0.49].forEach((mx) => {
      pushInstance(instances.mullions, {
        x: px + mx * bw, y: podiumH, z: pz + bd * 0.502, sx: 0.042, sy: bh, sz: 0.042,
      });
      pushInstance(instances.mullions, {
        x: px + mx * bw, y: podiumH, z: pz - bd * 0.502, sx: 0.042, sy: bh, sz: 0.042,
      });
    });

    if (bh > 3.2) {
      pushInstance(instances.separators, {
        x: px, y: podiumH + bh * 0.52, z: pz, sx: bw + 0.05, sy: 0.045, sz: bd + 0.05,
      });
    }

    const topY = podiumH + bh;
    pushInstance(instances.separators, {
      x: px, y: topY, z: pz, sx: bw + 0.07, sy: 0.06, sz: bd + 0.07,
    });

    // Subtle rooftop equipment pod on lower setback terrace
    if (hasMechDeck && idx === 1) {
      pushInstance(instances.louvers, {
        x: px - mirrorX * bw * 0.24, y: topY + 0.06, z: pz + bd * 0.16, sx: 0.26, sy: 0.16, sz: 0.22,
      });
    }

    if (idx >= 1) {
      pushInstance(instances.cornerLights, {
        x: px, y: topY + 0.06, z: pz, sx: bw + 0.08, sy: 0.022, sz: bd + 0.08,
      });
    }
  });

  // Recessed upper penthouse collar + diagonally sloped glass & steel crown + twin apex spires
  const peakTier = tiers[tiers.length - 1];
  const peakX = mirrorX * peakTier.ox * width;
  const peakZ = peakTier.oz * depth;
  const peakW = width * peakTier.wFrac;
  const peakD = depth * peakTier.dFrac;
  const crownBaseY = podiumH + usableH + 0.08;

  const slopeLow = 0.18;
  const slopeHigh = 0.62;
  addPart(
    group,
    disposables,
    makeSlopedRoofGeo(peakW * 0.94, slopeLow, slopeHigh, peakD * 0.92, mirrorX < 0),
    materials.facades.stepped,
    { x: peakX, y: crownBaseY, z: peakZ }
  );

  // Sloped steel crown cap ridge
  addPart(group, disposables, makeBoxMeshGeo(0.06, 0.08, peakD * 0.94), materials.brushedMetal, {
    x: peakX + mirrorX * peakW * 0.44, y: crownBaseY + slopeHigh - 0.04, z: peakZ,
  });

  addAntennaCluster(group, disposables, materials, {
    x: peakX + mirrorX * peakW * 0.34,
    y: crownBaseY + slopeHigh,
    z: peakZ,
    count: 2,
    height: 0.72,
    spread: 0.22,
  });

  group.userData = { prototypeId: "stepped", disposables, instances };
  return group;
}

/**
 * 3. Vertical-Fin Building
 * Wider louvered podium, projecting brushed-metal fins over recessed dark glass bays,
 * stepped upper setback floor, and a flat screened rooftop chiller deck (contrasting spires).
 */
export function createVerticalFinBuilding({
  width = 2.2,
  depth = 1.95,
  height = 6.4,
  materials,
  seed = 0,
  buildingId = 3,
}) {
  const group = new Group();
  const disposables = [];
  const instances = createInstanceBuckets();

  const hA = hashInt(seed, buildingId, 53);
  const finColsX = hA % 2 === 0 ? 6 : 5;
  const hasRoofAntenna = (hA >> 1) % 2 === 1;

  // Wider corporate podium wrapped in horizontal louver slats + steel entry overhang
  const podiumH = 0.88;
  addPart(group, disposables, makeBoxMeshGeo(width * 1.2, 0.2, depth * 1.2), materials.foundation);
  addPart(group, disposables, makeBoxMeshGeo(width * 1.04, podiumH - 0.2, depth * 1.04), materials.spandrel, { y: 0.2 });
  addPart(group, disposables, makeBoxMeshGeo(width * 0.7, 0.06, depth * 0.28), materials.brushedMetal, {
    y: 0.56, z: depth * 0.54,
  });

  for (let ly = 0.26; ly < podiumH - 0.04; ly += 0.12) {
    pushInstance(instances.louvers, {
      y: ly, sx: width * 1.08, sy: 0.04, sz: depth * 1.08,
    });
  }

  // Main shaft + stepped recessed upper floor block
  const crownBudget = 0.72;
  const totalShaftH = Math.max(2.4, height - podiumH - crownBudget);
  const mainH = totalShaftH * 0.78;
  const setbackH = totalShaftH * 0.22;

  const glassW = width * 0.82;
  const glassD = depth * 0.82;
  addPart(group, disposables, makeFacadeBoxGeo(glassW, mainH, glassD, 1.85, 3.8), materials.facades.fin, {
    y: podiumH,
  });

  // Recessed upper stepped floor
  const setbackY = podiumH + mainH;
  const setbackW = glassW * 0.84;
  const setbackD = glassD * 0.84;
  addPart(group, disposables, makeFacadeBoxGeo(setbackW, setbackH, setbackD, 1.85, 3.8), materials.facades.fin, {
    y: setbackY,
  });
  pushInstance(instances.separators, {
    y: setbackY, sx: glassW + 0.1, sy: 0.06, sz: glassD + 0.1,
  });

  // Horizontal metallic floor dividers
  const floorStep = 0.64;
  for (let fy = podiumH + floorStep; fy < setbackY - 0.1; fy += floorStep) {
    pushInstance(instances.separators, {
      y: fy, sx: glassW + 0.06, sy: 0.045, sz: glassD + 0.06,
    });
  }

  // Projecting brushed-metal vertical fins extending past lower parapet
  for (let i = 0; i < finColsX; i += 1) {
    const fx = ((i / (finColsX - 1)) - 0.5) * width * 0.82;
    const isCenter = Math.abs(fx) < width * 0.22;
    const finH = mainH + (isCenter ? setbackH * 0.75 : 0.18);

    pushInstance(instances.fins, {
      x: fx, y: podiumH, z: depth * 0.455, sx: 0.075, sy: finH, sz: 0.16,
    });
    pushInstance(instances.fins, {
      x: fx, y: podiumH, z: -depth * 0.455, sx: 0.075, sy: finH, sz: 0.16,
    });
  }

  const finColsZ = 5;
  for (let i = 0; i < finColsZ; i += 1) {
    const fz = ((i / (finColsZ - 1)) - 0.5) * depth * 0.78;
    const finH = mainH + (i === 2 ? setbackH * 0.75 : 0.18);

    pushInstance(instances.fins, {
      x: width * 0.455, y: podiumH, z: fz, sx: 0.16, sy: finH, sz: 0.075,
    });
    pushInstance(instances.fins, {
      x: -width * 0.455, y: podiumH, z: fz, sx: 0.16, sy: finH, sz: 0.075,
    });
  }

  // Subtle corner edge trims
  [
    { x: glassW * 0.5, z: glassD * 0.5 },
    { x: -glassW * 0.5, z: glassD * 0.5 },
    { x: glassW * 0.5, z: -glassD * 0.5 },
    { x: -glassW * 0.5, z: -glassD * 0.5 },
  ].forEach((c) => {
    pushInstance(instances.cornerLights, {
      x: c.x, y: podiumH + 0.1, z: c.z, sx: 0.024, sy: mainH * 0.94, sz: 0.024,
    });
  });

  // Screened rooftop mechanical penthouse deck + twin cylindrical chillers
  const crownY = setbackY + setbackH;
  addPart(group, disposables, makeBoxMeshGeo(setbackW + 0.12, 0.1, setbackD + 0.12), materials.frameSteel, { y: crownY });
  addPart(group, disposables, makeBoxMeshGeo(setbackW * 0.62, 0.36, setbackD * 0.56), materials.darkShell, {
    x: -setbackW * 0.1, y: crownY + 0.1, z: -setbackD * 0.08,
  });
  pushInstance(instances.louvers, {
    x: -setbackW * 0.1, y: crownY + 0.24, z: -setbackD * 0.08, sx: setbackW * 0.65, sy: 0.1, sz: setbackD * 0.59,
  });
  pushInstance(instances.cornerLights, {
    x: -setbackW * 0.1, y: crownY + 0.46, z: -setbackD * 0.08, sx: setbackW * 0.64, sy: 0.026, sz: setbackD * 0.58,
  });

  const chillerGeo = new CylinderGeometry(0.11, 0.11, 0.22, 10);
  chillerGeo.translate(0, 0.11, 0);
  addPart(group, disposables, chillerGeo.clone(), materials.brushedMetal, {
    x: setbackW * 0.28, y: crownY + 0.1, z: setbackD * 0.2,
  });
  addPart(group, disposables, chillerGeo, materials.brushedMetal, {
    x: setbackW * 0.28, y: crownY + 0.1, z: -setbackD * 0.06,
  });

  if (hasRoofAntenna) {
    addAntennaCluster(group, disposables, materials, {
      x: -setbackW * 0.24, y: crownY + 0.46, z: -setbackD * 0.18, count: 1, height: 0.5,
    });
  }

  group.userData = { prototypeId: "fin", disposables, instances };
  return group;
}

/**
 * 4. Modular Technology Building (Smaller footprint — kept intentionally clean & simple)
 * Wide stepped terrace podium, cantilevered module over steel columns, and compact
 * raised rooftop skylight pod + louver unit.
 */
export function createModularTechBuilding({
  width = 2.75,
  depth = 2.2,
  height = 4.1,
  materials,
  seed = 0,
  buildingId = 4,
}) {
  const group = new Group();
  const disposables = [];
  const instances = createInstanceBuckets();

  const hA = hashInt(seed, buildingId, 71);
  const flipSide = hA % 2 === 1 ? -1 : 1;
  const hasCommsDome = (hA >> 1) % 2 === 0;

  // Wide landscaped terrace foundation
  const podiumH = 0.36;
  addPart(group, disposables, makeBoxMeshGeo(width * 1.14, 0.18, depth * 1.14), materials.foundation);
  addPart(group, disposables, makeBoxMeshGeo(width * 1.02, 0.18, depth * 1.02), materials.frameSteel, { y: 0.18 });

  // Ground structural wing + recessed horizontal ribbon glass
  const wing1W = width * 0.64;
  const wing1D = depth * 0.78;
  const wing1H = (height - podiumH) * 0.4;
  addPart(group, disposables, makeBoxMeshGeo(wing1W, wing1H, wing1D), materials.darkShell, {
    x: flipSide * -width * 0.14, y: podiumH, z: depth * 0.04,
  });
  addPart(
    group,
    disposables,
    makeFacadeBoxGeo(wing1W + 0.03, wing1H * 0.56, wing1D * 0.84, 2.2, 2.4),
    materials.facades.modular,
    { x: flipSide * -width * 0.14, y: podiumH + wing1H * 0.22, z: depth * 0.04 }
  );

  // Exposed steel columns supporting cantilevered module
  const colH = wing1H + 0.05;
  const colGeo = new CylinderGeometry(0.06, 0.065, colH, 10);
  colGeo.translate(0, colH * 0.5, 0);
  [
    { x: flipSide * width * 0.36, z: depth * 0.3 },
    { x: flipSide * width * 0.36, z: -depth * 0.24 },
  ].forEach((c) => {
    addPart(group, disposables, colGeo.clone(), materials.brushedMetal, { x: c.x, y: podiumH, z: c.z });
  });
  disposables.push(colGeo);

  // Cantilevered Mid-Level Module
  const mod2Y = podiumH + wing1H;
  const mod2W = width * 0.78;
  const mod2D = depth * 0.74;
  const mod2H = (height - podiumH) * 0.34;
  addPart(group, disposables, makeBoxMeshGeo(mod2W, mod2H, mod2D), materials.frameSteel, {
    x: flipSide * width * 0.1, y: mod2Y, z: -depth * 0.04,
  });
  addPart(
    group,
    disposables,
    makeFacadeBoxGeo(mod2W + 0.02, mod2H * 0.62, mod2D * 0.88, 2.2, 2.2),
    materials.facades.modular,
    { x: flipSide * width * 0.1, y: mod2Y + mod2H * 0.19, z: -depth * 0.04 }
  );

  pushInstance(instances.separators, {
    x: flipSide * width * 0.1, y: mod2Y + mod2H - 0.02, z: -depth * 0.04, sx: mod2W + 0.05, sy: 0.04, sz: mod2D + 0.05,
  });
  pushInstance(instances.cornerLights, {
    x: flipSide * width * 0.1, y: mod2Y - 0.015, z: -depth * 0.04, sx: mod2W * 0.94, sy: 0.026, sz: mod2D * 0.9,
  });

  // Simple raised rooftop pod + cooling louver bank (no tall spire on low-rise)
  const mod3Y = mod2Y + mod2H;
  const mod3W = width * 0.42;
  const mod3D = depth * 0.5;
  const mod3H = (height - podiumH) * 0.22;
  addPart(group, disposables, makeFacadeBoxGeo(mod3W, mod3H, mod3D, 1.8, 2.0), materials.facades.modular, {
    x: flipSide * -width * 0.05, y: mod3Y, z: -depth * 0.06,
  });
  pushInstance(instances.separators, {
    x: flipSide * -width * 0.05, y: mod3Y + mod3H, z: -depth * 0.06, sx: mod3W + 0.04, sy: 0.04, sz: mod3D + 0.04,
  });

  for (let i = 0; i < 3; i += 1) {
    pushInstance(instances.louvers, {
      x: flipSide * (width * 0.24 + i * 0.16), y: mod3Y, z: -depth * 0.04, sx: 0.1, sy: 0.2, sz: 0.42,
    });
  }

  if (hasCommsDome) {
    const domeGeo = new CylinderGeometry(0.12, 0.2, 0.18, 12);
    domeGeo.translate(0, 0.09, 0);
    addPart(group, disposables, domeGeo, materials.softGlow, {
      x: flipSide * -width * 0.05, y: mod3Y + mod3H + 0.04, z: -depth * 0.06, cast: false,
    });
  }

  group.userData = { prototypeId: "modular", disposables, instances };
  return group;
}

/**
 * 5. Futuristic Landmark Tower (Richest architectural detail)
 * Wide stepped octagonal plaza foundation, deeply recessed mid-tower sky-deck,
 * exoskeleton ribs, faceted pyramidal crown steps, mechanical collars & pinnacle spire.
 */
export function createFuturisticLandmarkTower({
  width = 2.5,
  depth = 2.5,
  height = 10.2,
  materials,
  seed = 0,
  buildingId = 5,
}) {
  const group = new Group();
  const disposables = [];
  const instances = createInstanceBuckets();
  const span = Math.min(width, depth);

  const hA = hashInt(seed, buildingId, 97);
  const ribTwist = hA % 2 === 1 ? Math.PI * 0.25 : 0;

  // Monumental wide octagonal plaza foundation
  const podiumH = 0.64;
  const plinth1 = new CylinderGeometry(span * 0.72, span * 0.78, 0.26, 8);
  plinth1.translate(0, 0.13, 0);
  addPart(group, disposables, plinth1, materials.foundation);

  const plinth2 = new CylinderGeometry(span * 0.58, span * 0.66, 0.36, 8);
  plinth2.translate(0, 0.18, 0);
  addPart(group, disposables, plinth2, materials.frameSteel, { y: 0.26 });

  const baseRing = new CylinderGeometry(span * 0.6, span * 0.6, 0.038, 8);
  baseRing.translate(0, 0.019, 0);
  addPart(group, disposables, baseRing, materials.floorLight, { y: podiumH - 0.04, cast: false });

  // Lower shaft -> recessed observation sky-deck -> stepped upper shaft
  const crownStartFrac = 0.77;
  const bodySpan = (height - podiumH) * crownStartFrac;
  const lowerH = bodySpan * 0.58;
  const deckH = 0.48;
  const upperH = bodySpan * 0.42 - deckH;

  const lowerCore = normalizeCurvedWallUVs(
    (() => {
      const g = new CylinderGeometry(span * 0.36, span * 0.47, lowerH, 8);
      g.translate(0, lowerH * 0.5, 0);
      return g;
    })(),
    span * 0.94,
    1.0,
    4.2
  );
  addPart(group, disposables, lowerCore, materials.facades.landmark, { y: podiumH });

  for (let i = 1; i <= 4; i += 1) {
    const frac = i / 5;
    const collarR = span * (0.475 - frac * 0.095);
    const collar = new CylinderGeometry(collarR, collarR, 0.055, 8);
    collar.translate(0, 0.0275, 0);
    addPart(group, disposables, collar, i === 3 ? materials.floorLight : materials.spandrel, {
      y: podiumH + lowerH * frac,
      cast: i !== 3,
    });
  }

  // Deeply recessed panoramic observation deck waist
  const deckY = podiumH + lowerH;
  const deckFloor = new CylinderGeometry(span * 0.43, span * 0.38, 0.14, 8);
  deckFloor.translate(0, 0.07, 0);
  addPart(group, disposables, deckFloor, materials.frameSteel, { y: deckY });

  const deckRecess = new CylinderGeometry(span * 0.28, span * 0.28, 0.22, 8);
  deckRecess.translate(0, 0.11, 0);
  addPart(group, disposables, deckRecess, materials.floorLight, { y: deckY + 0.14, cast: false });

  const deckRoof = new CylinderGeometry(span * 0.35, span * 0.43, 0.12, 8);
  deckRoof.translate(0, 0.06, 0);
  addPart(group, disposables, deckRoof, materials.frameSteel, { y: deckY + 0.36 });

  // Tapered upper shaft
  const upperY = deckY + deckH;
  const upperCore = normalizeCurvedWallUVs(
    (() => {
      const g = new CylinderGeometry(span * 0.22, span * 0.33, upperH, 8);
      g.translate(0, upperH * 0.5, 0);
      return g;
    })(),
    span * 0.66,
    0.75,
    4.2
  );
  addPart(group, disposables, upperCore, materials.facades.landmark, { y: upperY });

  // Sweeping diagonal exoskeleton ribs anchoring corner podium buttresses
  const ribH = lowerH + deckH + upperH;
  const ribSpread = span * 0.45;
  [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5].forEach((baseAngle) => {
    const angle = baseAngle + ribTwist;
    const rx = Math.cos(angle) * (ribSpread * 0.72);
    const rz = Math.sin(angle) * (ribSpread * 0.72);
    const tiltAxis = new Group();
    tiltAxis.rotation.y = -angle;
    group.add(tiltAxis);

    const ribGeo = makeBoxMeshGeo(0.11, ribH * 1.02, 0.16);
    addPart(tiltAxis, disposables, ribGeo, materials.brushedMetal, {
      x: ribSpread * 0.92,
      y: podiumH,
      z: 0,
      rz: 0.088,
    });

    addPart(group, disposables, makeBoxMeshGeo(0.24, 0.38, 0.24), materials.frameSteel, {
      x: rx * 1.28,
      y: podiumH - 0.16,
      z: rz * 1.28,
      ry: -angle,
    });

    pushInstance(instances.cornerLights, {
      x: rx * 1.38, y: podiumH - 0.16, z: rz * 1.38, sx: 0.032, sy: 0.36, sz: 0.032, ry: -angle,
    });
  });

  // Stepped geometric faceted crown + mechanical collar + pinnacle spire
  let crownY = upperY + upperH;
  const crownSteps = [
    { rt: span * 0.24, rb: span * 0.28, h: 0.26, mat: materials.frameSteel },
    { rt: span * 0.17, rb: span * 0.22, h: 0.28, mat: materials.brushedMetal },
    { rt: span * 0.11, rb: span * 0.16, h: 0.24, mat: materials.darkShell },
  ];
  crownSteps.forEach((st) => {
    const cg = new CylinderGeometry(st.rt, st.rb, st.h, 8);
    cg.translate(0, st.h * 0.5, 0);
    addPart(group, disposables, cg, st.mat, { y: crownY });
    crownY += st.h;
  });

  // Tall pinnacle spire + flanking secondary antennas
  const spireH = Math.max(1.4, height - crownY);
  const spireGeo = new CylinderGeometry(0.015, 0.08, spireH, 8);
  spireGeo.translate(0, spireH * 0.5, 0);
  addPart(group, disposables, spireGeo, materials.brushedMetal, { y: crownY });

  const midRing = new CylinderGeometry(0.13, 0.13, 0.045, 8);
  midRing.translate(0, 0.0225, 0);
  addPart(group, disposables, midRing, materials.floorLight, {
    y: crownY + spireH * 0.34,
    cast: false,
  });

  addAntennaCluster(group, disposables, materials, {
    x: 0,
    y: crownY + 0.02,
    z: 0,
    count: 2,
    height: spireH * 0.48,
    spread: span * 0.28,
  });

  const tipGeo = new CylinderGeometry(0.032, 0.032, 0.09, 8);
  tipGeo.translate(0, 0.045, 0);
  addPart(group, disposables, tipGeo, materials.softGlow, {
    y: crownY + spireH,
    cast: false,
  });

  group.userData = { prototypeId: "landmark", disposables, instances };
  return group;
}

export const PROTOTYPE_BUILDERS = {
  glass: createGlassSkyscraper,
  stepped: createSteppedSkyscraper,
  fin: createVerticalFinBuilding,
  modular: createModularTechBuilding,
  landmark: createFuturisticLandmarkTower,
};
