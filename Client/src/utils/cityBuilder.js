/**
 * Procedural urban planner for DashX's miniature futuristic developer city.
 * Maps the 112 sample activity days deterministically onto coherent city districts,
 * streets, pocket parks, and the five completed architectural building styles.
 * Completely decoupled from real user profile 2D heatmaps.
 */

import {
  Color,
  Matrix4,
  Quaternion,
  Vector3,
} from "three";
import { DEMO_DAYS, PLATFORM_META } from "./homeDemoData.js";

export const CITY_SIZE = 30.4;
export const CITY_HALF = CITY_SIZE * 0.5;

export const WHITE = new Color("#ffffff");

export const PLATFORM_COLORS = {
  gh: new Color(PLATFORM_META.gh.color),
  lc: new Color(PLATFORM_META.lc.color),
  cf: new Color(PLATFORM_META.cf.color),
  thm: new Color(PLATFORM_META.thm.color),
  combined: new Color("#c084fc"),
  inactive: new Color("#211c3a"),
};

export const STYLE_LABELS = {
  landmark: "Futuristic Landmark",
  stepped: "Stepped Skyscraper",
  glass: "Glass Skyscraper",
  fin: "Vertical-Fin Tower",
  modular: "Modular Tech Hub",
  empty: "Pocket Plaza",
};

/**
 * Generates the 112 urban building lots + 12 pocket-park plazas across 16 distinct city blocks
 * separated by two main boulevards and four cross streets.
 */
function buildUrbanLots() {
  const lots = [];
  const parks = [];

  // 4 Central Downtown Blocks ([+-1.3 .. +-6.5], 2x2 large skyscraper lots each = 16 lots)
  const innerCenters = [2.65, 5.15];
  [-1, 1].forEach((sx) => {
    [-1, 1].forEach((sz) => {
      innerCenters.forEach((cx, ix) => {
        innerCenters.forEach((cz, iz) => {
          const x = sx * cx;
          const z = sz * cz;
          lots.push({
            x,
            z,
            zone: "central",
            maxFootprint: 1.78,
            distScore: Math.hypot(x, z),
            isHeroCorner: ix === 0 && iz === 0,
          });
        });
      });
    });
  });

  // 12 Outer District Blocks arranged around the 4 sides of downtown (8 lots + 1 park each)
  const innerTriple = [-5.55, -3.9, -2.25];
  const innerTriplePos = [2.25, 3.9, 5.55];
  const outerTripleNeg = [-12.65, -10.8, -8.95];
  const outerTriplePos = [8.95, 10.8, 12.65];

  const blocks = [
    // West / Left District (GitHub Quarter - 3 blocks = 24 lots)
    { xs: outerTripleNeg, zs: innerTriple, zone: "gh", parkIdx: 4 },
    { xs: outerTripleNeg, zs: innerTriplePos, zone: "gh", parkIdx: 1 },
    { xs: outerTripleNeg, zs: outerTriplePos, zone: "gh", parkIdx: 7 },
    // East / Right District (LeetCode Quarter - 3 blocks = 24 lots)
    { xs: outerTriplePos, zs: innerTriple, zone: "lc", parkIdx: 7 },
    { xs: outerTriplePos, zs: innerTriplePos, zone: "lc", parkIdx: 4 },
    { xs: outerTriplePos, zs: outerTripleNeg, zone: "lc", parkIdx: 1 },
    // North / Rear District (Codeforces Sector - 3 blocks = 24 lots)
    { xs: innerTriple, zs: outerTripleNeg, zone: "cf", parkIdx: 3 },
    { xs: innerTriplePos, zs: outerTripleNeg, zone: "cf", parkIdx: 5 },
    { xs: outerTripleNeg, zs: outerTripleNeg, zone: "cf", parkIdx: 4 },
    // South / Front District (TryHackMe Sector - 3 blocks = 24 lots)
    { xs: innerTriple, zs: outerTriplePos, zone: "thm", parkIdx: 5 },
    { xs: innerTriplePos, zs: outerTriplePos, zone: "thm", parkIdx: 3 },
    { xs: outerTriplePos, zs: outerTriplePos, zone: "thm", parkIdx: 4 },
  ];

  blocks.forEach((b) => {
    let cellCounter = 0;
    b.xs.forEach((x) => {
      b.zs.forEach((z) => {
        if (cellCounter === b.parkIdx) {
          parks.push({ x, z, zone: b.zone });
        } else {
          lots.push({
            x,
            z,
            zone: b.zone,
            maxFootprint: 1.36,
            distScore: Math.hypot(x, z),
            isHeroCorner: false,
          });
        }
        cellCounter += 1;
      });
    });
  });

  return { lots, parks };
}

