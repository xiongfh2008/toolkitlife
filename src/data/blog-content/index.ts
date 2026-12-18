import type { ReactNode } from "react";
import { content as howToCombinePdfPagesIntoOneImage } from "./how-to-combine-pdf-pages-into-one-image";
import { content as howToCompressVideo } from "./how-to-compress-video";
import { content as howToCompressImages } from "./how-to-compress-images";
import { content as howToBuildAResume } from "./how-to-build-a-resume";
import { content as howToCheckDeadPixels } from "./how-to-check-dead-pixels";
import { content as howToConvertHeicToJpg } from "./how-to-convert-heic-to-jpg";
import { content as howToConvertPdfToWord } from "./how-to-convert-pdf-to-word";
import { content as howToConvertTextToSpeech } from "./how-to-convert-text-to-speech";
import { content as howToConvertVideoToGif } from "./how-to-convert-video-to-gif";
import { content as howToCreateCartoonAvatar } from "./how-to-create-cartoon-avatar";
import { content as howToCreateDigitalSignature } from "./how-to-create-digital-signature";
import { content as howToCreateStrongPassword } from "./how-to-create-a-strong-password";
import { content as howToExtractTextFromImages } from "./how-to-extract-text-from-images";
import { content as howToExtractVideoTranscripts } from "./how-to-extract-video-transcripts";
import { content as howToMergePdfFiles } from "./how-to-merge-pdf-files";
import { content as howToMakeMemes } from "./how-to-make-memes";
import { content as howToMakeALiveWallpaper } from "./how-to-make-a-live-wallpaper";
import { content as jsonToCode } from "./json-to-code";
import { content as howToRecordYourScreen } from "./how-to-record-your-screen";
import { content as howToRemoveBackgroundFromImage } from "./how-to-remove-background-from-image";
import { content as howToRemoveAnsiCodesFromTerminalOutput } from "./how-to-remove-ansi-codes-from-terminal-output";
import { content as howToShortenAUrlForFree } from "./how-to-shorten-a-url-for-free";
import { content as howToTransferFiles } from "./how-to-transfer-files";
import { content as howToTransferFilesWithQrCodes } from "./how-to-transfer-files-with-qr-codes";
import { content as howToUpscaleImages } from "./how-to-upscale-images";

export type LocaleKey = "en" | "zh" | "ja" | "ko" | "ru" | "es";

export interface FAQ {
  question: string;
  answer: string;
}

export interface BlogContent {
  en: ReactNode;
  zh: ReactNode;
  ja: ReactNode;
  ko: ReactNode;
  ru?: ReactNode;
  es?: ReactNode;
  faqs: Record<"en" | "zh" | "ja" | "ko", FAQ[]> & Partial<Record<"ru" | "es", FAQ[]>>;
}

export const blogContent: Record<string, BlogContent> = {
  "how-to-combine-pdf-pages-into-one-image": howToCombinePdfPagesIntoOneImage,
  "how-to-compress-video": howToCompressVideo,
  "how-to-compress-images": howToCompressImages,
  "how-to-build-a-resume": howToBuildAResume,
  "how-to-check-dead-pixels": howToCheckDeadPixels,
  "how-to-convert-heic-to-jpg": howToConvertHeicToJpg,
  "how-to-convert-pdf-to-word": howToConvertPdfToWord,
  "how-to-convert-text-to-speech": howToConvertTextToSpeech,
  "how-to-convert-video-to-gif": howToConvertVideoToGif,
  "how-to-create-cartoon-avatar": howToCreateCartoonAvatar,
  "how-to-create-digital-signature": howToCreateDigitalSignature,
  "how-to-create-a-strong-password": howToCreateStrongPassword,
  "how-to-extract-text-from-images": howToExtractTextFromImages,
  "how-to-extract-video-transcripts": howToExtractVideoTranscripts,
  "how-to-merge-pdf-files": howToMergePdfFiles,
  "how-to-make-memes": howToMakeMemes,
  "how-to-record-your-screen": howToRecordYourScreen,
  "how-to-remove-background-from-image": howToRemoveBackgroundFromImage,
  "how-to-remove-ansi-codes-from-terminal-output": howToRemoveAnsiCodesFromTerminalOutput,
  "how-to-shorten-a-url-for-free": howToShortenAUrlForFree,
  "how-to-transfer-files": howToTransferFiles,
  "how-to-transfer-files-with-qr-codes": howToTransferFilesWithQrCodes,
  "how-to-upscale-images": howToUpscaleImages,
  "how-to-make-a-live-wallpaper": howToMakeALiveWallpaper,
  "json-to-code": jsonToCode,
};
