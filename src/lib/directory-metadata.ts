import type { Metadata } from "next";
import { publishedLocales } from "@/i18n/routing";
export function directoryMetadata(locale: string, path: string, title: string, description: string): Metadata {
  const url = (lang: string) => "https://toolkitlife.com/" + lang + path;
  return {
    title: { absolute: title + " | ToolkitLife" },
    description,
    alternates: {
      canonical: url(locale),
      languages: { ...Object.fromEntries(publishedLocales.map(lang => [lang, url(lang)])), "x-default": url("en") },
    },
    openGraph: { title, description, url: url(locale), siteName: "ToolkitLife", type: "website" },
    twitter: { card: "summary", title, description },
    robots: { index: (publishedLocales as readonly string[]).includes(locale), follow: true },
  };
}
