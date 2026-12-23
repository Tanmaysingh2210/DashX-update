/**
 * Procedural CanvasTexture generator for DashX architectural building facades.
 * Produces paired diffuse (map), roughness (roughnessMap), and selective
 * illumination (emissiveMap) textures tailored to each building style.
 */

import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from "three";

const DEFAULT_WIDTH = 512;
const DEFAULT_HEIGHT = 512;

function createCanvasPair(w = DEFAULT_WIDTH, h = DEFAULT_HEIGHT) {
  if (typeof document === "undefined") return null;
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = w;
  colorCanvas.height = h;

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = w;
  roughCanvas.height = h;

  const emissiveCanvas = document.createElement("canvas");
  emissiveCanvas.width = w;
  emissiveCanvas.height = h;

  return {
    colorCtx: colorCanvas.getContext("2d"),
    roughCtx: roughCanvas.getContext("2d"),
    emissiveCtx: emissiveCanvas.getContext("2d"),
    colorCanvas,
    roughCanvas,
    emissiveCanvas,
  };
}

function finalizeTexture(canvas, { isColor = false, repeatX = 1, repeatY = 1 } = {}) {
  const tex = new CanvasTexture(canvas);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  if (isColor) {
    tex.colorSpace = SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Curated selective window pattern (intentional clusters, never random pixel noise).
 */
function isWindowIlluminated(style, col, row, cols, rows) {
  if (style === "glass") {
    // Upper sky-lobby & curated multi-bay office bands
    if (row === rows - 2 || row === Math.floor(rows * 0.45)) return col % 3 !== 2;
    return ((row * 3 + col) % 7 === 0) || ((row % 4 === 1) && col >= 1 && col <= cols - 2 && col % 2 === 1);
  }
  if (style === "stepped") {
    // Warm architectural terrace & corner atrium bays
    if (row === rows - 1 || row === Math.floor(rows * 0.6)) return col >= Math.floor(cols * 0.35);
    return (row % 3 === 0 && (col === 1 || col === 2)) || (row % 5 === 2 && col >= cols - 2);
  }
  if (style === "fin") {
    // Vertical bay rhythm visible cleanly between protruding fins
    if (row >= Math.floor(rows * 0.55) && row <= Math.floor(rows * 0.72)) return col % 2 === 0;
    return (row + col * 2) % 6 === 0;
  }
  if (style === "modular") {
    // Horizontal ribbon spans on upper engineering levels
    if (row === rows - 1) return col < cols - 1;
    return row % 2 === 1 && col >= 1 && col <= cols - 2;
  }
  // landmark
  if (row === Math.floor(rows * 0.5) || row === rows - 1 || row === rows - 2) return true;
  return (row % 3 === 1) && (col === 1 || col === cols - 2 || col === Math.floor(cols * 0.5));
}

function generateStyleMaps(style, config) {
  const pair = createCanvasPair(512, 512);
  if (!pair) return null;

  const { colorCtx, roughCtx, emissiveCtx, colorCanvas, roughCanvas, emissiveCanvas } = pair;
  const { cols, rows, spandrelRatio, mullionRatio, hasFloorBand, repeatX, repeatY } = config;
  const W = 512;
  const H = 512;

  // Base frame background (matte dark slate-navy, zero glow)
  colorCtx.fillStyle = "#0a0915";
  colorCtx.fillRect(0, 0, W, H);

  roughCtx.fillStyle = "#c8c8c8"; // High roughness (~0.78) on structural frame/spandrels
  roughCtx.fillRect(0, 0, W, H);

  emissiveCtx.fillStyle = "#000000";
  emissiveCtx.fillRect(0, 0, W, H);

  const cellW = W / cols;
  const cellH = H / rows;
  const mullionW = Math.max(4, cellW * mullionRatio);
  const spandrelH = Math.max(6, cellH * spandrelRatio);
  const paneW = cellW - mullionW;
  const paneH = cellH - spandrelH;

  for (let r = 0; r < rows; r += 1) {
    const y0 = r * cellH;
    const paneY = y0 + spandrelH * 0.55;

    // Thin metallic separator trim along top of each horizontal floor division
    colorCtx.fillStyle = style === "fin" ? "#4e4675" : "#3a335c";
    colorCtx.fillRect(0, y0, W, Math.max(2, spandrelH * 0.16));
    roughCtx.fillStyle = "#585858"; // Slightly metallic sheen on thin separator
    roughCtx.fillRect(0, y0, W, Math.max(2, spandrelH * 0.16));

    // Hairline illuminated floor band for curtain-wall glass & landmark styles (restrained)
    if (hasFloorBand && (r % 2 === 0 || style === "glass")) {
      const bandAlpha = style === "glass" ? (r % 2 === 0 ? 0.72 : 0.34) : 0.58;
      emissiveCtx.fillStyle = `rgba(255, 255, 255, ${bandAlpha})`;
      emissiveCtx.fillRect(0, y0 + Math.max(2, spandrelH * 0.2), W, Math.max(3, spandrelH * 0.2));
      colorCtx.fillStyle = `rgba(210, 185, 255, ${bandAlpha * 0.38})`;
      colorCtx.fillRect(0, y0 + Math.max(2, spandrelH * 0.2), W, Math.max(3, spandrelH * 0.2));
    }

    for (let c = 0; c < cols; c += 1) {
      const x0 = c * cellW + mullionW * 0.5;
      const lit = isWindowIlluminated(style, c, r, cols, rows);

      // Architectural glass gradient: deep navy sky reflection top -> rich dark bottom
      const grad = colorCtx.createLinearGradient(x0, paneY, x0, paneY + paneH);
      if (lit) {
        grad.addColorStop(0, "#352c64");
        grad.addColorStop(1, "#1c173d");
      } else {
        grad.addColorStop(0, "#202e63");
        grad.addColorStop(0.5, "#121a3c");
        grad.addColorStop(1, "#0b1026");
      }
      colorCtx.fillStyle = grad;
      colorCtx.fillRect(x0, paneY, paneW, paneH);

      // Crisp upper pane glass reflection catchline
      colorCtx.fillStyle = lit ? "rgba(225, 210, 255, 0.3)" : "rgba(145, 175, 245, 0.2)";
      colorCtx.fillRect(x0, paneY, paneW, Math.max(2, paneH * 0.12));

      // Glossy low roughness (~0.12) inside glass panes vs matte structural mullions
      roughCtx.fillStyle = "#1e1e1e";
      roughCtx.fillRect(x0, paneY, paneW, paneH);

      // Selective window illumination mask (restrained soft vertical gradient, zero neon blowout)
      if (lit) {
        const emGrad = emissiveCtx.createLinearGradient(x0, paneY, x0, paneY + paneH);
        emGrad.addColorStop(0, "rgba(255, 255, 255, 0.68)");
        emGrad.addColorStop(1, "rgba(255, 255, 255, 0.28)");
        emissiveCtx.fillStyle = emGrad;
        emissiveCtx.fillRect(x0 + 1, paneY + 1, Math.max(2, paneW - 2), Math.max(2, paneH - 2));
      }
    }
  }

  const map = finalizeTexture(colorCanvas, { isColor: true, repeatX, repeatY });
  const roughnessMap = finalizeTexture(roughCanvas, { isColor: false, repeatX, repeatY });
  const emissiveMap = finalizeTexture(emissiveCanvas, { isColor: false, repeatX, repeatY });

  return { map, roughnessMap, emissiveMap };
}

const STYLE_CONFIGS = {
  glass: { cols: 6, rows: 8, spandrelRatio: 0.2, mullionRatio: 0.11, hasFloorBand: true, repeatX: 1, repeatY: 1 },
  stepped: { cols: 5, rows: 7, spandrelRatio: 0.22, mullionRatio: 0.14, hasFloorBand: false, repeatX: 1, repeatY: 1 },
  fin: { cols: 4, rows: 6, spandrelRatio: 0.24, mullionRatio: 0.18, hasFloorBand: false, repeatX: 1, repeatY: 1 },
  modular: { cols: 6, rows: 3, spandrelRatio: 0.28, mullionRatio: 0.12, hasFloorBand: false, repeatX: 1, repeatY: 1 },
  landmark: { cols: 8, rows: 10, spandrelRatio: 0.2, mullionRatio: 0.13, hasFloorBand: true, repeatX: 1, repeatY: 1 },
};

export function createFacadeTextureSuite() {
  const textures = [];
  const styles = {};

  Object.entries(STYLE_CONFIGS).forEach(([key, cfg]) => {
    const maps = generateStyleMaps(key, cfg);
    if (maps) {
      styles[key] = maps;
      textures.push(maps.map, maps.roughnessMap, maps.emissiveMap);
    }
  });

  return {
    styles,
    dispose() {
      textures.forEach((t) => t.dispose());
    },
  };
}
