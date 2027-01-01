import ImageTracer from "imagetracerjs";
import type { TraceData, TracerOptions } from "imagetracerjs";
import {
  MAX_INPUT_BYTES,
  MAX_INPUT_SIDE,
  type PaletteColor,
  type ShapeLayer,
  type TraceSettings,
  type VectorizeOutcome,
  type VectorizerOutput,
} from "./types.ts";

export function hexOf(color: PaletteColor): string {
  const to2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${to2(color.r)}${to2(color.g)}${to2(color.b)}`;
}

function presetOptions(settings: TraceSettings, scale: number): TracerOptions {
  const base: TracerOptions = {
    // Stroke the same color as the fill to hide hairline seams between shapes.
    strokewidth: 1,
    linefilter: false,
    scale,
    roundcoords: 1,
    viewbox: false,
    desc: false,
    lcpr: 0,
    qcpr: 0,
    rightangleenhance: settings.preset === "logo" || settings.preset === "lineart",
    colorquantcycles: 3,
    mincolorratio: 0,
    layering: 0,
  };
  const colors = Math.max(2, Math.min(64, settings.maxColors));
  switch (settings.preset) {
    case "photo":
      return {
        ...base,
        colorsampling: 2,
        numberofcolors: colors,
        ltres: 0.5,
        qtres: 0.5,
        pathomit: 4,
        blurradius: settings.smoothing ? 5 : 2,
        blurdelta: 20,
      };
    case "lineart":
      return {
        ...base,
        colorsampling: 0,
        numberofcolors: Math.min(colors, 4),
        ltres: 1,
        qtres: 1,
        pathomit: 8,
        colorquantcycles: 1,
        blurradius: settings.smoothing ? 3 : 0,
        blurdelta: 20,
      };
    case "logo":
    default:
      return {
        ...base,
        colorsampling: 2,
        numberofcolors: colors,
        ltres: 1,
        qtres: 1,
        pathomit: 8,
        blurradius: settings.smoothing ? 3 : 0,
        blurdelta: 20,
      };
  }
}

export function isSupportedImageType(file: { type: string; name: string }): boolean {
  if (/^image\//i.test(file.type)) return true;
  return /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
}

export function scaledDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxSide: number,
): { traceWidth: number; traceHeight: number } {
  const capped = Math.max(16, Math.min(MAX_INPUT_SIDE, maxSide));
  const scale = Math.min(1, capped / Math.max(sourceWidth, sourceHeight));
  return {
    traceWidth: Math.max(1, Math.round(sourceWidth * scale)),
    traceHeight: Math.max(1, Math.round(sourceHeight * scale)),
  };
}

export function imageDataFromSource(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  maxSide: number,
): { imageData: ImageData; traceWidth: number; traceHeight: number } {
  const { traceWidth, traceHeight } = scaledDimensions(sourceWidth, sourceHeight, maxSide);
  const canvas = document.createElement("canvas");
  canvas.width = traceWidth;
  canvas.height = traceHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("canvas_unavailable");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, traceWidth, traceHeight);
  const imageData = ctx.getImageData(0, 0, traceWidth, traceHeight);
  return { imageData, traceWidth, traceHeight };
}

export function traceImageData(
  imageData: { width: number; height: number; data: Uint8ClampedArray | number[] },
  settings: TraceSettings,
  sourceWidth: number,
  sourceHeight: number,
): VectorizerOutput {
  const scale = 1;
  const options = presetOptions(settings, scale);
  const tracedata: TraceData = ImageTracer.imagedataToTracedata(imageData, options);
  const palette: PaletteColor[] = tracedata.palette.map((c) => ({ r: c.r, g: c.g, b: c.b, a: c.a }));
  const layersInfo: ShapeLayer[] = [];
  let totalPaths = 0;
  for (let i = 0; i < tracedata.layers.length; i++) {
    const color = palette[i] ?? { r: 0, g: 0, b: 0, a: 255 };
    const hex = hexOf(color);
    const paths = tracedata.layers[i].filter((p) => !p.isholepath).length;
    // imagetracerjs can emit empty palette layers (0 paths) — skip them so the
    // palette panel and color count only list shapes that actually exist.
    if (paths === 0) continue;
    totalPaths += paths;
    layersInfo.push({
      index: i,
      hex,
      originalHex: hex,
      alpha: color.a,
      pathCount: paths,
      transparent: color.a < 10,
    });
  }
  return {
    layers: tracedata.layers,
    palette,
    traceWidth: tracedata.width,
    traceHeight: tracedata.height,
    sourceWidth,
    sourceHeight,
    settings,
    layersInfo,
    totalPaths,
  };
}

export async function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "sync";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("decode_failed"));
      img.src = url;
    });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("empty_image");
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Full pipeline: File -> (decode, downscale, trace). Pure browser function. */
export async function vectorizeFile(file: File, settings: TraceSettings): Promise<VectorizeOutcome> {
  if (!isSupportedImageType(file)) return { ok: false, code: "unsupported_type" };
  if (file.size > MAX_INPUT_BYTES) return { ok: false, code: "too_large" };
  let img: HTMLImageElement;
  try {
    img = await loadImageFromFile(file);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    return { ok: false, code: msg === "empty_image" ? "empty_image" : "decode_failed" };
  }
  try {
    const { imageData, traceWidth, traceHeight } = imageDataFromSource(img, img.naturalWidth, img.naturalHeight, settings.maxSide);
    // Yield once so the loading state paints before the synchronous trace blocks.
    await new Promise((r) => setTimeout(r, 0));
    const output = traceImageData(imageData, settings, img.naturalWidth, img.naturalHeight);
    return { ok: true, output: { ...output, traceWidth, traceHeight } };
  } catch {
    return { ok: false, code: "trace_failed" };
  }
}

/**
 * Serialize tracedata into a grouped, editable SVG.
 * - One <g> per palette color (layer), in original paint order.
 * - Fully transparent layers are skipped.
 * - `overrides` maps layer index -> replacement hex color.
 */
export function buildSvg(
  output: VectorizerOutput,
  overrides: Record<number, string> = {},
): { svg: string; layersInfo: ShapeLayer[] } {
  const options = presetOptions(output.settings, 1);
  const used: ShapeLayer[] = [];
  const parts: string[] = [];
  for (const layer of output.layersInfo) {
    if (layer.transparent) continue;
    const fill = overrides[layer.index] ?? layer.hex;
    const paths: string[] = [];
    const pathsInLayer = output.layers[layer.index] ?? [];
    for (let p = 0; p < pathsInLayer.length; p++) {
      if (pathsInLayer[p].isholepath) continue;
      const raw = ImageTracer.svgpathstring(
        { width: output.traceWidth, height: output.traceHeight, palette: output.palette, layers: output.layers },
        layer.index,
        p,
        options,
      );
      // Keep only the geometry: fill/stroke/opacity move to the group element.
      const dMatch = / d="([\s\S]*)"\s*\/?>$/.exec(raw);
      if (!dMatch) continue;
      paths.push(`<path d="${dMatch[1]}"/>`);
    }
    if (paths.length === 0) continue;
    const alpha = layer.alpha / 255;
    const alphaAttr = alpha < 0.999 ? ` fill-opacity="${Math.round(alpha * 1000) / 1000}"` : "";
    parts.push(
      `  <g id="color-${layer.index}" fill="${fill}" stroke="${fill}" stroke-width="${options.strokewidth}"${alphaAttr}>\n    ${paths.join("\n    ")}\n  </g>`,
    );
    used.push({ ...layer, hex: fill });
  }
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${output.traceWidth}" height="${output.traceHeight}" viewBox="0 0 ${output.traceWidth} ${output.traceHeight}">`,
    ...parts,
    `</svg>`,
  ].join("\n");
  return { svg, layersInfo: used };
}
