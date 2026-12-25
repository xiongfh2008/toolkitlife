/**
 * Automated test suite for the 3MF→STL conversion core.
 *
 * Generates every fixture programmatically with JSZip (legal, reproducible,
 * self-made files) and verifies the exported STL by re-reading the actual
 * output — not just "the file is non-empty".
 *
 * Run: node scripts/test-3mf.mjs
 */

import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  convert3mfToTriangles,
  exportStlBinary,
  exportStlAscii,
  readBinaryStl,
  readAsciiStl,
  binaryStlLength,
  Err3mf,
} from "../src/lib/3mf/core.ts";

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.error(`  ✗ ${name}\n    ${err?.message ?? err}`);
  }
}

function expectError(code) {
  return (err) => {
    if (err instanceof Error && err.name === "ThreeMfError") {
      return err.code === code;
    }
    return false;
  };
}

async function expectThrows(name, fn, code) {
  await test(name, async () => {
    await assert.rejects(fn, expectError(code));
  });
}

/* ------------------------------------------------------------------ */
/* 3MF fixture builder                                                 */
/* ------------------------------------------------------------------ */

const XML_DECL = `<?xml version="1.0" encoding="UTF-8"?>\n`;

function cubeMeshModel({ unit = "millimeter", size = 20, offset = null } = {}) {
  // Axis-aligned cube from (0,0,0) to (size,size,size), 12 triangles.
  const s = size;
  const ox = offset?.[0] ?? 0, oy = offset?.[1] ?? 0, oz = offset?.[2] ?? 0;
  const v = (x, y, z) =>
    `<vertex x="${(x + ox).toString()}" y="${(y + oy).toString()}" z="${(z + oz).toString()}"/>`;
  return `<mesh>
  <vertices>
    ${v(0, 0, 0)}${v(s, 0, 0)}${v(s, s, 0)}${v(0, s, 0)}
    ${v(0, 0, s)}${v(s, 0, s)}${v(s, s, s)}${v(0, s, s)}
  </vertices>
  <triangles>
    <triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="3" v3="2"/>
    <triangle v1="4" v2="5" v3="6"/><triangle v1="4" v2="6" v3="7"/>
    <triangle v1="0" v2="1" v3="5"/><triangle v1="0" v2="5" v3="4"/>
    <triangle v1="3" v2="7" v3="6"/><triangle v1="3" v2="6" v3="2"/>
    <triangle v1="0" v2="4" v3="7"/><triangle v1="0" v2="7" v3="3"/>
    <triangle v1="1" v2="2" v3="6"/><triangle v1="1" v2="6" v3="5"/>
  </triangles>
</mesh>`;
}

function wrapModel({ body, unit = "millimeter", build = `<item objectid="1"/>`, xmlns = `xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"`, metadata = "" }) {
  return `${XML_DECL}<model ${xmlns} unit="${unit}"${build === null ? "" : ""} xml:lang="en-US">
  <metadata name="Title">Test Model</metadata>
  ${metadata}
  <resources>
    ${body}
  </resources>
  <build>
    ${build ?? ""}
  </build>
</model>`;
}

async function build3mf({ model, relsTarget = "/3D/3dmodel.model", contentTypes = true, rels = true, modelPath = "3D/3dmodel.model", extraParts = {}, overrideContentType = false } = {}) {
  const zip = new JSZip();
  if (contentTypes) {
    const ct = overrideContentType
      ? `${XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>`
      : `${XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
    zip.file("[Content_Types].xml", ct);
  }
  if (rels) {
    const relsXml = relsTarget === null
      ? `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/thumbnail" Target="/metadata/thumbnail.png"/></Relationships>`
      : `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="${relsTarget}"/></Relationships>`;
    zip.file("_rels/.rels", relsXml);
  }
  if (model !== null && model !== undefined) {
    zip.file(modelPath, model);
  }
  for (const [name, content] of Object.entries(extraParts)) {
    zip.file(name, content);
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/* ------------------------------------------------------------------ */
/* 1. Valid conversions                                                */
/* ------------------------------------------------------------------ */

console.log("Valid conversions:");

await test("20mm cube: triangle count, bbox, binary STL length 84+50×12, round-trip", async () => {
  const data = await build3mf({ model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel({ size: 20 })}</object>` }) });
  const result = await convert3mfToTriangles(data);
  assert.equal(result.info.triangleCount, 12);
  assert.equal(result.info.unit, "millimeter");
  assert.equal(result.info.unitToMm, 1);
  assert.deepEqual(result.bbox.min.map(Math.round), [0, 0, 0]);
  assert.deepEqual(result.bbox.max.map(Math.round), [20, 20, 20]);

  const stl = exportStlBinary(result.triangles);
  assert.equal(stl.byteLength, binaryStlLength(12), "binary STL length must be 84+50×12");
  assert.equal(new DataView(stl.buffer).getUint32(80, true), 12);
  assert.equal(stl[0], 0x54); // "T" — header must NOT start with "solid"

  // Round-trip: re-read the actual bytes.
  const back = readBinaryStl(stl);
  assert.equal(back.triangleCount, 12);
  assert.deepEqual(Array.from(back.triangles.slice(0, 3)), Array.from(result.triangles.slice(0, 3)));
  const backBboxMin = [Math.min(...back.triangles.filter((_, i) => i % 3 === 0)), Math.min(...back.triangles.filter((_, i) => i % 3 === 1)), Math.min(...back.triangles.filter((_, i) => i % 3 === 2))];
  assert.deepEqual(backBboxMin.map(Math.round), [0, 0, 0]);
});

await test("1-inch cube exports 25.4mm exactly", async () => {
  const data = await build3mf({ model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel({ size: 1 })}</object>`, unit: "inch" }) });
  const result = await convert3mfToTriangles(data);
  assert.equal(result.info.unit, "inch");
  assert.equal(result.info.unitToMm, 25.4);
  const stl = readBinaryStl(exportStlBinary(result.triangles));
  const xs = stl.triangles.filter((_, i) => i % 3 === 0);
  const maxX = Math.max(...xs);
  assert.ok(Math.abs(maxX - 25.4) < 1e-4, `max X should be 25.4mm, got ${maxX}`);
});

