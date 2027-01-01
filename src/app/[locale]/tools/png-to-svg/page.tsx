"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import ToolLayout, { FAQ, RelatedTool } from "@/components/ToolLayout";
import { buildSvg, vectorizeFile } from "@/lib/svg-vectorizer/trace.ts";
import { DEFAULT_SETTINGS, type ShapeLayer, type TracePreset, type TraceSettings, type VectorizerOutput } from "@/lib/svg-vectorizer/types.ts";
import { svgToImageBlob } from "@/lib/svg-vectorizer/export.ts";
import { buildSampleImageFile, SAMPLE_FILENAME } from "@/lib/svg-vectorizer/sample.ts";

type Phase = "idle" | "working" | "ready" | "error";

function trackEvent(name: string, params?: Record<string, string | number | boolean>): void {
  try {
    if (typeof window.gtag === "function") {
      window.gtag("event", name, params);
    }
  } catch {
    /* analytics must never break the tool */
  }
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function baseName(file: File | null): string {
  const raw = (file?.name ?? "image").replace(/\.[a-z0-9]+$/i, "").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return raw.slice(0, 60) || "image";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const PRESETS: TracePreset[] = ["logo", "photo", "lineart"];
const DETAIL_OPTIONS = [512, 1024, 2048];
const PNG_WIDTHS = [512, 1024, 2048];

export default function PngToSvgPage() {
  const t = useTranslations("tools.png-to-svg");
  const faqs = t.raw("faqs") as FAQ[];
  const relatedTools = t.raw("relatedTools") as RelatedTool[];

  const [phase, setPhase] = useState<Phase>("idle");
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [fileInfo, setFileInfo] = useState<{ name: string; size: number; url?: string } | null>(null);
  const [settings, setSettings] = useState<TraceSettings>(DEFAULT_SETTINGS);
  const [output, setOutput] = useState<VectorizerOutput | null>(null);
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [pngWidth, setPngWidth] = useState(1024);
  const [isDragging, setIsDragging] = useState(false);
  const [svgUrl, setSvgUrl] = useState<string | null>(null);
  const [svgSize, setSvgSize] = useState(0);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [ms, setMs] = useState<number | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<File | null>(null);
  const svgUrlRef = useRef<string | null>(null);
  const sourceUrlRef = useRef<string | null>(null);
  const lastKeyRef = useRef<string | null>(null);
  const tracked = useRef(false);

  useEffect(() => {
    if (!tracked.current) {
      tracked.current = true;
      trackEvent("tool_open");
    }
    return () => {
      if (svgUrlRef.current) URL.revokeObjectURL(svgUrlRef.current);
      if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
    };
  }, []);

  const sourceImage = useMemo(() => output?.layersInfo.filter((l) => !l.transparent) ?? [], [output]);

  const startSourceUrl = useCallback((file: File) => {
    if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
    const url = URL.createObjectURL(file);
    sourceUrlRef.current = url;
    setSourceUrl(url);
  }, []);

  const rebuildSvg = useCallback((out: VectorizerOutput, ovr: Record<number, string>) => {
    const { svg } = buildSvg(out, ovr);
    if (svgUrlRef.current) URL.revokeObjectURL(svgUrlRef.current);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    svgUrlRef.current = url;
    setSvgSize(blob.size);
    setSvgUrl(url);
  }, []);

  const applyResult = useCallback(
    (out: VectorizerOutput) => {
      setOutput(out);
      setOverrides({});
      rebuildSvg(out, {});
    },
    [rebuildSvg],
  );

  const changeColor = useCallback(
    (index: number, hex: string) => {
      const next = { ...overrides, [index]: hex };
      setOverrides(next);
      if (output) rebuildSvg(output, next);
    },
    [output, overrides, rebuildSvg],
  );

  const runTrace = useCallback(
    async (file: File, currentSettings: TraceSettings) => {
      setErrorKey(null);
      setOutput(null);
      setOverrides({});
      setMs(null);
      lastKeyRef.current = `${file.name}|${file.size}|${JSON.stringify(currentSettings)}`;
      setPhase("working");
      startSourceUrl(file);
      const started = performance.now();
      const outcome = await vectorizeFile(file, currentSettings);
      if (!outcome.ok) {
        setPhase("error");
        setErrorKey(outcome.code);
        trackEvent("vectorize_error", { code: outcome.code });
        return;
      }
      applyResult(outcome.output);
      setMs(Math.round(performance.now() - started));
      setPhase("ready");
      trackEvent("vectorize_success", {
        preset: currentSettings.preset,
        colors: outcome.output.layersInfo.filter((l) => !l.transparent).length,
        paths: outcome.output.totalPaths,
        ms: Math.round(performance.now() - started),
      });
    },
    [applyResult, startSourceUrl],
  );

  const addFile = useCallback(
    (file: File | undefined | null) => {
      if (!file) return;
      fileRef.current = file;
      setFileInfo({ name: file.name, size: file.size });
      void runTrace(file, settings);
    },
    [runTrace, settings],
  );

  const loadSample = useCallback(async () => {
    try {
      const sample = await buildSampleImageFile();
      fileRef.current = sample;
      setFileInfo({ name: SAMPLE_FILENAME, size: sample.size });
      void runTrace(sample, settings);
    } catch {
      setPhase("error");
      setErrorKey("trace_failed");
    }
  }, [runTrace, settings]);

  // Re-trace when settings change after a successful run.
  useEffect(() => {
    if (phase !== "ready" || !fileRef.current) return;
    const file = fileRef.current;
    const key = `${file.name}|${file.size}|${JSON.stringify(settings)}`;
    if (lastKeyRef.current === key) return;
    const id = setTimeout(() => {
      void runTrace(file, settings);
    }, 300);
    return () => clearTimeout(id);
  }, [settings, phase, runTrace]);

  // Recoloring is event-driven (changeColor); no effect needed for the SVG rebuild.

  const layersWithOverrides = useMemo<ShapeLayer[]>(() => {
    if (!output) return [];
    return output.layersInfo.map((l) => ({ ...l, hex: overrides[l.index] ?? l.hex }));
  }, [output, overrides]);

  const downloadSvg = useCallback(() => {
    if (!svgUrlRef.current || !output) return;
    triggerDownload(new Blob([buildSvg(output, overrides).svg], { type: "image/svg+xml" }), `${baseName(fileRef.current)}-vector.svg`);
    trackEvent("vectorize_export", { format: "svg", paths: output.totalPaths });
  }, [output, overrides]);

  const downloadPng = useCallback(async () => {
    if (!output) return;
    try {
      const svg = buildSvg(output, overrides).svg;
      const blob = await svgToImageBlob(svg, pngWidth);
      triggerDownload(blob, `${baseName(fileRef.current)}-vector-${pngWidth}.png`);
      trackEvent("vectorize_export", { format: "png", width: pngWidth });
    } catch {
      /* rendering PNG is best-effort; SVG download still works */
    }
  }, [output, overrides, pngWidth]);

  const resetColors = useCallback(() => setOverrides({}), []);

  const errorText = errorKey ? t(`errors.${errorKey}`) : "";

  return (
    <ToolLayout
      title={t("title")}
      slug="png-to-svg"
      category={t("category")}
      description={t("description")}
      faqs={faqs}
      relatedTools={relatedTools}
    >
      <div className="space-y-4">
        {/* Upload / input */}
        {(phase === "idle" || phase === "error") && (
          <>
            <div
              role="button"
              tabIndex={0}
              aria-label={t("labels.dropHint")}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                addFile(e.dataTransfer.files?.[0]);
              }}
              className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${
                isDragging ? "border-blue-400 bg-blue-950/30" : "border-zinc-700 hover:border-zinc-500"
              }`}
            >
              <p className="text-sm font-medium text-zinc-200">{t("labels.dropTitle")}</p>
              <p className="text-xs text-zinc-400">{t("labels.dropHint")}</p>
              <p className="text-xs text-zinc-500">{t("labels.privacyLocal")}</p>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    inputRef.current?.click();
                  }}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
                >
                  {t("buttons.chooseFile")}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void loadSample();
                  }}
                  className="rounded-lg border border-zinc-600 px-4 py-2 text-sm text-zinc-200 hover:border-zinc-400"
                >
                  {t("buttons.trySample")}
                </button>
              </div>
              <p className="text-[11px] text-zinc-500">{t("labels.sampleNote")}</p>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
              className="hidden"
              onChange={(e) => {
                addFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 px-4 py-3 text-xs text-zinc-400">
              <p className="font-medium text-zinc-300">{t("labels.supportedTitle")}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                <li>{t("labels.supportedText")}</li>
                <li>{t("labels.bestFor")}</li>
                <li>{t("labels.privacyLocal")}</li>
              </ul>
            </div>
            {phase === "error" && errorKey && (
              <div role="alert" className="rounded-lg border border-red-800 bg-red-950/40 px-4 py-3 text-sm text-red-200">
                <p>{errorText}</p>
                {fileInfo && <p className="mt-1 text-xs text-red-300/80">{fileInfo.name}</p>}
              </div>
            )}
          </>
        )}

        {phase === "working" && (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-zinc-700 bg-zinc-900/60 p-8 text-center">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-600 border-t-blue-400" />
            <p className="text-sm font-medium text-zinc-100">{t("labels.tracing")}</p>
            {fileInfo && <p className="text-xs text-zinc-500">{fileInfo.name}</p>}
          </div>
        )}

        {phase === "ready" && output && (
          <>
            {/* Settings bar */}
            <div className="space-y-3 rounded-xl border border-zinc-700 bg-zinc-900/60 p-4">
              <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
                <label className="flex flex-col gap-1 text-xs text-zinc-400">
                  {t("labels.presetLabel")}
                  <select
                    value={settings.preset}
                    onChange={(e) => setSettings((s) => ({ ...s, preset: e.target.value as TracePreset }))}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-blue-500"
                  >
                    {PRESETS.map((p) => (
                      <option key={p} value={p}>
                        {t(`labels.preset${p.charAt(0).toUpperCase()}${p.slice(1)}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-zinc-400">
                  {t("labels.colorsLabel")}: <span className="font-mono text-zinc-200">{settings.maxColors}</span>
                  <input
                    type="range"
                    min={2}
                    max={32}
                    step={1}
                    value={settings.maxColors}
                    onChange={(e) => setSettings((s) => ({ ...s, maxColors: Number(e.target.value) }))}
                    className="w-40 accent-blue-500"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs text-zinc-400">
                  <input
                    type="checkbox"
                    checked={settings.smoothing}
                    onChange={(e) => setSettings((s) => ({ ...s, smoothing: e.target.checked }))}
                    className="accent-blue-500"
                  />
                  {t("labels.smoothingLabel")}
                </label>
                <label className="flex flex-col gap-1 text-xs text-zinc-400">
                  {t("labels.detailLabel")}
                  <select
                    value={settings.maxSide}
                    onChange={(e) => setSettings((s) => ({ ...s, maxSide: Number(e.target.value) }))}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-blue-500"
                  >
                    {DETAIL_OPTIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}px
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={downloadSvg}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
                >
                  {t("buttons.downloadSvg")}
                </button>
                <button
                  type="button"
                  onClick={() => void downloadPng()}
                  className="rounded-lg border border-zinc-600 px-3 py-2 text-sm text-zinc-200 hover:border-zinc-400"
                >
                  {t("buttons.downloadPng")} {pngWidth}px
                </button>
                <select
                  value={pngWidth}
                  onChange={(e) => setPngWidth(Number(e.target.value))}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-2 text-xs text-zinc-300 outline-none focus:border-blue-500"
                  aria-label={t("labels.detailLabel")}
                >
                  {PNG_WIDTHS.map((w) => (
                    <option key={w} value={w}>
                      {w}px
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="rounded-lg border border-zinc-600 px-3 py-2 text-sm text-zinc-300 hover:border-zinc-400"
                >
                  {t("labels.newImage")}
                </button>
                <input
                  ref={inputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
                  className="hidden"
                  onChange={(e) => {
                    addFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </div>
            </div>

            {/* Stats */}
            <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 py-3 text-xs text-zinc-400">
              <span>
                {t("results.colors")}: <span className="font-medium text-zinc-200">{sourceImage.length}</span>
              </span>
              <span>
                {t("results.paths")}: <span className="font-medium text-zinc-200">{output.totalPaths}</span>
              </span>
              <span>
                {t("results.dimensions")}:{" "}
                <span className="font-medium text-zinc-200">
                  {output.sourceWidth}×{output.sourceHeight}
                </span>
              </span>
              <span>
                {t("results.fileSize")}: <span className="font-medium text-zinc-200">{formatBytes(svgSize)}</span>
              </span>
              {output.layersInfo.some((l) => l.transparent) && <span className="text-emerald-300">{t("results.transparentRemoved")}</span>}
              {ms !== null && (
                <span>
                  {t("results.time")}: <span className="font-medium text-zinc-200">{ms} ms</span>
                </span>
              )}
            </div>

            {/* Preview side by side */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1.5 rounded-xl border border-zinc-800 p-3">
                <p className="text-xs font-medium text-zinc-400">{t("labels.previewOriginal")}</p>
                <div className="flex max-h-[420px] items-center justify-center overflow-hidden rounded-lg bg-[repeating-conic-gradient(#27272a_0%_25%,#18181b_0%_50%)] bg-[length:16px_16px]">
                  {sourceUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={sourceUrl} alt={fileInfo?.name ?? ""} className="max-h-[380px] max-w-full object-contain" />
                  )}
                </div>
              </div>
              <div className="space-y-1.5 rounded-xl border border-zinc-800 p-3">
                <p className="text-xs font-medium text-zinc-400">{t("labels.previewVector")}</p>
                <div className="flex max-h-[420px] items-center justify-center overflow-hidden rounded-lg bg-[repeating-conic-gradient(#27272a_0%_25%,#18181b_0%_50%)] bg-[length:16px_16px]">
                  {svgUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={svgUrl} alt={t("labels.previewVector")} className="max-h-[380px] max-w-full object-contain" />
                  )}
                </div>
              </div>
            </div>

            {/* Palette editor */}
            <div className="space-y-2 rounded-xl border border-zinc-800 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-zinc-100">{t("palette.title")}</p>
                  <p className="text-xs text-zinc-500">{t("palette.hint")}</p>
                </div>
                <button
                  type="button"
                  onClick={resetColors}
                  disabled={Object.keys(overrides).length === 0}
                  className="rounded-lg border border-zinc-600 px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {t("buttons.resetColors")}
                </button>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {layersWithOverrides.map((layer) => (
                  <div
                    key={layer.index}
                    className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                      layer.transparent ? "border-zinc-800 bg-zinc-900/40 text-zinc-500" : "border-zinc-700 bg-zinc-900/60"
                    }`}
                  >
                    {layer.transparent ? (
                      <>
                        <span className="h-5 w-5 shrink-0 rounded border border-zinc-700 bg-[repeating-conic-gradient(#27272a_0%_25%,#18181b_0%_50%)] bg-[length:8px_8px]" />
                        <span className="flex-1">{t("palette.transparent")}</span>
                      </>
                    ) : (
                      <>
                        <input
                          type="color"
                          value={layer.hex}
                          onChange={(e) => changeColor(layer.index, e.target.value)}
                          aria-label={`${t("palette.title")} #${layer.index}`}
                          className="h-5 w-8 shrink-0 cursor-pointer rounded border border-zinc-700 bg-transparent"
                        />
                        <span className="flex-1 font-mono text-zinc-300">
                          {layer.hex.toUpperCase()} · {layer.pathCount} {t("results.paths").toLowerCase()}
                          {overrides[layer.index] && <span className="text-amber-300"> ← {layer.originalHex.toUpperCase()}</span>}
                        </span>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Notes */}
            <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 py-3 text-xs text-zinc-400">
              <p>{t("notes.editHint")}</p>
              <p>{t("notes.verify")}</p>
            </div>
          </>
        )}
      </div>
    </ToolLayout>
  );
}