/**
 * Generates static urban infrastructure (block sidewalk pads, lane dashes, streetlights)
 * inside the 30.4 x 30.4 diorama.
 */
export function buildCityEnvironmentData() {
  const xBlocks = [
    { c: -10.8, w: 5.5 },
    { c: -3.9, w: 5.1 },
    { c: 3.9, w: 5.1 },
    { c: 10.8, w: 5.5 },
  ];
  const zBlocks = [
    { c: -10.8, d: 5.5 },
    { c: -3.9, d: 5.1 },
    { c: 3.9, d: 5.1 },
    { c: 10.8, d: 5.5 },
  ];

  const blocks = [];
  xBlocks.forEach((xb) => {
    zBlocks.forEach((zb) => {
      const isCentral = Math.abs(xb.c) < 5 && Math.abs(zb.c) < 5;
      blocks.push({ x: xb.c, z: zb.c, w: xb.w, d: xb.d, isCentral });
    });
  });

  const dashes = [];
  for (let pos = -12.6; pos <= 12.6; pos += 1.4) {
    if (Math.abs(pos) < 1.4 || Math.abs(Math.abs(pos) - 7.25) < 0.85) continue;
    dashes.push({ x: 0, z: pos, w: 0.1, d: 0.6 });
    dashes.push({ x: pos, z: 0, w: 0.6, d: 0.1 });
  }

  const streetlights = [];
  const lampOffsets = [-11.5, -8.3, -5.8, -2.0, 2.0, 5.8, 8.3, 11.5];
  lampOffsets.forEach((p, idx) => {
    if (idx % 2 === 0) {
      streetlights.push({ x: 1.42, z: p });
      streetlights.push({ x: -1.42, z: -p });
    } else {
      streetlights.push({ x: p, z: 1.42 });
      streetlights.push({ x: -p, z: -1.42 });
    }
  });

  return { blocks, dashes, streetlights };
}

function assignBuildingStyle(day, lot, seed) {
  if (day.total === 0) return "empty";

  // Landmark towers kept rare on prominent downtown plaza corners
  if (lot.isHeroCorner && day.total >= 15) return "landmark";

  // High-activity skyscrapers: balanced mix of Stepped, Glass & tall Vertical-Fin
  if (day.total >= 12) {
    const pick = seed % 5;
    if (pick === 0) return "fin";
    if (pick === 1 || pick === 3) return "stepped";
    return "glass";
  }

  // Medium-activity offices: balanced mix of Vertical-Fin, Stepped, Glass & Modular
  if (day.total >= 6) {
    const pick = seed % 4;
    if (pick === 0) return "fin";
    if (pick === 1) return "stepped";
    if (pick === 2) return "glass";
    return "modular";
  }

  // Low-activity small buildings: compact Modular Tech Hubs & restrained Vertical-Fin
  return seed % 3 === 0 ? "fin" : "modular";
}

/**
 * Maps the 112 sample activity days deterministically onto urban lots with balanced
 * footprints preserving visible streets and inter-building separation.
 */
