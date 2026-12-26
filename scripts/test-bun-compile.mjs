/**
 * Tests for the Bun compile command generator (src/lib/bun-compile/commands.ts).
 * Pure logic tests — no Bun runtime, no execution, no network.
 * Run: node scripts/test-bun-compile.mjs
 */
import assert from "node:assert/strict";
import {
  BUN_TARGETS,
  buildBatch,
  buildCommandForTarget,
  buildGitHubActions,
  outfileForTarget,
  quotePs,
  validateEntry,
  validateOutfile,
} from "../src/lib/bun-compile/commands.ts";

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error(err?.stack || err);
    process.exit(1);
  }
}

const defaultOpts = {
  mode: "standalone",
  entry: "./index.ts",
  outfile: "myapp",
  minify: false,
  sourcemap: false,
  bytecode: false,
  trim: false,
};

const byId = (id) => BUN_TARGETS.find((t) => t.id === id);
const cmd = (target, opts = defaultOpts, shell = "text") =>
  buildCommandForTarget(target, opts, shell).lines[0];

/* --------------------------- target matrix --------------------------- */

test("emits correct command for every official target", () => {
  const expected = {
    "bun-linux-x64": "bun build --compile --target=bun-linux-x64 ./index.ts --outfile myapp",
    "bun-linux-arm64": "bun build --compile --target=bun-linux-arm64 ./index.ts --outfile myapp",
    "bun-linux-x64-musl": "bun build --compile --target=bun-linux-x64-musl ./index.ts --outfile myapp",
    "bun-linux-arm64-musl": "bun build --compile --target=bun-linux-arm64-musl ./index.ts --outfile myapp",
    "bun-windows-x64": "bun build --compile --target=bun-windows-x64 ./index.ts --outfile myapp.exe",
    "bun-windows-arm64": "bun build --compile --target=bun-windows-arm64 ./index.ts --outfile myapp.exe",
    "bun-darwin-x64": "bun build --compile --target=bun-darwin-x64 ./index.ts --outfile myapp",
    "bun-darwin-arm64": "bun build --compile --target=bun-darwin-arm64 ./index.ts --outfile myapp",
  };
  for (const t of BUN_TARGETS) {
    assert.equal(cmd(t), expected[t.id], t.id);
  }
});

test("covers windows/macos/linux on x64 and arm64", () => {
  const oses = new Set(BUN_TARGETS.map((t) => t.os));
  for (const os of ["windows", "macos", "linux"]) {
    assert.ok(oses.has(os), os);
    for (const arch of ["x64", "arm64"]) {
      assert.ok(BUN_TARGETS.some((t) => t.os === os && t.arch === arch), `${os}-${arch}`);
    }
  }
});

test("adds .exe to windows outfile only when missing", () => {
  assert.equal(outfileForTarget(byId("bun-windows-x64"), "myapp"), "myapp.exe");
  assert.equal(outfileForTarget(byId("bun-windows-x64"), "server.exe"), "server.exe");
  assert.equal(outfileForTarget(byId("bun-linux-x64"), "myapp.exe"), "myapp.exe");
});

test("advanced flags are appended in documented order", () => {
  const line = cmd(byId("bun-linux-x64"), { ...defaultOpts, minify: true, sourcemap: true, bytecode: true, trim: true });
  assert.equal(
    line,
    "bun build --compile --target=bun-linux-x64 --minify --sourcemap --bytecode --trim ./index.ts --outfile myapp",
  );
});

/* ------------------------------ AOT mode ------------------------------ */

test("AOT mode uses bun compile without --target", () => {
  const line = cmd(byId("bun-linux-x64"), { ...defaultOpts, mode: "aot" });
  assert.equal(line, "bun compile ./index.ts --outfile myapp");
  assert.equal(buildCommandForTarget(byId("bun-linux-x64"), { ...defaultOpts, mode: "aot" }, "text").usesCrossTarget, false);
});

