/**
 * 3MF → STL conversion core.
 *
 * Pure TypeScript with zero DOM / Three.js dependencies so the same code runs
 * in a Web Worker (browser) and directly under Node 24+ type stripping (tests).
 * Deliberately a single file with no relative imports.
 *
 * Security posture: fail closed. Anything outside the tested subset of the
 * 3MF Core spec — required extensions, cross-file components, external OPC
 * relationships, DTDs/entities, cyclic components, oversized resources — is
 * rejected with a stable error code instead of being approximated.
 *
 * Coordinate system: 3MF is Z-up, right-handed. Exported STL keeps the 3MF
 * world coordinates as-is (converted to millimetres exactly once). Preview
 * orientation concerns never touch the exported data.
 *
 * References: https://3mf.io/spec/ (3MF Core spec), OPC (ECMA-376 Part 2).
 */

import JSZip from "jszip";

/* ------------------------------------------------------------------ */
/* Limits                                                              */
/* ------------------------------------------------------------------ */

export interface ThreeMfLimits {
  maxCompressedBytes: number;
  maxEntries: number;
  maxTotalUncompressedBytes: number;
  maxPartUncompressedBytes: number;
  maxXmlChars: number;
  maxXmlDepth: number;
  maxXmlNodes: number;
  maxComponentDepth: number;
  maxBuildItems: number;
  maxVerticesPerMesh: number;
  maxTrianglesPerMesh: number;
  maxWorldTriangles: number;
  maxProcessingMs: number;
}

export const DEFAULT_3MF_LIMITS: ThreeMfLimits = {
  maxCompressedBytes: 200 * 1024 * 1024,
  maxEntries: 4096,
  maxTotalUncompressedBytes: 512 * 1024 * 1024,
  maxPartUncompressedBytes: 128 * 1024 * 1024,
  maxXmlChars: 64 * 1024 * 1024,
  maxXmlDepth: 64,
  maxXmlNodes: 2_000_000,
  maxComponentDepth: 32,
  maxBuildItems: 10_000,
  maxVerticesPerMesh: 4_000_000,
  maxTrianglesPerMesh: 8_000_000,
  maxWorldTriangles: 8_000_000,
  maxProcessingMs: 60_000,
};

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

/** Stable error codes — the UI maps these to localized messages. */
export const Err3mf = {
  Empty: "empty_file",
  NotZip: "not_zip",
  TruncatedZip: "truncated_zip",
  ZipLimit: "zip_limit",
  PathTraversal: "path_traversal",
  NoRels: "missing_rels",
  NoModelPart: "no_model_part",
  MultipleModelParts: "multiple_model_parts",
  ExternalRelationship: "external_relationship",
  ContentTypes: "content_types",
  XmlInvalid: "xml_invalid",
  XmlDoctype: "xml_doctype",
  XmlEntity: "xml_entity",
  XmlLimit: "xml_limit",
  RequiredExtensions: "required_extensions",
  UnknownNamespace: "unknown_namespace",
  UnsupportedUnit: "unsupported_unit",
  BadReference: "bad_reference",
  ComponentPath: "component_path",
  ComponentCycle: "component_cycle",
  DepthLimit: "depth_limit",
  Limit: "limit_exceeded",
  NonFinite: "non_finite_value",
  NoGeometry: "no_geometry",
  Timeout: "timeout",
} as const;

export type Err3mfCode = (typeof Err3mf)[keyof typeof Err3mf];

export class ThreeMfError extends Error {
  readonly code: Err3mfCode;
  constructor(code: Err3mfCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "ThreeMfError";
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* Progress / abort hooks                                              */
/* ------------------------------------------------------------------ */

export interface ConvertOptions {
  limits?: Partial<ThreeMfLimits>;
  /** Polling-style abort check invoked between processing stages. */
  signal?: { aborted: boolean };
  onProgress?: (stage: "zip" | "model" | "build", pct: number) => void;
}

/* ------------------------------------------------------------------ */
/* Minimal safe XML event parser                                       */
/* ------------------------------------------------------------------ */

export interface XmlHandlers {
  onStartElement: (name: string, attrs: Record<string, string>) => void;
  onEndElement: (name: string) => void;
  onText: (text: string) => void;
}

interface XmlLimits {
  maxChars: number;
  maxDepth: number;
  maxNodes: number;
  deadline: number;
}

function isNameStartChar(c: string): boolean {
  return (
    (c >= "A" && c <= "Z") ||
    (c >= "a" && c <= "z") ||
    c === "_" ||
    c === ":" ||
    c > "\u007f"
  );
}

function isNameChar(c: string): boolean {
  return isNameStartChar(c) || (c >= "0" && c <= "9") || c === "-" || c === ".";
}

function decodeEntity(input: string): string {
  // Fail closed: only the five predefined entities are accepted. Numeric and
  // unknown entities are rejected outright — 3MF model data never needs them.
  switch (input) {
    case "amp": return "&";
    case "lt": return "<";
    case "gt": return ">";
    case "quot": return "\"";
    case "apos": return "'";
    default: throw new ThreeMfError(Err3mf.XmlEntity, `&${input};`);
  }
}

function decodeEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const amp = raw.indexOf("&", i);
    if (amp === -1) { out += raw.slice(i); break; }
    out += raw.slice(i, amp);
    const semi = raw.indexOf(";", amp + 1);
    if (semi === -1) throw new ThreeMfError(Err3mf.XmlEntity, "unterminated entity");
    out += decodeEntity(raw.slice(amp + 1, semi));
    i = semi + 1;
  }
  return out;
}

/**
 * Streaming (SAX-style) XML parser restricted to the construct subset used by
 * OPC/3MF part XML: elements, attributes, text. Comments and processing
 * instructions are skipped; CDATA, DOCTYPE and DTD constructs are rejected.
 * `xmlns` declarations are delivered via onStartElement as attributes (the
 * caller records them); they are also excluded from the plain attribute set.
 */
