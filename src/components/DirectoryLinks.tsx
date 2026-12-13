import { CATEGORY_KEYS, categoryHref } from "@/data/tool-directory";
import { directoryCopy } from "@/data/directory-copy";

export default function DirectoryLinks({ locale }: { locale: string }) {
  const copy = directoryCopy(locale);
  return (
    <section className="mx-auto max-w-7xl px-4 pb-8 sm:px-6" aria-labelledby="directory-heading">
      <h2 id="directory-heading" className="mb-3 font-display text-2xl text-zinc-100">{copy.browse}</h2>
      <p className="mb-4 text-sm text-zinc-400">{copy.intro}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <a className="rounded-lg border border-blue-500/50 p-3 text-sm font-medium text-blue-500 hover:underline" href={`/${locale}/tools`}>{copy.all}</a>
        {CATEGORY_KEYS.map((key, index) => (
          <a key={key} className="rounded-lg border border-zinc-700 p-3 text-sm text-zinc-200 hover:border-blue-500 hover:underline" href={`/${locale}${categoryHref(key)}`}>{copy.labels[index]}</a>
        ))}
      </div>
    </section>
  );
}
