import { spawnSync } from "node:child_process";
import path from "node:path";

export type VideoFormat = "mp4" | "gif";

export interface ConversionOptions {
  format?: VideoFormat;
  overwrite?: boolean;
}

export interface ConversionResult {
  inputPath: string;
  outputPath: string;
  skipped: boolean;
}

/**
 * Check if ffmpeg is available on the system
 */
export function assertFfmpegAvailable(): void {
  const result = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  if (result.error || result.status !== 0) {
    throw new Error(
      "ffmpeg was not found on PATH. Install it (e.g. `brew install ffmpeg` on macOS, `apt-get install ffmpeg` on Ubuntu) and try again.",
    );
  }
}

/**
 * Convert input path to output path with new extension
 */
function toOutputPath(inputPath: string, format: VideoFormat): string {
  const parsed = path.parse(inputPath);
  return path.join(parsed.dir, `${parsed.name}.${format}`);
}

/**
 * Check if file exists
 */
function fileExists(filePath: string): boolean {
  const result = spawnSync(process.execPath, [
    "-e",
    `require('fs').accessSync(${JSON.stringify(filePath)})`,
  ]);
  return result.status === 0;
}

/**
 * Convert a webm video to MP4 format
 */
function convertToMp4(inputPath: string, outputPath: string): void {
  const args = [
    "-y",
    "-i",
    inputPath,
    // webm (vp8/vp9) -> mp4 (h264) is broadly compatible
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-an",
    outputPath,
  ];

  const res = spawnSync("ffmpeg", args, { stdio: "inherit" });
  if (res.status !== 0) {
    throw new Error(`ffmpeg failed converting to MP4: ${inputPath}`);
  }
}

/**
 * Convert a webm video to GIF format
 */
function convertToGif(inputPath: string, outputPath: string): void {
  // Two-pass conversion for better quality GIFs
  // First generate a palette
  const paletteFile = path.join(path.dirname(outputPath), "palette.png");

  const paletteArgs = [
    "-y",
    "-i",
    inputPath,
    "-vf",
    "fps=10,scale=640:-1:flags=lanczos,palettegen",
    paletteFile,
  ];

  const paletteRes = spawnSync("ffmpeg", paletteArgs, { stdio: "inherit" });
  if (paletteRes.status !== 0) {
    throw new Error(`ffmpeg failed generating palette for GIF: ${inputPath}`);
  }

  // Then use the palette to create the GIF
  const gifArgs = [
    "-y",
    "-i",
    inputPath,
    "-i",
    paletteFile,
    "-lavfi",
    "fps=10,scale=640:-1:flags=lanczos [x]; [x][1:v] paletteuse",
    outputPath,
  ];

  const gifRes = spawnSync("ffmpeg", gifArgs, { stdio: "inherit" });

  // Clean up palette file
  spawnSync(process.execPath, [
    "-e",
    `try{require('fs').unlinkSync(${JSON.stringify(paletteFile)})}catch(e){}`,
  ]);

  if (gifRes.status !== 0) {
    throw new Error(`ffmpeg failed converting to GIF: ${inputPath}`);
  }
}

/**
 * Convert a single video file
 */
export function convertVideo(
  inputPath: string,
  options: ConversionOptions = {},
): ConversionResult {
  const format = options.format ?? "mp4";
  const overwrite = options.overwrite ?? false;
  const outputPath = toOutputPath(inputPath, format);

  // Check if output already exists
  if (!overwrite && fileExists(outputPath)) {
    return { inputPath, outputPath, skipped: true };
  }

  // Perform conversion based on format
  if (format === "mp4") {
    convertToMp4(inputPath, outputPath);
  }
  else if (format === "gif") {
    convertToGif(inputPath, outputPath);
  }
  else {
    throw new Error(`Unsupported format: ${format}`);
  }

  return { inputPath, outputPath, skipped: false };
}
