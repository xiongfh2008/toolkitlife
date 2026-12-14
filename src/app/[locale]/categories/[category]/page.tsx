import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { CATEGORY_KEYS, CATEGORY_PATHS, categoryFromPath, categoryHref } from "@/data/tool-directory";
import { directoryCopy } from "@/data/directory-copy";
import { getToolCatalog } from "@/lib/tool-catalog";
import { directoryMetadata } from "@/lib/directory-metadata";

type Props = { params: Promise<{ locale: string; category: string }> };
export const dynamicParams = false;
export function generateStaticParams() {
  return Object.values(CATEGORY_PATHS).map(category => ({ category }));
}
export async function generateMetadata({ params }: Props) {
  const { locale, category } = await params;
  const key = categoryFromPath(category);
  if (!key) notFound();
  const copy = directoryCopy(locale);
  const i = CATEGORY_KEYS.indexOf(key);
  return directoryMetadata(locale, categoryHref(key), copy.labels[i], copy.details[i]);
}
export default async function CategoryPage({ params }: Props) {
  const { locale, category } = await params;
  setRequestLocale(locale);
  const key = categoryFromPath(category);
  if (!key) notFound();
  const copy = directoryCopy(locale);
  const i = CATEGORY_KEYS.indexOf(key);
  const tools = (await getToolCatalog(locale)).filter(tool => tool.category === key);
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <nav className="mb-4 text-sm"><a className="text-blue-500 hover:underline" href={`/${locale}/tools`}>{copy.all}</a></nav>
      <h1 className="mb-3 font-display text-4xl text-zinc-100">{copy.labels[i]}</h1>
      <p className="mb-6 max-w-3xl text-zinc-400">{copy.details[i]} ({tools.length})</p>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tools.map(tool => (
          <li key={tool.slug} className="rounded-lg border border-zinc-700 p-4">
            <a className="font-medium text-blue-500 hover:underline" href={`/${locale}/tools/${tool.slug}`}>{tool.name}</a>
            <p className="mt-2 text-sm text-zinc-400">{tool.description}</p>
          </li>
        ))}
      </ul>
      <nav className="mt-10 flex flex-wrap gap-3" aria-label={copy.browse}>
        {CATEGORY_KEYS.filter(other => other !== key).map(other => <a key={other} className="text-sm text-blue-500 hover:underline" href={`/${locale}${categoryHref(other)}`}>{copy.labels[CATEGORY_KEYS.indexOf(other)]}</a>)}
      </nav>
    </div>
  );
}
