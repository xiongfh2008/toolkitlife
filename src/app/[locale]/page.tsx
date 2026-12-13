import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import HomeClient from "./home-client";
import type { Metadata } from "next";
import { ogImageUrl } from "@/lib/og";
import DirectoryLinks from "@/components/DirectoryLinks";
import { directoryCopy } from "@/data/directory-copy";

/**
 * Server wrapper for the homepage. Only the `home` namespace (tool directory,
 * scenes, labels) is shipped to the client — the [locale] layout already
 * provides nav/footer/common — instead of serializing the whole message file.
 *
 * The "Why" + FAQ sections below the tool grid are rendered on the server
 * (plain HTML + FAQPage JSON-LD) so AI crawlers and search engines see
 * substantive, citable content in the initial response.
 */
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const copy = directoryCopy(locale);
  return {
    title: { absolute: copy.homeTitle },
    description: copy.description,
    keywords: [],
    openGraph: { title: copy.homeTitle, description: copy.description, siteName: "ToolkitLife", type: "website", url: `https://toolkitlife.com/${locale}`, images: [{ url: ogImageUrl({ type: "home" }), width: 1200, height: 630, alt: "ToolkitLife" }] },
    twitter: { card: "summary_large_image", title: copy.homeTitle, description: copy.description },
  };
}

export default async function HomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const messages = await getMessages({ locale });
  const t = await getTranslations({ locale, namespace: "home" });
  const copy = directoryCopy(locale);
  const originalFaq = t.raw("faq.items") as { question: string; answer: string }[];
  // The first two FAQs describe price and local processing in all locales.
  const faqItems = originalFaq.map((item, i) => i === 0 ? { ...item, answer: copy.free } : i === 1 ? { ...item, answer: copy.privacy } : item);

  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqItems.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer },
    })),
  };

  return (
    <>
      <NextIntlClientProvider messages={{ home: messages.home }} locale={locale}>
        <HomeClient heading={copy.h1} tagline={copy.description} />
      </NextIntlClientProvider>

      <DirectoryLinks locale={locale} />

      {/* Server-rendered content sections (GEO: depth, citations, FAQ schema) */}
      <div className="prose-custom mx-auto max-w-3xl px-4 pb-16 sm:px-6">
        <section>
          <h2>{t("why.title")}</h2>
          <p>{copy.intro}</p>
          <p>{copy.privacy}</p>
          <p>{copy.languages}</p>
        </section>

        <section>
          <h2>{t("faq.title")}</h2>
          {faqItems.map((f) => (
            <div key={f.question}>
              <h3>{f.question}</h3>
              <p>{f.answer}</p>
            </div>
          ))}
        </section>

        {/* Plain <script> so the FAQPage JSON-LD ships in the SSR HTML */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
        />
      </div>
    </>
  );
}
