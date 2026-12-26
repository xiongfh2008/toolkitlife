"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import ToolLayout, { FAQ, RelatedTool } from "@/components/ToolLayout";
import { reportToCsv, type ItemCategory, type ReportItem, type TakeoutReport } from "@/lib/takeout/core.ts";
import {
  createScanEventGate,
  eventsForCancelledScan,
  eventsForFailedScan,
  eventsForFinishedScan,
  eventsForReportDownload,
  type TakeoutScanSource,
} from "@/lib/takeout/analytics.ts";
import type { WorkerResponse } from "@/lib/takeout/worker.ts";

type Phase = "idle" | "scanning" | "ready" | "error";

const PAGE_SIZE = 20;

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

function utc(ts?: number | null): string | null {
  return typeof ts === "number" && ts > 0 ? new Date(ts * 1000).toISOString() : null;
}

const SUMMARY_KEYS: { key: string; labelKey: string }[] = [
  { key: "media", labelKey: "media" },
  { key: "json", labelKey: "jsonSidecars" },
  { key: "matched", labelKey: "matched" },
  { key: "mediaWithoutJson", labelKey: "mediaWithoutJson" },
  { key: "orphanJson", labelKey: "orphanJson" },
  { key: "ambiguous", labelKey: "ambiguous" },
  { key: "invalidJson", labelKey: "invalidJson" },
  { key: "suspectedDuplicates", labelKey: "suspectedDuplicates" },
  { key: "albumCopies", labelKey: "albumCopies" },
  { key: "pathConflicts", labelKey: "pathConflicts" },
  { key: "titleMismatch", labelKey: "titleMismatch" },
  { key: "duplicateEntries", labelKey: "duplicateEntries" },
];

const FILTERS: ItemCategory[] = [
  "media_without_json", "orphan_json", "invalid_json", "json_without_dates",
  "ambiguous_match", "title_mismatch", "suspected_duplicate", "album_copy",
  "same_name_different_content", "path_conflict", "duplicate_entry",
  "unsafe_path", "encrypted_entry", "unsupported_entry",
];

