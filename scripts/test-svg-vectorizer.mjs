/* Node tests for the png-to-svg vectorizer core. Run: node scripts/test-svg-vectorizer.mjs */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { buildSvg, hexOf, isSupportedImageType, scaledDimensions, traceImageData } from "../src/lib/svg-vectorizer/trace.ts";
import { DEFAULT_SETTINGS, MAX_INPUT_BYTES } from "../src/lib/svg-vectorizer/types.ts";

/* ------------------------------ helpers ---------------------------------- */

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}
async function runAll() {
  let pass = 0;
  let fail = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log(`  ok  ${t.name}`);
      pass++;
    } catch (err) {
      console.log(`  FAIL ${t.name}`);
      console.log(String(err?.stack ?? err).split("\n").slice(0, 6).join("\n"));
      fail++;
    }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
}

/* ------------------------------ helpers ---------------------------------- */

let nextId = 0;
/** Build a plain ImageData-like object (no DOM needed). RGBA, top-left origin. */
function makeImageData(width, height, painter) {
  const data = new Uint8ClampedArray(width * height * 4);
  const ctx = {
    width,
    height,
    fill(x, y, r, g, b, a = 255) {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    },
    rect(x0, y0, x1, y1, r, g, b, a = 255) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) ctx.fill(x, y, r, g, b, a);
    },
    disc(cx, cy, rad, r, g, b, a = 255) {
      for (let y = Math.floor(cy - rad); y <= cy + rad; y++)
        for (let x = Math.floor(cx - rad); x <= cx + rad; x++)
          if ((x - cx) ** 2 + (y - cy) ** 2 <= rad * rad) ctx.fill(x, y, r, g, b, a);
    },
    id: nextId++,
  };
  painter(ctx);
  return { width, height, data };
}

/* -------------------------------- tests ---------------------------------- */

test("traceImageData: colored shapes on transparent background produce layers", () => {
  // 96x64: transparent bg, blue rect, orange disc, white band.
  const img = makeImageData(96, 64, (c) => {
    c.rect(8, 8, 40, 28, 37, 99, 235);
    c.disc(70, 30, 16, 245, 158, 11);
    c.rect(8, 44, 88, 54, 255, 255, 255);
  });
  const output = traceImageData(img, { ...DEFAULT_SETTINGS, maxColors: 8, maxSide: 1024 }, 96, 64);
  assert.equal(output.traceWidth, 96);
  assert.equal(output.traceHeight, 64);
  assert.equal(output.sourceWidth, 96);
  assert.ok(output.layers.length >= 3, `expected >=3 layers, got ${output.layers.length}`);
  assert.ok(output.totalPaths > 0);
  const transparent = output.layersInfo.filter((l) => l.transparent);
  assert.ok(transparent.length >= 1, "expected a fully transparent background layer");
  const hexes = new Set(output.layersInfo.map((l) => l.hex));
  assert.ok(hexes.has("#2563eb"), `blue layer missing: ${[...hexes].join(",")}`);
  assert.ok(hexes.has("#f59e0b"), `orange layer missing: ${[...hexes].join(",")}`);
  assert.ok(hexes.has("#ffffff"), `white layer missing: ${[...hexes].join(",")}`);
  // Transparent layer is the quantized background color (near-black with alpha 0).
  assert.equal(transparent[0].alpha, 0);
});

test("buildSvg: grouped editable SVG with viewBox and transparent layer dropped", () => {
  const img = makeImageData(96, 64, (c) => {
    c.rect(8, 8, 40, 28, 37, 99, 235);
    c.disc(70, 30, 16, 245, 158, 11);
    c.rect(8, 44, 88, 54, 255, 255, 255);
  });
  const output = traceImageData(img, { ...DEFAULT_SETTINGS, maxColors: 8 }, 96, 64);
  const { svg, layersInfo } = buildSvg(output);

  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), "svg root with xmlns");
  assert.ok(svg.includes('viewBox="0 0 96 64"'), "viewBox matches traced size");
  assert.ok(svg.includes('width="96"'), "explicit width");
  assert.ok(svg.includes('height="64"'), "explicit height");

  // Groups per color, paths carry only geometry
  const groups = svg.match(/<g id="color-\d+"/g) ?? [];
  assert.equal(groups.length, layersInfo.length);
  const transparentDropped = !svg.includes('fill-opacity="0"');
  assert.ok(transparentDropped, "transparent background layer must be dropped, not painted with fill-opacity=0");
  assert.ok(!svg.includes("<script"), "no scripts in output");
  assert.ok(!svg.includes("<image"), "no embedded raster in output — real vector shapes only");

  const expectedPaths = layersInfo.reduce((sum, l) => sum + l.pathCount, 0);
  const pathTags = svg.match(/<path d="/g) ?? [];
  assert.equal(pathTags.length, expectedPaths, `paths ${pathTags.length} should equal non-transparent non-hole paths ${expectedPaths}`);
  assert.ok(expectedPaths < output.totalPaths, "transparent layer paths are excluded from the svg");
  // Every path d starts with M and ends with Z (closed shapes)
  for (const m of svg.matchAll(/<path d="([^"]+)"/g)) {
    assert.ok(/^[M]/.test(m[1].trim()) && /Z\s*$/.test(m[1]), "path d is a closed shape");
  }
});