await test("micron unit converts (20000 micron → 20mm)", async () => {
  const data = await build3mf({ model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel({ size: 20000 })}</object>`, unit: "micron" }) });
  const result = await convert3mfToTriangles(data);
  const stl = readBinaryStl(exportStlBinary(result.triangles));
  const maxX = Math.max(...stl.triangles.filter((_, i) => i % 3 === 0));
  assert.ok(Math.abs(maxX - 20) < 1e-4, `expected 20mm, got ${maxX}`);
});

await test("two displaced build instances: 24 triangles, world positions preserved", async () => {
  const body = `<object id="1" type="model">${cubeMeshModel({ size: 10 })}</object>`;
  const model = wrapModel({
    body,
    build: `<item objectid="1"/><item objectid="1" transform="1 0 0 0 1 0 0 0 1 10 0 0"/>`,
  });
  const data = await build3mf({ model });
  const result = await convert3mfToTriangles(data);
  assert.equal(result.info.triangleCount, 24, "both instances exported");
  assert.equal(result.info.buildItemCount, 2);
  const stl = readBinaryStl(exportStlBinary(result.triangles));
  const xs = stl.triangles.filter((_, i) => i % 3 === 0);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  assert.ok(Math.abs(minX - 0) < 1e-6, "first instance at x=0");
  assert.ok(Math.abs(maxX - 20) < 1e-6, `second instance spans to x=20, got ${maxX}`);
});

await test("nested component with 90° Z rotation + X mirror: world coordinates verified", async () => {
  // Asymmetric single triangle (0,0,0),(10,0,0),(0,5,0) so the transform chain
  // is fully verifiable from the output vertex set.
  // Row-vector rotZ 90°: (x,y) → (-y,x). Item transform mirrors X: (x,y) → (-x,y).
  // Combined: (x,y) → (y,x). Expected vertices: (0,0,0), (0,10,0), (5,0,0).
  const tri = `<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="5" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh>`;
  const model = wrapModel({
    body: `<object id="1" type="model">${tri}</object>
      <object id="2" type="model"><components><component objectid="1" transform="0 1 0 -1 0 0 0 0 1 0 0 0"/></components></object>`,
    build: `<item objectid="2" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/>`,
  });
  const data = await build3mf({ model });
  const result = await convert3mfToTriangles(data);
  assert.equal(result.info.triangleCount, 1);
  const stl = readBinaryStl(exportStlBinary(result.triangles));
  const got = [];
  for (let i = 0; i < stl.triangles.length; i += 3) {
    got.push([stl.triangles[i], stl.triangles[i + 1], stl.triangles[i + 2]]);
  }
  const expected = [[0, 0, 0], [0, 10, 0], [5, 0, 0]];
  const sortFn = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  got.sort(sortFn);
  const exp = expected.map((v) => v.map((n) => Math.round(n))).sort(sortFn);
  assert.deepEqual(got.map((v) => v.map(Math.round)), exp);
});

await test("metadata (Title/Designer/LicenseTerms) is surfaced, never stripped by the tool", async () => {
  const model = wrapModel({
    body: `<object id="1" type="model">${cubeMeshModel({ size: 5 })}</object>`,
    metadata: `<metadata name="Designer">Jane Doe</metadata><metadata name="LicenseTerms">CC-BY-4.0</metadata><metadata name="Description">A test cube</metadata>`,
  });
  const data = await build3mf({ model });
  const result = await convert3mfToTriangles(data);
  assert.equal(result.info.title, "Test Model");
  assert.equal(result.info.designer, "Jane Doe");
  assert.equal(result.info.description, "A test cube");
  assert.equal(result.info.licenseTerms, "CC-BY-4.0");
});

await test("all six units convert with exact factors", async () => {
  for (const [unit, factor] of [["micron", 0.001], ["millimeter", 1], ["centimeter", 10], ["inch", 25.4], ["foot", 304.8], ["meter", 1000]]) {
    const data = await build3mf({ model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel({ size: 1 })}</object>`, unit }) });
    const result = await convert3mfToTriangles(data);
    const stl = readBinaryStl(exportStlBinary(result.triangles));
    const maxX = Math.max(...stl.triangles.filter((_, i) => i % 3 === 0));
    assert.ok(Math.abs(maxX - factor) < 1e-3, `${unit}: expected ${factor}mm, got ${maxX}`);
  }
});

