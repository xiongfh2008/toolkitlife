/**
 * Bun compile command generator — pure TypeScript, no I/O, no eval.
 *
 * Verified against:
 *   - https://bun.sh/docs/compiler/executables  (bun build --compile, --target list)
 *   - https://bun.com/docs/compiler/aot         (bun compile = bun build --compile --aot)
 *
 * Safety model: user input is validated and REJECTED (not escaped) when it
 * contains quotes, shell metacharacters, control characters or a leading
 * dash. Accepted values are then wrapped in the appropriate shell quoting so
 * spaces stay safe. Nothing here ever executes.
 */

export type OsName = "windows" | "macos" | "linux";
export type Arch = "x64" | "arm64";

export interface BunTarget {
  /** Value passed to --target, e.g. "bun-linux-x64". */
  id: string;
  os: OsName;
  arch: Arch;
  libc?: "glibc" | "musl";
  /** Executable extension on that OS ("" when none). */
  ext: "" | ".exe";
  label: string;
}

/** Official --target values from https://bun.sh/docs/compiler/executables#supported-targets */
export const BUN_TARGETS: BunTarget[] = [
  { id: "bun-linux-x64", os: "linux", arch: "x64", libc: "glibc", ext: "", label: "Linux x64 (glibc)" },
  { id: "bun-linux-arm64", os: "linux", arch: "arm64", libc: "glibc", ext: "", label: "Linux arm64 (glibc)" },
  { id: "bun-linux-x64-musl", os: "linux", arch: "x64", libc: "musl", ext: "", label: "Linux x64 (musl)" },
  { id: "bun-linux-arm64-musl", os: "linux", arch: "arm64", libc: "musl", ext: "", label: "Linux arm64 (musl)" },
  { id: "bun-windows-x64", os: "windows", arch: "x64", ext: ".exe", label: "Windows x64" },
  { id: "bun-windows-arm64", os: "windows", arch: "arm64", ext: ".exe", label: "Windows arm64" },
  { id: "bun-darwin-x64", os: "macos", arch: "x64", ext: "", label: "macOS x64" },
  { id: "bun-darwin-arm64", os: "macos", arch: "arm64", ext: "", label: "macOS arm64" },
];

export type BuildMode = "standalone" | "aot";
export type ShellKind = "sh" | "ps1" | "text";

export interface BuildOptions {
  mode: BuildMode;
  entry: string;
  outfile: string;
  minify: boolean;
  sourcemap: boolean;
  bytecode: boolean;
  trim: boolean;
}

/* ------------------------------ validation ------------------------------ */

