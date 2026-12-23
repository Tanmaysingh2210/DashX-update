import { useEffect, useRef, useState } from "react";
import {
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  EdgesGeometry,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Raycaster,
  Scene,
  ShadowMaterial,
  Vector2,
  WebGLRenderer,
} from "three";
import {
  PROTOTYPE_BUILDERS,
  PROTOTYPE_CATALOG,
  createArchitecturalMaterials,
} from "../utils/buildingPrototypes";

const GALLERY_LAYOUT = [
  { id: "modular", x: -6.8, z: 0.7 },
  { id: "fin", x: -3.4, z: -0.3 },
  { id: "landmark", x: 0.0, z: -0.55 },
  { id: "stepped", x: 3.55, z: -0.05 },
  { id: "glass", x: 6.95, z: 0.6 },
];

const ACCENT_SWATCHES = [
  { id: "violet", label: "DashX Violet", hex: "#c084fc" },
  { id: "gh", label: "GitHub", hex: "#7bdb80" },
  { id: "lc", label: "LeetCode", hex: "#ffb867" },
  { id: "cf", label: "Codeforces", hex: "#38bdf8" },
  { id: "thm", label: "TryHackMe", hex: "#e05252" },
];

const SHOWCASE_VIEWS = {
  showcase: { theta: 0.36, phi: 0.38, radius: 22.8, targetY: 4.1 },
  elevation: { theta: 0.0, phi: 0.16, radius: 22.4, targetY: 4.2 },
  profile: { theta: 1.05, phi: 0.34, radius: 21.8, targetY: 4.0 },
};

