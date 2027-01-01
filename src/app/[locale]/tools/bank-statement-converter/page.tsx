"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import ToolLayout, { FAQ, RelatedTool } from "@/components/ToolLayout";
import { parseStatement } from "@/lib/bank-statement/parse.ts";
import { applyRowEdit, deleteRow, parseSignedAmountInput, recheckBalance } from "@/lib/bank-statement/rows.ts";
import { buildCsv, buildXlsx, formatAmountCell } from "@/lib/bank-statement/export.ts";
import {
  buildPrivacyReport,
  createEventGate,
  eventsForExport,
  eventsForParseError,
  eventsForParseSuccess,
  type PrivacyReport,
  type ToolEvent,
} from "@/lib/bank-statement/analytics.ts";
import {
  destroyPdfDocument,
  extractStatementPages,
  loadPdfDocument,
  renderPdfPage,
  MAX_PDF_BYTES,
  type LoadedPdf,
  type RenderedPage,
} from "@/lib/bank-statement/pdf-extract.ts";
import type { StatementParseResult, Transaction, WarningCode } from "@/lib/bank-statement/types.ts";

type Phase = "idle" | "loading" | "password" | "parsing" | "ready" | "error";

const WARNING_KEYS: WarningCode[] = [
  "ambiguous_date",
  "year_inferred",
  "date_parse_failed",
  "amount_ambiguous",
  "direction_ambiguous",
  "missing_amount",
  "columns_inferred",
  "balance_chain_mismatch",
];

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

function loadErrorKey(code: string): string {
  switch (code) {
    case "empty":
      return "empty_pdf";
    case "too_large":
      return "too_large";
    case "too_many_pages":
      return "too_many_pages";
    case "aborted":
      return "aborted";
    case "load_failed":
      return "load_failed";
    default:
      return "corrupt_pdf";
  }
}

function statementBaseName(file: File | null): string {
  const raw = (file?.name ?? "bank-statement").replace(/\.pdf$/i, "").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return raw.slice(0, 60) || "bank-statement";
}

