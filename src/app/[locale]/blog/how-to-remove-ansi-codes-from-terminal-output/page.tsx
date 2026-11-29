import type { Metadata } from "next";
import { getTranslatedPost } from "@/lib/blog";
import BlogPost from "@/components/BlogPost";
import { getPostMeta } from "@/data/blog-posts";
import { ogImageUrl } from "@/lib/og";
import { blogContent } from "@/data/blog-content";
import { blogIndexSignals } from "@/lib/blog-locales";

const slug = "how-to-remove-ansi-codes-from-terminal-output";
const meta = getPostMeta(slug);

const basePost = {
  slug,
  datePublished: meta.datePublished,
  dateModified: meta.dateModified,
  author: meta.author,
  tags: meta.tags,
  faqs: [
    { question: "How do I remove ANSI codes from terminal output?", answer: "Paste the messy output into ToolkitLife's free ANSI escape code remover, keep \"strip ANSI escape sequences\" and \"strip control characters\" enabled, press Format, and copy the clean plain text. The tool runs entirely in your browser, so nothing is uploaded." },
    { question: "Will cleaning the output keep my formatting?", answer: "Yes — tabs, newlines and indentation are preserved exactly, because the control-character cleanup deliberately keeps 0x09, 0x0A and 0x0D. What disappears is the color: plain text cannot represent colors, so if you need the visual styling, take a screenshot instead." },
    { question: "Can I use it to clean Claude Code output for bug reports?", answer: "That's the primary use case. Claude Code and similar CLI agents decorate their output with ANSI colors and cursor sequences; the remover strips them down to plain text that reads cleanly in an issue tracker, a README, or an AI assistant's context." },
    { question: "Does the tool work offline or upload my logs anywhere?", answer: "It runs fully in your browser tab — the text is cleaned with local JavaScript and never transmitted anywhere. Logs often contain API keys, file paths or proprietary code, so this matters." },
  ],
  relatedTools: [
    { name: "Claude Code Text Formatter", href: "/tools/claude-code-text-formatter" },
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
