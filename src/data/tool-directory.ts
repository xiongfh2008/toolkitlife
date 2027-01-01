import { SCENE_OF_SLUG } from "./scene-of-slug";

export const CATEGORY_PATHS = {
  "image": "image-tools",
  "media": "video-audio-tools",
  "document": "pdf-document-tools",
  "developer": "developer-tools",
  "calculator": "calculators",
  "text": "text-tools",
  "utility": "utility-tools",
  "marketing": "seo-tools",
  "life": "everyday-tools"
} as const;
export type CategoryKey = keyof typeof CATEGORY_PATHS;
export const CATEGORY_KEYS = Object.keys(CATEGORY_PATHS) as CategoryKey[];

// Tools not yet in the homepage's curated scenes. Derived from the English
// home.tools category; check:seo ensures this fallback never becomes stale.
export const UNCURATED_CATEGORY: Record<string, CategoryKey> = {
  "html-viewer": "developer",
  "qr-file-transfer": "utility",
  "ai-image-detector": "image",
  "image-stitcher": "image",
  "jwt-generator": "utility",
  "aes-encryption": "utility",
  "hmac-generator": "utility",
  "rsa-key-generator": "utility",
  "pem-jwk-converter": "utility",
  "json-to-typescript": "developer",
  "json-to-go": "developer",
  "json-to-java": "developer",
  "json-to-python": "developer",
  "json-to-kotlin": "developer",
  "json-to-csharp": "developer",
  "json-to-rust": "developer",
  "ico-converter": "image",
  "3mf-to-stl": "utility",
  "bun-compile-generator": "developer",
  "google-takeout-checker": "utility",
  "bank-statement-converter": "calculator"
};

export function categoryForTool(slug: string): CategoryKey | undefined {
  const key = SCENE_OF_SLUG[slug] ?? UNCURATED_CATEGORY[slug];
  return key && Object.hasOwn(CATEGORY_PATHS, key) ? key as CategoryKey : undefined;
}
export function categoryHref(key: CategoryKey): string {
  return "/categories/" + CATEGORY_PATHS[key];
}
export function categoryFromPath(path: string): CategoryKey | undefined {
  return CATEGORY_KEYS.find(key => CATEGORY_PATHS[key] === path);
}