export function buildCityBuildings() {
  const { lots, parks } = buildUrbanLots();

  const sortedByTotal = [...DEMO_DAYS].sort((a, b) => b.total - a.total || b.id - a.id);
  const centralLots = lots
    .filter((l) => l.zone === "central")
    .sort((a, b) => a.distScore - b.distScore);

  const centralDays = sortedByTotal.slice(0, centralLots.length);
  const centralDayIds = new Set(centralDays.map((d) => d.id));

  const remainingDays = DEMO_DAYS.filter((d) => !centralDayIds.has(d.id));
  const districtPools = {
    gh: [],
    lc: [],
    cf: [],
    thm: [],
  };

  const unassigned = [...remainingDays];
  const zoneKeys = ["gh", "lc", "cf", "thm"];

  for (let pass = 0; pass < 3; pass += 1) {
    zoneKeys.forEach((zk) => {
      unassigned.sort((a, b) => b[zk] - a[zk] || b.total - a.total);
      while (districtPools[zk].length < 24 && unassigned.length > 0) {
        const candidate = unassigned[0];
        if (pass === 0 && candidate[zk] < 3) break;
        if (pass === 1 && candidate[zk] === 0) break;
        districtPools[zk].push(unassigned.shift());
      }
    });
  }
  while (unassigned.length > 0) {
    const smallestZone = zoneKeys.reduce((best, z) =>
      districtPools[z].length < districtPools[best].length ? z : best
    , "gh");
    districtPools[smallestZone].push(unassigned.shift());
  }

  const assignments = [];
  centralDays.forEach((day, idx) => {
    assignments.push({ day, lot: centralLots[idx] });
  });

  zoneKeys.forEach((zk) => {
    const zLots = lots
      .filter((l) => l.zone === zk)
      .sort((a, b) => a.distScore - b.distScore);
    const zDays = [...districtPools[zk]].sort((a, b) => b.total - a.total || a.id - b.id);
    zDays.forEach((day, idx) => {
      assignments.push({ day, lot: zLots[idx] });
    });
  });

  assignments.sort((a, b) => a.day.id - b.day.id);

  const trees = [];
  parks.forEach((pk, idx) => {
    trees.push({ x: pk.x - 0.36, z: pk.z - 0.32, scale: 0.9 + (idx % 3) * 0.15 });
    trees.push({ x: pk.x + 0.34, z: pk.z + 0.28, scale: 0.78 + ((idx + 1) % 3) * 0.14 });
  });

  [-13.1, 13.1].forEach((edge, i) => {
    trees.push({ x: edge, z: 2.0, scale: 0.88 + i * 0.08 });
    trees.push({ x: edge, z: -2.0, scale: 0.92 - i * 0.06 });
  });

  const dummyMat = new Matrix4();
  const quat = new Quaternion();
  const pos = new Vector3();
  const scl = new Vector3();

  const buildings = assignments.map(({ day, lot }) => {
    const seed = (day.id * 53 + day.weekIndex * 19 + day.dayIndex * 11) % 100;
    const isInactive = day.total === 0;
    const styleKey = assignBuildingStyle(day, lot, seed);
    const nominalHeight = computeBuildingHeight(day, "all", lot.zone);

    // Maintain crisp alley separation & street setbacks even with wider podiums
    const baseRatio =
      styleKey === "landmark"
        ? 0.64
        : styleKey === "modular"
          ? 0.67
          : 0.59 + (seed % 5) * 0.022;

    const fpScale = lot.maxFootprint * baseRatio;
    const width = fpScale * (styleKey === "modular" && seed % 2 === 0 ? 1.12 : 0.96);
    const depth = fpScale * (styleKey === "modular" && seed % 2 === 1 ? 1.12 : 0.94);
    const rotationY = (seed % 4) * (Math.PI * 0.5);

    if (isInactive) {
      trees.push({ x: lot.x + 0.2, z: lot.z - 0.18, scale: 0.72 });
    }

    const platformKey = isInactive
      ? "inactive"
      : day.activeCount >= 2
        ? "combined"
        : day.dominant || "combined";

    return {
      id: day.id,
      day,
      lot,
      x: lot.x,
      z: lot.z,
      width,
      depth,
      rotationY,
      nominalHeight,
      styleKey,
      styleLabel: STYLE_LABELS[styleKey],
      platformKey,
      isInactive,
      seed,
    };
  });

  const treeMatrices = trees.map((t) => {
    pos.set(t.x, 0, t.z);
    quat.identity();
    scl.set(t.scale, t.scale, t.scale);
    dummyMat.compose(pos, quat, scl);
    return dummyMat.clone();
  });

  return {
    buildings,
    parks,
    trees: treeMatrices,
    environment: buildCityEnvironmentData(),
  };
}

export function computeBuildingHeight(day, filter, zone) {
  const val = filter === "all" ? day.total : day[filter];
  if (val <= 0) {
    return day.total === 0 ? 0.08 : 0.36;
  }

  const maxRef = filter === "all" ? 18 : 10;
  const norm = Math.min(1, val / maxRef);
  const centralBoost = zone === "central" && filter === "all" ? 1.15 : 0.92;
  return 0.72 + Math.pow(norm, 0.85) * 4.55 * centralBoost;
}

export function getBuildingAccentColor(day, filter) {
  const val = filter === "all" ? day.total : day[filter];
  if (val <= 0) return PLATFORM_COLORS.inactive;
  if (filter !== "all") return PLATFORM_COLORS[filter];
  if (day.activeCount >= 2) return PLATFORM_COLORS.combined;
  return PLATFORM_COLORS[day.dominant] || PLATFORM_COLORS.combined;
}