export function parseXmlEvents(
  text: string,
  handlers: XmlHandlers,
  limits: XmlLimits,
  xmlnsCollector?: (prefix: string, uri: string) => void,
): void {
  if (text.length > limits.maxChars) throw new ThreeMfError(Err3mf.XmlLimit);
  const len = text.length;
  let i = 0;
  let depth = 0;
  let nodes = 0;
  const stack: string[] = [];
  let textBuf: string[] | null = null;

  const checkEvery = 65536;
  let nextCheck = checkEvery;

  const deadlineCheck = () => {
    if (Date.now() > limits.deadline) throw new ThreeMfError(Err3mf.Timeout);
  };

  const flushText = () => {
    if (textBuf) {
      const joined = textBuf.join("");
      textBuf = null;
      if (joined.length > 0) handlers.onText(joined);
    }
  };

  while (i < len) {
    if (i >= nextCheck) { deadlineCheck(); nextCheck += checkEvery; }
    const ch = text[i];

    if (ch === "<") {
      flushText();
      if (text.startsWith("<!--", i)) {
        const end = text.indexOf("-->", i + 4);
        if (end === -1) throw new ThreeMfError(Err3mf.XmlInvalid, "unterminated comment");
        i = end + 3;
        continue;
      }
      if (text.startsWith("<![CDATA[", i)) {
        throw new ThreeMfError(Err3mf.XmlInvalid, "CDATA is not supported");
      }
      if (text.startsWith("<!", i)) {
        throw new ThreeMfError(Err3mf.XmlDoctype, text.slice(i, i + 24));
      }
      if (text[i + 1] === "?") {
        const end = text.indexOf("?>", i + 2);
        if (end === -1) throw new ThreeMfError(Err3mf.XmlInvalid, "unterminated processing instruction");
        i = end + 2;
        continue;
      }

      const isEnd = text[i + 1] === "/";
      let j = i + (isEnd ? 2 : 1);
      if (j >= len || !isNameStartChar(text[j])) {
        throw new ThreeMfError(Err3mf.XmlInvalid, "bad element name");
      }
      let k = j + 1;
      while (k < len && isNameChar(text[k])) k++;
      const name = text.slice(j, k);

      if (isEnd) {
        flushText();
        const open = stack.pop();
        if (open !== name) {
          throw new ThreeMfError(Err3mf.XmlInvalid, `mismatched end tag </${name}>, expected </${open ?? "?"}>`);
        }
        depth--;
        handlers.onEndElement(name);
        while (k < len && /\s/.test(text[k])) k++;
        if (text[k] !== ">") throw new ThreeMfError(Err3mf.XmlInvalid, "bad end tag syntax");
        i = k + 1;
        continue;
      }

      // Start element: parse attributes.
      nodes++;
      if (nodes > limits.maxNodes) throw new ThreeMfError(Err3mf.XmlLimit, "node count");
      depth++;
      if (depth > limits.maxDepth) throw new ThreeMfError(Err3mf.XmlLimit, "depth");
      const attrs: Record<string, string> = {};
      let selfClosing = false;
      for (;;) {
        while (k < len && /\s/.test(text[k])) k++;
        if (k >= len) throw new ThreeMfError(Err3mf.XmlInvalid, "unterminated start tag");
        const c = text[k];
        if (c === ">") { i = k + 1; break; }
        if (c === "/") {
          if (text[k + 1] !== ">") throw new ThreeMfError(Err3mf.XmlInvalid, "bad self-closing tag");
          selfClosing = true;
          i = k + 2;
          break;
        }
        if (!isNameStartChar(c)) throw new ThreeMfError(Err3mf.XmlInvalid, "bad attribute name");
        j = k;
        k++;
        while (k < len && isNameChar(text[k])) k++;
        const attrName = text.slice(j, k);
        while (k < len && /\s/.test(text[k])) k++;
        if (text[k] !== "=") throw new ThreeMfError(Err3mf.XmlInvalid, `attribute ${attrName} missing =`);
        k++;
        while (k < len && /\s/.test(text[k])) k++;
        const quote = text[k];
        if (quote !== '"' && quote !== "'") throw new ThreeMfError(Err3mf.XmlInvalid, `attribute ${attrName} missing quote`);
        k++;
        const valueStart = k;
        while (k < len && text[k] !== quote) k++;
        if (k >= len) throw new ThreeMfError(Err3mf.XmlInvalid, "unterminated attribute value");
        const rawValue = decodeEntities(text.slice(valueStart, k));
        k++; // past closing quote
        if (attrName === "xmlns") {
          xmlnsCollector?.("", rawValue);
          continue;
        }
        if (attrName.startsWith("xmlns:")) {
          xmlnsCollector?.(attrName.slice(6), rawValue);
          continue;
        }
        if (attrs[attrName] !== undefined) throw new ThreeMfError(Err3mf.XmlInvalid, `duplicate attribute ${attrName}`);
        attrs[attrName] = rawValue;
      }
      handlers.onStartElement(name, attrs);
      if (!selfClosing) {
        stack.push(name);
        textBuf = [];
      } else {
        depth--;
        handlers.onEndElement(name);
      }
      continue;
    }

    // Text content.
    {
      let k = i;
      while (k < len && text[k] !== "<") k++;
      const raw = text.slice(i, k);
      if (raw.includes("&")) {
        if (textBuf && textBuf.length > 0) {
          const joined = textBuf.join("");
          textBuf = [];
          if (joined.length > 0) handlers.onText(joined);
        }
        handlers.onText(decodeEntities(raw));
      } else if (textBuf) {
        textBuf.push(raw);
      } else {
        textBuf = [raw];
      }
      i = k;
      continue;
    }
  }

  flushText();
  if (stack.length > 0) {
    throw new ThreeMfError(Err3mf.XmlInvalid, `unclosed element <${stack[stack.length - 1]}>`);
  }
}

/* ------------------------------------------------------------------ */
/* Transforms (3MF row-vector convention)                              */
/* ------------------------------------------------------------------ */

