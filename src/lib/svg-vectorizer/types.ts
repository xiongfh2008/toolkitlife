import type { TracerPath } from "imagetracerjs";

export type TracePreset = "logo" | "photo" | "lineart";

export interface TraceSettings {
  preset: TracePreset;
  maxColors: number;
  smoothing: boolean;
  maxSide: number;
}

export const DEFAULT_SETTINGS: TraceSettings = {
  preset: "logo",
  maxColors: 12,
  smoothing: false,
  maxSide: 1024,
};

export const MAX_INPUT_BYTES = 30 * 1024 * 1024;
export const MAX_INPUT_SIDE = 8192;

export interface PaletteColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface ShapeLayer {
  /** Layer (= palette) index used by tracedata and overrides. */
  index: number;
  hex: string;
  originalHex: string;
  alpha: number;
  pathCount: number;
  /** Fully transparent layers are dropped from the SVG (they paint nothing). */
  transparent: boolean;
}

export interface VectorizerOutput {
  /** imagetracerjs layers + palette; kept for re-serialization after recoloring. */
  layers: TracerPath[][];
  palette: PaletteColor[];
  traceWidth: number;
  traceHeight: number;
  sourceWidth: number;
  sourceHeight: number;
  settings: TraceSettings;
  layersInfo: ShapeLayer[];
  totalPaths: number;
}

export type VectorizeErrorCode =
  | "unsupported_type"
  | "too_large"
  | "decode_failed"
  | "empty_image"
  | "trace_failed";

export type VectorizeOutcome =
  | { ok: true; output: VectorizerOutput }
  | { ok: false; code: VectorizeErrorCode; detail?: string };

export type { TracerPath, TraceData, TracerOptions } from "imagetracerjs";