test("AOT never emits --target even for windows targets", () => {
  for (const t of BUN_TARGETS) {
    const line = cmd(t, { ...defaultOpts, mode: "aot" });
    assert.ok(!line.includes("--target"), t.id);
    assert.ok(line.startsWith("bun compile "), t.id);
  }
});

test("AOT batch flags cross-platform targets against the host", () => {
  const host = { os: "linux", arch: "x64" };
  const results = buildBatch([byId("bun-linux-x64"), byId("bun-windows-x64"), byId("bun-darwin-arm64")], { ...defaultOpts, mode: "aot" }, "sh", host);
  assert.equal(results[0].crossPlatform, false);
  assert.equal(results[1].crossPlatform, true);
  assert.equal(results[2].crossPlatform, true);
  assert.ok(results[1].lines.some((l) => l.includes("bun compile builds for the platform it runs on")));
});

test("standalone batch never marks crossPlatform", () => {
  const results = buildBatch(BUN_TARGETS, defaultOpts, "sh", { os: "linux", arch: "x64" });
  for (const r of results) assert.equal(r.crossPlatform, false);
});

/* ------------------------------ quoting ------------------------------ */

test("sh quoting uses single quotes", () => {
  assert.equal(cmd(byId("bun-linux-x64"), defaultOpts, "sh"), "bun build --compile --target=bun-linux-x64 './index.ts' --outfile 'myapp'");
});

test("ps1 quoting uses double quotes", () => {
  assert.equal(quotePs("./my app.ts"), `"./my app.ts"`);
  assert.equal(cmd(byId("bun-windows-x64"), defaultOpts, "ps1"), 'bun build --compile --target=bun-windows-x64 "./index.ts" --outfile "myapp.exe"');
});

test("paths with spaces are allowed and quoted", () => {
  const v = validateEntry("./src/my app.ts");
  assert.equal(v.ok, true);
  const line = cmd(byId("bun-linux-x64"), { ...defaultOpts, entry: "./src/my app.ts" }, "sh");
  assert.ok(line.includes("'./src/my app.ts'"), line);
});

/* ---------------------------- validation ---------------------------- */

test("rejects empty entry and outfile", () => {
  assert.equal(validateEntry("").ok, false);
  assert.equal(validateEntry("   ").ok, false);
  assert.equal(validateOutfile("").ok, false);
});

test("rejects newlines, control chars and quotes", () => {
  const bad = ["a\nb", "a\rb", "a\tb", "a;b", "a&b", "a|b", "a>b", "a<b", "a$b", "`cmd`", "a'b", 'a"b', "a\x01b", "a\\b", "a*b"];
  for (const value of bad) {
    assert.equal(validateEntry(value).ok, false, JSON.stringify(value));
    assert.equal(validateOutfile(value).ok, false, JSON.stringify(value));
  }
});

test("rejects leading dash (argument injection)", () => {
  assert.equal(validateEntry("--evil").ok, false);
  assert.equal(validateOutfile("-o").ok, false);
  assert.equal(validateEntry("x.ts").ok, true);
});

test("outfile rejects path separators", () => {
  assert.equal(validateOutfile("a/b").ok, false);
  assert.equal(validateOutfile("a\\b").ok, false);
  assert.equal(validateOutfile("..").ok, true); // no slash: harmless filename
  assert.equal(validateOutfile("my-app.v2").ok, true);
});

/* ---------------------------- GitHub Actions ---------------------------- */