/** Row-vector 4x3 affine transform: [x y z 1] · M = [x' y' z' 1]. */
type Matrix4x3 = Float64Array; // 12 entries: m00..m22, then m30..m32

const IDENTITY: Matrix4x3 = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);

/** World = p · inner · outer (inner applied first). */
function composeRowVector(inner: Matrix4x3, outer: Matrix4x3): Matrix4x3 {
  const out = new Float64Array(12);
  for (let col = 0; col < 3; col++) {
    for (let row = 0; row < 4; row++) {
      let acc = 0;
      for (let k = 0; k < 3; k++) {
        acc += inner[row * 3 + k] * outer[k * 3 + col];
      }
      if (row === 3) acc += outer[9 + col];
      out[row * 3 + col] = acc;
    }
  }
  return out;
}

function parseTransform(attr: string | undefined): Matrix4x3 {
  if (attr === undefined) return IDENTITY;
  const parts = attr.trim().split(/\s+/);
  if (parts.length !== 12) throw new ThreeMfError(Err3mf.XmlInvalid, "transform must have 12 numbers");
  const m = new Float64Array(12);
  for (let i = 0; i < 12; i++) {
    const v = Number(parts[i]);
    if (!Number.isFinite(v)) throw new ThreeMfError(Err3mf.NonFinite, "transform");
    m[i] = v;
  }
  return m;
}

/** Applies a row-vector transform to a point. */
function applyRowVector(m: Matrix4x3, x: number, y: number, z: number, out: Float64Array, outIdx: number): void {
  out[outIdx] = x * m[0] + y * m[3] + z * m[6] + m[9];
  out[outIdx + 1] = x * m[1] + y * m[4] + z * m[7] + m[10];
  out[outIdx + 2] = x * m[2] + y * m[5] + z * m[8] + m[11];
}

/* ------------------------------------------------------------------ */
/* Internal model structures                                           */
/* ------------------------------------------------------------------ */

function splitName(name: string): { prefix: string; local: string } {
  const idx = name.indexOf(":");
  if (idx === -1) return { prefix: "", local: name };
  return { prefix: name.slice(0, idx), local: name.slice(idx + 1) };
}

interface MeshResource {
  kind: "mesh";
  vertices: Float64Array; // 3 per vertex
  triangleCount: number;
  triangles: Uint32Array; // 3 per triangle
  type: string; // object@type, defaults to "model"
}

interface ComponentRef {
  objectid: string;
  transform: Matrix4x3;
}

interface ComponentResource {
  kind: "components";
  components: ComponentRef[];
  type: string;
}

type ObjectResource = (MeshResource | ComponentResource) & { name: string | null };

interface BuildItem {
  objectid: string;
  transform: Matrix4x3;
}

interface RawModel {
  unit: string;
  objects: Map<string, ObjectResource>;
  items: BuildItem[];
  title: string | null;
  designer: string | null;
  description: string | null;
  licenseTerms: string | null;
}

/* ------------------------------------------------------------------ */
/* Model XML parsing                                                   */
/* ------------------------------------------------------------------ */

const CORE_NS = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";

const UNIT_TO_MM: Record<string, number> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};

const MAX_METADATA_VALUE_CHARS = 2000;