await test("ASCII STL export round-trips", async () => {
  const data = await build3mf({ model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel({ size: 20 })}</object>` }) });
  const result = await convert3mfToTriangles(data);
  const ascii = exportStlAscii(result.triangles);
  assert.ok(ascii.startsWith("solid model"));
  const back = readAsciiStl(ascii);
  assert.equal(back.triangleCount, 12);
  assert.ok(Math.abs(Math.max(...back.triangles.filter((_, i) => i % 3 === 0)) - 20) < 1e-4);
});

/* ------------------------------------------------------------------ */
/* 2. Reject cases (fail closed)                                       */
/* ------------------------------------------------------------------ */

console.log("\nReject cases (fail closed):");

await expectThrows("bad triangle index rejected", async () => {
  const body = `<object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/></vertices><triangles><triangle v1="0" v2="5" v3="0"/></triangles></mesh></object>`;
  return convert3mfToTriangles(await build3mf({ model: wrapModel({ body }) }));
}, Err3mf.BadReference);

await expectThrows("missing _rels/.rels rejected", async () => {
  return convert3mfToTriangles(await build3mf({ rels: false, model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel()}</object>` }) }));
}, Err3mf.NoRels);

await expectThrows("no 3dmodel relationship rejected", async () => {
  return convert3mfToTriangles(await build3mf({ relsTarget: null, model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel()}</object>` }) }));
}, Err3mf.NoModelPart);

await expectThrows("requiredextensions rejected", async () => {
  const model = `${XML_DECL}<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.bambulab.com/package/2022" requiredextensions="p" unit="millimeter"><resources><object id="1" type="model">${cubeMeshModel()}</object></resources><build><item objectid="1"/></build></model>`;
  return convert3mfToTriangles(await build3mf({ model }));
}, Err3mf.RequiredExtensions);

await expectThrows("vendor extension element rejected (multi-plate slicer file)", async () => {
  const model = `${XML_DECL}<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:bambu="http://schemas.bambulab.com/package/2022" unit="millimeter"><resources><object id="1" type="model">${cubeMeshModel()}</object></resources><build><bambu:plate><item objectid="1"/></bambu:plate></build></model>`;
  return convert3mfToTriangles(await build3mf({ model }));
}, Err3mf.UnknownNamespace);

await expectThrows("cross-file component path rejected", async () => {
  const body = `<object id="1" type="model"><components><component objectid="1" path="/3D/other.model"/></components></object>`;
  return convert3mfToTriangles(await build3mf({ model: wrapModel({ body }) }));
}, Err3mf.ComponentPath);

await expectThrows("component cycle rejected", async () => {
  const body = `<object id="1" type="model"><components><component objectid="2"/></components></object><object id="2" type="model"><components><component objectid="1"/></components></object>`;
  return convert3mfToTriangles(await build3mf({ model: wrapModel({ body }) }));
}, Err3mf.ComponentCycle);

await expectThrows("component depth over 32 rejected", async () => {
  const objects = [];
  for (let i = 1; i <= 40; i++) {
    objects.push(`<object id="${i}" type="model"><components><component objectid="${i + 1}"/></components></object>`);
  }
  objects.push(`<object id="41" type="model">${cubeMeshModel({ size: 5 })}</object>`);
  return convert3mfToTriangles(await build3mf({ model: wrapModel({ body: objects.join("") }) }));
}, Err3mf.DepthLimit);

await expectThrows("truncated ZIP rejected", async () => {
  const data = await build3mf({ model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel()}</object>` }) });
  return convert3mfToTriangles(data.slice(0, data.length - 20));
}, Err3mf.TruncatedZip);

await expectThrows("not a ZIP rejected", async () => {
  return convert3mfToTriangles(new TextEncoder().encode("this is not a zip file at all........"));
}, Err3mf.NotZip);

await expectThrows("empty file rejected", async () => {
  return convert3mfToTriangles(new Uint8Array(0));
}, Err3mf.Empty);

await expectThrows("path traversal in relationship target rejected", async () => {
  return convert3mfToTriangles(await build3mf({ relsTarget: "/../evil/3dmodel.model", model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel()}</object>` }) }));
}, Err3mf.PathTraversal);

