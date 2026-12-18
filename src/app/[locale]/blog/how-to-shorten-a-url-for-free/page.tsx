import type { Metadata } from "next";
import { getTranslatedPost } from "@/lib/blog";
import BlogPost from "@/components/BlogPost";
import { getPostMeta } from "@/data/blog-posts";
import { ogImageUrl } from "@/lib/og";
import { blogContent } from "@/data/blog-content";
import { blogIndexSignals } from "@/lib/blog-locales";

const slug = "how-to-shorten-a-url-for-free";
const meta = getPostMeta(slug);

const basePost = {
  slug,
  datePublished: meta.datePublished,
  dateModified: meta.dateModified,
  author: meta.author,
  tags: meta.tags,
  faqs: [
    { question: "Is this URL shortener really free?", answer: "Yes — completely. ToolkitLife's URL Shortener creates links through the public APIs of is.gd and TinyURL, with no account, signup, or payment. ToolkitLife itself is free to use and doesn't require a subscription for anything." },
    { question: "Can I track clicks on my short links?", answer: "No. ToolkitLife doesn't provide click tracking, access analytics, or link storage — the short links are hosted by third-party services (is.gd or TinyURL), and ToolkitLife doesn't record anything about them. Some of those services may show basic stats on their own websites, but nothing is integrated here. If you need campaign-level analytics, that's the territory of paid link management platforms." },
    { question: "Can I use a custom short link alias?", answer: "Yes. The tool supports an optional custom suffix made of letters and numbers only — no hyphens or symbols. Whether a specific alias can be created depends on the third-party service's availability and rules when you generate the link, since aliases are first-come, first-served. If your alias is taken or rejected, try a variation or use a randomly generated short code." },
    { question: "Why won't my link shorten?", answer: "The tool supports publicly reachable HTTP and HTTPS links only. URLs pointing to localhost or private network addresses (like internal IPs) are rejected, because nobody outside your network could open them. Double-check that the link starts with http:// or https:// and is accessible on the public internet." },
    { question: "Are short links safe to click?", answer: "Treat them like any unfamiliar link: safe when they come from a source you trust, cautious otherwise. A short link hides its destination by design, which is convenient for sharing but also the reason malicious links sometimes hide behind shorteners. Click short links from trusted senders, and preview the destination before clicking when the source is unexpected." },
    { question: "Do short links expire?", answer: "Not on a timer, but their lifespan depends on the third-party service hosting them. Links created through is.gd and TinyURL generally keep redirecting indefinitely, though the services can change their policies over time. Keep in mind that if the destination page itself goes offline, the short link will still redirect — just to an error page. ToolkitLife doesn't store links, so keep your own record of which alias points where." },
  ],
  relatedTools: [
    { name: "URL Shortener", href: "/tools/url-shortener" },
    { name: "QR Code Generator", href: "/tools/qr-code-generator" },
    { name: "URL Opener", href: "/tools/url-opener" },
  ],
  relatedArticles: meta.relatedArticles,
};

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const post = await getTranslatedPost(locale, slug, basePost);
  const url = `https://toolkitlife.com/${locale}/blog/${post.slug}`;
  const ogImage = ogImageUrl({ title: post.title, type: "blog" });
  return {
    title: post.title,
    description: post.description,
    ...blogIndexSignals(slug, locale),
    openGraph: { title: post.title, description: post.description, url, siteName: "ToolkitLife", type: "article", publishedTime: post.datePublished, modifiedTime: post.dateModified, tags: post.tags, images: [{ url: ogImage, width: 1200, height: 630, alt: post.title }] },
    twitter: { card: "summary_large_image", title: post.title, description: post.description, images: [ogImage] },
  };
}

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const post = await getTranslatedPost(locale, slug, basePost);
  const localized = blogContent[slug];
  const localeKey = (
    Object.prototype.hasOwnProperty.call(localized.faqs, locale) ? locale : "en"
  ) as keyof typeof localized.faqs;
  return (
    <BlogPost locale={locale} post={{ ...post, faqs: localized.faqs[localeKey] }}>
      {localized[localeKey]}
    </BlogPost>
  );
}