test("buildSvg: recoloring overrides fill while originalHex is preserved", () => {
  const img = makeImageData(96, 64, (c) => {
    c.rect(8, 8, 40, 28, 37, 99, 235);
    c.disc(70, 30, 16, 245, 158, 11);
  });
  const output = traceImageData(img, { ...DEFAULT_SETTINGS, maxColors: 6 }, 96, 64);
  const blueLayer = output.layersInfo.find((l) => l.hex === "#2563eb");
  assert.ok(blueLayer, "blue layer exists");
  const { svg, layersInfo } = buildSvg(output, { [blueLayer.index]: "#ff0000" });
  assert.ok(svg.includes('fill="#ff0000"'), "override color used in svg");
  assert.ok(!svg.includes("#2563eb"), "original color fully replaced");
  const updated = layersInfo.find((l) => l.index === blueLayer.index);
  assert.equal(updated.hex, "#ff0000");
  assert.equal(updated.originalHex, "#2563eb");
});

test("presets: photo and lineart both produce usable output", () => {
  const img = makeImageData(80, 60, (c) => {
    // A small gradient photo stand-in
    for (let y = 0; y < 60; y++)
      for (let x = 0; x < 80; x++) c.fill(x, y, Math.round((x / 79) * 255), Math.round((y / 59) * 255), 128);
  });
  const photo = traceImageData(img, { preset: "photo", maxColors: 8, smoothing: true, maxSide: 1024 }, 80, 60);
  assert.ok(photo.totalPaths > 0);
  const { svg: photoSvg } = buildSvg(photo);
  assert.ok(photoSvg.includes("<g"));

  const line = makeImageData(80, 60, (c) => {
    c.rect(0, 0, 79, 59, 0, 0, 0);
    c.rect(10, 10, 69, 49, 255, 255, 255);
    c.rect(20, 20, 59, 39, 0, 0, 0);
  });
  const lineart = traceImageData(line, { preset: "lineart", maxColors: 2, smoothing: false, maxSide: 1024 }, 80, 60);
  assert.ok(lineart.totalPaths > 0);
  const { svg: lineSvg } = buildSvg(lineart);
  assert.ok(lineSvg.includes('fill="#000000"') && lineSvg.includes('fill="#ffffff"'), "lineart keeps both ink colors");
});

test("guards: unsupported types and limits", () => {
  assert.equal(isSupportedImageType({ type: "image/png", name: "a.png" }), true);
  assert.equal(isSupportedImageType({ type: "", name: "photo.JPG" }), true);
  assert.equal(isSupportedImageType({ type: "image/webp", name: "" }), true);
  assert.equal(isSupportedImageType({ type: "text/plain", name: "notes.txt" }), false);
  assert.equal(isSupportedImageType({ type: "application/pdf", name: "doc.pdf" }), false);
  assert.equal(MAX_INPUT_BYTES, 30 * 1024 * 1024);
  assert.equal(hexOf({ r: 0, g: 128, b: 255, a: 255 }), "#0080ff");
  // Trace resolution is capped to maxSide, never upscaled
  assert.deepEqual(scaledDimensions(96, 64, 1024), { traceWidth: 96, traceHeight: 64 });
  assert.deepEqual(scaledDimensions(4000, 2000, 1024), { traceWidth: 1024, traceHeight: 512 });
  assert.deepEqual(scaledDimensions(2000, 4000, 512), { traceWidth: 256, traceHeight: 512 });
});

