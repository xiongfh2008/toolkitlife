/// <reference lib="webworker" />
/**
 * Web Worker shell for the 3MF → STL converter. All parsing and validation
 * runs off the main thread; cancellation = worker.terminate(). STL export is
 * done on demand in the UI from the returned geometry. No DOMParser is used
 * anywhere (the core ships its own streaming XML parser).
 */
import {
  convert3mfToTriangles,
  ThreeMfError,
  type Err3mfCode,
} from "./core";

export interface ConvertRequest {
  type: "convert";
  id: number;
  buffer: ArrayBuffer;
}

export type ConvertWorkerResponse =
  | { type: "progress"; id: number; stage: string; pct: number }
  | {
      type: "done";
      id: number;
      info: import("./core").ThreeMfInfo;
      bbox: { min: [number, number, number]; max: [number, number, number] };
      /** Export geometry in mm (9 floats per triangle), for preview + STL export. */
      triangles: Float32Array;
    }
  | { type: "error"; id: number; code: Err3mfCode | "unknown_error"; message: string };

const post = (msg: ConvertWorkerResponse, transfer?: Transferable[]): void => {
  (self as unknown as Worker).postMessage(msg, transfer ?? []);
};

self.onmessage = async (event: MessageEvent<ConvertRequest>) => {
  const req = event.data;
  if (!req || req.type !== "convert") return;
  try {
    const result = await convert3mfToTriangles(req.buffer, {
      onProgress: (stage, pct) => post({ type: "progress", id: req.id, stage, pct }),
    });
    const triangles = new Float32Array(result.triangles); // copy f64 → f32 (STL is float32)
    const transfer: Transferable[] = [triangles.buffer];
    post(
      { type: "done", id: req.id, info: result.info, bbox: result.bbox, triangles },
      transfer,
    );
  } catch (err) {
    if (err instanceof ThreeMfError) {
      post({ type: "error", id: req.id, code: err.code, message: err.message });
    } else {
      post({
        type: "error",
        id: req.id,
        code: "unknown_error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
};