function parseModelXml(xml: string, limits: ThreeMfLimits, deadline: number): RawModel {
  const model: RawModel = {
    unit: "millimeter",
    objects: new Map(),
    items: [],
    title: null,
    designer: null,
    description: null,
    licenseTerms: null,
  };
  let sawModelRoot = false;
  let modelClosed = false;
  let requiredExtensions: string | null = null;
  const namespaceUris = new Map<string, string>(); // prefix ("" default) → URI

  interface Ctx {
    local: string;
    // Mesh accumulation state lives on the <object> context:
    objectId?: string;
    objectType?: string;
    mesh?: { verts: number[]; tris: number[]; inVertices: boolean; inTriangles: boolean; name: string | null };
    components?: { refs: ComponentRef[]; name: string | null };
    // Text capture:
    textTarget?: "metadata" | "objectname" | null;
    metadataName?: string;
    textAcc?: string;
    // Subtrees whose contents we accept but ignore (base materials, color
    // groups, textures — no geometry, colors are dropped and disclosed).
    ignoreSubtree?: boolean;
  }
  const stack: Ctx[] = [];

  const nsOf = (prefix: string): "core" | "ext" => {
    const uri = namespaceUris.get(prefix);
    if (uri === undefined) {
      throw new ThreeMfError(Err3mf.UnknownNamespace, `undeclared prefix "${prefix}"`);
    }
    if (uri === CORE_NS) return "core";
    return "ext";
  };

  const finishNumber = (raw: string, what: string): number => {
    const t = raw.trim();
    // Numeric literal, or the IEEE literals NaN/Infinity (rejected below as
    // non-finite values with a dedicated error code).
    if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$|^[-+]?(NaN|Infinity)$/.test(t)) {
      throw new ThreeMfError(Err3mf.XmlInvalid, `${what}: "${raw}"`);
    }
    const v = Number(t);
    if (!Number.isFinite(v)) throw new ThreeMfError(Err3mf.NonFinite, what);
    return v;
  };

  parseXmlEvents(
    xml,
    {
      onStartElement: (name, attrs) => {
        const { prefix, local } = splitName(name);
        const ns = nsOf(prefix);
        if (ns === "ext") {
          throw new ThreeMfError(Err3mf.UnknownNamespace, `element <${name}>`);
        }
        const parent = stack[stack.length - 1];
        if (parent?.ignoreSubtree) {
          stack.push({ local, ignoreSubtree: true });
          return;
        }

        if (!parent) {
          if (local !== "model") {
            throw new ThreeMfError(Err3mf.XmlInvalid, `unexpected root <${name}>`);
          }
          if (namespaceUris.get("") !== CORE_NS) {
            throw new ThreeMfError(Err3mf.UnknownNamespace, "root default namespace is not the 3MF core namespace");
          }
          sawModelRoot = true;
          const req = attrs["requiredextensions"];
          if (req !== undefined && req.trim() !== "") {
            requiredExtensions = req.trim();
          }
          const unit = attrs["unit"];
          if (unit !== undefined) {
            if (!(unit in UNIT_TO_MM)) throw new ThreeMfError(Err3mf.UnsupportedUnit, unit);
            model.unit = unit;
          }
          stack.push({ local });
          return;
        }

        const ctx: Ctx = { local };

        switch (parent.local) {
          case "model":
            if (local === "resources") { stack.push(ctx); return; }
            if (local === "build") { stack.push(ctx); return; }
            if (local === "metadata") {
              const mdName = attrs["name"];
              if (mdName === undefined) throw new ThreeMfError(Err3mf.XmlInvalid, "metadata without name");
              ctx.textTarget = "metadata";
              ctx.metadataName = mdName;
              ctx.textAcc = "";
              stack.push(ctx);
              return;
            }
            throw new ThreeMfError(Err3mf.XmlInvalid, `unexpected <${name}> in <model>`);
          case "resources":
            if (local === "object") {
              const id = attrs["id"];
              if (id === undefined) throw new ThreeMfError(Err3mf.XmlInvalid, "object without id");
              if (model.objects.has(id)) throw new ThreeMfError(Err3mf.XmlInvalid, `duplicate object id ${id}`);
              ctx.objectId = id;
              ctx.objectType = attrs["type"] ?? "model";
              stack.push(ctx);
              return;
            }
            if (
              local === "basematerials" || local === "colorgroup" || local === "texture2d" ||
              local === "texture2dgroup" || local === "compositematerials" || local === "slicegroup" ||
              local === "slice" || local === "basematerialgroup"
            ) {
              ctx.ignoreSubtree = true;
              stack.push(ctx);
              return;
            }
            throw new ThreeMfError(Err3mf.XmlInvalid, `unexpected <${name}> in <resources>`);
          case "object": {
            if (local === "mesh") {
              ctx.mesh = { verts: [], tris: [], inVertices: false, inTriangles: false, name: null };
              parent.mesh = ctx.mesh;
              stack.push(ctx);
              return;
            }
            if (local === "components") {
              ctx.components = { refs: [], name: null };
              parent.components = ctx.components;
              stack.push(ctx);
              return;
            }
            if (local === "name") {
              ctx.textTarget = "objectname";
              ctx.textAcc = "";
              stack.push(ctx);
              return;
            }
            if (local === "metadatagroup") { ctx.ignoreSubtree = true; stack.push(ctx); return; }
            throw new ThreeMfError(Err3mf.XmlInvalid, `unexpected <${name}> in <object>`);
          }
          case "mesh": {
            const mesh = parent.mesh!;
            if (local === "vertices") { mesh.inVertices = true; stack.push({ local, mesh }); return; }
            if (local === "triangles") { mesh.inTriangles = true; stack.push({ local, mesh }); return; }
            throw new ThreeMfError(Err3mf.XmlInvalid, `unexpected <${name}> in <mesh>`);
          }
          case "vertices": {
            const mesh = parent.mesh!;
            if (local === "vertex") {
              if (mesh.verts.length / 3 >= limits.maxVerticesPerMesh) {
                throw new ThreeMfError(Err3mf.Limit, "vertex count");
              }
              const x = finishNumber(attrs["x"] ?? "", "vertex x");
              const y = finishNumber(attrs["y"] ?? "", "vertex y");
              const z = finishNumber(attrs["z"] ?? "", "vertex z");
              if (Math.abs(x) > 1e9 || Math.abs(y) > 1e9 || Math.abs(z) > 1e9) {
                throw new ThreeMfError(Err3mf.NonFinite, "vertex coordinate range");
              }
              mesh.verts.push(x, y, z);
              stack.push(ctx);
              return;
            }
            throw new ThreeMfError(Err3mf.XmlInvalid, `unexpected <${name}> in <vertices>`);
          }
          case "triangles": {
            const mesh = parent.mesh!;
            if (local === "triangle") {
              if (mesh.tris.length / 3 >= limits.maxTrianglesPerMesh) {
                throw new ThreeMfError(Err3mf.Limit, "triangle count");
              }
              const v1 = Number(attrs["v1"] ?? NaN);
              const v2 = Number(attrs["v2"] ?? NaN);
              const v3 = Number(attrs["v3"] ?? NaN);
              if (!Number.isInteger(v1) || !Number.isInteger(v2) || !Number.isInteger(v3) || v1 < 0 || v2 < 0 || v3 < 0) {
                throw new ThreeMfError(Err3mf.XmlInvalid, "triangle index not a non-negative integer");
              }
              mesh.tris.push(v1, v2, v3);
              stack.push(ctx);
              return;
            }
            throw new ThreeMfError(Err3mf.XmlInvalid, `unexpected <${name}> in <triangles>`);
          }
          case "components": {
            const comps = parent.components!;
            if (local === "component") {
              const objectid = attrs["objectid"];
              if (objectid === undefined) throw new ThreeMfError(Err3mf.XmlInvalid, "component without objectid");
              if (attrs["path"] !== undefined) {
                throw new ThreeMfError(Err3mf.ComponentPath);
              }
              comps.refs.push({ objectid, transform: parseTransform(attrs["transform"]) });
              stack.push(ctx);
              return;
            }
            throw new ThreeMfError(Err3mf.XmlInvalid, `unexpected <${name}> in <components>`);
          }
          case "build": {
            if (local === "item") {
              if (model.items.length >= limits.maxBuildItems) {
                throw new ThreeMfError(Err3mf.Limit, "build item count");
              }
              const objectid = attrs["objectid"];
              if (objectid === undefined) throw new ThreeMfError(Err3mf.XmlInvalid, "item without objectid");
              model.items.push({ objectid, transform: parseTransform(attrs["transform"]) });
              stack.push(ctx);
              return;
            }
            if (local === "metadatagroup") { stack.push(ctx); return; }
            throw new ThreeMfError(Err3mf.XmlInvalid, `unexpected <${name}> in <build>`);
          }
          case "metadatagroup": {
            if (local === "metadata") {
              const mdName = attrs["name"];
              if (mdName === undefined) throw new ThreeMfError(Err3mf.XmlInvalid, "metadata without name");
              ctx.textTarget = "metadata";
              ctx.metadataName = mdName;
              ctx.textAcc = "";
              stack.push(ctx);
              return;
            }
            throw new ThreeMfError(Err3mf.XmlInvalid, `unexpected <${name}> in <metadatagroup>`);
          }
          default:
            throw new ThreeMfError(Err3mf.XmlInvalid, `unexpected nesting <${name}> inside <${parent.local}>`);
        }
      },
      onEndElement: () => {
        if (stack[stack.length - 1]?.ignoreSubtree) {
          stack.pop();
          return;
        }
        const ctx = stack.pop()!;
        const parent = stack[stack.length - 1];

        if (ctx.local === "model") { modelClosed = true; return; }

        if (ctx.textTarget && ctx.textAcc !== undefined) {
          const value = ctx.textAcc.slice(0, MAX_METADATA_VALUE_CHARS);
          if (ctx.textTarget === "metadata") {
            const key = ctx.metadataName!;
            if (key === "Title") model.title = value || null;
            else if (key === "Designer") model.designer = value || null;
            else if (key === "Description") model.description = value || null;
            else if (key === "LicenseTerms") model.licenseTerms = value || null;
            // Other metadata keys are intentionally ignored (they never reach
            // the STL — colors, print settings, etc. are disclosed in the UI).
          } else if (ctx.textTarget === "objectname") {
            if (parent?.mesh) parent.mesh.name = value || null;
            else if (parent?.components) parent.components.name = value || null;
          }
        }

        if (ctx.local === "object" && ctx.objectId !== undefined) {
          const knownTypes = ["model", "solidsupport", "support", "surface", "other"];
          if (!knownTypes.includes(ctx.objectType ?? "model")) {
            throw new ThreeMfError(Err3mf.XmlInvalid, `unknown object type "${ctx.objectType}"`);
          }
          if (ctx.mesh) {
            const verts = new Float64Array(ctx.mesh.verts);
            const tris = new Uint32Array(ctx.mesh.tris);
            const vertexCount = ctx.mesh.verts.length / 3;
            for (let i = 0; i < tris.length; i++) {
              if (tris[i] >= vertexCount) {
                throw new ThreeMfError(Err3mf.BadReference, `triangle vertex index ${tris[i]} >= vertex count ${vertexCount}`);
              }
            }
            model.objects.set(ctx.objectId, {
              kind: "mesh",
              vertices: verts,
              triangleCount: tris.length / 3,
              triangles: tris,
              name: ctx.mesh.name,
              type: ctx.objectType ?? "model",
            });
          } else if (ctx.components) {
            model.objects.set(ctx.objectId, {
              kind: "components",
              components: ctx.components.refs,
              name: ctx.components.name,
              type: ctx.objectType ?? "model",
            });
          } else {
            throw new ThreeMfError(Err3mf.XmlInvalid, `object ${ctx.objectId} has no mesh or components`);
          }
        }
      },
      onText: (text) => {
        const ctx = stack[stack.length - 1];
        if (!ctx) return;
        if (ctx.textTarget) {
          ctx.textAcc = (ctx.textAcc ?? "") + text;
        }
      },
    },
    { maxChars: limits.maxXmlChars, maxDepth: limits.maxXmlDepth, maxNodes: limits.maxXmlNodes, deadline },
    (prefix, uri) => namespaceUris.set(prefix, uri),
  );

  if (!sawModelRoot) throw new ThreeMfError(Err3mf.XmlInvalid, "missing <model> root");
  if (!modelClosed) throw new ThreeMfError(Err3mf.XmlInvalid, "model not closed");
  if (requiredExtensions) throw new ThreeMfError(Err3mf.RequiredExtensions, requiredExtensions);

  return model;
}

