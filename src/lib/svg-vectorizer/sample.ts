/** Builds a small synthetic logo PNG in the browser so users can try the tool without a file. */
export const SAMPLE_FILENAME = "toolkitlife-sample-logo.png";

export async function buildSampleImageFile(): Promise<File> {
  const width = 480;
  const height = 360;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas_unavailable");

  // Rounded badge
  ctx.fillStyle = "#2563eb";
  ctx.beginPath();
  ctx.roundRect(40, 60, 400, 240, 24);
  ctx.fill();

  // Sun
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath();
  ctx.arc(150, 160, 60, 0, Math.PI * 2);
  ctx.fill();

  // Mountains (two triangles over the badge)
  ctx.fillStyle = "#0ea5e9";
  ctx.beginPath();
  ctx.moveTo(220, 300);
  ctx.lineTo(300, 140);
  ctx.lineTo(380, 300);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#1e40af";
  ctx.beginPath();
  ctx.moveTo(300, 300);
  ctx.lineTo(370, 180);
  ctx.lineTo(440, 300);
  ctx.closePath();
  ctx.fill();

  // Wordmark
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 44px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText("VECTOR", 240, 335);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("encode_failed");
  return new File([blob], SAMPLE_FILENAME, { type: "image/png" });
}