function supportsWebGL() {
  if (typeof window === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export default function BuildingShowcase3D({ onDragStateChange }) {
  const mountRef = useRef(null);
  const [webglReady] = useState(supportsWebGL);
  const [selectedId, setSelectedId] = useState(null);
  const [hoveredId, setHoveredId] = useState(null);
  const [viewMode, setViewMode] = useState("showcase");
  const [isOrbited, setIsOrbited] = useState(false);
  const [accentHex, setAccentHex] = useState("#c084fc");
  const [seedVariant, setSeedVariant] = useState(0);

  const camControlRef = useRef(null);
  const matRef = useRef(null);
  const rebuildGalleryRef = useRef(null);
  const dragCallbackRef = useRef(onDragStateChange);
  const uiStateRef = useRef({ selectedId, viewMode });

  useEffect(() => {
    dragCallbackRef.current = onDragStateChange;
    uiStateRef.current = { selectedId, viewMode };
  }, [onDragStateChange, selectedId, viewMode]);

  useEffect(() => {
    matRef.current?.setAccent(accentHex);
  }, [accentHex]);

  useEffect(() => {
    rebuildGalleryRef.current?.(seedVariant);
  }, [seedVariant]);

  const handleSelectPrototype = (id) => {
    const next = selectedId === id ? null : id;
    setSelectedId(next);
    setIsOrbited(false);
    camControlRef.current?.focusPrototype(next, viewMode);
  };

  const handleViewChange = (mode) => {
    setViewMode(mode);
    setIsOrbited(false);
    camControlRef.current?.focusPrototype(selectedId, mode);
  };

  const handleReset = () => {
    setSelectedId(null);
    setViewMode("showcase");
    setIsOrbited(false);
    camControlRef.current?.focusPrototype(null, "showcase");
  };

  useEffect(() => {
    if (!webglReady) return undefined;
    const mount = mountRef.current;
    if (!mount) return undefined;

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

    const width = mount.clientWidth || 540;
    const height = mount.clientHeight || 320;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    mount.innerHTML = "";
    mount.appendChild(renderer.domElement);

    const scene = new Scene();
    const camera = new PerspectiveCamera(35, width / height, 0.2, 140);

    // Architectural studio lighting revealing glass speculars, metallic fins & terrace depth
    const ambient = new AmbientLight("#d8d0ff", 1.25);
    scene.add(ambient);

    const keyLight = new DirectionalLight("#ffffff", 2.0);
    keyLight.position.set(14, 24, 18);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 4;
    keyLight.shadow.camera.far = 65;
    keyLight.shadow.camera.left = -14;
    keyLight.shadow.camera.right = 14;
    keyLight.shadow.camera.top = 14;
    keyLight.shadow.camera.bottom = -14;
    keyLight.shadow.bias = -0.0004;
    scene.add(keyLight);

    const violetRim = new PointLight("#c084fc", 3.2, 55);
    violetRim.position.set(-14, 10, -10);
    scene.add(violetRim);

    const skyFill = new PointLight("#60a5fa", 1.8, 50);
    skyFill.position.set(14, 12, -12);
    scene.add(skyFill);

    const disposables = [];
    const materials = createArchitecturalMaterials("#c084fc");
    matRef.current = materials;

    // Ground shadow catcher
    const shadowGeo = new PlaneGeometry(40, 26);
    const shadowMat = new ShadowMaterial({ opacity: 0.48 });
    const shadowPlane = new Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI * 0.5;
    shadowPlane.position.y = -0.45;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);
    disposables.push(shadowGeo, shadowMat);

    // Dark presentation gallery plinth
    const plinthGeo = new BoxGeometry(18.6, 0.42, 6.2);
    const plinthMat = new MeshStandardMaterial({
      color: new Color("#0c0918"),
      roughness: 0.85,
      metalness: 0.18,
    });
    const plinth = new Mesh(plinthGeo, plinthMat);
    plinth.position.y = -0.21;
    plinth.receiveShadow = true;
    scene.add(plinth);
    disposables.push(plinthGeo, plinthMat);

    const plinthEdgeGeo = new EdgesGeometry(plinthGeo);
    const plinthEdgeMat = new LineBasicMaterial({
      color: "#c084fc",
      transparent: true,
      opacity: 0.28,
    });
    const plinthEdges = new LineSegments(plinthEdgeGeo, plinthEdgeMat);
    plinthEdges.position.copy(plinth.position);
    scene.add(plinthEdges);
    disposables.push(plinthEdgeGeo, plinthEdgeMat);

    // Dynamic gallery root so deterministic seed switching rebuilds cleanly with zero leaks
    const galleryRoot = new Group();
    scene.add(galleryRoot);

    const sharedUnitBox = new BoxGeometry(1, 1, 1);
    disposables.push(sharedUnitBox);

    const buildingGroups = {};
    let raycastMeshes = [];
    const padEdges = {};
    let galleryGeos = [];

    const clearGallery = () => {
      galleryRoot.clear();
      galleryGeos.forEach((g) => g.dispose?.());
      galleryGeos = [];
      raycastMeshes = [];
      Object.keys(padEdges).forEach((k) => delete padEdges[k]);
    };

    const populateGallery = (seedVal) => {
      clearGallery();

      const sceneBuckets = {
        fins: [],
        separators: [],
        louvers: [],
        mullions: [],
        cornerLights: [],
      };
      const slotOffset = new Matrix4();
      const composedMat = new Matrix4();

      GALLERY_LAYOUT.forEach((slot, slotIndex) => {
        const meta = PROTOTYPE_CATALOG.find((p) => p.id === slot.id);
        const builder = PROTOTYPE_BUILDERS[slot.id];
        if (!meta || !builder) return;

        const building = builder({
          ...meta.defaultSize,
          materials,
          seed: seedVal,
          buildingId: slotIndex + 1,
        });
        building.position.set(slot.x, 0, slot.z);
        galleryRoot.add(building);

        if (building.userData?.disposables) {
          galleryGeos.push(...building.userData.disposables);
        }

        if (building.userData?.instances) {
          slotOffset.makeTranslation(slot.x, 0, slot.z);
          Object.entries(building.userData.instances).forEach(([bucketKey, list]) => {
            if (!sceneBuckets[bucketKey]) return;
            list.forEach((localMat) => {
              composedMat.multiplyMatrices(slotOffset, localMat);
              sceneBuckets[bucketKey].push(composedMat.clone());
            });
          });
        }

        building.traverse((child) => {
          if (child.isMesh) {
            child.userData.prototypeId = slot.id;
            raycastMeshes.push(child);
          }
        });
        buildingGroups[slot.id] = { building, slot, meta };

        const padGeo = new BoxGeometry(3.1, 0.02, 3.1);
        const padEdgeGeo = new EdgesGeometry(padGeo);
        const padEdgeMat = new LineBasicMaterial({
          color: "#c084fc",
          transparent: true,
          opacity: 0.22,
        });
        const padFrame = new LineSegments(padEdgeGeo, padEdgeMat);
        padFrame.position.set(slot.x, 0.015, slot.z);
        galleryRoot.add(padFrame);
        padEdges[slot.id] = padEdgeMat;
        galleryGeos.push(padGeo, padEdgeGeo, padEdgeMat);
      });

      const instancedSpecs = [
        { key: "fins", mat: materials.brushedMetal, cast: true, receive: true },
        { key: "separators", mat: materials.frameSteel, cast: true, receive: true },
        { key: "louvers", mat: materials.frameSteel, cast: true, receive: true },
        { key: "mullions", mat: materials.spandrel, cast: true, receive: false },
        { key: "cornerLights", mat: materials.floorLight, cast: false, receive: false },
      ];

      instancedSpecs.forEach(({ key, mat, cast, receive }) => {
        const matrices = sceneBuckets[key];
        if (!matrices || matrices.length === 0) return;
        const im = new InstancedMesh(sharedUnitBox, mat, matrices.length);
        im.castShadow = cast;
        im.receiveShadow = receive;
        matrices.forEach((m, i) => im.setMatrixAt(i, m));
        im.instanceMatrix.needsUpdate = true;
        galleryRoot.add(im);
      });
    };

    rebuildGalleryRef.current = populateGallery;

    const isCoarsePointer = window.matchMedia?.("(pointer: coarse)").matches;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const cam = {
      theta: SHOWCASE_VIEWS.showcase.theta,
      phi: SHOWCASE_VIEWS.showcase.phi,
      radius: SHOWCASE_VIEWS.showcase.radius,
      targetX: 0,
      targetY: SHOWCASE_VIEWS.showcase.targetY,
      targetZ: 0,
      goalTheta: SHOWCASE_VIEWS.showcase.theta,
      goalPhi: SHOWCASE_VIEWS.showcase.phi,
      goalRadius: SHOWCASE_VIEWS.showcase.radius,
      goalTargetX: 0,
      goalTargetY: SHOWCASE_VIEWS.showcase.targetY,
      goalTargetZ: 0,
      dragging: false,
      downX: 0,
      downY: 0,
      lastX: 0,
      lastY: 0,
      movedPx: 0,
    };

    camControlRef.current = {
      focusPrototype: (protoId, mode) => {
        const base = SHOWCASE_VIEWS[mode] || SHOWCASE_VIEWS.showcase;
        if (!protoId || !buildingGroups[protoId]) {
          cam.goalTheta = base.theta;
          cam.goalPhi = base.phi;
          cam.goalRadius = base.radius;
          cam.goalTargetX = 0;
          cam.goalTargetY = base.targetY;
          cam.goalTargetZ = 0;
        } else {
          const { slot, meta } = buildingGroups[protoId];
          cam.goalTheta = base.theta + 0.14;
          cam.goalPhi = Math.max(0.22, base.phi);
          cam.goalRadius = Math.max(11.5, meta.defaultSize.height * 1.45);
          cam.goalTargetX = slot.x;
          cam.goalTargetY = meta.defaultSize.height * 0.44;
          cam.goalTargetZ = slot.z;
        }
      },
    };

    const raycaster = new Raycaster();
    const pointerNdc = new Vector2(-99, -99);
    const dom = renderer.domElement;
    let localHover = null;

    const raycastProto = (clientX, clientY) => {
      const rect = dom.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(raycastMeshes, false);
      return hits.length > 0 ? hits[0].object.userData?.prototypeId || null : null;
    };

    const onPointerDown = (e) => {
      cam.dragging = true;
      cam.downX = e.clientX;
      cam.downY = e.clientY;
      cam.lastX = e.clientX;
      cam.lastY = e.clientY;
      cam.movedPx = 0;

      if (!isCoarsePointer) {
        dragCallbackRef.current?.(true);
        dom.style.cursor = "grabbing";
        dom.setPointerCapture?.(e.pointerId);
      }
    };

    const onPointerMove = (e) => {
      if (cam.dragging && !isCoarsePointer) {
        const dx = e.clientX - cam.lastX;
        const dy = e.clientY - cam.lastY;
        cam.lastX = e.clientX;
        cam.lastY = e.clientY;
        cam.movedPx += Math.hypot(dx, dy);
        if (cam.movedPx > 4) {
          cam.goalTheta -= dx * 0.008;
          cam.goalPhi = Math.max(0.08, Math.min(1.45, cam.goalPhi - dy * 0.0065));
          setIsOrbited(true);
          return;
        }
      }
      if (isCoarsePointer) return;

      const hitId = raycastProto(e.clientX, e.clientY);
      dom.style.cursor = hitId ? "pointer" : "grab";
      if (hitId !== localHover) {
        localHover = hitId;
        setHoveredId(hitId);
      }
    };

    const onPointerUp = (e) => {
      if (!cam.dragging) return;
      cam.dragging = false;
      dragCallbackRef.current?.(false);
      dom.releasePointerCapture?.(e.pointerId);

      if (Math.hypot(e.clientX - cam.downX, e.clientY - cam.downY) < 6) {
        const hitId = raycastProto(e.clientX, e.clientY);
        if (hitId) {
          setSelectedId((prev) => {
            const next = prev === hitId ? null : hitId;
            camControlRef.current?.focusPrototype(next, uiStateRef.current.viewMode);
            return next;
          });
        }
      }
      dom.style.cursor = localHover ? "pointer" : isCoarsePointer ? "default" : "grab";
    };

    const onPointerLeave = () => {
      if (cam.dragging) {
        cam.dragging = false;
        dragCallbackRef.current?.(false);
      }
      localHover = null;
      setHoveredId(null);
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
      const w = Math.max(240, Math.floor(entry.contentRect.width));
      const h = Math.max(210, Math.floor(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(mount);

    let rafId = 0;
    let prev = 0;

    const animate = (now) => {
      const dt = prev ? Math.min(0.05, (now - prev) / 1000) : 0.016;
      prev = now;
      const smooth = reducedMotion ? 1 : 1 - Math.exp(-8.5 * dt);

      cam.theta += (cam.goalTheta - cam.theta) * smooth;
      cam.phi += (cam.goalPhi - cam.phi) * smooth;
      cam.radius += (cam.goalRadius - cam.radius) * smooth;
      cam.targetX += (cam.goalTargetX - cam.targetX) * smooth;
      cam.targetY += (cam.goalTargetY - cam.targetY) * smooth;
      cam.targetZ += (cam.goalTargetZ - cam.targetZ) * smooth;

      const cosPhi = Math.cos(cam.phi);
      camera.position.set(
        cam.targetX + cam.radius * Math.sin(cam.theta) * cosPhi,
        cam.targetY + cam.radius * Math.sin(cam.phi),
        cam.targetZ + cam.radius * Math.cos(cam.theta) * cosPhi
      );
      camera.lookAt(cam.targetX, cam.targetY, cam.targetZ);

      Object.entries(padEdges).forEach(([id, mat]) => {
        const active = id === localHover || id === uiStateRef.current.selectedId;
        mat.opacity += ((active ? 0.9 : 0.22) - mat.opacity) * smooth;
      });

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
      clearGallery();
      disposables.forEach((d) => d.dispose?.());
      materials.dispose();
      renderer.dispose();
    };
  }, [webglReady]);

  if (!webglReady) {
    return (
      <div className="home-showcase__fallback">
        WebGL is required to inspect the 3D architectural prototypes.
      </div>
    );
  }

  const activeMeta =
    PROTOTYPE_CATALOG.find((p) => p.id === (hoveredId || selectedId)) || null;

  return (
    <div className="home-showcase">
      <div className="home-3d__toolbar">
        <div className="home-showcase__swatches" aria-label="Test architectural accent and deterministic seed">
          <span className="home-3d__hint mono">Accent:</span>
          {ACCENT_SWATCHES.map((s) => (
            <button
              key={s.id}
              type="button"
              title={s.label}
              aria-label={`Set accent light to ${s.label}`}
              className={`home-showcase__swatch ${accentHex === s.hex ? "is-active" : ""}`}
              style={{ backgroundColor: s.hex }}
              onClick={() => setAccentHex(s.hex)}
            />
          ))}
          <span className="home-3d__hint mono" style={{ marginLeft: "6px" }}>Seed:</span>
          {[0, 1, 2].map((sv) => (
            <button
              key={sv}
              type="button"
              className={`home-3d__cam-btn ${seedVariant === sv ? "is-active" : ""}`}
              onClick={() => setSeedVariant(sv)}
              title={`Preview deterministic architectural variant #${sv + 1}`}
            >
              #{sv + 1}
            </button>
          ))}
        </div>

        <div className="home-3d__cam-group" role="group" aria-label="Showcase camera angles">
          {[
            { id: "showcase", label: "3/4 View" },
            { id: "elevation", label: "Elevation" },
            { id: "profile", label: "Side Angle" },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              className={`home-3d__cam-btn ${viewMode === m.id && !isOrbited ? "is-active" : ""}`}
              onClick={() => handleViewChange(m.id)}
            >
              {m.label}
            </button>
          ))}
          <button
            type="button"
            className={`home-3d__cam-btn home-3d__cam-btn--reset ${
              isOrbited || selectedId || viewMode !== "showcase" ? "is-highlighted" : ""
            }`}
            onClick={handleReset}
            disabled={!isOrbited && !selectedId && viewMode === "showcase"}
          >
            Reset
          </button>
        </div>
      </div>

      <div className="home-3d__stage">
        <div
          ref={mountRef}
          className="home-3d__canvas home-showcase__canvas"
          aria-label="Interactive 3D showcase of 5 procedural building prototypes"
        />
      </div>

      {/* Prototype selector pills */}
      <div className="home-showcase__pills" role="group" aria-label="Inspect building prototype">
        {PROTOTYPE_CATALOG.map((p, idx) => (
          <button
            key={p.id}
            type="button"
            className={`home-showcase__pill ${
              selectedId === p.id ? "is-active" : hoveredId === p.id ? "is-hovered" : ""
            }`}
            onClick={() => handleSelectPrototype(p.id)}
          >
            <span className="mono">{idx + 1}.</span> {p.name}
          </button>
        ))}
      </div>

      <div className="home-showcase__caption">
        {activeMeta ? (
          <>
            <div className="home-showcase__caption-head">
              <strong>{activeMeta.name}</strong>
              <span className="mono">{activeMeta.category}</span>
            </div>
            <p>{activeMeta.summary}</p>
          </>
        ) : (
          <p>
            Drag to orbit around all 5 architectural prototypes · Click any building or pill above to zoom in and inspect its silhouette.
          </p>
        )}
      </div>
    </div>
  );
}