/* ------------------------------------------------------------------ */
/* OPC container parsing                                               */
/* ------------------------------------------------------------------ */

const MODEL_REL_TYPE = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel";

interface OpcTarget {
  path: string;
  contentType: string | null;
}

function normalizeOpcPath(target: string): string {
  // OPC part names are absolute (leading "/") and use "/" separators.
  const p = target.replace(/\/+/g, "/").replace(/^\//, "");
  const segments = p.split("/");
  for (const seg of segments) {
    if (seg === ".." || seg === "") {
      throw new ThreeMfError(Err3mf.PathTraversal, target);
    }
  }
  return p;
}

function readString(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
}

async function readPartLimited(
  zip: JSZip,
  path: string,
  limits: ThreeMfLimits,
  budget: { remaining: number },
): Promise<Uint8Array> {
  const entry = zip.file(path);
  if (!entry) throw new ThreeMfError(Err3mf.NoModelPart, `part not found: ${path}`);
  // Trust-but-verify: read the ZIP-declared size for the budget, then enforce
  // the real size again after decompression (the declared value can lie).
  const raw = entry as unknown as { _data?: { uncompressedSize?: number } };
  const declared = raw._data?.uncompressedSize ?? 0;
  if (declared > limits.maxPartUncompressedBytes || declared > budget.remaining) {
    throw new ThreeMfError(Err3mf.ZipLimit, `part ${path} exceeds size limit`);
  }
  budget.remaining -= declared;
  const bytes = (await entry.async("uint8array")) as Uint8Array;
  if (bytes.byteLength > limits.maxPartUncompressedBytes) {
    throw new ThreeMfError(Err3mf.ZipLimit, `part ${path} decompressed size exceeds limit`);
  }
  if (bytes.byteLength > budget.remaining + declared) {
    throw new ThreeMfError(Err3mf.ZipLimit, "total uncompressed budget exceeded");
  }
  budget.remaining -= bytes.byteLength - declared;
  return bytes;
}

function parseContentTypes(xml: string, modelPath: string): void {
  // [Content_Types].xml must declare the model part via Default (extension) or
  // Override (part name) with the official 3D model content type.
  const base = modelPath.slice(modelPath.lastIndexOf("/") + 1);
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".") + 1).toLowerCase() : "";
  const MODEL_CONTENT_TYPE = "application/vnd.ms-package.3dmanufacturing-3dmodel+xml";
  let declared = false;
  parseXmlEvents(
    xml,
    {
      onStartElement: (name, attrs) => {
        if (name === "Default" && attrs["Extension"]?.toLowerCase() === ext && attrs["ContentType"] === MODEL_CONTENT_TYPE) {
          declared = true;
        }
        if (name === "Override" && attrs["PartName"]?.replace(/^\//, "").toLowerCase() === modelPath.toLowerCase() && attrs["ContentType"] === MODEL_CONTENT_TYPE) {
          declared = true;
        }
      },
      onEndElement: () => {},
      onText: () => {},
    },
    { maxChars: 4 * 1024 * 1024, maxDepth: 16, maxNodes: 20_000, deadline: Date.now() + 10_000 },
  );
  if (!declared) throw new ThreeMfError(Err3mf.ContentTypes, `model part ${modelPath} not declared`);
}