export default function BankStatementConverterPage() {
  const t = useTranslations("tools.bank-statement-converter");
  const faqs = t.raw("faqs") as FAQ[];
  const relatedTools = t.raw("relatedTools") as RelatedTool[];

  const [phase, setPhase] = useState<Phase>("idle");
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [fileInfo, setFileInfo] = useState<{ name: string; size: number } | null>(null);
  const [progress, setProgress] = useState<{ page: number; total: number } | null>(null);
  const [result, setResult] = useState<StatementParseResult | null>(null);
  const [rows, setRows] = useState<Transaction[]>([]);
  const [passwordDraft, setPasswordDraft] = useState("");
  const [wrongPassword, setWrongPassword] = useState(false);
  const [passwordUsed, setPasswordUsed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewDims, setPreviewDims] = useState<RenderedPage | null>(null);
  const [previewPage, setPreviewPage] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dateDrafts, setDateDrafts] = useState<Record<string, string>>({});
  const [descDrafts, setDescDrafts] = useState<Record<string, string>>({});
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});

  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<File | null>(null);
  const pdfRef = useRef<LoadedPdf | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const passwordUsedRef = useRef(false);
  const gateRef = useRef(createEventGate());
  const previewWrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const emitEvents = useCallback((events: ToolEvent[]) => {
    for (const ev of events) trackEvent(ev.name, ev.params);
  }, []);

  useEffect(() => {
    if (gateRef.current.once("open")) trackEvent("tool_open");
    return () => {
      abortRef.current?.abort();
      void destroyPdfDocument(pdfRef.current);
      pdfRef.current = null;
    };
  }, []);

  const clearDrafts = useCallback(() => {
    setDateDrafts({});
    setDescDrafts({});
    setAmountDrafts({});
  }, []);

  const runParse = useCallback(
    async (file: File, pwd?: string) => {
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      await destroyPdfDocument(pdfRef.current);
      pdfRef.current = null;
      setResult(null);
      setRows([]);
      setSelectedId(null);
      setPreviewDims(null);
      setPreviewPage(null);
      clearDrafts();
      setErrorKey(null);
      setWrongPassword(false);
      setPasswordDraft("");

      if (file.size > MAX_PDF_BYTES) {
        setPhase("error");
        setErrorKey("too_large");
        emitEvents(eventsForParseError("too_large"));
        return;
      }
      setPhase("loading");
      let buffer: ArrayBuffer;
      try {
        buffer = await file.arrayBuffer();
      } catch {
        setPhase("error");
        setErrorKey("unknown_error");
        emitEvents(eventsForParseError("read_failed"));
        return;
      }
      if (ac.signal.aborted) return;

      const loaded = await loadPdfDocument(buffer, pwd);
      if (ac.signal.aborted) {
        if (loaded.ok) await destroyPdfDocument(loaded.pdf);
        return;
      }
      if (!loaded.ok) {
        if (loaded.code === "password_required" || loaded.code === "wrong_password") {
          setPhase("password");
          setWrongPassword(loaded.code === "wrong_password");
          return;
        }
        setPhase("error");
        setErrorKey(loadErrorKey(loaded.code));
        emitEvents(eventsForParseError(loaded.code));
        return;
      }
      if (pwd) {
        passwordUsedRef.current = true;
        setPasswordUsed(true);
      }
      pdfRef.current = loaded.pdf;
      setPhase("parsing");
      setProgress({ page: 0, total: loaded.pdf.pageCount });
      const extracted = await extractStatementPages(loaded.pdf, {
        signal: ac.signal,
        onProgress: (page, total) => setProgress({ page, total }),
      });
      if (ac.signal.aborted) return;
      if (!extracted.ok) {
        setPhase("error");
        setErrorKey(loadErrorKey(extracted.code));
        emitEvents(eventsForParseError(extracted.code));
        await destroyPdfDocument(pdfRef.current);
        pdfRef.current = null;
        return;
      }
      const outcome = parseStatement(extracted.pages);
      if (!outcome.ok) {
        const key = outcome.code === "no_text" ? "scanned_no_text" : outcome.code === "no_transactions" ? "no_transactions" : "empty_pdf";
        setPhase("error");
        setErrorKey(key);
        emitEvents(eventsForParseError(outcome.code));
        await destroyPdfDocument(pdfRef.current);
        pdfRef.current = null;
        return;
      }
      setResult(outcome.result);
      setRows(outcome.result.transactions);
      setProgress(null);
      setPhase("ready");
      const report = buildPrivacyReport(outcome.result, { passwordUsed: passwordUsedRef.current });
      emitEvents(eventsForParseSuccess(report));
    },
    [clearDrafts, emitEvents],
  );

  const addFile = useCallback(
    (file: File | undefined | null) => {
      if (!file) return;
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      if (!isPdf) {
        setPhase("error");
        setErrorKey("not_pdf");
        return;
      }
      fileRef.current = file;
      setFileInfo({ name: file.name, size: file.size });
      setPasswordUsed(false);
      passwordUsedRef.current = false;
      void runParse(file);
    },
    [runParse],
  );

  const resetAll = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    void destroyPdfDocument(pdfRef.current);
    pdfRef.current = null;
    fileRef.current = null;
    setFileInfo(null);
    setPhase("idle");
    setErrorKey(null);
    setProgress(null);
    setResult(null);
    setRows([]);
    setSelectedId(null);
    setPreviewDims(null);
    setPreviewPage(null);
    setWrongPassword(false);
    setPasswordDraft("");
    setPasswordUsed(false);
    passwordUsedRef.current = false;
    clearDrafts();
  }, [clearDrafts]);

  const cancelParse = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    void destroyPdfDocument(pdfRef.current);
    pdfRef.current = null;
    setProgress(null);
    setPhase("idle");
    emitEvents(eventsForParseError("aborted"));
  }, [emitEvents]);

  const submitPassword = useCallback(() => {
    if (!fileRef.current || phase !== "password") return;
    void runParse(fileRef.current, passwordDraft);
  }, [passwordDraft, phase, runParse]);

  const loadSample = useCallback(async () => {
    try {
      const { buildSampleStatementPdf, DEMO_STATEMENT_FILENAME } = await import("@/lib/bank-statement/demo.ts");
      const bytes = await buildSampleStatementPdf();
      const demoFile = new File([new Uint8Array(bytes)], DEMO_STATEMENT_FILENAME, { type: "application/pdf" });
      fileRef.current = demoFile;
      setFileInfo({ name: DEMO_STATEMENT_FILENAME, size: bytes.byteLength });
      setPasswordUsed(false);
      passwordUsedRef.current = false;
      await runParse(demoFile);
    } catch {
      setPhase("error");
      setErrorKey("unknown_error");
    }
  }, [runParse]);

  const selectedRow = useMemo(() => rows.find((r) => r.id === selectedId) ?? null, [rows, selectedId]);
  const selectedPage = selectedRow ? selectedRow.sources[0]?.page ?? selectedRow.page : null;

  useEffect(() => {
    if (phase !== "ready" || !selectedRow || selectedPage === null || !pdfRef.current || !canvasRef.current) {
      setPreviewDims(null);
      setPreviewPage(null);
      return;
    }
    let cancelled = false;
    const wrap = previewWrapRef.current;
    const targetWidth = Math.max(240, Math.min(wrap?.clientWidth || 720, 900));
    setPreviewDims(null);
    void renderPdfPage(pdfRef.current, selectedPage, canvasRef.current, targetWidth).then((dims) => {
      if (cancelled) return;
      if (dims) {
        setPreviewDims(dims);
        setPreviewPage(selectedPage);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [phase, selectedRow, selectedPage]);

  const balance = useMemo(() => (result ? recheckBalance(rows, result.balance) : null), [result, rows]);

  const warningSummary = useMemo(() => {
    const summary: Partial<Record<WarningCode, number>> = {};
    for (const row of rows) for (const code of row.warnings) summary[code] = (summary[code] ?? 0) + 1;
    return summary;
  }, [rows]);

  const privacyReport: PrivacyReport | null = useMemo(() => {
    if (!result || !balance) return null;
    const current: StatementParseResult = { ...result, transactions: rows, balance, warnings: warningSummary };
    return buildPrivacyReport(current, {
      editedRows: rows.filter((r) => r.edited).length,
      passwordUsed,
    });
  }, [result, rows, balance, warningSummary, passwordUsed]);

  const editedCount = rows.filter((r) => r.edited).length;
  const deletedCount = result ? Math.max(0, result.transactions.length - rows.length) : 0;
  const hasChanges = editedCount > 0 || deletedCount > 0;

  const updateRow = useCallback((id: string, patch: Parameters<typeof applyRowEdit>[2]) => {
    setRows((prev) => applyRowEdit(prev, id, patch));
  }, []);

  const commitDate = useCallback(
    (row: Transaction) => {
      const draft = dateDrafts[row.id];
      if (draft === undefined) return;
      const current = row.date ?? row.rawDate ?? "";
      if (draft.trim() !== current) updateRow(row.id, { date: draft });
      setDateDrafts((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    },
    [dateDrafts, updateRow],
  );

  const commitDescription = useCallback(
    (row: Transaction) => {
      const draft = descDrafts[row.id];
      if (draft === undefined) return;
      if (draft.trim() !== row.description) updateRow(row.id, { description: draft });
      setDescDrafts((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    },
    [descDrafts, updateRow],
  );

  const commitAmount = useCallback(
    (row: Transaction) => {
      const draft = amountDrafts[row.id];
      if (draft === undefined) return;
      const trimmed = draft.trim();
      if (trimmed === "") {
        if (row.signedAmount !== null) updateRow(row.id, { signedAmount: null });
      } else {
        const parsed = parseSignedAmountInput(trimmed);
        if (parsed === null) return; // keep the draft so the invalid input stays visible
        if (row.signedAmount === null || Math.abs(parsed - row.signedAmount) > 0.0001) {
          updateRow(row.id, { signedAmount: parsed });
        }
      }
      setAmountDrafts((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    },
    [amountDrafts, updateRow],
  );

  const removeRow = useCallback((id: string) => {
    setRows((prev) => deleteRow(prev, id));
    setSelectedId((prev) => (prev === id ? null : prev));
  }, []);

  const resetEdits = useCallback(() => {
    if (!result) return;
    setRows(result.transactions);
    clearDrafts();
    setSelectedId(null);
  }, [result, clearDrafts]);

  const exportCsv = useCallback(() => {
    if (!result || !privacyReport) return;
    if (rows.length === 0) return;
    const csv = buildCsv(rows);
    triggerDownload(new Blob([csv], { type: "text/csv;charset=utf-8" }), `${statementBaseName(fileRef.current)}-transactions.csv`);
    emitEvents(eventsForExport("csv", privacyReport));
  }, [emitEvents, privacyReport, result, rows]);

  const exportXlsx = useCallback(async () => {
    if (!result || !privacyReport) return;
    if (rows.length === 0) return;
    const bytes = await buildXlsx(rows);
    const blob = new Blob([new Uint8Array(bytes)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    triggerDownload(blob, `${statementBaseName(fileRef.current)}-transactions.xlsx`);
    emitEvents(eventsForExport("xlsx", privacyReport));
  }, [emitEvents, privacyReport, result, rows]);

  const previewBoxes = useMemo(() => {
    if (!selectedRow || previewPage === null) return [];
    return selectedRow.sources.filter((b) => b.page === previewPage);
  }, [selectedRow, previewPage]);

  const balanceStatusKey = balance ? `balance.status${balance.status.charAt(0).toUpperCase()}${balance.status.slice(1)}` : "";
  const balanceTone =
    balance?.status === "ok"
      ? "border-emerald-800 bg-emerald-950/30"
      : balance?.status === "mismatch"
        ? "border-amber-700 bg-amber-950/30"
        : "border-zinc-700 bg-zinc-900/60";
  const balanceNoteKey = balance ? `balance.${balance.status}Note` : "";

  const privacyFields: Array<{ key: string; value: string | number }> = privacyReport
    ? [
        { key: "pages", value: privacyReport.pages },
        { key: "rows", value: privacyReport.rows },
        { key: "creditRows", value: privacyReport.creditRows },
        { key: "debitRows", value: privacyReport.debitRows },
        { key: "unknownDirectionRows", value: privacyReport.unknownDirectionRows },
        { key: "warningTotal", value: privacyReport.warningTotal },
        { key: "warningCodes", value: privacyReport.warningCodes.join(", ") || "-" },
        { key: "balance", value: privacyReport.balance },
        { key: "headerFound", value: privacyReport.headerFound ? t("privacy.yes") : t("privacy.no") },
        { key: "columnsInferred", value: privacyReport.columnsInferred ? t("privacy.yes") : t("privacy.no") },
        { key: "editedRows", value: privacyReport.editedRows },
        { key: "passwordUsed", value: privacyReport.passwordUsed ? t("privacy.yes") : t("privacy.no") },
      ]
    : [];

  return (
    <ToolLayout
      title={t("title")}
      slug="bank-statement-converter"
      category={t("category")}
      description={t("description")}
      faqs={faqs}
      relatedTools={relatedTools}
    >
      <div className="space-y-4">
        {/* Input / upload */}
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
              accept="application/pdf,.pdf"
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
                <li>{t("labels.supportedScanned")}</li>
                <li>{t("labels.supportedSize")}</li>
              </ul>
            </div>
            {phase === "error" && errorKey && (
              <div role="alert" className="rounded-lg border border-red-800 bg-red-950/40 px-4 py-3 text-sm text-red-200">
                <p>{t(`errors.${errorKey}`)}</p>
                {fileInfo && (
                  <p className="mt-1 text-xs text-red-300/80">{fileInfo.name}</p>
                )}
              </div>
            )}
            <p className="text-xs text-zinc-500">{t("labels.mobileHint")}</p>
          </>
        )}

        {phase === "password" && (
          <div className="space-y-3 rounded-xl border border-zinc-700 bg-zinc-900/60 p-5">
            <p className="text-sm font-medium text-zinc-100">{t("labels.passwordTitle")}</p>
            <p className="text-xs text-zinc-400">{t("labels.passwordHint")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={passwordDraft}
                onChange={(e) => {
                  setPasswordDraft(e.target.value);
                  setWrongPassword(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitPassword();
                }}
                placeholder={t("labels.passwordPlaceholder")}
                autoComplete="off"
                className={`w-full max-w-xs rounded-lg border bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-blue-500 ${
                  wrongPassword ? "border-red-700" : "border-zinc-700"
                }`}
              />
              <button
                type="button"
                onClick={submitPassword}
                disabled={passwordDraft.length === 0}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t("buttons.submitPassword")}
              </button>
              <button
                type="button"
                onClick={resetAll}
                className="rounded-lg border border-zinc-600 px-4 py-2 text-sm text-zinc-300 hover:border-zinc-400"
              >
                {t("buttons.removeFile")}
              </button>
            </div>
            {wrongPassword && <p className="text-xs text-red-400">{t("errors.wrong_password")}</p>}
            <p className="text-xs text-zinc-500">{t("labels.passwordPrivacy")}</p>
          </div>
        )}

        {(phase === "loading" || phase === "parsing") && (
          <div className="space-y-3 rounded-xl border border-zinc-700 bg-zinc-900/60 p-5">
            <p className="text-sm font-medium text-zinc-100">{t("labels.parsingTitle")}</p>
            {fileInfo && (
              <p className="text-xs text-zinc-500">
                {t("labels.filenameLabel")}: {fileInfo.name}
              </p>
            )}
            {phase === "parsing" && progress && (
              <>
                <p className="text-xs text-zinc-400">{t("labels.parsingPage", { page: progress.page, total: progress.total })}</p>
                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full bg-blue-500 transition-all"
                    style={{ width: `${progress.total > 0 ? Math.round((progress.page / progress.total) * 100) : 0}%` }}
                  />
                </div>
              </>
            )}
            <button
              type="button"
              onClick={cancelParse}
              className="rounded-lg border border-zinc-600 px-4 py-1.5 text-sm text-zinc-300 hover:border-zinc-400"
            >
              {t("buttons.cancel")}
            </button>
          </div>
        )}

        {phase === "ready" && result && balance && (
          <>
            {/* Balance check */}
            <div className={`space-y-3 rounded-xl border p-4 ${balanceTone}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">{t("balance.title")}</h2>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    balance.status === "ok"
                      ? "bg-emerald-900/60 text-emerald-200"
                      : balance.status === "mismatch"
                        ? "bg-amber-900/60 text-amber-200"
                        : "bg-zinc-800 text-zinc-300"
                  }`}
                >
                  {t(balanceStatusKey)}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3 lg:grid-cols-5">
                <div>
                  <dt className="text-zinc-500">{t("balance.opening")}</dt>
                  <dd className="font-mono text-zinc-100">{formatAmountCell(balance.opening) || "—"}</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">{t("balance.credits")}</dt>
                  <dd className="font-mono text-emerald-300">{formatAmountCell(balance.credits)}</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">{t("balance.debits")}</dt>
                  <dd className="font-mono text-rose-300">{formatAmountCell(balance.debits)}</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">{t("balance.expected")}</dt>
                  <dd className="font-mono text-zinc-100">{formatAmountCell(balance.expectedClosing) || "—"}</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">{t("balance.closing")}</dt>
                  <dd className="font-mono text-zinc-100">{formatAmountCell(balance.closing) || "—"}</dd>
                </div>
              </dl>
              <p className="text-xs text-zinc-400">{t(balanceNoteKey)}</p>
              {(balance.difference !== null || balance.chainMismatches > 0 || balance.uncheckedRows > 0 || balance.openingDerived || balance.closingFromRow) && (
                <ul className="space-y-0.5 text-xs text-zinc-400">
                  {balance.difference !== null && balance.status !== "ok" && (
                    <li>
                      {t("balance.difference")}: <span className="font-mono">{formatAmountCell(balance.difference)}</span>
                    </li>
                  )}
                  {balance.uncheckedRows > 0 && (
                    <li>
                      {t("balance.unchecked")}: {balance.uncheckedRows}
                    </li>
                  )}
                  {balance.chainMismatches > 0 && (
                    <li>
                      {t("balance.chainMismatches")}: {balance.chainMismatches}
                    </li>
                  )}
                  {balance.openingDerived && <li>{t("balance.derivedOpening")}</li>}
                  {balance.closingFromRow && <li>{t("balance.closingFromRow")}</li>}
                </ul>
              )}
            </div>

            {/* Summary + actions */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-zinc-400">
                {t("summary.rows")}: <span className="font-medium text-zinc-200">{rows.length}</span>
                {" · "}
                {t("summary.pages")}: <span className="font-medium text-zinc-200">{result.pageCount}</span>
                {editedCount > 0 && (
                  <>
                    {" · "}
                    {t("summary.edited")}: <span className="font-medium text-zinc-200">{editedCount}</span>
                  </>
                )}
                {deletedCount > 0 && (
                  <>
                    {" · "}
                    {t("summary.deleted")}: <span className="font-medium text-zinc-200">{deletedCount}</span>
                  </>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={exportCsv}
                  disabled={rows.length === 0}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {t("buttons.exportCsv")}
                </button>
                <button
                  type="button"
                  onClick={() => void exportXlsx()}
                  disabled={rows.length === 0}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {t("buttons.exportXlsx")}
                </button>
                <button
                  type="button"
                  onClick={resetEdits}
                  disabled={!hasChanges}
                  className="rounded-lg border border-zinc-600 px-3 py-1.5 text-sm text-zinc-300 hover:border-zinc-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {t("buttons.resetEdits")}
                </button>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="rounded-lg border border-zinc-600 px-3 py-1.5 text-sm text-zinc-300 hover:border-zinc-400"
                >
                  {t("buttons.changeFile")}
                </button>
              </div>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                addFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />

            {/* Warning summary */}
            <div className="flex flex-wrap items-start gap-2">
              <span className="pt-1 text-xs font-medium text-zinc-400">{t("labels.warningsTitle")}</span>
              {WARNING_KEYS.filter((code) => (warningSummary[code] ?? 0) > 0).map((code) => (
                <span
                  key={code}
                  title={t(`warningHints.${code}`)}
                  className="rounded-full border border-amber-800/70 bg-amber-950/40 px-2.5 py-0.5 text-xs text-amber-200"
                >
                  {t(`warnings.${code}`)} × {warningSummary[code]}
                </span>
              ))}
              {WARNING_KEYS.every((code) => !warningSummary[code]) && (
                <span className="rounded-full border border-zinc-700 px-2.5 py-0.5 text-xs text-zinc-400">
                  {t("labels.noWarnings")}
                </span>
              )}
            </div>

            {/* Row hint */}
            <p className="text-xs text-zinc-500">{t("labels.clickRowHint")}</p>

            {/* Preview */}
            {selectedRow && (
              <div className="space-y-2 rounded-xl border border-zinc-700 bg-zinc-950/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-zinc-300">
                    {t("labels.previewTitle")} · {t("labels.previewPage", { page: selectedPage ?? selectedRow.page })}
                  </p>
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="rounded border border-zinc-700 px-2 py-0.5 text-xs text-zinc-400 hover:border-zinc-500"
                  >
                    {t("labels.closePreview")}
                  </button>
                </div>
                <div ref={previewWrapRef} className="max-h-[520px] overflow-auto">
                  {!previewDims && <p className="py-8 text-center text-xs text-zinc-500">{t("labels.rendering")}</p>}
                  <div
                    className="relative mx-auto"
                    style={{ width: previewDims ? `${previewDims.cssWidth}px` : "100%", maxWidth: "100%" }}
                  >
                    <canvas ref={canvasRef} className={`block rounded border border-zinc-800 ${previewDims ? "" : "hidden"}`} />
                    {previewDims &&
                      previewBoxes.map((box, i) => {
                        const sx = previewDims.cssWidth / previewDims.pageWidth;
                        const sy = previewDims.cssHeight / previewDims.pageHeight;
                        return (
                          <div
                            key={i}
                            className="pointer-events-none absolute rounded-sm bg-yellow-300/30 ring-1 ring-yellow-300/70"
                            style={{
                              left: `${box.x * sx}px`,
                              top: `${box.y * sy}px`,
                              width: `${Math.max(2, box.w * sx)}px`,
                              height: `${Math.max(2, box.h * sy)}px`,
                            }}
                          />
                        );
                      })}
                  </div>
                </div>
              </div>
            )}

            {/* Editable table */}
            <div className="overflow-x-auto rounded-xl border border-zinc-800">
              <table className="w-full min-w-[900px] border-collapse text-left text-xs">
                <thead className="bg-zinc-900 text-zinc-400">
                  <tr>
                    <th className="px-2 py-2 font-medium">{t("table.date")}</th>
                    <th className="px-2 py-2 font-medium">{t("table.description")}</th>
                    <th className="px-2 py-2 text-right font-medium">{t("table.amount")}</th>
                    <th className="px-2 py-2 text-right font-medium">{t("table.balance")}</th>
                    <th className="px-2 py-2 font-medium">{t("table.page")}</th>
                    <th className="px-2 py-2 font-medium">{t("table.warnings")}</th>
                    <th className="px-2 py-2 font-medium">{t("table.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const active = row.id === selectedId;
                    const dateValue = dateDrafts[row.id] ?? (row.date ?? row.rawDate ?? "");
                    const descValue = descDrafts[row.id] ?? row.description;
                    const amountValue = amountDrafts[row.id] ?? (row.signedAmount !== null ? formatAmountCell(row.signedAmount) : "");
                    const amountDraft = amountDrafts[row.id];
                    const amountInvalid =
                      amountDraft !== undefined && amountDraft.trim() !== "" && parseSignedAmountInput(amountDraft) === null;
                    return (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedId((prev) => (prev === row.id ? null : row.id))}
                        className={`cursor-pointer border-t border-zinc-800 align-top transition-colors ${
                          active ? "bg-yellow-950/30" : "hover:bg-zinc-900/60"
                        }`}
                      >
                        <td className="px-2 py-1.5">
                          <input
                            type="text"
                            value={dateValue}
                            placeholder={t("table.datePlaceholder")}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setDateDrafts((prev) => ({ ...prev, [row.id]: e.target.value }))}
                            onBlur={() => commitDate(row)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.currentTarget.blur();
                            }}
                            className={`w-[92px] rounded border bg-zinc-950 px-1.5 py-1 font-mono text-zinc-100 outline-none focus:border-blue-500 ${
                              row.warnings.includes("ambiguous_date") || row.warnings.includes("date_parse_failed")
                                ? "border-amber-700"
                                : "border-zinc-800"
                            }`}
                          />
                          {row.dateAlt && (
                            <p className="mt-0.5 text-[10px] text-zinc-500">{t("table.altDate", { date: row.dateAlt })}</p>
                          )}
                        </td>
                        <td className="px-2 py-1.5">
                          <input
                            type="text"
                            value={descValue}
                            placeholder={t("table.descriptionPlaceholder")}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setDescDrafts((prev) => ({ ...prev, [row.id]: e.target.value }))}
                            onBlur={() => commitDescription(row)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.currentTarget.blur();
                            }}
                            className="w-full min-w-[240px] rounded border border-zinc-800 bg-zinc-950 px-1.5 py-1 text-zinc-100 outline-none focus:border-blue-500"
                          />
                        </td>
                        <td className="px-2 py-1.5 text-right">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={amountValue}
                            placeholder={t("table.amountPlaceholder")}
                            title={t("table.amountHint")}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setAmountDrafts((prev) => ({ ...prev, [row.id]: e.target.value }))}
                            onBlur={() => commitAmount(row)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.currentTarget.blur();
                            }}
                            className={`w-[96px] rounded border bg-zinc-950 px-1.5 py-1 text-right font-mono outline-none focus:border-blue-500 ${
                              amountInvalid || row.warnings.includes("missing_amount") || row.warnings.includes("direction_ambiguous")
                                ? "border-amber-700 text-amber-100"
                                : row.signedAmount !== null && row.signedAmount < 0
                                  ? "border-zinc-800 text-rose-300"
                                  : "border-zinc-800 text-emerald-300"
                            }`}
                          />
                          {amountInvalid && <p className="mt-0.5 text-[10px] text-amber-400">{t("table.invalidAmount")}</p>}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-zinc-400">
                          {row.balance !== null ? formatAmountCell(row.balance) : "—"}
                        </td>
                        <td className="px-2 py-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedId(row.id);
                            }}
                            className="rounded border border-zinc-700 px-1.5 py-0.5 font-mono text-[11px] text-zinc-300 hover:border-yellow-500 hover:text-yellow-200"
                          >
                            {t("table.pagePrefix")}
                            {row.page}
                          </button>
                        </td>
                        <td className="px-2 py-1.5">
                          <div className="flex max-w-[200px] flex-wrap gap-1">
                            {row.warnings.map((code) => (
                              <span
                                key={code}
                                title={t(`warningHints.${code}`)}
                                className="rounded-full border border-amber-800/70 bg-amber-950/40 px-1.5 py-0.5 text-[10px] text-amber-200"
                              >
                                {t(`warnings.${code}`)}
                              </span>
                            ))}
                            {row.warnings.length === 0 && <span className="text-[10px] text-zinc-600">—</span>}
                          </div>
                        </td>
                        <td className="px-2 py-1.5">
                          <button
                            type="button"
                            aria-label={t("table.deleteAria")}
                            title={t("table.deleteAria")}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeRow(row.id);
                            }}
                            className="rounded border border-zinc-700 px-2 py-0.5 text-[11px] text-zinc-400 hover:border-red-600 hover:text-red-300"
                          >
                            {t("buttons.deleteRow")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-zinc-500">
                        {t("labels.noRows")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Disclaimers & privacy */}
            <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 py-3 text-xs text-zinc-400">
              <p>{t("notes.independent")}</p>
              <p>{t("notes.verify")}</p>
              <p>{t("labels.mobileHint")}</p>
              {privacyReport && (
                <details className="pt-1">
                  <summary className="cursor-pointer text-zinc-300">{t("privacy.title")}</summary>
                  <p className="mt-1">{t("privacy.note")}</p>
                  <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-0.5 font-mono text-[11px] sm:grid-cols-2 lg:grid-cols-3">
                    {privacyFields.map((f) => (
                      <div key={f.key} className="flex justify-between gap-2 border-b border-zinc-800/60 py-0.5">
                        <dt className="text-zinc-500">{t(`privacy.fields.${f.key}`)}</dt>
                        <dd className="text-zinc-300">{f.value}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              )}
            </div>
          </>
        )}
      </div>
    </ToolLayout>
  );
}
