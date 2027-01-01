// Minimal ambient types for imagetracerjs (UMD, Unlicense).
// Only the APIs used by src/lib/svg-vectorizer are declared.
declare module "imagetracerjs" {
  export interface TracerColor {
    r: number;
    g: number;
    b: number;
    a: number;
  }

  export interface TracerSegment {
    type: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    x3?: number;
    y3?: number;
  }

  export interface TracerPath {
    isholepath?: boolean;
    holechildren?: number[];
    segments: TracerSegment[];
  }

  export interface TraceData {
    width: number;
    height: number;
    palette: TracerColor[];
    layers: TracerPath[][];
  }

  export interface TracerOptions {
    ltres?: number;
    qtres?: number;
    pathomit?: number;
    rightangleenhance?: boolean;
    colorsampling?: number;
    numberofcolors?: number;
    mincolorratio?: number;
    colorquantcycles?: number;
    layering?: number;
    strokewidth?: number;
    linefilter?: boolean;
    scale?: number;
    roundcoords?: number;
    viewbox?: boolean;
    desc?: boolean;
    lcpr?: number;
    qcpr?: number;
    blurradius?: number;
    blurdelta?: number;
    pal?: TracerColor[];
  }

  interface ImageTracerApi {
    imagedataToTracedata(
      imageData: { width: number; height: number; data: Uint8ClampedArray | number[] },
      options?: TracerOptions | string,
    ): TraceData;
    svgpathstring(tracedata: TraceData, layerNumber: number, pathNumber: number, options: TracerOptions): string;
    roundtodec(val: number, p: number): number;
    optionpresets: Record<string, TracerOptions>;
    versionnumber: string;
  }
  const ImageTracer: ImageTracerApi;
  export default ImageTracer;
}