function parseRels(xml: string): { modelTargets: OpcTarget[]; hasExternalModelRel: boolean } {
  const modelTargets: OpcTarget[] = [];
  let hasExternalModelRel = false;
  parseXmlEvents(
    xml,
    {
      onStartElement: (name, attrs) => {
        const { local } = splitName(name);
        if (local !== "Relationship") return;
        const type = attrs["Type"] ?? "";
        const target = attrs["Target"] ?? "";
        const mode = attrs["TargetMode"];
        if (type !== MODEL_REL_TYPE) return;
        if (mode === "External" || /^(https?:)?\/\//i.test(target)) {
          hasExternalModelRel = true;
          return;
        }
        modelTargets.push({ path: normalizeOpcPath(target), contentType: null });
      },
      onEndElement: () => {},
      onText: () => {},
    },
    { maxChars: 4 * 1024 * 1024, maxDepth: 16, maxNodes: 20_000, deadline: Date.now() + 10_000 },
  );
  return { modelTargets, hasExternalModelRel };
}

/* ------------------------------------------------------------------ */
/* Build expansion: instancing, recursion, unit conversion             */
/* ------------------------------------------------------------------ */

interface BuildOutput {
  triangles: Float64Array; // world coordinates in model units, 9 per triangle
  triangleCount: number;
  instancedObjects: Set<string>;
  meshCount: number;
}

function expandBuild(
  model: RawModel,
  limits: ThreeMfLimits,
  deadline: number,
): BuildOutput {
  const chunks: Float64Array[] = [];
  let totalTris = 0;
  const instancedObjects = new Set<string>();
  let meshCount = 0;

  const writeTransformedMesh = (mesh: MeshResource, m: Matrix4x3): void => {
    if (totalTris + mesh.triangleCount > limits.maxWorldTriangles) {
      throw new ThreeMfError(Err3mf.Limit, `world triangle count exceeds ${limits.maxWorldTriangles}`);
    }
    const out = new Float64Array(mesh.triangleCount * 9);
    const verts = mesh.vertices;
    const tris = mesh.triangles;
    for (let t = 0; t < mesh.triangleCount; t++) {
      for (let vi = 0; vi < 3; vi++) {
        const viIdx = tris[t * 3 + vi] * 3;
        applyRowVector(m, verts[viIdx], verts[viIdx + 1], verts[viIdx + 2], out, t * 9 + vi * 3);
      }
    }
    chunks.push(out);
    totalTris += mesh.triangleCount;
  };

  const visit = (objectId: string, m: Matrix4x3, depth: number, chain: Set<string>): void => {
    if (Date.now() > deadline) throw new ThreeMfError(Err3mf.Timeout);
    if (depth > limits.maxComponentDepth) {
      throw new ThreeMfError(Err3mf.DepthLimit, `component nesting deeper than ${limits.maxComponentDepth}`);
    }
    const obj = model.objects.get(objectId);
    if (!obj) {
      throw new ThreeMfError(Err3mf.BadReference, `objectid "${objectId}" not found in resources`);
    }
    if (obj.kind === "mesh" && obj.type !== "model") {
      throw new ThreeMfError(Err3mf.BadReference, `build item references object of type "${obj.type}"`);
    }
    if (chain.has(objectId)) {
      throw new ThreeMfError(Err3mf.ComponentCycle, objectId);
    }
    instancedObjects.add(objectId);
    if (obj.kind === "mesh") {
      meshCount++;
      writeTransformedMesh(obj, m);
      return;
    }
    for (const ref of obj.components) {
      visit(ref.objectid, composeRowVector(ref.transform, m), depth + 1, new Set([...chain, objectId]));
    }
  };

  for (const item of model.items) {
    visit(item.objectid, item.transform, 1, new Set());
  }

  if (totalTris === 0) {
    throw new ThreeMfError(Err3mf.NoGeometry);
  }

  // Concatenate chunks and apply the unit conversion exactly once, here.
  const triangles = new Float64Array(totalTris * 9);
  let offset = 0;
  const f = UNIT_TO_MM[model.unit];
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      triangles[offset + i] = chunk[i] * f;
    }
    offset += chunk.length;
  }
  return { triangles, triangleCount: totalTris, instancedObjects, meshCount };
}

/* ------------------------------------------------------------------ */
/* Public conversion API                                               */
/* ------------------------------------------------------------------ */

