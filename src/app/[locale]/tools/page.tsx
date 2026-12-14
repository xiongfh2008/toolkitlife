import { setRequestLocale } from "next-intl/server";
import { directoryCopy } from "@/data/directory-copy";
import { CATEGORY_KEYS, categoryHref } from "@/data/tool-directory";
import { catalogGroups, getToolCatalog } from "@/lib/tool-catalog";
import { directoryMetadata } from "@/lib/directory-metadata";

type Props = { params: Promise<{ locale: string }> };
export async function generateMetadata({ params }: Props) {
  const { locale } = await params;
  const copy = directoryCopy(locale);
  return directoryMetadata(locale, "/tools", copy.all, copy.intro);
}

export default async function ToolDirectoryPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const copy = directoryCopy(locale);
  const tools = await getToolCatalog(locale);
  const groups = catalogGroups(tools);
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <h1 className="mb-3 font-display text-4xl text-zinc-100">{copy.all}</h1>
      <p className="mb-6 max-w-3xl text-zinc-400">{copy.intro} ({tools.length})</p>
      {groups.map(({key, tools: members}) => (
        <section key={key} className="mb-8">
          <h2 className="mb-2 font-display text-2xl">
            <a className="text-blue-500 hover:underline" href={`/${locale}${categoryHref(key)}`}>{copy.labels[CATEGORY_KEYS.indexOf(key)]} ({members.length})</a>
          </h2>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
            {members.map(tool => <li key={tool.slug}><a className="text-sm text-zinc-200 hover:text-blue-500 hover:underline" href={`/${locale}/tools/${tool.slug}`}>{tool.name}</a></li>)}
          </ul>
        </section>
      ))}
      {tools.some(tool => !tool.category) && (
        <section><h2 className="mb-2 text-xl">{copy.all}</h2><ul>{tools.filter(tool => !tool.category).map(tool => <li key={tool.slug}><a href={`/${locale}/tools/${tool.slug}`}>{tool.name}</a></li>)}</ul></section>
      )}
    </div>
  );
}
