// Run against a local build or an authorized preview: node scripts/check-seo-live.mjs http://localhost:3000
// A successful HTTP check does not prove Google indexing or verified crawler access.
import fs from "node:fs";
const origin = process.argv[2];
if (!origin) { console.error("Usage: node scripts/check-seo-live.mjs <origin>"); process.exit(1); }
const base = new URL(origin).origin;
const locales = ["en","zh","ja","ko","ru","es"];
const slugs = Object.keys(JSON.parse(fs.readFileSync("messages/en.json","utf8")).home.tools);
const source = fs.readFileSync("src/data/tool-directory.ts","utf8");
const categories = Object.values(JSON.parse(source.match(/CATEGORY_PATHS = (\{[\s\S]*?\}) as const/)[1]));
let errors = 0;
function assert(test, message) { if (!test) { errors++; console.error("FAIL " + message); } }
function anchors(html) {
  return new Set([...html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi)].map(m => m[1]));
}
async function page(path, noindex = false) {
  const response = await fetch(base + path, { redirect:"manual", signal: AbortSignal.timeout(30000) });
  const html = await response.text();
  assert(response.status === 200, path + " status " + response.status);
  assert(/text\/html/i.test(response.headers.get("content-type") ?? ""), path + " not HTML");
  const robotTags = [...html.matchAll(/<meta\b[^>]*>/gi)].map(m => m[0]).filter(tag => /name=["']robots["']/i.test(tag)).join(" ");
  const blocked = /\bnoindex\b/i.test(robotTags + " " + (response.headers.get("x-robots-tag") ?? ""));
  assert(blocked === noindex, path + " index policy");
  const canonical = [...html.matchAll(/<link\b[^>]*>/gi)].map(m=>m[0]).find(tag=>/rel=["']canonical["']/i.test(tag));
  assert(canonical?.includes("https://toolkitlife.com" + path + '"') || canonical?.includes("https://toolkitlife.com" + path + "'"), path + " canonical");
  return anchors(html);
}
for (const locale of locales) {
  const home = await page("/" + locale);
  assert(home.has("/" + locale + "/tools"), locale + " missing directory entry");
  const links = await page("/" + locale + "/tools");
  const categorized = new Set();
  for (const slug of slugs) assert(links.has("/" + locale + "/tools/" + slug), locale + " missing directory link " + slug);
  for (const category of categories) {
    const path = "/" + locale + "/categories/" + category;
    assert(home.has(path) && links.has(path), path + " missing entry link");
    const children = await page(path);
    for (const slug of slugs) if (children.has("/" + locale + "/tools/" + slug)) categorized.add(slug);
  }
  assert(categorized.size === slugs.length, locale + " category coverage " + categorized.size + "/" + slugs.length);
  console.log(locale + ": directory " + slugs.length + ", categories " + categorized.size);
}
for (const locale of ["de","fr","pt"]) await page("/" + locale + "/tools",true);
for (const slug of ["heic","image-file-size","domain-age","redirect-checker","json-formatter","merge-pdf","svg-wave-generator"]) {
  const links = await page("/en/tools/" + slug);
  assert([...links].some(link => link.startsWith("/en/categories/")), slug + " missing category breadcrumb");
}
const sitemap = await fetch(base + "/sitemap.xml", { signal: AbortSignal.timeout(30000) });
const xml = await sitemap.text();
assert(sitemap.ok, "sitemap status");
for (const locale of locales) for (const path of ["/tools",...categories.map(c=>"/categories/"+c)]) assert(xml.includes("<loc>https://toolkitlife.com/"+locale+path+"</loc>"), "sitemap missing "+locale+path);
for (const locale of ["de","fr","pt"]) assert(!xml.includes("<loc>https://toolkitlife.com/"+locale+"/"), "unpublished locale in sitemap: "+locale);
console.log(errors ? errors + " failures" : "All live HTML directory checks passed");
process.exitCode = errors ? 1 : 0;