await expectThrows("external model relationship rejected", async () => {
  const relsXml = `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="https://evil.example.com/model.3mf" TargetMode="External"/></Relationships>`;
  return convert3mfToTriangles(await build3mf({ relsTarget: "/3D/3dmodel.model", model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel()}</object>` }), extraParts: { "_rels/.rels2": relsXml } }).then(async (data) => {
    // Replace the real .rels content with the external one via a fresh zip.
    const zip = await JSZip.loadAsync(data);
    zip.file("_rels/.rels", relsXml);
    return zip.generateAsync({ type: "uint8array" });
  }));
}, Err3mf.ExternalRelationship);

await expectThrows("missing [Content_Types].xml rejected", async () => {
  return convert3mfToTriangles(await build3mf({ contentTypes: false, model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel()}</object>` }) }));
}, Err3mf.ContentTypes);

await expectThrows("undeclared model content type rejected", async () => {
  return convert3mfToTriangles(await build3mf({ overrideContentType: true, model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel()}</object>` }) }));
}, Err3mf.ContentTypes);

await expectThrows("non-finite vertex coordinate rejected", async () => {
  const body = `<object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="NaN"/></vertices><triangles><triangle v1="0" v2="0" v3="0"/></triangles></mesh></object>`;
  return convert3mfToTriangles(await build3mf({ model: wrapModel({ body }) }));
}, Err3mf.NonFinite);

await expectThrows("DOCTYPE / DTD rejected", async () => {
  const model = `${XML_DECL}<!DOCTYPE model [<!ENTITY xxe "evil">]><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter"><resources><object id="1" type="model">${cubeMeshModel()}</object></resources><build><item objectid="1"/></build></model>`;
  return convert3mfToTriangles(await build3mf({ model }));
}, Err3mf.XmlDoctype);

await expectThrows("unknown XML entity rejected", async () => {
  const model = `${XML_DECL}<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter"><metadata name="Title">&evil;</metadata><resources><object id="1" type="model">${cubeMeshModel()}</object></resources><build><item objectid="1"/></build></model>`;
  return convert3mfToTriangles(await build3mf({ model }));
}, Err3mf.XmlEntity);

await expectThrows("unknown unit rejected", async () => {
  return convert3mfToTriangles(await build3mf({ model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel()}</object>`, unit: "lightyear" }) }));
}, Err3mf.UnsupportedUnit);

await expectThrows("empty build rejected", async () => {
  const model = `${XML_DECL}<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter"><resources><object id="1" type="model">${cubeMeshModel()}</object></resources><build></build></model>`;
  return convert3mfToTriangles(await build3mf({ model }));
}, Err3mf.NoGeometry);

await expectThrows("decompressed size over custom limit rejected", async () => {
  const data = await build3mf({ model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel()}</object>` }) });
  return convert3mfToTriangles(data, { limits: { maxPartUncompressedBytes: 10 } });
}, Err3mf.ZipLimit);

await expectThrows("dangling objectid in build rejected", async () => {
  return convert3mfToTriangles(await build3mf({ model: wrapModel({ body: `<object id="1" type="model">${cubeMeshModel()}</object>`, build: `<item objectid="99"/>` }) }));
}, Err3mf.BadReference);

await expectThrows("build item referencing non-model type rejected", async () => {
  const body = `<object id="1" type="other">${cubeMeshModel()}</object>`;
  return convert3mfToTriangles(await build3mf({ model: wrapModel({ body }) }));
}, Err3mf.BadReference);

await expectThrows("mismatched XML tag rejected", async () => {
  const model = `${XML_DECL}<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter"><resources><object id="1" type="model">${cubeMeshModel()}</object></resources></build></model>`;
  return convert3mfToTriangles(await build3mf({ model }));
}, Err3mf.XmlInvalid);

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  for (const f of failures) {
    console.error(`FAILED: ${f.name}`);
  }
  process.exit(1);
}
