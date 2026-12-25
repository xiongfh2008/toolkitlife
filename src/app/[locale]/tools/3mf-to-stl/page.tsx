"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import ToolLayout, { FAQ, RelatedTool } from "@/components/ToolLayout";
import type { ThreeMfInfo } from "@/lib/3mf/core";

interface ModelResult {
  info: ThreeMfInfo;
  bbox: { min: [number, number, number]; max: [number, number, number] };
  triangles: Float32Array;
}

type Phase = "idle" | "working" | "ready" | "error";

const KNOWN_CODES = new Set([
  "empty_file", "not_zip", "truncated_zip", "zip_limit", "path_traversal",
  "missing_rels", "no_model_part", "multiple_model_parts", "external_relationship",
  "content_types", "xml_invalid", "xml_doctype", "xml_entity", "xml_limit",
  "required_extensions", "unknown_namespace", "unsupported_unit", "bad_reference",
  "component_path", "component_cycle", "depth_limit", "limit_exceeded",
  "non_finite_value", "no_geometry", "timeout", "unknown_error",
]);

function trackEvent(event: string): void {
  try {
    if (typeof window.gtag === "function") {
      window.gtag("event", event);
    }
  } catch {
    /* analytics must never break the tool */
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatMm(v: number): string {
  if (!Number.isFinite(v)) return "?";
  const abs = Math.abs(v);
  if (abs >= 1000) return v.toFixed(1);
  if (abs >= 1) return v.toFixed(2);
  return v.toFixed(3);
}

export default function ThreeMfToStlPage() {
  const t = useTranslations("tools.3mf-to-stl");
  const faqs = t.raw("faqs") as FAQ[];
  const relatedTools = t.raw("relatedTools") as RelatedTool[];

  const [phase, setPhase] = useState<Phase>("idle");
  const [progressStage, setProgressStage] = useState("");
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [fileSize, setSize] = useState(0);
  const [result, setResult] = useState<ModelResult | null>(null);
  const [format, setFormat] = useState<"binary" | "ascii">("binary");
  const [wireframe, setWireframe] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const threeRef = useRef<{
    renderer: import("three").WebGLRenderer;
    scene: import("three").Scene;
    camera: import("three").PerspectiveCamera;
    controls: { dispose(): void; reset(): void; update(): void; saveState(): void };
    mesh: import("three").Mesh | null;
    dispose: () => void;
    fitView: () => void;
  } | null>(null);
  const resultRef = useRef<ModelResult | null>(null);
  const trackedOpen = useRef(false);

  useEffect(() => {
    if (!trackedOpen.current) {
      trackedOpen.current = true;
      trackEvent("tool_open");
    }
  }, []);

  const destroyPreview = useCallback(() => {
    threeRef.current?.dispose();
    threeRef.current = null;
    if (canvasHostRef.current) canvasHostRef.current.innerHTML = "";
  }, []);

  useEffect(() => () => destroyPreview(), [destroyPreview]);

  /* ---------------- Three.js preview (lazy, display-only) -------------- */

  const buildPreview = useCallback(async (triangles: Float32Array) => {
    destroyPreview();
    setPreviewFailed(false);
    const host = canvasHostRef.current;
    if (!host || host.clientWidth === 0) {
      setPreviewFailed(true);
      return;
    }
    try {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");

      const width = host.clientWidth;
      const height = host.clientHeight || 320;
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(width, height);
      renderer.domElement.style.touchAction = "none";
      host.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(50, width / height, 0.01, 100000);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;

      scene.add(new THREE.AmbientLight(0xffffff, 0.7));
      const key = new THREE.DirectionalLight(0xffffff, 1.4);
      key.position.set(1, 2, 3);
      scene.add(key);
      const fill = new THREE.DirectionalLight(0x99bbff, 0.5);
      fill.position.set(-2, -1, -2);
      scene.add(fill);

      // Display geometry only — the exported STL uses the raw mm coordinates
      // from the worker untouched. The 3MF/STL world is Z-up; rotate the
      // display mesh so the model appears upright with the Y-up camera.
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(triangles.length);
      for (let i = 0; i < triangles.length; i += 3) {
        pos[i] = triangles[i];
        pos[i + 1] = triangles[i + 2];
        pos[i + 2] = -triangles[i + 1];
      }
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({ color: 0x7ea6ff, metalness: 0.05, roughness: 0.55 });
      const mesh = new THREE.Mesh(geo, material);
      scene.add(mesh);
      const grid = new THREE.GridHelper(200, 20, 0x555f77, 0x2b3040);
      (grid.material as import("three").Material).depthWrite = false;
      scene.add(grid);

      // Fit camera to the display-space bounding box.
      const fitView = () => {
        geo.computeBoundingBox();
        const bb = geo.boundingBox!;
        const center = new THREE.Vector3();
        bb.getCenter(center);
        const sizeV = new THREE.Vector3();
        bb.getSize(sizeV);
        const maxDim = Math.max(sizeV.x, sizeV.y, sizeV.z) || 1;
        const dist = maxDim * 2.2;
        camera.position.set(center.x + dist * 0.7, center.y + dist * 0.8, center.z + dist * 0.7);
        controls.target.copy(center);
        camera.near = maxDim / 1000;
        camera.far = maxDim * 100;
        camera.updateProjectionMatrix();
        controls.update();
        controls.saveState();
      };
      fitView();

      let raf = 0;
      const loop = () => {
        raf = requestAnimationFrame(loop);
        controls.update();
        renderer.render(scene, camera);
      };
      loop();

      const onResize = () => {
        if (!host) return;
        const w = host.clientWidth;
        const h = host.clientHeight || 320;
        renderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      const observer = new ResizeObserver(onResize);
      observer.observe(host);

      threeRef.current = {
        renderer, scene, camera,
        controls: controls as unknown as { dispose(): void; reset(): void; update(): void; saveState(): void },
        mesh,
        dispose: () => {
          cancelAnimationFrame(raf);
          observer.disconnect();
          controls.dispose();
          geo.dispose();
          material.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        },
        fitView,
      };
      // Expose geometry for wireframe toggle.
      (threeRef.current as { material?: import("three").MeshStandardMaterial }).material = material;
    } catch {
      setPreviewFailed(true);
    }
  }, [destroyPreview]);

  const onToggleWireframe = () => {
    const next = !wireframe;
    setWireframe(next);
    const three = threeRef.current as { material?: import("three").MeshStandardMaterial } | null;
    if (three?.material) three.material.wireframe = next;
  };

  /* ---------------- Conversion via Worker ------------------------------- */

  const terminateWorker = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);

  useEffect(() => () => terminateWorker(), [terminateWorker]);

  const runConvert = useCallback(async (file: File | { arrayBuffer: () => Promise<ArrayBuffer>; name: string; size: number }) => {
    terminateWorker();
    destroyPreview();
    setResult(null);
    setPhase("working");
    setErrorKey(null);
    setFileName(file.name);
    setSize(file.size);
    trackEvent("file_selected");

    const worker = new Worker(new URL("../../../../lib/3mf/worker.ts", import.meta.url));
    workerRef.current = worker;
    const id = Date.now();

    const onMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg.id !== id) return;
      if (msg.type === "progress") {
        setProgressStage(t(`progress.${msg.stage}`));
        return;
      }
      worker.removeEventListener("message", onMessage);
      workerRef.current = null;
      worker.terminate();
      if (msg.type === "done") {
        const res: ModelResult = { info: msg.info, bbox: msg.bbox, triangles: msg.triangles };
        setResult(res);
        resultRef.current = res;
        setPhase("ready");
        setProgressStage("");
        trackEvent("conversion_success");
        void buildPreview(msg.triangles);
      } else {
        setPhase("error");
        setErrorKey(KNOWN_CODES.has(msg.code) ? msg.code : "unknown_error");
        setProgressStage("");
        trackEvent("conversion_error");
      }
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", () => {
      setPhase("error");
      setErrorKey("unknown_error");
    });
    const buffer = await file.arrayBuffer();
    worker.postMessage({ type: "convert", id, buffer }, [buffer]);
  }, [buildPreview, destroyPreview, t, terminateWorker]);

  const onDownload = async () => {
    const res = resultRef.current;
    if (!res) return;
    const { exportStlBinary, exportStlAscii } = await import("@/lib/3mf/core");
    const stl = format === "ascii" ? exportStlAscii(res.triangles) : exportStlBinary(res.triangles);
    const blob = typeof stl === "string"
      ? new Blob([stl], { type: "model/stl" })
      : new Blob([stl.buffer as ArrayBuffer], { type: "model/stl" });
    const base = (fileName || "model").replace(/\.3mf$/i, "").replace(/[^\w.-]+/g, "_").slice(0, 64) || "model";
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${base}.stl`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    trackEvent("download_stl");
  };

  const onClear = () => {
    terminateWorker();
    destroyPreview();
    setResult(null);
    resultRef.current = null;
    setPhase("idle");
    setErrorKey(null);
    setFileName("");
    setProgressStage("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const onPickFile = (file?: File | null) => {
    if (file) void runConvert(file);
  };

  const onLoadSample = async () => {
    try {
      const resp = await fetch("/samples/3mf-cube-20mm.3mf");
      if (!resp.ok) throw new Error("sample fetch failed");
      const blob = await resp.blob();
      const file = new File([blob], "sample-cube-20mm.3mf", { type: "model/3mf" });
      void runConvert(file);
    } catch {
      setPhase("error");
      setErrorKey("sample_unavailable");
    }
  };

  const info = result?.info;
  const dims = result
    ? [result.bbox.max[0] - result.bbox.min[0], result.bbox.max[1] - result.bbox.min[1], result.bbox.max[2] - result.bbox.min[2]]
    : null;

  const metaRows: Array<[string, string | null]> = info
    ? ([
        [t("labels.metaTitle"), info.title],
        [t("labels.metaDesigner"), info.designer],
        [t("labels.metaDescription"), info.description],
        [t("labels.metaLicense"), info.licenseTerms],
      ] as Array<[string, string | null]>).filter(([, v]) => v !== null && v !== "")
    : [];

  return (
    <ToolLayout
      title={t("title")}
      slug="3mf-to-stl"
      category={t("category")}
      description={t("description")}
      faqs={faqs}
      relatedTools={relatedTools}
    >
      <div className="space-y-4">
        {/* Drop zone */}
        <div
          role="button"
          tabIndex={0}
          aria-label={t("labels.dropAria")}
          onClick={() => phase !== "working" && inputRef.current?.click()}
          onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && phase !== "working") inputRef.current?.click(); }}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (phase !== "working") onPickFile(e.dataTransfer.files?.[0]);
          }}
          className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${isDragging ? "border-blue-400 bg-blue-950/30" : "border-zinc-700 hover:border-zinc-500"}`}
        >
          <p className="text-sm text-zinc-300">{t("labels.dropHint")}</p>
          <p className="text-xs text-zinc-500">{t("labels.privacyNote")}</p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-500"
              onClick={(e) => { e.stopPropagation(); if (phase !== "working") inputRef.current?.click(); }}
            >
              {t("buttons.choose")}
            </button>
            <button
              type="button"
              className="rounded-lg border border-zinc-600 px-5 py-2 text-sm font-medium text-zinc-200 hover:bg-zinc-800"
              onClick={(e) => { e.stopPropagation(); if (phase !== "working") void onLoadSample(); }}
            >
              {t("buttons.loadSample")}
            </button>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".3mf,model/3mf,application/octet-stream"
            className="hidden"
            onChange={(e) => onPickFile(e.target.files?.[0])}
          />
        </div>

        {/* Working state */}
        {phase === "working" && (
          <div className="rounded-lg border border-zinc-700 bg-zinc-900 p-4">
            <p className="text-sm text-zinc-300">
              <span className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-zinc-500 border-t-transparent" aria-hidden />
              {progressStage || t("labels.processing")}
            </p>
            <button
              type="button"
              className="mt-3 rounded-lg border border-zinc-600 px-4 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800"
              onClick={terminateWorker}
            >
              {t("buttons.cancel")}
            </button>
          </div>
        )}

        {/* Error state */}
        {phase === "error" && errorKey && (
          <div className="rounded-lg border border-red-900 bg-red-950/40 p-4" role="alert">
            <p className="text-sm text-red-300">{t.has(`errors.${errorKey}`) ? t(`errors.${errorKey}`) : t("errors.unknown_error")}</p>
            <button
              type="button"
              className="mt-3 rounded-lg border border-red-800 px-4 py-1.5 text-sm text-red-200 hover:bg-red-900/50"
              onClick={() => { setPhase("idle"); setErrorKey(null); }}
            >
              {t("buttons.retry")}
            </button>
          </div>
        )}

        {/* STL disclosure (always visible once a model is loaded) */}
        {result && (
          <p className="rounded-lg border border-yellow-900/60 bg-yellow-950/30 p-3 text-xs leading-relaxed text-yellow-200/90">
            {t("labels.stlNotice")}
          </p>
        )}

        {/* Result: preview + info */}
        {result && info && (
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Preview */}
            <div className="overflow-hidden rounded-lg border border-zinc-800">
              <div className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-2">
                <span className="text-xs font-medium text-zinc-400">{t("labels.preview")}</span>
                <div className="flex gap-1.5">
                  <button type="button" className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800" onClick={onToggleWireframe}>
                    {wireframe ? t("buttons.solid") : t("buttons.wireframe")}
                  </button>
                  <button type="button" className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800" onClick={() => threeRef.current?.fitView()}>
                    {t("buttons.fitView")}
                  </button>
                  <button type="button" className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800" onClick={() => threeRef.current?.controls.reset()}>
                    {t("buttons.resetView")}
                  </button>
                </div>
              </div>
              <div ref={canvasHostRef} className="h-[320px] w-full bg-zinc-950" />
              {previewFailed && (
                <p className="border-t border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-amber-400">{t("labels.previewUnavailable")}</p>
              )}
            </div>

            {/* File info */}
            <div className="overflow-hidden rounded-lg border border-zinc-800">
              <div className="border-b border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-400">
                {fileName} · {formatSize(fileSize)}
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-3 py-3 text-sm">
                <dt className="text-zinc-500">{t("labels.unit")}</dt>
                <dd className="text-zinc-200">{info.unit} → mm</dd>
                <dt className="text-zinc-500">{t("labels.dimensions")}</dt>
                <dd className="text-zinc-200">{dims ? `${formatMm(dims[0])} × ${formatMm(dims[1])} × ${formatMm(dims[2])} mm` : "?"}</dd>
                <dt className="text-zinc-500">{t("labels.triangles")}</dt>
                <dd className="text-zinc-200">{info.triangleCount.toLocaleString()}</dd>
                <dt className="text-zinc-500">{t("labels.vertices")}</dt>
                <dd className="text-zinc-200">{info.vertexCount.toLocaleString()}</dd>
                <dt className="text-zinc-500">{t("labels.buildItems")}</dt>
                <dd className="text-zinc-200">{info.buildItemCount.toLocaleString()}</dd>
                <dt className="text-zinc-500">{t("labels.meshObjects")}</dt>
                <dd className="text-zinc-200">{info.meshObjectCount.toLocaleString()}</dd>
                {metaRows.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-zinc-500">{k}</dt>
                    <dd className="break-words text-zinc-200">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        )}

        {/* Export controls */}
        {result && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-zinc-800 bg-zinc-900 p-3">
            <div className="flex items-center gap-3 text-sm">
              <label className="flex items-center gap-1.5 text-zinc-300">
                <input type="radio" name="stl-format" checked={format === "binary"} onChange={() => setFormat("binary")} />
                {t("buttons.formatBinary")}
              </label>
              <label className="flex items-center gap-1.5 text-zinc-300">
                <input type="radio" name="stl-format" checked={format === "ascii"} onChange={() => setFormat("ascii")} />
                {t("buttons.formatAscii")}
              </label>
            </div>
            <button
              type="button"
              className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-medium text-white hover:bg-emerald-500"
              onClick={onDownload}
            >
              {t("buttons.download")}
            </button>
            <button
              type="button"
              className="rounded-lg border border-zinc-600 px-4 py-2 text-sm text-zinc-300 hover:bg-zinc-800"
              onClick={onClear}
            >
              {t("buttons.clear")}
            </button>
          </div>
        )}
      </div>
    </ToolLayout>
  );
}
