export interface BlogPostMeta {
  slug: string;
  author: string;
  datePublished: string;
  dateModified: string;
  tags: string[];
  relatedArticles?: { title: string; href: string }[];
}

export const blogPostsMeta: BlogPostMeta[] = [
  {
    slug: "how-to-build-a-resume",
    author: "ToolkitLife Team",
    datePublished: "2026-03-06",
    dateModified: "2026-03-06",
    tags: ["Resume", "Career", "Job Search", "Productivity"],
    relatedArticles: [
      { title: "How to Convert PDF to Word", href: "/blog/how-to-convert-pdf-to-word" },
    ],
  },
  {
    slug: "how-to-compress-video",
    author: "ToolkitLife Team",
    datePublished: "2026-03-06",
    dateModified: "2026-03-06",
    tags: ["Video", "Compression", "Media", "Productivity"],
    relatedArticles: [
      { title: "How to Convert Video to GIF", href: "/blog/how-to-convert-video-to-gif" },
    ],
  },
  {
    slug: "how-to-convert-pdf-to-word",
    author: "ToolkitLife Team",
    datePublished: "2026-03-06",
    dateModified: "2026-03-06",
    tags: ["PDF", "Word", "Converter", "Productivity"],
    relatedArticles: [
      { title: "How to Create a Digital Signature", href: "/blog/how-to-create-digital-signature" },
    ],
  },
  {
    slug: "how-to-convert-text-to-speech",
    author: "ToolkitLife Team",
    datePublished: "2026-03-07",
    dateModified: "2026-03-07",
    tags: ["Text to Speech", "Accessibility", "Productivity", "TTS"],
    relatedArticles: [
      { title: "How to Extract Text from Images", href: "/blog/how-to-extract-text-from-images" },
    ],
  },
  {
    slug: "how-to-convert-video-to-gif",
    author: "ToolkitLife Team",
    datePublished: "2026-03-07",
    dateModified: "2026-03-07",
    tags: ["GIF", "Video", "Converter", "Social Media"],
    relatedArticles: [
      { title: "How to Compress Video", href: "/blog/how-to-compress-video" },
    ],
  },
  {
    slug: "how-to-create-cartoon-avatar",
    author: "ToolkitLife Team",
    datePublished: "2026-08-27",
    dateModified: "2026-08-27",
    tags: ["Avatar", "Design", "Profile Picture", "Tutorial"],
    relatedArticles: [
      { title: "How to Remove Background from Image", href: "/blog/how-to-remove-background-from-image" },
      { title: "How to Upscale Images", href: "/blog/how-to-upscale-images" },
    ],
  },
  {
    slug: "how-to-create-a-strong-password",
    author: "ToolkitLife Team",
    datePublished: "2026-09-05",
    dateModified: "2026-09-05",
    tags: ["Password", "Security", "Privacy", "Tutorial"],
    relatedArticles: [
      { title: "How to Create a Digital Signature", href: "/blog/how-to-create-digital-signature" },
    ],
  },
  {
    slug: "how-to-create-digital-signature",
    author: "ToolkitLife Team",
    datePublished: "2026-03-07",
    dateModified: "2026-03-07",
    tags: ["Signature", "Business", "PDF", "Productivity"],
    relatedArticles: [
      { title: "How to Create a Strong Password", href: "/blog/how-to-create-a-strong-password" },
    ],
  },
  {
    slug: "how-to-extract-text-from-images",
    author: "ToolkitLife Team",
    datePublished: "2026-03-06",
    dateModified: "2026-03-06",
    tags: ["OCR", "Productivity", "Text Extraction", "Images"],
    relatedArticles: [
      { title: "How to Convert PDF to Word", href: "/blog/how-to-convert-pdf-to-word" },
    ],
  },
  {
    slug: "how-to-make-memes",
    author: "ToolkitLife Team",
    datePublished: "2026-03-07",
    dateModified: "2026-03-07",
    tags: ["Memes", "Social Media", "Image Editing", "Humor"],
    relatedArticles: [
      { title: "How to Upscale Images", href: "/blog/how-to-upscale-images" },
    ],
  },
  {
    slug: "how-to-check-dead-pixels",
    author: "ToolkitLife Team",
    datePublished: "2026-09-11",
    dateModified: "2026-09-11",
    tags: ["Display", "Dead Pixels", "Backlight Bleed", "Tutorial"],
    relatedArticles: [
      { title: "How to Record Your Screen", href: "/blog/how-to-record-your-screen" },
    ],
  },
  {
    slug: "how-to-record-your-screen",
    author: "ToolkitLife Team",
    datePublished: "2026-03-07",
    dateModified: "2026-03-07",
    tags: ["Screen Recording", "Productivity", "Video", "Tutorial"],
    relatedArticles: [
      { title: "How to Compress Video", href: "/blog/how-to-compress-video" },
    ],
  },
  {
    slug: "how-to-remove-background-from-image",
    author: "ToolkitLife Team",
    datePublished: "2026-08-18",
    dateModified: "2026-08-18",
    tags: ["Image", "Background Removal", "Photo Editing", "AI"],
    relatedArticles: [
      { title: "How to Upscale Images", href: "/blog/how-to-upscale-images" },
      { title: "How to Make Memes", href: "/blog/how-to-make-memes" },
    ],
  },
  {
    slug: "how-to-upscale-images",
    author: "ToolkitLife Team",
    datePublished: "2026-03-06",
    dateModified: "2026-03-06",
    tags: ["Image", "Design", "Upscaling", "Photo Editing"],
    relatedArticles: [
      { title: "How to Make Memes", href: "/blog/how-to-make-memes" },
    ],
  },
  {
    slug: "how-to-transfer-files",
    author: "ToolkitLife Team",
    datePublished: "2026-09-17",
    dateModified: "2026-09-17",
    tags: ["File Transfer", "Productivity", "Privacy", "Tutorial"],
    relatedArticles: [
      { title: "How to Check for Dead Pixels and Backlight Bleed", href: "/blog/how-to-check-dead-pixels" },
    ],
  },
  {
    slug: "how-to-compress-images",
    author: "ToolkitLife Team",
    datePublished: "2026-09-24",
    dateModified: "2026-09-24",
    tags: ["Images", "Compression", "Web Performance", "Tutorial"],
    relatedArticles: [
      { title: "How to Compress Video Without Losing Quality", href: "/blog/how-to-compress-video" },
      { title: "How to Upscale Images", href: "/blog/how-to-upscale-images" },
    ],
  },
  {
    slug: "how-to-make-a-live-wallpaper",
    author: "ToolkitLife Team",
    datePublished: "2026-09-30",
    dateModified: "2026-09-30",
    tags: ["Live Wallpaper", "Wallpaper", "Desktop Customization", "Tutorial"],
    relatedArticles: [
      { title: "How to Compress Video Without Losing Quality", href: "/blog/how-to-compress-video" },
      { title: "How to Check for Dead Pixels and Backlight Bleed", href: "/blog/how-to-check-dead-pixels" },
    ],
  },
  {
    slug: "json-to-code",
    author: "ToolkitLife Team",
    datePublished: "2026-10-11",
    dateModified: "2026-10-11",
    tags: ["JSON", "TypeScript", "Developer Tools", "Tutorial"],
    relatedArticles: [
      { title: "How to Create a Strong Password", href: "/blog/how-to-create-a-strong-password" },
    ],
  },
  {
    slug: "how-to-extract-video-transcripts",
    author: "ToolkitLife Team",
    datePublished: "2026-11-08",
    dateModified: "2026-11-08",
    tags: ["Video", "Transcript", "Subtitles", "YouTube", "Bilibili", "Tutorial"],
    relatedArticles: [
      { title: "How to Compress Video Without Losing Quality", href: "/blog/how-to-compress-video" },
      { title: "How to Record Your Screen", href: "/blog/how-to-record-your-screen" },
    ],
  },
  {
    slug: "how-to-merge-pdf-files",
    author: "ToolkitLife Team",
    datePublished: "2026-11-22",
    dateModified: "2026-11-22",
    tags: ["PDF", "Merge PDF", "Document Management", "Tutorial"],
    relatedArticles: [
      { title: "How to Convert PDF to Word", href: "/blog/how-to-convert-pdf-to-word" },
      { title: "How to Create a Digital Signature", href: "/blog/how-to-create-digital-signature" },
    ],
  },
  {
    slug: "how-to-combine-pdf-pages-into-one-image",
    author: "ToolkitLife Team",
    datePublished: "2026-11-23",
    dateModified: "2026-11-23",
    tags: ["PDF", "Image", "Converter", "Tutorial"],
    relatedArticles: [
      { title: "How to Merge PDF Files", href: "/blog/how-to-merge-pdf-files" },
      { title: "How to Compress Images", href: "/blog/how-to-compress-images" },
    ],
  },
  {
    slug: "how-to-convert-heic-to-jpg",
    author: "ToolkitLife Team",
    datePublished: "2026-11-23",
    dateModified: "2026-11-23",
    tags: ["HEIC", "Image", "Converter", "iPhone", "Tutorial"],
    relatedArticles: [
      { title: "How to Compress Images", href: "/blog/how-to-compress-images" },
      { title: "How to Remove Background from Image", href: "/blog/how-to-remove-background-from-image" },
    ],
  },
  {
    slug: "how-to-transfer-files-with-qr-codes",
    author: "ToolkitLife Team",
    datePublished: "2026-11-23",
    dateModified: "2026-11-23",
    tags: ["File Transfer", "QR Code", "Offline", "Privacy", "Tutorial"],
    relatedArticles: [
      { title: "How to Transfer Files", href: "/blog/how-to-transfer-files" },
      { title: "How to Create a Strong Password", href: "/blog/how-to-create-a-strong-password" },
    ],
  },
  {
    slug: "how-to-remove-ansi-codes-from-terminal-output",
    author: "ToolkitLife Team",
    datePublished: "2026-11-29",
    dateModified: "2026-11-29",
    tags: ["Terminal", "Developer", "Claude Code", "ANSI", "Tutorial"],
    relatedArticles: [
      { title: "How to Convert JSON to TypeScript, Go, Java & More", href: "/blog/json-to-code" },
    ],
  },
  {
    slug: "how-to-shorten-a-url-for-free",
    author: "ToolkitLife Team",
    datePublished: "2026-12-19",
    dateModified: "2026-12-19",
    tags: ["URL Shortener", "Link Management", "Social Media", "Tutorial"],
    relatedArticles: [
      { title: "How to Transfer Files with QR Codes — No Internet, No Cloud", href: "/blog/how-to-transfer-files-with-qr-codes" },
    ],
  },
];

export function getPostMeta(slug: string): BlogPostMeta {
  const post = blogPostsMeta.find((p) => p.slug === slug);
  if (!post) throw new Error(`Blog post meta not found for slug: ${slug}`);
  return post;
}
