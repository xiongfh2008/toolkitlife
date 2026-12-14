import en from "../../messages/en.json";
import { getTranslations } from "next-intl/server";
import { CATEGORY_KEYS, categoryForTool, type CategoryKey } from "@/data/tool-directory";

// Match the site's canonical tool directory, not the truncated homepage tabs.
// The existing SEO consistency check rejects redirects and non-existent routes.
export const TOOL_SLUGS = Object.keys(en.home.tools);
type ToolSummary = { name: string; description: string };
export async function getToolCatalog(locale: string) {
  const t = await getTranslations({ locale, namespace: "home" });
  const localized = t.raw("tools") as Record<string, ToolSummary>;
  return TOOL_SLUGS.map(slug => ({
    slug,
    ...((localized[slug] ?? en.home.tools[slug as keyof typeof en.home.tools]) as ToolSummary),
    category: categoryForTool(slug),
  }));
}
export function catalogGroups<T extends { category?: CategoryKey }>(tools: T[]) {
  return CATEGORY_KEYS.map(key => ({ key, tools: tools.filter(tool => tool.category === key) }));
}
