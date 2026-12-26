/**
 * Takeout checker analytics — pure classification + event naming, no I/O.
 *
 * Events carry NO user data: no file names, no internal paths, no photo
 * content, no metadata and no quantities. Every event is a fixed string.
 *
 * Legacy event compatibility (existing GA4 reports) and what changed:
 *  - `scan_completed` (legacy) fired for EVERY finished scan, including demo
 *    scans and partial scans. It now fires only for a real, user-selected,
 *    complete scan, alongside `takeout_scan_completed`.
 *  - `scan_failed` (legacy) fired both for errors and for user cancellations.
 *    It now fires only for real failures, alongside `takeout_scan_failed`;
 *    a user cancel emits `takeout_scan_cancelled` only.
 *  - `report_downloaded` (legacy) fired for both demo and real reports and is
 *    kept for both. New split events `takeout_report_downloaded_demo` /
 *    `takeout_report_downloaded_real` are emitted alongside it.
 *  - `tool_open` is unchanged.
 *
 * New events: takeout_demo_completed, takeout_scan_completed,
 * takeout_scan_partial, takeout_scan_failed, takeout_scan_cancelled,
 * takeout_report_downloaded_demo, takeout_report_downloaded_real.
 * Exactly one terminal scan outcome is recorded per scan attempt.
 */

export type TakeoutScanSource = "demo" | "real";

export interface ScanOutcomeSummary {
  source: TakeoutScanSource;
  complete: boolean;
  aborted: boolean;
  archivesSelected: number;
  archivesScanned: number;
  archivesErrored: number;
}

export const TAKEOUT_EVENTS = {
  toolOpen: "tool_open",
  demoCompleted: "takeout_demo_completed",
  scanCompleted: "takeout_scan_completed",
  scanPartial: "takeout_scan_partial",
  scanFailed: "takeout_scan_failed",
  scanCancelled: "takeout_scan_cancelled",
  reportDownloadedDemo: "takeout_report_downloaded_demo",
  reportDownloadedReal: "takeout_report_downloaded_real",
  legacyScanCompleted: "scan_completed",
  legacyScanFailed: "scan_failed",
  legacyReportDownloaded: "report_downloaded",
} as const;

/**
 * Events for a finished scan (worker posted "done").
 * Only a real, user-selected scan that covered every selected archive
 * completely counts as a real full scan.
 */
export function eventsForFinishedScan(s: ScanOutcomeSummary): string[] {
  if (s.source === "demo") return [TAKEOUT_EVENTS.demoCompleted];
  const full =
    s.complete &&
    !s.aborted &&
    s.archivesSelected > 0 &&
    s.archivesErrored === 0 &&
    s.archivesScanned === s.archivesSelected;
  if (full) return [TAKEOUT_EVENTS.scanCompleted, TAKEOUT_EVENTS.legacyScanCompleted];
  return [TAKEOUT_EVENTS.scanPartial];
}

/** Events for a scan that failed (worker error message or worker.onerror). */
export function eventsForFailedScan(): string[] {
  return [TAKEOUT_EVENTS.scanFailed, TAKEOUT_EVENTS.legacyScanFailed];
}

/** Events for a scan cancelled by the user. Not a failure. */
export function eventsForCancelledScan(): string[] {
  return [TAKEOUT_EVENTS.scanCancelled];
}

/** Events for a report download, split by demo vs real report. */
export function eventsForReportDownload(source: TakeoutScanSource): string[] {
  return [
    source === "demo" ? TAKEOUT_EVENTS.reportDownloadedDemo : TAKEOUT_EVENTS.reportDownloadedReal,
    TAKEOUT_EVENTS.legacyReportDownloaded,
  ];
}

/**
 * Per-attempt gate: guarantees a scan attempt emits its terminal outcome at
 * most once, even if cancel, error and done signals race each other.
 */
export interface ScanEventGate {
  /** Start a new scan attempt and return its id. */
  begin(): number;
  /** Emit the given events for this attempt once; later calls return []. Stale attempt ids return []. */
  settle(attemptId: number, events: string[]): string[];
}

export function createScanEventGate(): ScanEventGate {
  let current = 0;
  const settled = new Set<number>();
  return {
    begin() {
      current += 1;
      return current;
    },
    settle(attemptId: number, events: string[]) {
      if (attemptId !== current || settled.has(attemptId)) return [];
      settled.add(attemptId);
      return [...events];
    },
  };
}