function yamlChecks(yaml, { aot = false, targets }) {
  const code = yaml.replace(/#.*$/gm, ""); // comments may discuss limits freely
  assert.ok(yaml.includes("workflow_dispatch:"), "manual trigger");
  assert.ok(yaml.includes("permissions:"), "permissions block");
  assert.ok(yaml.includes("contents: read"), "least privilege");
  assert.ok(!/secrets\.|github\.token|GITHUB_TOKEN/i.test(code), "no secrets");
  assert.ok(yaml.includes("oven-sh/setup-bun@v2"), "setup-bun");
  assert.ok(yaml.includes("actions/checkout@v4"), "checkout");
  assert.ok(yaml.includes("actions/upload-artifact@v4"), "upload artifact");
  assert.ok(!yaml.includes("\t"), "no tabs");
  assert.ok(!code.includes("release") && !code.includes("publish"), "no release steps");
  for (const t of targets) {
    const id = typeof t === "string" ? t : t.id;
    assert.ok(yaml.includes(id), `target ${id} present`);
  }
  if (!aot) {
    assert.ok(yaml.includes("runs-on: ubuntu-latest"), "single ubuntu runner");
  }
}

test("standalone YAML builds all targets on one ubuntu runner", () => {
  const yaml = buildGitHubActions([byId("bun-linux-x64"), byId("bun-windows-x64"), byId("bun-darwin-arm64")], defaultOpts);
  yamlChecks(yaml, { targets: ["bun-linux-x64", "bun-windows-x64", "bun-darwin-arm64"] });
  assert.ok(yaml.includes("runs-on: ubuntu-latest"));
  assert.ok(yaml.includes("--target=bun-darwin-arm64"), "cross-compile command present");
  const runs = yaml.match(/runs-on:/g).length;
  assert.equal(runs, 1);
});

test("standalone YAML uploads uniquely named artifacts per target", () => {
  const yaml = buildGitHubActions([byId("bun-windows-x64"), byId("bun-linux-x64")], defaultOpts);
  assert.ok(yaml.includes("name: myapp.exe-bun-windows-x64"));
  assert.ok(yaml.includes("path: myapp.exe"));
  assert.ok(yaml.includes("name: myapp-bun-linux-x64"));
  const names = [...yaml.matchAll(/name: (\S+)$/gm)].map((m) => m[1]);
  assert.equal(new Set(names).size, names.length, "artifact names unique");
});

test("AOT YAML uses a matching native runner per target", () => {
  const yaml = buildGitHubActions(
    [byId("bun-linux-x64"), byId("bun-windows-x64"), byId("bun-darwin-arm64"), byId("bun-darwin-x64")],
    { ...defaultOpts, mode: "aot" },
  );
  yamlChecks(yaml, { aot: true, targets: ["bun-linux-x64", "bun-windows-x64", "bun-darwin-arm64", "bun-darwin-x64"] });
  assert.ok(yaml.includes("runs-on: ubuntu-latest"));
  assert.ok(yaml.includes("runs-on: windows-latest"));
  assert.ok(yaml.includes("runs-on: macos-latest"));
  assert.ok(yaml.includes("runs-on: macos-13"));
  assert.ok(!yaml.includes("--no-aot"));
  assert.ok(yaml.includes("bun compile ./index.ts --outfile myapp"));
});

test("AOT YAML skips targets without a standard runner and explains why", () => {
  const yaml = buildGitHubActions([byId("bun-linux-x64-musl")], { ...defaultOpts, mode: "aot" });
  assert.ok(!yaml.includes("runs-on:"), "no runner emitted");
  assert.ok(yaml.includes("Skipped bun-linux-x64-musl"));
  assert.ok(yaml.includes("self-hosted runner or use standalone mode"));
});

test("YAML jobs use valid identifiers derived from target ids", () => {
  const yaml = buildGitHubActions([byId("bun-linux-x64"), byId("bun-windows-x64")], { ...defaultOpts, mode: "aot" });
  const jobIds = [...yaml.matchAll(/^  (build-[a-z0-9-]+):$/gm)].map((m) => m[1]);
  assert.ok(jobIds.length >= 1);
  for (const id of jobIds) assert.match(id, /^[a-z][a-z0-9_-]*$/);
});

console.log(`\nAll ${passed} tests passed.`);