/** Characters that must never reach a shell. Rejected outright. */
const FORBIDDEN_CHARS = /["'`$;&|<>(){}[\]!*?~#\\\n\r\t\u0000-\u001f\u007f]/;

export interface ValidationResult {
  ok: boolean;
  /** i18n error key; null when valid. */
  error: "entry_empty" | "entry_forbidden" | "entry_leading_dash" | "outfile_empty" | "outfile_forbidden" | "outfile_slash" | "outfile_leading_dash" | null;
}

export function validateEntry(raw: string): ValidationResult {
  const value = raw.trim();
  if (!value) return { ok: false, error: "entry_empty" };
  if (FORBIDDEN_CHARS.test(value)) return { ok: false, error: "entry_forbidden" };
  if (value.startsWith("-")) return { ok: false, error: "entry_leading_dash" };
  return { ok: true, error: null };
}

export function validateOutfile(raw: string): ValidationResult {
  const value = raw.trim();
  if (!value) return { ok: false, error: "outfile_empty" };
  if (FORBIDDEN_CHARS.test(value)) return { ok: false, error: "outfile_forbidden" };
  if (/[\\/]/.test(value)) return { ok: false, error: "outfile_slash" };
  if (value.startsWith("-")) return { ok: false, error: "outfile_leading_dash" };
  return { ok: true, error: null };
}

/* ------------------------------ quoting ------------------------------ */

/** POSIX sh: single quotes are literal; there are no ' in accepted input. */
export function quoteSh(value: string): string {
  return `'${value}'`;
}

/** PowerShell: double quotes; no " or $ in accepted input, so literal. */
export function quotePs(value: string): string {
  return `"${value}"`;
}

function quoteFor(shell: ShellKind, value: string): string {
  if (shell === "sh") return quoteSh(value);
  if (shell === "ps1") return quotePs(value);
  return value;
}

/** Add .exe for Windows targets (Bun does this automatically; we make it explicit). */
export function outfileForTarget(target: BunTarget, outfile: string): string {
  return target.ext && !outfile.toLowerCase().endsWith(".exe") ? outfile + target.ext : outfile;
}

/* ------------------------------ commands ------------------------------ */

export interface CommandResult {
  /** One command per line, comments prefixed per shell. */
  lines: string[];
  /** True when target differs from the build machine (AOT limitation). */
  crossPlatform: boolean;
  /** True when --target differs from the machine bun runs on (standalone). */
  usesCrossTarget: boolean;
}

function commentPrefix(shell: ShellKind): string {
  return shell === "ps1" ? "#" : "#";
}

export function buildCommandForTarget(
  target: BunTarget,
  opts: BuildOptions,
  shell: ShellKind,
): CommandResult {
  const entry = quoteFor(shell, opts.entry);
  const outfile = quoteFor(shell, outfileForTarget(target, opts.outfile));
  const flags: string[] = [];

  if (opts.mode === "standalone") {
    flags.push("build", "--compile", `--target=${target.id}`);
    if (opts.minify) flags.push("--minify");
    if (opts.sourcemap) flags.push("--sourcemap");
    if (opts.bytecode) flags.push("--bytecode");
    if (opts.trim) flags.push("--trim");
    flags.push(entry, "--outfile", outfile);
    return { lines: [`bun ${flags.join(" ")}`], crossPlatform: false, usesCrossTarget: true };
  }

  // AOT: bun compile builds for the platform it runs on; --target would
  // require --no-aot (plain bundling). See bun.com/docs/compiler/aot.
  flags.push("compile");
  if (opts.minify) flags.push("--minify");
  if (opts.sourcemap) flags.push("--sourcemap");
  if (opts.trim) flags.push("--trim");
  flags.push(entry, "--outfile", outfile);
  return { lines: [`bun ${flags.join(" ")}`], crossPlatform: false, usesCrossTarget: false };
}

/**
 * Full batch output for every selected target.
 * @param hostOs/arch the (detected) platform bun runs on; null when unknown.
 */
export function buildBatch(
  targets: BunTarget[],
  opts: BuildOptions,
  shell: ShellKind,
  host: { os: OsName | null; arch: Arch | null },
): CommandResult[] {
  return targets.map((target) => {
    const result = buildCommandForTarget(target, opts, shell);
    if (opts.mode === "aot" && host.os && host.arch) {
      result.crossPlatform = target.os !== host.os || target.arch !== host.arch;
    }
    const header = `${commentPrefix(shell)} ${target.id}`;
    const lines = [header, ...result.lines];
    if (result.crossPlatform) {
      lines.push(
        `${commentPrefix(shell)} NOTE: bun compile builds for the platform it runs on only.`,
      );
      lines.push(
        `${commentPrefix(shell)} Run this on a ${target.os} ${target.arch} machine/CI runner, or use standalone mode with --target.`,
      );
    } else if (opts.mode === "aot" && (!host.os || !host.arch)) {
      lines.push(
        `${commentPrefix(shell)} NOTE: bun compile builds for the platform it runs on only.`,
      );
    }
    return { ...result, lines };
  });
}

/* --------------------------- GitHub Actions --------------------------- */

/**
 * Native GitHub-hosted runner for an AOT target, or null when no standard
 * runner matches (musl libc targets).
 *
 * Verified against:
 *   https://docs.github.com/en/actions/reference/runners/github-hosted-runners
 *   - Linux x64:      ubuntu-latest (x64)
 *   - Linux arm64:    ubuntu-24.04-arm (no "latest" alias for arm64)
 *   - Windows x64:    windows-latest (x64)
 *   - Windows arm64:  windows-11-arm (public preview, arm64)
 *   - macOS arm64:    macos-latest (arm64)
 *   - macOS Intel:    macos-15-intel (macos-13 was retired)
 * Intel and ARM runners are never mixed: each target maps to a runner with
 * the same OS and architecture, because AOT builds only for its host.
 */
export function aotRunnerFor(t: BunTarget): string | null {
  if (t.os === "windows") return t.arch === "x64" ? "windows-latest" : "windows-11-arm";
  if (t.os === "macos") return t.arch === "arm64" ? "macos-latest" : "macos-15-intel";
  return t.libc === "glibc" ? (t.arch === "x64" ? "ubuntu-latest" : "ubuntu-24.04-arm") : null;
}

/**
 * CI template: build + upload artifacts only. workflow_dispatch trigger,
 * minimal permissions, no secrets, no release steps.
 * Standalone cross-compiles from one ubuntu runner; AOT needs a matrix
 * because it builds for the runner platform only.
 */
export function buildGitHubActions(
  targets: BunTarget[],
  opts: BuildOptions,
): string {
  if (opts.mode === "aot") {
    // AOT builds for the runner platform only, so every target needs a
    // matching native runner. Targets without a standard runner are skipped
    // with a comment instead of emitting a wrong command.
    const lines: string[] = [
      "# AOT build-only workflow. bun compile builds for the platform it runs on,",
      "# so each target runs on a matching runner. No secrets, no publishing,",
      "# manual trigger only.",
      "name: Build executables (AOT)",
      "",
      "on:",
      "  workflow_dispatch:",
      "",
      "permissions:",
      "  contents: read",
      "",
      "jobs:",
    ];
    const skipped: BunTarget[] = [];
    let jobIndex = 0;
    for (const t of targets) {
      const runner = aotRunnerFor(t);
      if (!runner) {
        skipped.push(t);
        continue;
      }
      const out = outfileForTarget(t, opts.outfile);
      if (jobIndex > 0) lines.push("");
      lines.push(`  build-${t.id}:`);
      lines.push(`    runs-on: ${runner}`);
      lines.push("    steps:");
      lines.push("      - uses: actions/checkout@v4");
      lines.push("      - uses: oven-sh/setup-bun@v2");
      lines.push("        with:");
      lines.push("          bun-version: latest");
      lines.push("      - run: bun install --frozen-lockfile");
      lines.push("        continue-on-error: true");
      lines.push(`      - run: ${buildCommandForTarget(t, opts, "text").lines[0]}`);
      lines.push("      - uses: actions/upload-artifact@v4");
      lines.push("        with:");
      // Artifact names must be unique within a workflow run.
      lines.push(`          name: ${out}-${t.id}`);
      lines.push(`          path: ${out}`);
      jobIndex++;
    }
    for (const t of skipped) {
      const reason = t.libc === "musl" ? "GitHub-hosted runners are glibc-only, so AOT cannot target musl here" : "no standard GitHub-hosted runner matches this platform";
      lines.push(`# Skipped ${t.id}: ${reason}.`);
      lines.push("# Build it on a self-hosted runner or use standalone mode with --target.");
    }
    return lines.join("\n") + "\n";
  }

  // Standalone: one ubuntu runner cross-compiles every selected target.
  const lines = [
    "# Build-only workflow: cross-compiles standalone executables and uploads",
    "# artifacts. No secrets, no publishing, manual trigger only.",
    "name: Build executables",
    "",
    "on:",
    "  workflow_dispatch:",
    "",
    "permissions:",
    "  contents: read",
    "",
    "jobs:",
    "  build:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - uses: actions/checkout@v4",
    "      - uses: oven-sh/setup-bun@v2",
    "        with:",
    "          bun-version: latest",
    "      - run: bun install --frozen-lockfile",
    "        continue-on-error: true",
  ];
  for (const t of targets) {
    lines.push(`      - name: Build ${t.id}`);
    lines.push(`        run: ${buildCommandForTarget(t, opts, "text").lines[0]}`);
    const out = outfileForTarget(t, opts.outfile);
    lines.push("      - uses: actions/upload-artifact@v4");
    lines.push("        with:");
    // Artifact names must be unique within a workflow run.
    lines.push(`          name: ${out}-${t.id}`);
    lines.push(`          path: ${out}`);
  }
  return lines.join("\n") + "\n";
}
