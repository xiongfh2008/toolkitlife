/** Render an SVG string to a PNG/JPG/WEBP blob at a target width (browser only). */
export async function svgToImageBlob(
  svg: string,
  width: number,
  mime: "image/png" | "image/jpeg" | "image/webp" = "image/png",
): Promise<Blob> {
  const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("render_failed"));
      img.src = url;
    });
    const match = /viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/.exec(svg);
    const baseW = match ? parseFloat(match[1]) : img.naturalWidth || width;
    const baseH = match ? parseFloat(match[2]) : img.naturalHeight || width;
    const ratio = baseH / baseW;
    const outW = Math.max(1, Math.round(width));
    const outH = Math.max(1, Math.round(width * ratio));
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas_unavailable");
    if (mime === "image/jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, outW, outH);
    }
    ctx.drawImage(img, 0, 0, outW, outH);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.92));
    if (!blob) throw new Error("encode_failed");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