/* ------------------------- wiring & i18n checks --------------------------- */

test("page, layout, directory and messages are wired consistently", () => {
  const root = process.cwd();
  const slug = "png-to-svg";
  const pagePath = `${root}/src/app/[locale]/tools/${slug}/page.tsx`;
  const layoutPath = `${root}/src/app/[locale]/tools/${slug}/layout.tsx`;
  assert.ok(existsSync(pagePath), "page.tsx missing");
  assert.ok(existsSync(layoutPath), "layout.tsx missing");
  const page = readFileSync(pagePath, "utf8");
  const layout = readFileSync(layoutPath, "utf8");
  assert.ok(page.includes(`slug="${slug}"`));
  assert.ok(page.includes("ToolLayout"));
  assert.ok(page.includes("svg-vectorizer/trace.ts"));
  for (const snippet of ["en:", "es:", "zh:", "ja:", "ko:", "ru:", '"x-default"']) {
    assert.ok(layout.includes(snippet), `layout missing hreflang ${snippet}`);
  }
  assert.ok(layout.includes(`ToolMessages slug="${slug}"`));

  const scene = readFileSync(`${root}/src/data/scene-of-slug.ts`, "utf8");
  assert.ok(scene.includes(`"${slug}": "image"`), "slug missing from scene-of-slug mapping");
  const ymyl = readFileSync(`${root}/src/data/ymyl-tools.ts`, "utf8");
  assert.ok(!ymyl.includes(`"${slug}"`), "image tools are not YMYL; must not appear");

  const requiredKeys = ["buttons", "labels", "errors", "results", "palette", "notes"];
  for (const loc of ["en", "zh", "ja", "ko", "ru", "es", "de", "fr", "pt"]) {
    const msgs = JSON.parse(readFileSync(`${root}/messages/${loc}.json`, "utf8"));
    assert.ok(msgs.home.tools[slug]?.name, `${loc}: home.tools entry missing`);
    assert.ok(msgs.home.tools[slug]?.description, `${loc}: home.tools description missing`);
    const tool = msgs.tools[slug];
    assert.ok(tool, `${loc}: tools.${slug} block missing`);
    assert.ok(tool.metadata?.title && tool.metadata?.description, `${loc}: metadata missing`);
    assert.ok(tool.title && tool.description, `${loc}: title/description missing`);
    assert.ok(Array.isArray(tool.faqs) && tool.faqs.length >= 4, `${loc}: faqs missing`);
    assert.ok(tool.faqs.every((f) => f.question && f.answer), `${loc}: faqs must use question/answer`);
    assert.ok(tool.guide?.howTo?.items?.length >= 3, `${loc}: howTo guide missing`);
    assert.ok(tool.guide?.intro?.title && tool.guide?.intro?.paragraphs?.length, `${loc}: guide intro missing`);
    assert.ok(Array.isArray(tool.relatedTools) && tool.relatedTools.length >= 2, `${loc}: relatedTools missing`);
    for (const rel of tool.relatedTools) {
      const target = rel.href.replace(/^\/tools\//, "");
      assert.ok(existsSync(`${root}/src/app/[locale]/tools/${target}/page.tsx`), `${loc}: broken related tool ${rel.href}`);
    }
    for (const key of requiredKeys) {
      assert.ok(tool[key] && typeof tool[key] === "object", `${loc}: missing ${key} block`);
    }
  }
});

test("messages make accurate claims (real vectors, local processing, no overpromising)", () => {
  const en = JSON.parse(readFileSync(`${process.cwd()}/messages/en.json`, "utf8"));
  const tool = en.tools["png-to-svg"];
  const flat = JSON.stringify(tool).toLowerCase();
  // Real vectors, not an embedded picture
  assert.ok(flat.includes("vector"), "should describe real vector shapes");
  assert.ok(!flat.includes("ocr"), "no OCR claims for a raster vectorizer");
  assert.ok(flat.includes("never uploaded") || flat.includes("never leaves your device"), "privacy claim present");
  assert.ok(!flat.includes("unlimited pages"), "no overpromising");
  const kw = JSON.stringify(tool.keywords).toLowerCase();
  for (const k of ["png to svg", "image vectorizer", "image to svg"]) {
    assert.ok(kw.includes(k), `keyword missing: ${k}`);
  }
});

await runAll();