export default function GoogleTakeoutCheckerPage() {
  const t = useTranslations("tools.google-takeout-checker");
  const faqs = t.raw("faqs") as FAQ[];
  const relatedTools = t.raw("relatedTools") as RelatedTool[];

  const [phase, setPhase] = useState<Phase>("idle");
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [privacyMode, setPrivacyMode] = useState(true);
  const [report, setReport] = useState<TakeoutReport | null>(null);
  const [reportSource, setReportSource] = useState<TakeoutScanSource>("real");
  const [progress, setProgress] = useState<{ done: number; total: number; stage: string } | null>(null);
  const [filter, setFilter] = useState<ItemCategory | "all">("all");
  const [page, setPage] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const tracked = useRef({ open: false });
  // Demo archives vs user-selected files decide which analytics events fire.
  const sourceRef = useRef<TakeoutScanSource>("real");
  const gateRef = useRef(createScanEventGate());
  const attemptRef = useRef(0);

  useEffect(() => {
    if (!tracked.current.open) {
      tracked.current.open = true;
      trackEvent("tool_open");
    }
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  const addFiles = useCallback((list: FileList | File[]) => {
    const zips = Array.from(list).filter((f) => f.name.toLowerCase().endsWith(".zip"));
    if (zips.length === 0) {
      setErrorKey("no_zip_selected");
      setPhase("error");
      return;
    }
    sourceRef.current = "real";
    setErrorKey(null);
    setPhase("idle");
    setReport(null);
    setFiles((prev) => {
      const names = new Set(prev.map((f) => `${f.name}:${f.size}`));
      return [...prev, ...zips.filter((f) => !names.has(`${f.name}:${f.size}`))];
    });
  }, []);

  const removeFile = useCallback((index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const startScan = useCallback(() => {
    if (files.length === 0 || phase === "scanning") return;
    const source = sourceRef.current;
    const attempt = gateRef.current.begin();
    attemptRef.current = attempt;
    const emit = (events: string[]) => {
      for (const ev of gateRef.current.settle(attempt, events)) trackEvent(ev);
    };
    setPhase("scanning");
    setReport(null);
    setErrorKey(null);
    setProgress({ done: 0, total: files.length, stage: "" });
    workerRef.current?.terminate();
    const worker = new Worker(new URL("../../../../lib/takeout/worker.ts", import.meta.url));
    workerRef.current = worker;
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.type === "progress") {
        setProgress({ done: msg.done, total: msg.total, stage: msg.stage });
      } else if (msg.type === "done") {
        const r = msg.report as TakeoutReport;
        setReport(r);
        setReportSource(source);
        setPhase("ready");
        setFilter("all");
        setPage(0);
        worker.terminate();
        workerRef.current = null;
        emit(eventsForFinishedScan({
          source,
          complete: r.scope.complete,
          aborted: r.scope.aborted,
          archivesSelected: r.scope.archivesSelected,
          archivesScanned: r.scope.archivesScanned,
          archivesErrored: r.scope.archivesErrored,
        }));
      } else {
        setPhase("error");
        setErrorKey(msg.code);
        worker.terminate();
        workerRef.current = null;
        emit(eventsForFailedScan());
      }
    };
    worker.onerror = () => {
      setPhase("error");
      setErrorKey("unknown_error");
      worker.terminate();
      workerRef.current = null;
      emit(eventsForFailedScan());
    };
    worker.postMessage({ type: "scan", files, privacyMode });
  }, [files, phase, privacyMode]);

  const cancelScan = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setPhase("error");
    setErrorKey("aborted");
    setProgress(null);
    for (const ev of gateRef.current.settle(attemptRef.current, eventsForCancelledScan())) trackEvent(ev);
  }, []);

  const loadDemo = useCallback(async () => {
    const { buildDemoArchives } = await import("@/lib/takeout/demo.ts");
    const demos = buildDemoArchives();
    const demoFiles = await Promise.all(demos.map(async (d) => new File([d.blob], d.name, { type: "application/zip" })));
    sourceRef.current = "demo";
    setFiles(demoFiles);
    setReport(null);
    setErrorKey(null);
    setPhase("idle");
  }, []);

  const downloadDemo = useCallback(async () => {
    const { buildDemoArchives } = await import("@/lib/takeout/demo.ts");
    for (const d of buildDemoArchives()) {
      const url = URL.createObjectURL(d.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = d.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }, []);

  const filtered = useMemo(() => {
    if (!report) return [];
    return filter === "all" ? report.items : report.items.filter((i) => i.category === filter);
  }, [report, filter]);

  const pageItems = useMemo(
    () => filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE),
    [filtered, page],
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));

  const downloadReport = useCallback((kind: "json" | "csv") => {
    if (!report) return;
    const text = kind === "json" ? JSON.stringify(report, null, 2) : reportToCsv(report);
    const blob = new Blob([text], { type: kind === "json" ? "application/json" : "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = kind === "json" ? "takeout-scan-report.json" : "takeout-scan-report.csv";
    a.click();
    URL.revokeObjectURL(url);
    for (const ev of eventsForReportDownload(reportSource)) trackEvent(ev);
  }, [report, reportSource]);

  const totalSize = files.reduce((n, f) => n + f.size, 0);

  return (
    <ToolLayout
      title={t("title")}
      slug="google-takeout-checker"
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
          onClick={() => phase !== "scanning" && inputRef.current?.click()}
          onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && phase !== "scanning") inputRef.current?.click(); }}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => { e.preventDefault(); setIsDragging(false); if (phase !== "scanning") addFiles(e.dataTransfer.files); }}
          className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${isDragging ? "border-blue-400 bg-blue-950/30" : "border-zinc-700 hover:border-zinc-500"}`}
        >
          <p className="text-sm text-zinc-300">{t("labels.dropHint")}</p>
          <p className="text-xs text-zinc-500">{t("labels.privacyNote")}</p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-500"
              onClick={(e) => { e.stopPropagation(); if (phase !== "scanning") inputRef.current?.click(); }}
            >
              {t("buttons.choose")}
            </button>
            <button
              type="button"
              className="rounded-lg border border-zinc-600 px-5 py-2 text-sm font-medium text-zinc-200 hover:bg-zinc-800"
              onClick={(e) => { e.stopPropagation(); void loadDemo(); }}
            >
              {t("buttons.loadDemo")}
            </button>
            <button
              type="button"
              className="rounded-lg border border-zinc-700 px-5 py-2 text-sm text-zinc-300 hover:bg-zinc-800"
              onClick={(e) => { e.stopPropagation(); void downloadDemo(); }}
            >
              {t("buttons.downloadDemo")}
            </button>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".zip,application/zip,application/x-zip-compressed"
            multiple
            className="hidden"
            onChange={(e) => e.target.files && addFiles(e.target.files)}
          />
        </div>

        {/* Selected files */}
        {files.length > 0 && (
          <div className="rounded-lg border border-zinc-800">
            <div className="border-b border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">
              {t("labels.selectedFiles", { count: files.length, size: formatSize(totalSize) })}
            </div>
            <ul className="divide-y divide-zinc-800">
              {files.map((f, i) => (
                <li key={`${f.name}:${f.size}:${i}`} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                  <span className="truncate font-mono text-zinc-300">{f.name}</span>
                  <span className="flex shrink-0 items-center gap-2 text-zinc-500">
                    {formatSize(f.size)}
                    {phase !== "scanning" && (
                      <button type="button" className="text-zinc-500 hover:text-red-400" aria-label={t("labels.removeFile")} onClick={() => removeFile(i)}>✕</button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Actions */}
        {files.length > 0 && phase !== "scanning" && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-500"
              onClick={startScan}
            >
              {t("buttons.scan")}
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-zinc-300">
              <input type="checkbox" className="accent-blue-600" checked={!privacyMode} onChange={(e) => setPrivacyMode(!e.target.checked)} />
              {t("labels.includePaths")}
            </label>
          </div>
        )}

        {/* Explicit privacy warning when original paths are enabled */}
        {(!privacyMode || (report && !report.scope.privacyMode)) && (
          <p className="rounded-lg border border-orange-900/60 bg-orange-950/30 p-3 text-xs leading-relaxed text-orange-200/90" role="note">
            {t("labels.pathsWarning")}
          </p>
        )}

        {/* Scanning state */}
        {phase === "scanning" && (
          <div className="rounded-lg border border-zinc-700 bg-zinc-900 p-4">
            <p className="text-sm text-zinc-300">
              <span className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-zinc-500 border-t-transparent" aria-hidden />
              {t("labels.scanning", { done: progress?.done ?? 0, total: progress?.total ?? files.length })}
            </p>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded bg-zinc-800" role="progressbar" aria-valuenow={progress?.done ?? 0} aria-valuemin={0} aria-valuemax={progress?.total ?? files.length}>
              <div className="h-full bg-blue-600 transition-all" style={{ width: `${((progress?.done ?? 0) / Math.max(1, progress?.total ?? 1)) * 100}%` }} />
            </div>
            <button type="button" className="mt-3 rounded-lg border border-zinc-600 px-4 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800" onClick={cancelScan}>
              {t("buttons.cancel")}
            </button>
          </div>
        )}

        {/* Error state */}
        {phase === "error" && errorKey && (
          <div className="rounded-lg border border-red-900 bg-red-950/40 p-4" role="alert">
            <p className="text-sm text-red-300">{t.has(`errors.${errorKey}`) ? t(`errors.${errorKey}`) : t("errors.unknown_error")}</p>
          </div>
        )}

        {/* Scope disclaimer */}
        {report && (
          <div className="rounded-lg border border-yellow-900/60 bg-yellow-950/30 p-3 text-xs leading-relaxed text-yellow-200/90" role="note">
            <p>{t("labels.scopeNote")}</p>
            <p className="mt-1">{t("labels.noDeletionAdvice")}</p>
            {(!report.scope.complete || report.scope.aborted) && (
              <p className="mt-1 font-medium">{t("labels.partialWarning")}</p>
            )}
          </div>
        )}

        {/* Archive number summary */}
        {report && report.archiveNumbers.missingInRange.length > 0 && (
          <p className="rounded-lg border border-orange-900/60 bg-orange-950/30 p-3 text-xs text-orange-200/90">
            {t("labels.missingArchives", { list: report.archiveNumbers.missingInRange.join(", ") })}
          </p>
        )}

        {/* Summary cards */}
        {report && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {SUMMARY_KEYS.map(({ key, labelKey }) => (
              <div key={key} className="rounded-lg border border-zinc-800 bg-zinc-900 p-3">
                <p className="text-lg font-semibold text-zinc-100">{report.totals[key as keyof typeof report.totals]}</p>
                <p className="text-xs text-zinc-500">{t(`summary.${labelKey}`)}</p>
              </div>
            ))}
            <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-3">
              <p className="text-lg font-semibold text-zinc-100">{report.totals.confirmedDuplicates}</p>
              <p className="text-xs text-zinc-500">{t("summary.confirmedDuplicates")}</p>
            </div>
          </div>
        )}

        {/* Items with filter + pagination */}
        {report && (
          <div className="rounded-lg border border-zinc-800">
            <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-2">
              <select
                value={filter}
                onChange={(e) => { setFilter(e.target.value as ItemCategory | "all"); setPage(0); }}
                className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
                aria-label={t("labels.filterAria")}
              >
                <option value="all">{t("labels.filterAll")}</option>
                {FILTERS.map((f) => (
                  <option key={f} value={f}>{t(`categories.${f}`)} ({report.items.filter((i) => i.category === f).length})</option>
                ))}
              </select>
              <span className="ml-auto text-xs text-zinc-500">{filtered.length} / {report.items.length}</span>
            </div>
            <ul className="divide-y divide-zinc-800">
              {pageItems.map((item: ReportItem, i) => (
                <li key={`${item.category}:${item.archive}:${i}`} className="px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-medium text-zinc-300">{t(`categories.${item.category}`)}</span>
                    {item.archive && <span className="font-mono text-zinc-500">{item.archive}</span>}
                  </div>
                  {item.paths.length > 0 && (
                    <p className="mt-1 break-all font-mono text-zinc-400">{item.paths.join(" | ")}</p>
                  )}
                  {item.candidates && item.candidates.length > 0 && (
                    <p className="mt-1 break-all font-mono text-zinc-500">{t("labels.candidates")}: {item.candidates.join(", ")}</p>
                  )}
                  {item.detail && <p className="mt-1 text-zinc-500">{item.detail}</p>}
                  {(utc(item.photoTakenTime) || utc(item.creationTime)) && (
                    <p className="mt-1 text-zinc-400">
                      {utc(item.photoTakenTime) && <span className="mr-3">{t("labels.photoTakenTime")}: {utc(item.photoTakenTime)} UTC</span>}
                      {utc(item.creationTime) && <span>{t("labels.creationTime")}: {utc(item.creationTime)} UTC</span>}
                    </p>
                  )}
                </li>
              ))}
              {filtered.length === 0 && (
                <li className="px-3 py-4 text-center text-xs text-zinc-500">{t("labels.noItems")}</li>
              )}
            </ul>
            {pageCount > 1 && (
              <div className="flex items-center justify-between border-t border-zinc-800 bg-zinc-900 px-3 py-2 text-xs">
                <button type="button" disabled={page === 0} className="rounded border border-zinc-700 px-2 py-1 text-zinc-300 disabled:opacity-40" onClick={() => setPage((p) => p - 1)}>
                  {t("labels.prevPage")}
                </button>
                <span className="text-zinc-500">{page + 1} / {pageCount}</span>
                <button type="button" disabled={page >= pageCount - 1} className="rounded border border-zinc-700 px-2 py-1 text-zinc-300 disabled:opacity-40" onClick={() => setPage((p) => p + 1)}>
                  {t("labels.nextPage")}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Downloads */}
        {report && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="rounded-lg border border-zinc-600 px-4 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800" onClick={() => downloadReport("json")}>
              {t("buttons.downloadJson")}
            </button>
            <button type="button" className="rounded-lg border border-zinc-600 px-4 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800" onClick={() => downloadReport("csv")}>
              {t("buttons.downloadCsv")}
            </button>
          </div>
        )}

        {/* Mobile hint */}
        <p className="rounded-lg border border-zinc-800 bg-zinc-900 p-3 text-xs leading-relaxed text-zinc-400">
          {t("labels.mobileHint")}
        </p>
      </div>
    </ToolLayout>
  );
}
