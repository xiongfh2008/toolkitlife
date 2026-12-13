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
// Exclude serialized RSC/JS payloads, CSS and comments: a URL in a script
// does not establish a crawlable HTML link.
function markup(html) {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
}
function anchors(html) {
  return new Set([...markup(html).matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi)].map(m => m[1]));
}
function attrs(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m => [m[1].toLowerCase(), m[2] ?? m[3]]));
}
async function page(path, noindex = false) {
  const response = await fetch(base + path, { redirect:"manual", signal: AbortSignal.timeout(30000) });
  const html = await response.text();
  assert(response.status === 200, path + " status " + response.status);
  assert(/text\/html/i.test(response.headers.get("content-type") ?? ""), path + " not HTML");
  const visibleMarkup = markup(html);
  assert([...visibleMarkup.matchAll(/<h1\b[^>]*>/gi)].length === 1, path + " must contain exactly one H1");
  const robotTags = [...visibleMarkup.matchAll(/<meta\b[^>]*>/gi)].map(m => m[0]).filter(tag => /name=["']robots["']/i.test(tag)).join(" ");
  const blocked = /\bnoindex\b/i.test(robotTags + " " + (response.headers.get("x-robots-tag") ?? ""));
  assert(blocked === noindex, path + " index policy");
  const links = [...visibleMarkup.matchAll(/<link\b[^>]*>/gi)].map(m => attrs(m[0]));
  const canonicals = links.filter(link => link.rel === "canonical");
  assert(canonicals.length === 1 && canonicals[0].href === "https://toolkitlife.com" + path, path + " canonical");
  const alternateLinks = links.filter(link => link.rel === "alternate" && link.hreflang);
  const alternates = new Map(alternateLinks.map(link => [link.hreflang, link.href]));
  const suffix = path.replace(/^\/[a-z]{2}(?=\/|$)/, "");
  assert(alternateLinks.length === locales.length + 1 && alternates.size === locales.length + 1, path + " hreflang count/duplicates");
  for (const lang of [...locales, "x-default"]) {
    const expected = "https://toolkitlife.com/" + (lang === "x-default" ? "en" : lang) + suffix;
    assert(alternates.get(lang) === expected, path + " hreflang " + lang);
  }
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
for (const locale of ["de","fr","pt"]) {
  await page("/" + locale, true);
  await page("/" + locale + "/tools", true);
  await page("/" + locale + "/categories/image-tools", true);
  await page("/" + locale + "/tools/heic", true);
}
for (const slug of ["heic","image-file-size","image-compressor","image-dpi","domain-age","redirect-checker","keyword-density","robots-txt-generator","image-to-base64","json-to-typescript","json-to-csv","json-formatter","jwt-decoder","timestamp-converter","merge-pdf","compress-pdf","svg-wave-generator","favicon-generator","image-resizer","svg-blob-generator"]) {
  const links = await page("/en/tools/" + slug);
  assert([...links].some(link => link.startsWith("/en/categories/")), slug + " missing category breadcrumb");
}
// Check real redirects without following them; the destination must be local.
for (const [from, to] of [
  ["/tools", "/en/tools"],
  ["/categories/image-tools", "/en/categories/image-tools"],
  ["/tools/address-generator", "/en/tools/address-generator"],
  ["/en/tools/image-format-converter", "/en/tools/convert"],
]) {
  const response = await fetch(base + from, { redirect: "manual", signal: AbortSignal.timeout(30000) });
  const location = response.headers.get("location");
  assert(response.status === 308 && !!location && new URL(location, base).href === base + to, from + " permanent redirect");
  await response.body?.cancel();
}
const robots = await fetch(base + "/robots.txt", { signal: AbortSignal.timeout(30000) });
const robotsText = await robots.text();
assert(robots.ok && /Sitemap:\s*https:\/\/toolkitlife\.com\/sitemap\.xml/i.test(robotsText), "robots sitemap declaration");
const searchBotGroup = robotsText.split(/\r?\n\s*\r?\n/).find(group => /User-agent:\s*OAI-SearchBot\s*$/im.test(group));
assert(!!searchBotGroup && /^Allow:\s*\/\s*$/im.test(searchBotGroup) && !/^Disallow:\s*\/\s*$/im.test(searchBotGroup), "OAI-SearchBot rules");
if (process.env.ADDRESS_REAL_ENABLED === "false") {
  const availability = await fetch(base + "/api/address-generator/availability", { signal: AbortSignal.timeout(30000) });
  const data = await availability.json();
  assert(availability.ok && data.enabled === false && Array.isArray(data.countries) && data.countries.length === 0, "real address must remain disabled");
}
const sitemap = await fetch(base + "/sitemap.xml", { signal: AbortSignal.timeout(30000) });
const xml = await sitemap.text();
assert(sitemap.ok, "sitemap status");
for (const locale of locales) for (const path of ["/tools",...categories.map(c=>"/categories/"+c)]) assert(xml.includes("<loc>https://toolkitlife.com/"+locale+path+"</loc>"), "sitemap missing "+locale+path);
for (const locale of ["de","fr","pt"]) assert(!xml.includes("<loc>https://toolkitlife.com/"+locale+"/"), "unpublished locale in sitemap: "+locale);
console.log(errors ? errors + " failures" : "All live HTML directory checks passed");
process.exitCode = errors ? 1 : 0;
