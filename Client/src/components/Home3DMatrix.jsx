import { useEffect, useRef, useState } from "react";
import {
  ACESFilmicToneMapping,
  AmbientLight,
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  EdgesGeometry,
  HemisphereLight,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  OctahedronGeometry,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Quaternion,
  Raycaster,
  RingGeometry,
  Scene,
  ShadowMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import {
  PROTOTYPE_BUILDERS,
  createArchitecturalMaterials,
} from "../utils/buildingPrototypes";
import {
  CITY_SIZE,
  PLATFORM_COLORS,
  WHITE,
  buildCityBuildings,
  computeBuildingHeight,
} from "../utils/cityBuilder";
import { createFacadeTextureSuite } from "../utils/facadeTextures";
import { DEMO_DAYS, PLATFORM_META } from "../utils/homeDemoData";

const CAMERA_PRESETS = {
  "3d": { theta: 0.7, phi: 0.5, radius: 31.2, targetY: 1.05 },
  top: { theta: 0.0, phi: 1.48, radius: 36.5, targetY: 0.0 },
  orbit: { theta: -0.66, phi: 0.46, radius: 30.2, targetY: 1.05 },
};

function getCameraFraming(mode, w, h) {
  const base = CAMERA_PRESETS[mode] || CAMERA_PRESETS["3d"];
  const aspect = Math.max(0.75, w / Math.max(1, h));
  const isCompact = w < 520;
  const fov = w < 420 ? 39 : isCompact ? 36 : 34;
  const radiusScale = aspect < 1.55 ? Math.min(1.4, 1.55 / aspect) : 1;
  return {
    ...base,
    fov,
    radius: Number((base.radius * radiusScale).toFixed(2)),
  };
}

const SIDEWALK_Y = 0.05;
const DIM_LIGHT_COLOR = new Color("#17122c");

function supportsWebGL() {
  if (typeof window === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export default function Home3DMatrix({
  activeFilter,
  selectedDayId,
  onSelectDay,
  onDragStateChange,
  fallback = null,
}) {
  const containerRef = useRef(null);
  const mountRef = useRef(null);
  const tooltipRef = useRef(null);

  const [webglReady] = useState(supportsWebGL);
  const [cameraMode, setCameraMode] = useState("3d");
  const [isCustomAngle, setIsCustomAngle] = useState(false);
  const [hoveredDayId, setHoveredDayId] = useState(null);

  const propsRef = useRef({
    activeFilter,
    selectedDayId,
    onSelectDay,
    onDragStateChange,
  });
  const cameraControlRef = useRef(null);
  const filterRefreshRef = useRef(null);

  useEffect(() => {
    propsRef.current = { activeFilter, selectedDayId, onSelectDay, onDragStateChange };
    filterRefreshRef.current?.();
  }, [activeFilter, selectedDayId, onSelectDay, onDragStateChange]);

  const handleModeSelect = (mode) => {
    setCameraMode(mode);
    setIsCustomAngle(false);
    cameraControlRef.current?.setPreset(mode);
  };

  const handleResetView = () => {
    setCameraMode("3d");
    setIsCustomAngle(false);
    cameraControlRef.current?.setPreset("3d");
  };

  useEffect(() => {
    if (!webglReady) return undefined;
    const container = containerRef.current;
    const mount = mountRef.current;
    if (!container || !mount) return undefined;

    let renderer;
    try {
      renderer = new WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      return undefined;
    }

    const width = mount.clientWidth || 520;
    const height = mount.clientHeight || 315;
    const isCompactInit = width < 520;
    const initFraming = getCameraFraming("3d", width, height);

    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(isCompactInit ? Math.min(dpr, 1.5) : Math.min(dpr, 2));
    renderer.setSize(width, height, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    mount.innerHTML = "";
    mount.appendChild(renderer.domElement);

    const scene = new Scene();
    const camera = new PerspectiveCamera(initFraming.fov, width / height, 0.2, 160);

    // Balanced twilight architectural lighting: sky-ground hemi + crisp key shadow + purple rim
    const ambient = new AmbientLight("#bcb2f0", 0.5);
    scene.add(ambient);

    const hemi = new HemisphereLight("#8ba4f8", "#130d24", 0.78);
    scene.add(hemi);

    const shadowRes = isCompactInit ? 1024 : 1536;
    const keyLight = new DirectionalLight("#f5f3ff", 2.05);
    keyLight.position.set(19, 27, 17);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = shadowRes;
    keyLight.shadow.mapSize.height = shadowRes;
    keyLight.shadow.camera.near = 6;
    keyLight.shadow.camera.far = 75;
    keyLight.shadow.camera.left = -16.5;
    keyLight.shadow.camera.right = 16.5;
    keyLight.shadow.camera.top = 16.5;
    keyLight.shadow.camera.bottom = -16.5;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.024;
    scene.add(keyLight);

    const purpleRim = new PointLight("#c084fc", 3.1, 72, 1.35);
    purpleRim.position.set(-19, 13, -15);
    scene.add(purpleRim);

    const city = buildCityBuildings();
    const disposables = [];
    const trackGeo = (g) => {
      disposables.push(g);
      return g;
    };
    const trackMat = (m) => {
      disposables.push(m);
      return m;
    };

    // Single shared CanvasTexture facade suite across all platform material palettes
    const sharedTextures = createFacadeTextureSuite();
    disposables.push(sharedTextures);

    const palettes = {
      combined: createArchitecturalMaterials("#c084fc", { textureSuite: sharedTextures }),
      gh: createArchitecturalMaterials(PLATFORM_META.gh.color, { textureSuite: sharedTextures }),
      lc: createArchitecturalMaterials(PLATFORM_META.lc.color, { textureSuite: sharedTextures }),
      cf: createArchitecturalMaterials(PLATFORM_META.cf.color, { textureSuite: sharedTextures }),
      thm: createArchitecturalMaterials(PLATFORM_META.thm.color, { textureSuite: sharedTextures }),
      dim: createArchitecturalMaterials("#30284c", { textureSuite: sharedTextures, dimmed: true }),
    };
    Object.values(palettes).forEach((p) => disposables.push(p));

    // Diorama ground shadow catch underneath the miniature platform
    const shadowFloorGeo = trackGeo(new PlaneGeometry(46, 46));
    const shadowFloorMat = trackMat(new ShadowMaterial({ opacity: 0.48 }));
    const shadowFloor = new Mesh(shadowFloorGeo, shadowFloorMat);
    shadowFloor.rotation.x = -Math.PI * 0.5;
    shadowFloor.position.y = -0.78;
    shadowFloor.receiveShadow = true;
    scene.add(shadowFloor);

    // Two-tier miniature city foundation plinth (upper deck apron + recessed shadow reveal base)
    const plinthGeo = trackGeo(new BoxGeometry(CITY_SIZE, 0.28, CITY_SIZE));
    const plinthMat = trackMat(
      new MeshStandardMaterial({
        color: new Color("#120e24"),
        roughness: 0.72,
        metalness: 0.32,
        transparent: true,
        opacity: 0,
      })
    );
    const plinthMesh = new Mesh(plinthGeo, plinthMat);
    plinthMesh.position.y = -0.14;
    plinthMesh.receiveShadow = true;
    scene.add(plinthMesh);

    const subPlinthGeo = trackGeo(new BoxGeometry(CITY_SIZE - 1.2, 0.44, CITY_SIZE - 1.2));
    const subPlinthMat = trackMat(
      new MeshStandardMaterial({
        color: new Color("#080612"),
        roughness: 0.9,
        metalness: 0.14,
        transparent: true,
        opacity: 0,
      })
    );
    const subPlinthMesh = new Mesh(subPlinthGeo, subPlinthMat);
    subPlinthMesh.position.y = -0.5;
    scene.add(subPlinthMesh);

    const plinthEdgesGeo = trackGeo(new EdgesGeometry(plinthGeo));
    const plinthEdgesMat = trackMat(
      new LineBasicMaterial({
        color: "#c084fc",
        transparent: true,
        opacity: 0,
      })
    );
    const plinthEdges = new LineSegments(plinthEdgesGeo, plinthEdgesMat);
    plinthEdges.position.copy(plinthMesh.position);
    scene.add(plinthEdges);

    // Dark asphalt roadbed top surface
    const roadGeo = trackGeo(new PlaneGeometry(CITY_SIZE - 0.3, CITY_SIZE - 0.3));
    const roadMat = trackMat(
      new MeshStandardMaterial({
        color: new Color("#090712"),
        roughness: 0.92,
        metalness: 0.08,
        transparent: true,
        opacity: 0,
      })
    );
    const roadMesh = new Mesh(roadGeo, roadMat);
    roadMesh.rotation.x = -Math.PI * 0.5;
    roadMesh.position.y = 0.005;
    roadMesh.receiveShadow = true;
    scene.add(roadMesh);

    const plazaRingGeo = trackGeo(new RingGeometry(0.95, 1.18, 24));
    const plazaRingMat = trackMat(
      new MeshStandardMaterial({
        color: "#7c3aed",
        emissive: "#7c3aed",
        emissiveIntensity: 0.45,
        transparent: true,
        opacity: 0,
      })
    );
    const plazaRing = new Mesh(plazaRingGeo, plazaRingMat);
    plazaRing.rotation.x = -Math.PI * 0.5;
    plazaRing.position.y = 0.012;
    scene.add(plazaRing);

    const tmpMat = new Matrix4();
    const tmpQuat = new Quaternion();
    const tmpPos = new Vector3();
    const tmpScale = new Vector3();

    // 16 Raised Sidewalk City Blocks (1 InstancedMesh)
    const blockGeo = trackGeo(new BoxGeometry(1, SIDEWALK_Y, 1));
    const blockMat = trackMat(
      new MeshStandardMaterial({
        color: new Color("#ffffff"),
        roughness: 0.8,
        metalness: 0.12,
        transparent: true,
        opacity: 0,
      })
    );
    const blocksMesh = new InstancedMesh(
      blockGeo,
      blockMat,
      city.environment.blocks.length
    );
    blocksMesh.receiveShadow = true;
    const outerBlockColor = new Color("#151128");
    const centralBlockColor = new Color("#1c1736");

    city.environment.blocks.forEach((b, i) => {
      tmpPos.set(b.x, SIDEWALK_Y * 0.5, b.z);
      tmpQuat.identity();
      tmpScale.set(b.w, 1, b.d);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      blocksMesh.setMatrixAt(i, tmpMat);
      blocksMesh.setColorAt(i, b.isCentral ? centralBlockColor : outerBlockColor);
    });
    blocksMesh.instanceMatrix.needsUpdate = true;
    if (blocksMesh.instanceColor) blocksMesh.instanceColor.needsUpdate = true;
    scene.add(blocksMesh);

    // Road Lane Markings
    const dashGeo = trackGeo(new BoxGeometry(1, 0.008, 1));
    const dashMat = trackMat(
      new MeshStandardMaterial({
        color: "#433470",
        roughness: 0.8,
        transparent: true,
        opacity: 0,
      })
    );
    const dashesMesh = new InstancedMesh(
      dashGeo,
      dashMat,
      city.environment.dashes.length
    );
    city.environment.dashes.forEach((d, i) => {
      tmpPos.set(d.x, 0.01, d.z);
      tmpQuat.identity();
      tmpScale.set(d.w, 1, d.d);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      dashesMesh.setMatrixAt(i, tmpMat);
    });
    dashesMesh.instanceMatrix.needsUpdate = true;
    scene.add(dashesMesh);

    // Geometric Trees in Pocket Parks & Plazas
    const trunkGeo = trackGeo(new CylinderGeometry(0.05, 0.07, 0.24, 6));
    trunkGeo.translate(0, 0.12, 0);
    const trunkMat = trackMat(
      new MeshStandardMaterial({ color: "#2d2342", roughness: 0.9 })
    );
    const trunksMesh = new InstancedMesh(trunkGeo, trunkMat, city.trees.length);
    trunksMesh.castShadow = true;

    const foliageGeo = trackGeo(new OctahedronGeometry(0.24, 0));
    foliageGeo.translate(0, 0.42, 0);
    const foliageMat = trackMat(
      new MeshStandardMaterial({
        color: "#2f6b4f",
        roughness: 0.72,
        metalness: 0.05,
      })
    );
    const foliageMesh = new InstancedMesh(foliageGeo, foliageMat, city.trees.length);
    foliageMesh.castShadow = true;

    city.trees.forEach((mat, i) => {
      tmpPos.setFromMatrixPosition(mat);
      tmpPos.y = SIDEWALK_Y;
      tmpScale.setFromMatrixScale(mat);
      tmpQuat.identity();
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      trunksMesh.setMatrixAt(i, tmpMat);
      foliageMesh.setMatrixAt(i, tmpMat);
    });
    trunksMesh.instanceMatrix.needsUpdate = true;
    foliageMesh.instanceMatrix.needsUpdate = true;
    scene.add(trunksMesh);
    scene.add(foliageMesh);

    // Streetlights along boulevards
    const poleGeo = trackGeo(new CylinderGeometry(0.025, 0.035, 0.56, 6));
    poleGeo.translate(0, 0.28, 0);
    const poleMat = trackMat(
      new MeshStandardMaterial({ color: "#2c2445", metalness: 0.4, roughness: 0.5 })
    );
    const polesMesh = new InstancedMesh(
      poleGeo,
      poleMat,
      city.environment.streetlights.length
    );

    const lampGeo = trackGeo(new BoxGeometry(0.08, 0.04, 0.08));
    const lampMat = trackMat(
      new MeshStandardMaterial({
        color: "#c4b5fd",
        emissive: "#c084fc",
        emissiveIntensity: 0.7,
      })
    );
    const lampsMesh = new InstancedMesh(
      lampGeo,
      lampMat,
      city.environment.streetlights.length
    );

    city.environment.streetlights.forEach((sl, i) => {
      tmpPos.set(sl.x, SIDEWALK_Y, sl.z);
      tmpQuat.identity();
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      polesMesh.setMatrixAt(i, tmpMat);

      tmpPos.set(sl.x, SIDEWALK_Y + 0.56, sl.z);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      lampsMesh.setMatrixAt(i, tmpMat);
    });
    polesMesh.instanceMatrix.needsUpdate = true;
    lampsMesh.instanceMatrix.needsUpdate = true;
    scene.add(polesMesh);
    scene.add(lampsMesh);

    // Instantiate the 5 procedural building styles for active days + flat pads for inactive days
    const raycastTargets = [];
    const inactiveLots = [];
    const buildingStates = new Array(city.buildings.length);

    const detailItems = {
      fins: [],
      separators: [],
      louvers: [],
      mullions: [],
      cornerLights: [],
    };

    const upAxis = new Vector3(0, 1, 0);

    city.buildings.forEach((b) => {
      const quat = new Quaternion().setFromAxisAngle(upAxis, b.rotationY);
      const targetH = computeBuildingHeight(
        b.day,
        propsRef.current.activeFilter,
        b.lot.zone
      );

      if (b.isInactive || !PROTOTYPE_BUILDERS[b.styleKey]) {
        inactiveLots.push(b);
        buildingStates[b.id] = {
          ...b,
          quat,
          group: null,
          meshes: [],
          currentPaletteKey: "dim",
          targetPaletteKey: "dim",
          currentHeight: 0.08,
          targetHeight: targetH,
          worldMatrix: new Matrix4().compose(
            new Vector3(b.x, SIDEWALK_Y, b.z),
            quat,
            new Vector3(1, 1, 1)
          ),
          dirty: false,
        };
        return;
      }

      const initPaletteKey = b.platformKey === "inactive" ? "dim" : b.platformKey;
      const group = PROTOTYPE_BUILDERS[b.styleKey]({
        width: b.width,
        depth: b.depth,
        height: b.nominalHeight,
        materials: palettes[initPaletteKey] || palettes.combined,
        seed: b.seed,
        buildingId: b.id,
      });

      group.position.set(b.x, SIDEWALK_Y, b.z);
      group.rotation.y = b.rotationY;
      group.scale.set(1, 0.02, 1);
      scene.add(group);

      if (group.userData?.disposables) {
        disposables.push(...group.userData.disposables);
      }

      // Associate every architectural child mesh with its parent buildingId for accurate raycasting
      const meshes = [];
      group.traverse((child) => {
        if (child.isMesh) {
          child.userData.buildingId = b.id;
          child.userData.matSlot = child.material?.userData?.matSlot || null;
          meshes.push(child);
          raycastTargets.push(child);
        }
      });

      // Collect repeated facade details for scene-level InstancedMeshes
      if (group.userData?.instances) {
        Object.entries(group.userData.instances).forEach(([key, matrices]) => {
          if (!detailItems[key]) return;
          matrices.forEach((localMatrix) => {
            detailItems[key].push({
              buildingId: b.id,
              localMatrix,
              currentColor: DIM_LIGHT_COLOR.clone(),
            });
          });
        });
      }

      buildingStates[b.id] = {
        ...b,
        quat,
        group,
        meshes,
        currentPaletteKey: initPaletteKey,
        targetPaletteKey: initPaletteKey,
        currentHeight: 0.04,
        targetHeight: targetH,
        worldMatrix: new Matrix4(),
        dirty: true,
      };
    });

    // Instanced inactive landscape pads (associated cleanly with their buildingId)
    const sharedUnitBox = trackGeo(new BoxGeometry(1, 1, 1));
    if (inactiveLots.length > 0) {
      const padGeo = trackGeo(new BoxGeometry(1, 0.08, 1));
      padGeo.translate(0, 0.04, 0);
      const padMat = trackMat(
        new MeshStandardMaterial({
          color: "#161228",
          roughness: 0.85,
          metalness: 0.12,
        })
      );
      const padsMesh = new InstancedMesh(padGeo, padMat, inactiveLots.length);
      padsMesh.receiveShadow = true;
      const lookup = [];
      inactiveLots.forEach((b, i) => {
        lookup.push(b.id);
        tmpPos.set(b.x, SIDEWALK_Y, b.z);
        tmpScale.set(b.width, 1, b.depth);
        tmpMat.compose(tmpPos, buildingStates[b.id].quat, tmpScale);
        padsMesh.setMatrixAt(i, tmpMat);
      });
      padsMesh.instanceMatrix.needsUpdate = true;
      padsMesh.userData.instanceLookup = lookup;
      raycastTargets.push(padsMesh);
      scene.add(padsMesh);
    }

    // Build 5 scene-level InstancedMeshes for all repeated architectural details
    const detailMeshSpecs = [
      { key: "fins", mat: palettes.combined.brushedMetal, cast: true, receive: true },
      { key: "separators", mat: palettes.combined.frameSteel, cast: true, receive: true },
      { key: "louvers", mat: palettes.combined.frameSteel, cast: true, receive: true },
      { key: "mullions", mat: palettes.combined.spandrel, cast: true, receive: false },
      {
        key: "cornerLights",
        mat: trackMat(
          new MeshStandardMaterial({
            color: "#ffffff",
            emissive: "#ffffff",
            emissiveIntensity: 0.18,
            roughness: 0.34,
          })
        ),
        cast: false,
        receive: false,
        colored: true,
      },
    ];

    const detailBatches = [];
    detailMeshSpecs.forEach(({ key, mat, cast, receive, colored }) => {
      const items = detailItems[key];
      if (!items || items.length === 0) return;

      const instMesh = new InstancedMesh(sharedUnitBox, mat, items.length);
      instMesh.castShadow = cast;
      instMesh.receiveShadow = receive;
      instMesh.frustumCulled = false;

      const lookup = items.map((item) => item.buildingId);
      instMesh.userData.instanceLookup = lookup;

      if (colored) {
        items.forEach((item, i) => instMesh.setColorAt(i, item.currentColor));
        if (instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;
      }

      raycastTargets.push(instMesh);
      scene.add(instMesh);
      detailBatches.push({ key, instMesh, items, colored: !!colored });
    });

    // Wireframe selection highlight around hovered or selected building
    const focusGeo = trackGeo(new BoxGeometry(1, 1, 1));
    focusGeo.translate(0, 0.5, 0);
    const focusEdgesGeo = trackGeo(new EdgesGeometry(focusGeo));
    const focusEdgesMat = trackMat(
      new LineBasicMaterial({
        color: "#e9d5ff",
        transparent: true,
        opacity: 0.92,
      })
    );
    const focusBox = new LineSegments(focusEdgesGeo, focusEdgesMat);
    focusBox.visible = false;
    scene.add(focusBox);

    const applyBuildingPalette = (bState, paletteKey) => {
      if (!bState.group || bState.currentPaletteKey === paletteKey) return;
      const suite = palettes[paletteKey] || palettes.combined;
      for (let i = 0; i < bState.meshes.length; i += 1) {
        const m = bState.meshes[i];
        const slot = m.userData.matSlot;
        if (slot && suite.bySlot[slot]) {
          m.material = suite.bySlot[slot];
        }
      }
      bState.currentPaletteKey = paletteKey;
    };

    filterRefreshRef.current = () => {
      const filter = propsRef.current.activeFilter;
      for (let i = 0; i < buildingStates.length; i += 1) {
        const b = buildingStates[i];
        b.targetHeight = computeBuildingHeight(b.day, filter, b.lot.zone);
        const val = filter === "all" ? b.day.total : b.day[filter];
        if (b.isInactive || val <= 0) {
          b.targetPaletteKey = "dim";
        } else if (filter === "all") {
          b.targetPaletteKey = b.platformKey === "inactive" ? "dim" : b.platformKey;
        } else {
          b.targetPaletteKey = filter;
        }
        b.dirty = true;
      }
    };

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let activePresetMode = "3d";
    let isCustomViewAngle = false;

    const cam = {
      theta: initFraming.theta,
      phi: initFraming.phi,
      radius: initFraming.radius,
      targetY: initFraming.targetY,
      goalTheta: initFraming.theta,
      goalPhi: initFraming.phi,
      goalRadius: initFraming.radius,
      goalTargetY: initFraming.targetY,
      dragging: false,
      downX: 0,
      downY: 0,
      lastX: 0,
      lastY: 0,
      movedPx: 0,
      maxPointers: 0,
      lastPinchDist: 0,
    };

    cameraControlRef.current = {
      setPreset: (mode) => {
        activePresetMode = mode;
        isCustomViewAngle = false;
        const w = mount.clientWidth || width;
        const h = mount.clientHeight || height;
        const p = getCameraFraming(mode, w, h);
        cam.goalTheta = p.theta;
        cam.goalPhi = p.phi;
        cam.goalRadius = p.radius;
        cam.goalTargetY = p.targetY;
      },
    };

    const raycaster = new Raycaster();
    const pointerNdc = new Vector2(-99, -99);
    const scratchColor = new Color();
    const composedDetailMat = new Matrix4();
    const activePointers = new Map();
    let localHoverId = null;

    const getPinchDistance = () => {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return 0;
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    };

    const updateTooltipPosition = (clientX, clientY) => {
      const tip = tooltipRef.current;
      const box = container.getBoundingClientRect();
      if (!tip || !box.width || !box.height) return;
      const relX = clientX - box.left;
      const relY = clientY - box.top;
      const tipW = 208;
      const tipH = 152;
      const x = Math.min(Math.max(10, relX + 14), Math.max(10, box.width - tipW - 10));
      const y = Math.min(Math.max(10, relY - tipH * 0.5), Math.max(10, box.height - tipH - 10));
      tip.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    };

    const raycastBuilding = (clientX, clientY) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);

      const hits = raycaster.intersectObjects(raycastTargets, false);
      if (hits.length === 0) return null;
      const hit = hits[0];
      if (hit.object.userData?.instanceLookup && hit.instanceId !== undefined) {
        return hit.object.userData.instanceLookup[hit.instanceId] ?? null;
      }
      return hit.object.userData?.buildingId ?? null;
    };

    const dom = renderer.domElement;

    const onPointerDown = (e) => {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      cam.maxPointers = Math.max(cam.maxPointers, activePointers.size);
      dom.setPointerCapture?.(e.pointerId);

      if (activePointers.size === 2) {
        cam.lastPinchDist = getPinchDistance();
        cam.movedPx = 99;
        return;
      }

      cam.dragging = true;
      cam.downX = e.clientX;
      cam.downY = e.clientY;
      cam.lastX = e.clientX;
      cam.lastY = e.clientY;
      cam.movedPx = 0;
      cam.maxPointers = 1;

      if (e.pointerType !== "touch") {
        propsRef.current.onDragStateChange?.(true);
        dom.style.cursor = "grabbing";
      }
    };

    const onPointerMove = (e) => {
      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      // Two-finger pinch-to-zoom on touch screens
      if (activePointers.size === 2) {
        const dist = getPinchDistance();
        if (cam.lastPinchDist > 0 && dist > 0) {
          const delta = dist - cam.lastPinchDist;
          cam.goalRadius = Math.max(18, Math.min(54, cam.goalRadius - delta * 0.09));
          isCustomViewAngle = true;
          setIsCustomAngle(true);
        }
        cam.lastPinchDist = dist;
        return;
      }

      if (cam.dragging && activePointers.size === 1) {
        const dx = e.clientX - cam.lastX;
        const dy = e.clientY - cam.lastY;
        cam.lastX = e.clientX;
        cam.lastY = e.clientY;
        cam.movedPx += Math.hypot(dx, dy);

        if (cam.movedPx > 5) {
          cam.goalTheta -= dx * 0.0078;
          cam.goalPhi = Math.max(0.24, Math.min(1.46, cam.goalPhi - dy * 0.0068));
          isCustomViewAngle = true;
          setIsCustomAngle(true);
          if (localHoverId !== null) {
            localHoverId = null;
            setHoveredDayId(null);
          }
          return;
        }
      }

      if (e.pointerType === "touch") return;

      const hitId = raycastBuilding(e.clientX, e.clientY);
      if (hitId !== null) {
        dom.style.cursor = "pointer";
        updateTooltipPosition(e.clientX, e.clientY);
        if (hitId !== localHoverId) {
          localHoverId = hitId;
          setHoveredDayId(hitId);
        }
      } else {
        dom.style.cursor = "grab";
        if (localHoverId !== null) {
          localHoverId = null;
          setHoveredDayId(null);
        }
      }
    };

    const onPointerUp = (e) => {
      activePointers.delete(e.pointerId);
      dom.releasePointerCapture?.(e.pointerId);

      if (activePointers.size === 1) {
        const remaining = Array.from(activePointers.values())[0];
        cam.lastX = remaining.x;
        cam.lastY = remaining.y;
        cam.lastPinchDist = 0;
        return;
      }

      if (!cam.dragging) return;
      cam.dragging = false;
      cam.lastPinchDist = 0;
      propsRef.current.onDragStateChange?.(false);

      const travel = Math.hypot(e.clientX - cam.downX, e.clientY - cam.downY);
      if (travel < 8 && cam.maxPointers === 1) {
        const hitId = raycastBuilding(e.clientX, e.clientY);
        if (hitId !== null) {
          propsRef.current.onSelectDay?.(hitId);
        }
      }
      cam.maxPointers = 0;
      dom.style.cursor = localHoverId !== null ? "pointer" : e.pointerType === "touch" ? "default" : "grab";
    };

    const onPointerLeave = (e) => {
      activePointers.delete(e.pointerId);
      if (activePointers.size === 0 && cam.dragging) {
        cam.dragging = false;
        propsRef.current.onDragStateChange?.(false);
      }
      localHoverId = null;
      setHoveredDayId(null);
      dom.style.cursor = "default";
    };

    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerup", onPointerUp);
    dom.addEventListener("pointercancel", onPointerUp);
    dom.addEventListener("pointerleave", onPointerLeave);

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(220, Math.floor(entry.contentRect.width));
      const h = Math.max(190, Math.floor(entry.contentRect.height));
      const framing = getCameraFraming(activePresetMode, w, h);
      const curDpr = window.devicePixelRatio || 1;

      renderer.setPixelRatio(w < 520 ? Math.min(curDpr, 1.5) : Math.min(curDpr, 2));
      camera.fov = framing.fov;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);

      if (!isCustomViewAngle) {
        cam.goalRadius = framing.radius;
      }
    });
    resizeObserver.observe(mount);

    let rafId = 0;
    let startTime = 0;
    let prevTime = 0;
    const entranceDurationMs = reducedMotion ? 0 : 1800;

    if (reducedMotion) {
      plinthMat.opacity = 1;
      subPlinthMat.opacity = 1;
      plinthEdgesMat.opacity = 0.34;
      roadMat.opacity = 1;
      blockMat.opacity = 1;
      dashMat.opacity = 0.72;
      plazaRingMat.opacity = 0.35;
    }

    const animate = (now) => {
      if (!startTime) startTime = now;
      const dt = prevTime ? Math.min(0.05, (now - prevTime) / 1000) : 0.016;
      prevTime = now;
      const elapsedMs = now - startTime;
      const smooth = reducedMotion ? 1 : 1 - Math.exp(-9 * dt);

      if (!reducedMotion && elapsedMs <= entranceDurationMs + 150) {
        const foundationT = Math.min(1, elapsedMs / 420);
        const roadT = Math.max(0, Math.min(1, (elapsedMs - 140) / 420));
        const easeF = 1 - Math.pow(1 - foundationT, 3);
        const easeR = 1 - Math.pow(1 - roadT, 3);

        plinthMat.opacity = easeF;
        subPlinthMat.opacity = easeF;
        plinthEdgesMat.opacity = easeF * 0.34;
        roadMat.opacity = easeR;
        blockMat.opacity = easeR;
        dashMat.opacity = easeR * 0.72;
        plazaRingMat.opacity = easeR * 0.35;
      } else {
        plinthMat.opacity = 1;
        subPlinthMat.opacity = 1;
        plinthEdgesMat.opacity = 0.34;
        roadMat.opacity = 1;
        blockMat.opacity = 1;
        dashMat.opacity = 0.72;
        plazaRingMat.opacity = 0.35;
      }

      cam.theta += (cam.goalTheta - cam.theta) * smooth * 0.9;
      cam.phi += (cam.goalPhi - cam.phi) * smooth * 0.9;
      cam.radius += (cam.goalRadius - cam.radius) * smooth * 0.9;
      cam.targetY += (cam.goalTargetY - cam.targetY) * smooth * 0.9;

      const cosPhi = Math.cos(cam.phi);
      camera.position.set(
        cam.radius * Math.sin(cam.theta) * cosPhi,
        cam.radius * Math.sin(cam.phi) + 0.4,
        cam.radius * Math.cos(cam.theta) * cosPhi
      );
      camera.lookAt(0, cam.targetY, 0);

      const hasHover = localHoverId !== null;
      const selectedId = propsRef.current.selectedDayId;
      const filter = propsRef.current.activeFilter;
      const inEntrance = !reducedMotion && elapsedMs < entranceDurationMs + 120;
      const lightProgress = reducedMotion
        ? 1
        : Math.max(0, Math.min(1, (elapsedMs - 850) / 800));

      let anyHeightUpdated = false;

      for (let i = 0; i < buildingStates.length; i += 1) {
        const b = buildingStates[i];
        if (!b.group) continue;

        let riseProgress = 1;
        if (!reducedMotion && elapsedMs < entranceDurationMs) {
          let delayMs = 240;
          if (b.day.total >= 12) delayMs = 620;
          else if (b.day.total >= 6) delayMs = 430;
          const localT = Math.max(0, Math.min(1, (elapsedMs - delayMs) / 620));
          riseProgress = 1 - Math.pow(1 - localT, 3);
        }

        const isHovered = b.id === localHoverId;
        const isSelected = b.id === selectedId;
        const goalH =
          b.targetHeight * riseProgress + (isHovered ? 0.14 : isSelected ? 0.06 : 0);

        if (Math.abs(goalH - b.currentHeight) > 0.001 || inEntrance || b.dirty) {
          b.currentHeight += (goalH - b.currentHeight) * smooth;
          const scaleY = Math.max(0.015, b.currentHeight / b.nominalHeight);
          const xzPulse = isHovered ? 1.03 : 1;

          b.group.scale.set(xzPulse, scaleY, xzPulse);
          tmpPos.set(b.x, SIDEWALK_Y, b.z);
          tmpScale.set(xzPulse, scaleY, xzPulse);
          b.worldMatrix.compose(tmpPos, b.quat, tmpScale);
          b.dirty = Math.abs(goalH - b.currentHeight) > 0.001;
          anyHeightUpdated = true;
        }

        // Update building material state cleanly (only traverses on state transition)
        let desiredPalette = b.targetPaletteKey;
        if (hasHover && !isHovered) {
          desiredPalette = "dim";
        }
        applyBuildingPalette(b, desiredPalette);
      }

      // Sync instanced facade fins, separators, louvers, mullions & corner lights with parent buildings
      if (anyHeightUpdated || inEntrance || hasHover || lightProgress < 1) {
        for (let bi = 0; bi < detailBatches.length; bi += 1) {
          const { instMesh, items, colored } = detailBatches[bi];
          let matrixUpdated = false;
          let colorUpdated = false;

          for (let ii = 0; ii < items.length; ii += 1) {
            const item = items[ii];
            const b = buildingStates[item.buildingId];

            if (anyHeightUpdated || inEntrance) {
              composedDetailMat.multiplyMatrices(b.worldMatrix, item.localMatrix);
              instMesh.setMatrixAt(ii, composedDetailMat);
              matrixUpdated = true;
            }

            if (colored) {
              const val = filter === "all" ? b.day.total : b.day[filter];
              const isHovered = b.id === localHoverId;
              const isSelected = b.id === selectedId;

              if (val <= 0 || (hasHover && !isHovered)) {
                scratchColor.copy(DIM_LIGHT_COLOR);
              } else {
                const platKey = filter === "all" ? b.platformKey : filter;
                const baseCol = PLATFORM_COLORS[platKey] || PLATFORM_COLORS.combined;
                if (isHovered || isSelected) {
                  scratchColor.copy(baseCol).lerp(WHITE, isHovered ? 0.35 : 0.16);
                } else {
                  scratchColor.copy(DIM_LIGHT_COLOR).lerp(baseCol, lightProgress);
                }
              }

              if (!item.currentColor.equals(scratchColor)) {
                item.currentColor.lerp(scratchColor, Math.min(1, smooth * 1.4));
                instMesh.setColorAt(ii, item.currentColor);
                colorUpdated = true;
              }
            }
          }

          if (matrixUpdated) instMesh.instanceMatrix.needsUpdate = true;
          if (colorUpdated && instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;
        }
      }

      // Snap focus wireframe outline around hovered or selected building
      const focusId = localHoverId !== null ? localHoverId : selectedId;
      if (focusId !== null && buildingStates[focusId]) {
        const fb = buildingStates[focusId];
        focusBox.visible = true;
        focusBox.position.set(fb.x, SIDEWALK_Y, fb.z);
        focusBox.rotation.y = fb.rotationY;
        const padMult = fb.styleKey === "landmark" ? 1.48 : 1.24;
        focusBox.scale.set(
          fb.width * padMult,
          Math.max(0.18, fb.currentHeight + 0.16),
          fb.depth * padMult
        );
      } else {
        focusBox.visible = false;
      }

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("pointermove", onPointerMove);
      dom.removeEventListener("pointerup", onPointerUp);
      dom.removeEventListener("pointercancel", onPointerUp);
      dom.removeEventListener("pointerleave", onPointerLeave);
      disposables.forEach((item) => item.dispose?.());
      renderer.dispose();
    };
  }, [webglReady]);

  if (!webglReady) {
    return fallback;
  }

  const hoveredDay = hoveredDayId !== null ? DEMO_DAYS[hoveredDayId] : null;
  const hoveredBuilding =
    hoveredDayId !== null ? cityStyleLabelFallback(hoveredDayId) : null;
  const showReset = isCustomAngle || cameraMode !== "3d";

  return (
    <div className="home-3d">
      <div className="home-3d__toolbar">
        <span className="home-3d__hint mono">Drag to rotate · Pinch to zoom · Hover or tap</span>

        <div className="home-3d__cam-group" role="group" aria-label="3D camera modes">
          {[
            { id: "3d", label: "3D View" },
            { id: "top", label: "Top View" },
            { id: "orbit", label: "Orbit View" },
          ].map((mode) => (
            <button
              key={mode.id}
              type="button"
              className={`home-3d__cam-btn ${
                cameraMode === mode.id && !isCustomAngle ? "is-active" : ""
              }`}
              onClick={() => handleModeSelect(mode.id)}
            >
              {mode.label}
            </button>
          ))}

          <button
            type="button"
            className={`home-3d__cam-btn home-3d__cam-btn--reset ${
              showReset ? "is-highlighted" : ""
            }`}
            onClick={handleResetView}
            disabled={!showReset}
            title="Restore default 3D camera view"
          >
            Reset View
          </button>
        </div>
      </div>

      <div ref={containerRef} className="home-3d__stage">
        <div
          ref={mountRef}
          className="home-3d__canvas"
          aria-label="Interactive 3D futuristic developer city diorama"
        />

        <div
          ref={tooltipRef}
          className={`home-3d__tooltip ${hoveredDay ? "is-visible" : ""}`}
          role="status"
          aria-live="polite"
        >
          {hoveredDay && (
            <>
              <div className="home-3d__tooltip-head">
                <span className="home-3d__tooltip-date">{hoveredDay.dateLabel}</span>
                <span className="home-3d__tooltip-total mono">
                  Total activities: {hoveredDay.total}
                  {hoveredBuilding ? ` · ${hoveredBuilding}` : ""}
                </span>
              </div>
              <div className="home-3d__tooltip-rows">
                {["gh", "lc", "cf", "thm"].map((key) => {
                  const meta = PLATFORM_META[key];
                  return (
                    <div key={key} className="home-3d__tooltip-row">
                      <span className="home-3d__tooltip-plat">
                        <i style={{ backgroundColor: meta.color }} />
                        {meta.name}
                      </span>
                      <span className="mono">{hoveredDay[key]}</span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// Fast lookup helper for tooltip subtitle
const BUILDING_STYLE_MAP = (() => {
  const { buildings } = buildCityBuildings();
  return Object.fromEntries(buildings.map((b) => [b.id, b.styleLabel]));
})();

function cityStyleLabelFallback(id) {
  return BUILDING_STYLE_MAP[id] || null;
}
