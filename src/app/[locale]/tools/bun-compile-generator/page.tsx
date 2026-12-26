"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import ToolLayout, { FAQ, RelatedTool } from "@/components/ToolLayout";
import {
  BUN_TARGETS,
  buildBatch,
  buildGitHubActions,
  validateEntry,
  validateOutfile,
  type Arch,
  type BuildMode,
  type BunTarget,
  type OsName,
  type ShellKind,
} from "@/lib/bun-compile/commands";

type OsKey = "windows" | "macos" | "linux";

const DEFAULT_TARGETS = ["bun-windows-x64", "bun-linux-x64", "bun-darwin-arm64"];

const OS_ORDER: OsKey[] = ["windows", "macos", "linux"];

function trackEvent(event: string): void {
  try {
    if (typeof window.gtag === "function") {
      window.gtag("event", event);
    }
  } catch {
    /* analytics must never break the tool */
  }
}

function downloadText(name: string, text: string): void {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for browsers where the async clipboard is blocked (matches CopyButton).
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

/** Best-effort host platform detection for AOT warnings. Unknown arch defaults to x64 with a note. */
function detectHost(): { os: OsName | null; arch: Arch } {
  const ua = navigator.userAgent;
  const os: OsName | null = /Windows/i.test(ua) ? "windows" : /Mac OS X|Macintosh/i.test(ua) ? "macos" : /Linux/i.test(ua) && !/Android/i.test(ua) ? "linux" : null;
  // Desktop browsers rarely report arm64; treat unknown as x64.
  const arch: Arch = /arm|aarch64/i.test(ua) ? "arm64" : "x64";
  return { os, arch };
}

export default function BunCompileGeneratorPage() {
  const t = useTranslations("tools.bun-compile-generator");
  const faqs = t.raw("faqs") as FAQ[];
  const relatedTools = t.raw("relatedTools") as RelatedTool[];

  const [mode, setMode] = useState<BuildMode>("standalone");
  const [entry, setEntry] = useState("./index.ts");
  const [outfile, setOutfile] = useState("myapp");
  const [shell, setShell] = useState<ShellKind>("sh");
  const [selected, setSelected] = useState<Set<string>>(new Set(DEFAULT_TARGETS));
  const [minify, setMinify] = useState(false);
  const [sourcemap, setSourcemap] = useState(false);
  const [bytecode, setBytecode] = useState(false);
  const [trim, setTrim] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [showCi, setShowCi] = useState(false);
  const [host, setHost] = useState<{ os: OsName | null; arch: Arch }>({ os: null, arch: "x64" });
  const tracked = useRef({ open: false, generated: false, copied: false });

  useEffect(() => {
    if (!tracked.current.open) {
      tracked.current.open = true;
      trackEvent("tool_open");
    }
    // Platform detection needs navigator, which only exists on the client.
    const id = window.setTimeout(() => setHost(detectHost()), 0);
    return () => window.clearTimeout(id);
  }, []);

  const entryCheck = useMemo(() => validateEntry(entry), [entry]);
  const outfileCheck = useMemo(() => validateOutfile(outfile), [outfile]);
  const valid = entryCheck.ok && outfileCheck.ok && selected.size > 0;

  const opts = useMemo(
    () => ({ mode, entry: entry.trim() || "./index.ts", outfile: outfile.trim() || "myapp", minify, sourcemap, bytecode: mode === "standalone" && bytecode, trim }),
    [mode, entry, outfile, minify, sourcemap, bytecode, trim],
  );

  const targets = useMemo(
    () => BUN_TARGETS.filter((t) => selected.has(t.id)),
    [selected],
  );

  const results = useMemo(
    () => (valid ? buildBatch(targets, opts, shell, host) : []),
    [valid, targets, opts, shell, host],
  );

  const plainText = useMemo(
    () => results.map((r) => r.lines.join("\n")).join("\n\n"),
    [results],
  );

  const ciYaml = useMemo(
    () => (valid ? buildGitHubActions(targets, opts) : ""),
    [valid, targets, opts],
  );

  // command_generated fires once per session once a real command is shown
  useEffect(() => {
    if (valid && !tracked.current.generated) {
      tracked.current.generated = true;
      trackEvent("command_generated");
    }
  }, [valid]);

  const toggleTarget = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const onCopy = useCallback(async (index: number, text: string) => {
    if (await copyText(text)) {
      setCopiedIndex(index);
      window.setTimeout(() => setCopiedIndex(null), 1500);
      if (!tracked.current.copied) {
        tracked.current.copied = true;
        trackEvent("command_copied");
      }
    }
  }, []);

  const aotHostTarget = (target: BunTarget): boolean =>
    mode === "aot" && host.os !== null && (target.os !== host.os || target.arch !== host.arch);

  const grouped = OS_ORDER.map((os) => ({
    os,
    items: BUN_TARGETS.filter((bt) => bt.os === os),
  }));

  return (
    <ToolLayout
      title={t("title")}
      slug="bun-compile-generator"
      category={t("category")}
      description={t("description")}
      faqs={faqs}
      relatedTools={relatedTools}
    >
      <div className="space-y-4">
        {/* Inputs */}
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="bun-entry" className="mb-1 block text-xs font-medium text-zinc-400">{t("labels.entry")}</label>
            <input
              id="bun-entry"
              type="text"
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              className={`w-full rounded-lg border bg-zinc-900 px-3 py-2 font-mono text-sm text-zinc-100 outline-none focus:border-blue-500 ${entryCheck.ok ? "border-zinc-700" : "border-red-700"}`}
            />
            {!entryCheck.ok && <p className="mt-1 text-xs text-red-400">{t(`errors.${entryCheck.error}`)}</p>}
          </div>
          <div>
            <label htmlFor="bun-outfile" className="mb-1 block text-xs font-medium text-zinc-400">{t("labels.outfile")}</label>
            <input
              id="bun-outfile"
              type="text"
              value={outfile}
              onChange={(e) => setOutfile(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              className={`w-full rounded-lg border bg-zinc-900 px-3 py-2 font-mono text-sm text-zinc-100 outline-none focus:border-blue-500 ${outfileCheck.ok ? "border-zinc-700" : "border-red-700"}`}
            />
            {!outfileCheck.ok && <p className="mt-1 text-xs text-red-400">{t(`errors.${outfileCheck.error}`)}</p>}
          </div>
        </div>

        {/* Mode */}
        <fieldset>
          <legend className="mb-1.5 text-xs font-medium text-zinc-400">{t("labels.mode")}</legend>
          <div className="grid gap-2 md:grid-cols-2">
            {(["standalone", "aot"] as BuildMode[]).map((m) => (
              <label
                key={m}
                className={`cursor-pointer rounded-lg border p-3 transition-colors ${mode === m ? "border-blue-500 bg-blue-950/30" : "border-zinc-700 hover:border-zinc-500"}`}
              >
                <input
                  type="radio"
                  name="bun-mode"
                  className="sr-only"
                  checked={mode === m}
                  onChange={() => setMode(m)}
                />
                <span className="block text-sm font-medium text-zinc-100">{t(`labels.mode_${m}`)}</span>
                <span className="mt-1 block text-xs leading-relaxed text-zinc-400">{t(`labels.mode_${m}_hint`)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {/* Targets */}
        <fieldset>
          <legend className="mb-1.5 text-xs font-medium text-zinc-400">{t("labels.targets")}</legend>
          <div className="space-y-2">
            {grouped.map(({ os, items }) => (
              <div key={os} className="rounded-lg border border-zinc-800 p-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">{t(`labels.os_${os}`)}</p>
                <div className="flex flex-wrap gap-2">
                  {items.map((bt) => (
                    <label
                      key={bt.id}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${selected.has(bt.id) ? "border-blue-500 bg-blue-950/40 text-zinc-100" : "border-zinc-700 text-zinc-400 hover:border-zinc-500"}`}
                    >
                      <input
                        type="checkbox"
                        className="accent-blue-600"
                        checked={selected.has(bt.id)}
                        onChange={() => toggleTarget(bt.id)}
                      />
                      {bt.label}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {selected.size === 0 && <p className="mt-1 text-xs text-red-400">{t("errors.no_targets")}</p>}
        </fieldset>

        {/* Shell + advanced flags */}
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="bun-shell" className="mb-1 block text-xs font-medium text-zinc-400">{t("labels.shell")}</label>
            <select
              id="bun-shell"
              value={shell}
              onChange={(e) => setShell(e.target.value as ShellKind)}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-blue-500"
            >
              <option value="sh">{t("labels.shell_sh")}</option>
              <option value="ps1">{t("labels.shell_ps1")}</option>
              <option value="text">{t("labels.shell_text")}</option>
            </select>
          </div>
          <fieldset>
            <legend className="mb-1.5 text-xs font-medium text-zinc-400">{t("labels.advanced")}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {([
                ["minify", minify, setMinify],
                ["sourcemap", sourcemap, setSourcemap],
                ["bytecode", bytecode, setBytecode],
                ["trim", trim, setTrim],
              ] as const).map(([key, value, setter]) => (
                <label key={key} className="inline-flex items-center gap-1.5 text-sm text-zinc-300" title={key === "bytecode" && mode === "aot" ? t("labels.bytecode_aot_note") : undefined}>
                  <input
                    type="checkbox"
                    className="accent-blue-600"
                    checked={value}
                    disabled={key === "bytecode" && mode === "aot"}
                    onChange={(e) => setter(e.target.checked)}
                  />
                  <span className={key === "bytecode" && mode === "aot" ? "text-zinc-600" : undefined}>--{key}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        {/* AOT warning banner */}
        {mode === "aot" && (
          <div className="rounded-lg border border-yellow-900/60 bg-yellow-950/30 p-3 text-xs leading-relaxed text-yellow-200/90" role="note">
            <p>{t("labels.aot_note")}</p>
            <p className="mt-1">{host.os ? t("labels.host_detected", { os: t(`labels.os_${host.os}`), arch: host.arch }) : t("labels.host_unknown")}</p>
          </div>
        )}

        {/* Command preview */}
        <div className="space-y-3">
          {valid && results.map((r, i) => (
            <div key={targets[i].id} className="overflow-hidden rounded-lg border border-zinc-800">
              <div className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-2">
                <span className="font-mono text-xs text-zinc-400">{targets[i].id}</span>
                <button
                  type="button"
                  className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                  onClick={() => void onCopy(i, r.lines.filter((l) => !l.startsWith("#")).join("\n"))}
                >
                  {copiedIndex === i ? t("buttons.copied") : t("buttons.copy")}
                </button>
              </div>
              <pre className="overflow-x-auto bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200"><code>{r.lines.join("\n")}</code></pre>
              {(r.crossPlatform || aotHostTarget(targets[i])) && (
                <p className="border-t border-yellow-900/60 bg-yellow-950/30 px-3 py-2 text-xs text-yellow-200/90">{t("labels.cross_platform_warning", { os: t(`labels.os_${targets[i].os}`), arch: targets[i].arch })}</p>
              )}
            </div>
          ))}
        </div>

        {/* Downloads */}
        {valid && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-lg border border-zinc-600 px-4 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800"
              onClick={() => { downloadText("build-bun.sh", `#!/bin/sh\nset -e\n${plainText.replace(/^# /gm, "# ")}\n`); trackEvent("commands_downloaded"); }}
            >
              {t("buttons.download_sh")}
            </button>
            <button
              type="button"
              className="rounded-lg border border-zinc-600 px-4 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800"
              onClick={() => { downloadText("build-bun.ps1", `${plainText}\n`); trackEvent("commands_downloaded"); }}
            >
              {t("buttons.download_ps1")}
            </button>
            <button
              type="button"
              className="rounded-lg border border-zinc-600 px-4 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800"
              onClick={() => { downloadText("build-bun.txt", plainText + "\n"); trackEvent("commands_downloaded"); }}
            >
              {t("buttons.download_txt")}
            </button>
          </div>
        )}

        {/* CI template */}
        {valid && (
          <div className="overflow-hidden rounded-lg border border-zinc-800">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-2">
              <div>
                <span className="text-xs font-medium text-zinc-300">{t("labels.ci_title")}</span>
                <p className="text-xs text-zinc-500">{t("labels.ci_hint")}</p>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                  onClick={() => setShowCi((v) => !v)}
                >
                  {showCi ? t("buttons.ci_hide") : t("buttons.ci_show")}
                </button>
                <button
                  type="button"
                  className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                  onClick={() => { downloadText("bun-build.yml", ciYaml); trackEvent("ci_template_downloaded"); }}
                >
                  {t("buttons.ci_download")}
                </button>
              </div>
            </div>
            {showCi && (
              <pre className="overflow-x-auto bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200"><code>{ciYaml}</code></pre>
            )}
          </div>
        )}

        {/* Real example block (verified with Bun 1.3.5 on Windows x64) */}
        <div className="overflow-hidden rounded-lg border border-zinc-800">
          <div className="border-b border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-400">{t("labels.example_title")}</div>
          <pre className="overflow-x-auto bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200"><code>{t("labels.example_command")}</code>{"\n"}<code className="text-emerald-400">{t("labels.example_output")}</code></pre>
        </div>

        {/* Limits / privacy */}
        <p className="rounded-lg border border-zinc-800 bg-zinc-900 p-3 text-xs leading-relaxed text-zinc-400">
          {t("labels.limits")}
        </p>
      </div>
    </ToolLayout>
  );
}