export interface ThreeMfInfo {
  /** Resolved model unit as declared (e.g. "millimeter", "inch"). */
  unit: string;
  /** Factor that was applied to convert model units to millimetres. */
  unitToMm: number;
  title: string | null;
  designer: string | null;
  description: string | null;
  licenseTerms: string | null;
  /** Number of <item> entries in the 3MF build. */
  buildItemCount: number;
  /** Number of mesh objects instantiated in the output. */
  meshObjectCount: number;
  /** Number of component (group) objects involved in the build. */
  componentObjectCount: number;
  /** Triangle count of the exported geometry (after instancing). */
  triangleCount: number;
  /** Sum of vertex counts over all instantiated meshes (before instancing). */
  vertexCount: number;
}

export interface ThreeMfParseResult {
  info: ThreeMfInfo;
  /**
   * World-space triangles in millimetres, 9 floats per triangle
   * (x1,y1,z1, x2,y2,z2, x3,y3,z3). Exactly what gets exported to STL.
   */
  triangles: Float64Array;
  /** Axis-aligned bounding box of the exported geometry (mm). */
  bbox: { min: [number, number, number]; max: [number, number, number] };
}

export async function convert3mfToTriangles(
  data: ArrayBuffer | Uint8Array,
  opts?: ConvertOptions,
): Promise<ThreeMfParseResult> {
  const limits: ThreeMfLimits = { ...DEFAULT_3MF_LIMITS, ...(opts?.limits ?? {}) };
  const deadline = Date.now() + limits.maxProcessingMs;
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength === 0) throw new ThreeMfError(Err3mf.Empty);
  if (bytes.byteLength > limits.maxCompressedBytes) throw new ThreeMfError(Err3mf.ZipLimit, "file too large");
  if (opts?.signal?.aborted) throw new ThreeMfError(Err3mf.Timeout, "aborted");

  opts?.onProgress?.("zip", 0);

  // ---- ZIP container -------------------------------------------------
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/corrupt|broken|crc/i.test(msg)) {
      throw new ThreeMfError(Err3mf.TruncatedZip, msg);
    }
    throw new ThreeMfError(Err3mf.NotZip, msg);
  }

  const entryNames: string[] = [];
  const budget = { remaining: limits.maxTotalUncompressedBytes };
  zip.forEach((name, entry) => {
    if (!entry.dir) entryNames.push(name);
  });
  if (entryNames.length > limits.maxEntries) {
    throw new ThreeMfError(Err3mf.ZipLimit, `entry count ${entryNames.length}`);
  }
  for (const name of entryNames) {
    if (name.includes("\\") || name.split("/").includes("..")) {
      throw new ThreeMfError(Err3mf.PathTraversal, name);
    }
  }
  opts?.onProgress?.("zip", 40);

  // ---- OPC relationships ----------------------------------------------
  if (!zip.file("_rels/.rels")) throw new ThreeMfError(Err3mf.NoRels);
  const relsBytes = await readPartLimited(zip, "_rels/.rels", limits, budget);
  const { modelTargets, hasExternalModelRel } = parseRels(readString(relsBytes));
  if (hasExternalModelRel) throw new ThreeMfError(Err3mf.ExternalRelationship);
  if (modelTargets.length === 0) throw new ThreeMfError(Err3mf.NoModelPart, "no 3D model relationship in _rels/.rels");
  if (modelTargets.length > 1) throw new ThreeMfError(Err3mf.MultipleModelParts);

  const modelPath = modelTargets[0].path;
  const ctEntry = zip.file("[Content_Types].xml");
  if (!ctEntry) throw new ThreeMfError(Err3mf.ContentTypes, "[Content_Types].xml missing");
  const ctBytes = await readPartLimited(zip, "[Content_Types].xml", limits, budget);
  parseContentTypes(readString(ctBytes), modelPath);
  opts?.onProgress?.("zip", 100);

  // ---- Model XML --------------------------------------------------------
  if (opts?.signal?.aborted) throw new ThreeMfError(Err3mf.Timeout, "aborted");
  opts?.onProgress?.("model", 0);
  const modelBytes = await readPartLimited(zip, modelPath, limits, budget);
  const xml = readString(modelBytes);
  const model = parseModelXml(xml, limits, deadline);
  opts?.onProgress?.("model", 100);

  // ---- Build expansion ---------------------------------------------------
  if (opts?.signal?.aborted) throw new ThreeMfError(Err3mf.Timeout, "aborted");
  opts?.onProgress?.("build", 0);
  const built = expandBuild(model, limits, deadline);
  opts?.onProgress?.("build", 100);

  // Final safety pass on world coordinates.
  for (let i = 0; i < built.triangles.length; i++) {
    if (!Number.isFinite(built.triangles[i])) {
      throw new ThreeMfError(Err3mf.NonFinite, "world coordinate");
    }
  }

  // Bounding box + vertex statistics over the exported geometry.
  const bbox = {
    min: [Infinity, Infinity, Infinity] as [number, number, number],
    max: [-Infinity, -Infinity, -Infinity] as [number, number, number],
  };
  for (let i = 0; i < built.triangles.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const v = built.triangles[i + axis];
      if (v < bbox.min[axis]) bbox.min[axis] = v;
      if (v > bbox.max[axis]) bbox.max[axis] = v;
    }
  }

  let vertexCount = 0;
  let componentObjectCount = 0;
  for (const id of built.instancedObjects) {
    const obj = model.objects.get(id)!;
    if (obj.kind === "mesh") vertexCount += obj.vertices.length / 3;
    else componentObjectCount++;
  }

  return {
    info: {
      unit: model.unit,
      unitToMm: UNIT_TO_MM[model.unit],
      title: model.title,
      designer: model.designer,
      description: model.description,
      licenseTerms: model.licenseTerms,
      buildItemCount: model.items.length,
      meshObjectCount: built.meshCount,
      componentObjectCount,
      triangleCount: built.triangleCount,
      vertexCount,
    },
    triangles: built.triangles,
    bbox,
  };
}

/* ------------------------------------------------------------------ */
/* STL export                                                          */
/* ------------------------------------------------------------------ */

