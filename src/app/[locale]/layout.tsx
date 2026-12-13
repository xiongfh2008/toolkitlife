import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import Script from "next/script";
import { Analytics } from "@vercel/analytics/next";
import { DM_Sans, Instrument_Serif, JetBrains_Mono } from "next/font/google";
import { routing, publishedLocales } from "@/i18n/routing";
import { ogImageUrl } from "@/lib/og";
import { ogLocaleMap, publishedOgLocales } from "@/lib/og-locale";
import { blogPostsMeta } from "@/data/blog-posts";
import "../globals.css";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import GtagTracker from "@/components/GtagTracker";
import { directoryCopy } from "@/data/directory-copy";

// Freshness signal for the WebSite schema: the latest blog post update date.
const SITE_LAST_UPDATED = blogPostsMeta.reduce(
  (max, p) => (p.dateModified > max ? p.dateModified : max),
  blogPostsMeta[0]?.dateModified ?? "2026-01-01"
);

const body = DM_Sans({
  subsets: ["latin"],
  variable: "--font-body",
  display: "swap",
});

const heading = Instrument_Serif({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-heading",
  display: "swap",
});

const code = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-code",
  display: "swap",
});

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "metadata" });
  const baseUrl = `https://toolkitlife.com/${locale}`;
  const ogImage = ogImageUrl({ type: "home" });

  return {
    metadataBase: new URL("https://toolkitlife.com"),
    title: {
      default: t("title"),
      template: "%s | ToolkitLife",
    },
    description: t("description"),
    keywords: t.raw("keywords") as string[],
    openGraph: {
      title: t("ogTitle"),
      description: t("ogDescription"),
      type: "website",
      url: baseUrl,
      siteName: "ToolkitLife",
      images: [{ url: ogImage, width: 1200, height: 630, alt: "ToolkitLife" }],
    },
    twitter: {
      card: "summary_large_image",
      title: t("twitterTitle"),
      description: t("twitterDescription"),
      images: [ogImage],
    },
    robots: {
      // de/fr/pt serve English fallback content until their message files are
      // translated (see src/i18n/routing.ts) — keep them out of the index so
      // the unpublished locales cannot create duplicate-content pages. They
      // remain fully usable for human visitors. Tool/blog/static layouts do
      // not define their own `robots`, so this cascades site-wide per locale.
      index: (publishedLocales as readonly string[]).includes(locale),
      follow: true,
    },
    verification: {
      yandex: "55f0fc137d5117ba",
      other: {
        "msvalidate.01": "637B49DDC622A1D04AD4DDB6345E9C65",
      },
    },
    alternates: {
      canonical: baseUrl,
      languages: {
        en: "https://toolkitlife.com/en",
        es: "https://toolkitlife.com/es",
        zh: "https://toolkitlife.com/zh",
        ja: "https://toolkitlife.com/ja",
        ko: "https://toolkitlife.com/ko",
        ru: "https://toolkitlife.com/ru",
        "x-default": `https://toolkitlife.com/en`,
      },
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}>) {
  const { locale } = await params;
  setRequestLocale(locale);

  if (!routing.locales.includes(locale as (typeof routing.locales)[number])) {
    notFound();
  }

  const messages = await getMessages();
  // Only ship the namespaces consumed by the always-present client components
  // (Nav/Footer/CopyButton/LocaleSwitcher). Everything else — tools (~1MB),
  // home (~57KB), privacy, terms, blog, metadata — is provided per-page by
  // the respective layout/page, keeping the base RSC payload tiny.
  const publicMessages = {
    common: messages.common,
    nav: messages.nav,
    footer: messages.footer,
    localeSwitcher: messages.localeSwitcher,
    notFound: messages.notFound,
  };
  const siteCopy = directoryCopy(locale);

  return (
    <html
      lang={locale}
      className={`${body.variable} ${heading.variable} ${code.variable}`}
    >
      <body className="flex min-h-screen flex-col bg-zinc-950 text-zinc-100 antialiased">
        {/* og:locale + alternates — plain <meta> so they are hoisted into <head>
            for every page under this layout (Next.js renders meta/link declared
            in a layout into the document head). */}
        {/* llms.txt discovery — llmstxt.org: lets AI crawlers find the file */}
        <link rel="llms.txt" href="https://toolkitlife.com/llms.txt" />
        <meta property="og:locale" content={ogLocaleMap[locale] ?? "en_US"} />
        {publishedOgLocales
          .filter((l) => l !== (ogLocaleMap[locale] ?? "en_US"))
          .map((l) => (
            <meta key={l} property="og:locale:alternate" content={l} />
          ))}
        <NextIntlClientProvider messages={publicMessages} locale={locale}>
      {/* Apply saved/system theme before paint to avoid a flash of the wrong theme. */}
      <Script id="theme-init" strategy="beforeInteractive">
        {`(function(){try{var s=localStorage.getItem("toolkitlife-theme");var d=s?s==="dark":window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches;if(d)document.documentElement.classList.add("dark");}catch(e){}})();`}
      </Script>

      {/* Yandex.Metrika counter */}
      <Script id="ym-counter" strategy="beforeInteractive">
        {`
          (function(m,e,t,r,i,k,a){
              m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};
              m[i].l=1*new Date();
              for (var j = 0; j < document.scripts.length; j++) {if (document.scripts[j].src === r) { return; }}
              k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)
          })(window, document,'script','https://mc.yandex.ru/metrika/tag.js?id=111875924', 'ym');

          ym(111875924, 'init', {ssr:true, webvisor:true, clickmap:true, ecommerce:"dataLayer", referrer: document.referrer, url: location.href, accurateTrackBounce:true, trackLinks:true});
        `}
      </Script>
      <noscript>
        {/* Yandex pixel — noscript fallback can't use next/image (needs JS), so
            keep a plain img with explicit size + lazy/low-priority so it never
            competes for the LCP image slot. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="https://mc.yandex.ru/watch/111875924"
          alt=""
          width={1}
          height={1}
          style={{ position: "absolute", left: -9999 }}
          loading="lazy"
          fetchPriority="low"
          decoding="async"
        />
      </noscript>
      {/* /Yandex.Metrika counter */}
      <Nav />
      <main className="flex-1">{children}</main>
      <Footer />
      <Analytics />
      <GtagTracker />

      {/* Google tag (gtag.js) */}
      <Script
        id="gtag"
        strategy="lazyOnload"
        src="https://www.googletagmanager.com/gtag/js?id=G-JL8M403PXS"
      />
      <Script id="gtag-init" strategy="lazyOnload">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', 'G-JL8M403PXS');
          // Track only an allowlisted AI referral label and the canonical tool path.
          // GA4 already records ordinary page views and campaign attribution.
          (function(){
            try {
              var sources = {'chatgpt.com':'chatgpt','www.chatgpt.com':'chatgpt','chat.openai.com':'chatgpt','perplexity.ai':'perplexity','www.perplexity.ai':'perplexity','gemini.google.com':'gemini','claude.ai':'claude','www.claude.ai':'claude','copilot.microsoft.com':'copilot'};
              var campaign = new URLSearchParams(location.search).get('utm_source') || '';
              var ref = document.referrer ? new URL(document.referrer).hostname : '';
              var source = Object.prototype.hasOwnProperty.call(sources, campaign.toLowerCase()) ? sources[campaign.toLowerCase()] : Object.prototype.hasOwnProperty.call(sources, ref.toLowerCase()) ? sources[ref.toLowerCase()] : '';
              if (source) {
                var landing = /^\\/(en|zh|ja|ko|ru|es|de|fr|pt)(?:\\/tools(?:\\/[a-z0-9-]+)?|\\/categories\\/[a-z0-9-]+)?\\/?$/.test(location.pathname) ? location.pathname : 'other';
                gtag('event', 'ai_referral', {ai_source: source, landing_route: landing});
              }
            } catch(e) {}
          })();
        `}
      </Script>

      {/* Microsoft Clarity — session replays & heatmaps */}
      <Script id="clarity-init" strategy="afterInteractive">
        {`
          (function(c,l,a,r,i,t,y){
              c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
              t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
              y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
          })(window, document, "clarity", "script", "y8zr3ckhi9");
        `}
      </Script>

      {/* WebSite + Organization schema — plain <script> so crawlers see it in SSR HTML */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@graph": [
              {
                "@type": "WebSite",
                name: "ToolkitLife",
                url: "https://toolkitlife.com",
                description: siteCopy.description,
                inLanguage: locale,
                dateModified: SITE_LAST_UPDATED,
                potentialAction: {
                  "@type": "SearchAction",
                  target: `https://toolkitlife.com/${locale}/?q={search_term_string}`,
                  "query-input": "required name=search_term_string",
                },
              },
              {
                "@type": "Organization",
                name: "ToolkitLife",
                url: "https://toolkitlife.com",
                logo: {
                  "@type": "ImageObject",
                  url: "https://toolkitlife.com/icon.svg",
                  width: 64,
                  height: 64,
                },
                contactPoint: {
                  "@type": "ContactPoint",
                  contactType: "customer support",
                  email: "support@mindsenta.com",
                  url: `https://toolkitlife.com/${locale}/about`,
                },
              },
            ],
          }),
        }}
      />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
