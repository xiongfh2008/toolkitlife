/// <reference lib="webworker" />
/**
 * Takeout scan worker: receives File objects (structured clone), scans them
 * locally, posts progress and the final report. Terminated by the page to
 * cancel — no other cancel channel is needed because nothing is uploaded.
 */

import { scanTakeout, type ScanInput } from "./core.ts";

interface ScanRequest {
  type: "scan";
  files: File[];
  privacyMode: boolean;
}

export type WorkerResponse =
  | { type: "progress"; done: number; total: number; stage: string }
  | { type: "done"; report: unknown }
  | { type: "error"; code: string };

self.onmessage = async (event: MessageEvent<ScanRequest>) => {
  const msg = event.data;
  if (msg.type !== "scan") return;
  const inputs: ScanInput[] = msg.files.map((f) => ({
    name: f.name,
    source: {
      length: f.size,
      slice: (start: number, end: number) => f.slice(start, end).arrayBuffer().then((ab) => new Uint8Array(ab)),
    },
  }));
  try {
    const report = await scanTakeout(inputs, {
      privacyMode: msg.privacyMode,
      onProgress: (done, total, stage) => {
        (self as unknown as Worker).postMessage({ type: "progress", done, total, stage } satisfies WorkerResponse);
      },
    });
    (self as unknown as Worker).postMessage({ type: "done", report } satisfies WorkerResponse);
  } catch (e) {
    const code = e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : "unknown_error";
    (self as unknown as Worker).postMessage({ type: "error", code } satisfies WorkerResponse);
  }
};