const STL_HEADER_TEXT = "ToolkitLife 3MF-to-STL export (mm)";

/**
 * Binary STL. Length is exactly 84 + 50 × triangleCount bytes. The header
 * deliberately does not start with "solid" so parsers never mistake it for
 * ASCII. Vertices are millimetres, order preserved, no scaling/centering.
 */
export function exportStlBinary(triangles: Float64Array | Float32Array): Uint8Array {
  const triCount = triangles.length / 9;
  if (!Number.isInteger(triCount) || triCount < 0 || triCount > 0xffffffff) {
    throw new ThreeMfError(Err3mf.NoGeometry, "invalid triangle array");
  }
  const out = new Uint8Array(84 + 50 * triCount);
  const view = new DataView(out.buffer);
  // 80-byte header, space-padded, must not begin with "solid".
  for (let i = 0; i < 80; i++) {
    out[i] = i < STL_HEADER_TEXT.length ? STL_HEADER_TEXT.charCodeAt(i) : 0x20;
  }
  view.setUint32(80, triCount, true);
  let off = 84;
  for (let t = 0; t < triCount; t++) {
    const x1 = triangles[t * 9], y1 = triangles[t * 9 + 1], z1 = triangles[t * 9 + 2];
    const x2 = triangles[t * 9 + 3], y2 = triangles[t * 9 + 4], z2 = triangles[t * 9 + 5];
    const x3 = triangles[t * 9 + 6], y3 = triangles[t * 9 + 7], z3 = triangles[t * 9 + 8];
    // Face normal from counter-clockwise winding (right-handed, 3MF default).
    const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
    const vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > 1e-12) { nx /= len; ny /= len; nz /= len; } else { nx = 0; ny = 0; nz = 0; }
    view.setFloat32(off, nx, true); view.setFloat32(off + 4, ny, true); view.setFloat32(off + 8, nz, true);
    view.setFloat32(off + 12, x1, true); view.setFloat32(off + 16, y1, true); view.setFloat32(off + 20, z1, true);
    view.setFloat32(off + 24, x2, true); view.setFloat32(off + 28, y2, true); view.setFloat32(off + 32, z2, true);
    view.setFloat32(off + 36, x3, true); view.setFloat32(off + 40, y3, true); view.setFloat32(off + 44, z3, true);
    view.setUint16(off + 48, 0, true);
    off += 50;
  }
  return out;
}

/** ASCII STL with a fixed solid name (no file-derived data in the export). */
export function exportStlAscii(triangles: Float64Array | Float32Array): string {
  const triCount = triangles.length / 9;
  if (!Number.isInteger(triCount)) throw new ThreeMfError(Err3mf.NoGeometry, "invalid triangle array");
  const lines: string[] = ["solid model"];
  for (let t = 0; t < triCount; t++) {
    const x1 = triangles[t * 9], y1 = triangles[t * 9 + 1], z1 = triangles[t * 9 + 2];
    const x2 = triangles[t * 9 + 3], y2 = triangles[t * 9 + 4], z2 = triangles[t * 9 + 5];
    const x3 = triangles[t * 9 + 6], y3 = triangles[t * 9 + 7], z3 = triangles[t * 9 + 8];
    const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
    const vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > 1e-12) { nx /= len; ny /= len; nz /= len; } else { nx = 0; ny = 0; nz = 0; }
    lines.push(
      `  facet normal ${nx.toExponential(6)} ${ny.toExponential(6)} ${nz.toExponential(6)}`,
      "    outer loop",
      `      vertex ${x1.toExponential(6)} ${y1.toExponential(6)} ${z1.toExponential(6)}`,
      `      vertex ${x2.toExponential(6)} ${y2.toExponential(6)} ${z2.toExponential(6)}`,
      `      vertex ${x3.toExponential(6)} ${y3.toExponential(6)} ${z3.toExponential(6)}`,
      "    endloop",
      "  endfacet",
    );
  }
  lines.push("endsolid model", "");
  return lines.join("\n");
}

/* ------------------------------------------------------------------ */
/* Verification helpers (also used by the automated test suite)         */
/* ------------------------------------------------------------------ */

/** Expected binary STL size for a given triangle count: 84 + 50 × n. */
export function binaryStlLength(triangleCount: number): number {
  return 84 + 50 * triangleCount;
}

/** Re-reads a binary STL and returns its triangle coordinates (mm). */
export function readBinaryStl(bytes: Uint8Array | ArrayBuffer): { triangleCount: number; triangles: Float64Array } {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.byteLength < 84) throw new Error("STL too short");
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = view.getUint32(80, true);
  if (b.byteLength !== 84 + 50 * n) throw new Error(`binary STL length mismatch: ${b.byteLength} != ${84 + 50 * n}`);
  const tris = new Float64Array(n * 9);
  for (let t = 0; t < n; t++) {
    for (let i = 0; i < 9; i++) {
      tris[t * 9 + i] = view.getFloat32(84 + t * 50 + 12 + i * 4, true);
    }
  }
  return { triangleCount: n, triangles: tris };
}

/** Re-reads an ASCII STL and returns its triangle coordinates (mm). */
export function readAsciiStl(text: string): { triangleCount: number; triangles: Float64Array } {
  const tris: number[] = [];
  const vertexRe = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/;
  for (const line of text.split("\n")) {
    const m = vertexRe.exec(line);
    if (m) {
      tris.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
    }
  }
  if (tris.length % 9 !== 0) throw new Error("ASCII STL vertex count not a multiple of 3");
  return { triangleCount: tris.length / 9, triangles: new Float64Array(tris) };
}

/** Bounding box helper shared by the UI and the test suite. */
export function bboxOf(triangles: Float64Array | Float32Array): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < triangles.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const v = triangles[i + axis];
      if (v < min[axis]) min[axis] = v;
      if (v > max[axis]) max[axis] = v;
    }
  }
  return { min, max };
}
