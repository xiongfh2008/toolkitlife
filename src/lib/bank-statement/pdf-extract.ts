import { viewportItemsToRaw } from "./parse.ts";
import type { StatementPage } from "./types.ts";

/**
 * Browser-side PDF text extraction built on pdf.js (loaded lazily from a CDN).
 * Only the pdf.js library is fetched; the PDF bytes never leave the browser.
 */
const PDFJS_BASE = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build";
export const MAX_PDF_BYTES = 40 * 1024 * 1024;
export const MAX_PAGES = 200;

export type PdfLoadErrorCode =
  | "empty"
  | "too_large"
  | "password_required"
  | "wrong_password"
  | "corrupt"
  | "too_many_pages"
  | "aborted"
  | "load_failed";

interface PdfJsModule {
  getDocument(opts: Record<string, unknown>): { promise: Promise<PdfDocumentLike> };
  GlobalWorkerOptions: { workerSrc: string };
}

// pdf.js document/page objects are large untyped browser objects.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PdfDocumentLike = any;
export interface LoadedPdf {
  doc: PdfDocumentLike;
  pageCount: number;
}

let pdfjsPromise: Promise<PdfJsModule> | null = null;

async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = import(
      /* webpackIgnore: true */ "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs" as string
    ).then((mod) => {
      const lib = ((mod as { default?: PdfJsModule }).default ?? mod) as PdfJsModule;
      lib.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}/pdf.worker.min.mjs`;
      return lib;
    });
    pdfjsPromise.catch(() => {
      pdfjsPromise = null;
    });
  }
  return pdfjsPromise;
}

export async function loadPdfDocument(
  data: ArrayBuffer,
  password?: string,
): Promise<{ ok: true; pdf: LoadedPdf } | { ok: false; code: PdfLoadErrorCode }> {
  if (data.byteLength === 0) return { ok: false, code: "empty" };
  if (data.byteLength > MAX_PDF_BYTES) return { ok: false, code: "too_large" };
  let lib: PdfJsModule;
  try {
    lib = await loadPdfJs();
  } catch {
    return { ok: false, code: "load_failed" };
  }
  try {
    // pdf.js transfers (detaches) the buffer it receives, so always pass a copy.
    const params: Record<string, unknown> = { data: new Uint8Array(data.slice(0)) };
    if (password) params.password = password;
    const doc = await lib.getDocument(params).promise;
    return { ok: true, pdf: { doc, pageCount: doc.numPages as number } };
  } catch (err) {
    const e = err as { name?: string; code?: number };
    if (e?.name === "PasswordException") {
      return { ok: false, code: e.code === 2 ? "wrong_password" : "password_required" };
    }
    return { ok: false, code: "corrupt" };
  }
}

export async function extractStatementPages(
  pdf: LoadedPdf,
  opts: {
    signal?: AbortSignal;
    onProgress?: (page: number, total: number) => void;
    maxPages?: number;
  } = {},
): Promise<{ ok: true; pages: StatementPage[] } | { ok: false; code: PdfLoadErrorCode }> {
  const maxPages = opts.maxPages ?? MAX_PAGES;
  if (pdf.pageCount > maxPages) return { ok: false, code: "too_many_pages" };
  const pages: StatementPage[] = [];
  for (let n = 1; n <= pdf.pageCount; n++) {
    if (opts.signal?.aborted) return { ok: false, code: "aborted" };
    try {
      const page = await pdf.doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 }) as { width: number; height: number };
      const content = (await page.getTextContent()) as { items: Parameters<typeof viewportItemsToRaw>[0] };
      const items = viewportItemsToRaw(content.items, viewport.height);
      pages.push({ pageNumber: n, width: viewport.width, height: viewport.height, items });
      page.cleanup?.();
    } catch {
      return { ok: false, code: "corrupt" };
    }
    opts.onProgress?.(n, pdf.pageCount);
    if (opts.signal?.aborted) return { ok: false, code: "aborted" };
  }
  return { ok: true, pages };
}

export interface RenderedPage {
  pageWidth: number;
  pageHeight: number;
  cssWidth: number;
  cssHeight: number;
}

export async function renderPdfPage(
  pdf: LoadedPdf,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  targetWidth: number,
): Promise<RenderedPage | null> {
  try {
    const page = await pdf.doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 }) as { width: number; height: number };
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const scale = targetWidth / base.width;
    const cssWidth = base.width * scale;
    const cssHeight = base.height * scale;
    const viewport = page.getViewport({ scale: scale * dpr }) as { width: number; height: number };
    // A new render must not start while a previous one is still using this canvas.
    const prev = activeRenders.get(canvas);
    if (prev) {
      try {
        prev.cancel();
      } catch {
        /* ignore */
      }
      try {
        await prev.promise;
      } catch {
        /* cancelled render rejects */
      }
    }
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const task = page.render({ canvasContext: ctx, viewport });
    activeRenders.set(canvas, task);
    try {
      await task.promise;
    } finally {
      if (activeRenders.get(canvas) === task) activeRenders.delete(canvas);
    }
    return { pageWidth: base.width, pageHeight: base.height, cssWidth, cssHeight };
  } catch {
    return null;
  }
}

interface RenderTaskLike {
  cancel(): void;
  promise: Promise<void>;
}
const activeRenders = new WeakMap<HTMLCanvasElement, RenderTaskLike>();

export async function destroyPdfDocument(pdf: LoadedPdf | null): Promise<void> {
  if (!pdf) return;
  try {
    await pdf.doc.destroy();
  } catch {
    /* ignore cleanup errors */
  }
}
