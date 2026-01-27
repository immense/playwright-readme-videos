import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const PLAYWRIGHT_RECORD_FPS = 25;
const DEFAULT_X264_PRESET = "veryfast";
const DEFAULT_X264_CRF = 20;

export type VideoFormat = "mp4" | "gif";

export interface RemoveTimeRange {
  /** Start time in seconds (inclusive) */
  startSeconds: number;
  /** End time in seconds (exclusive) */
  endSeconds: number;

  /**
   * Keep this many seconds at the beginning of the range (buffer).
   * The *middle* of the range will be removed.
   *
   * Example: start=10, end=20, keepStart=0.4 => remove starts at 10.4
   */
  keepStartSeconds?: number;

  /**
   * Keep this many seconds at the end of the range (buffer).
   * Example: start=10, end=20, keepEnd=0.4 => remove ends at 19.6
   */
  keepEndSeconds?: number;
}

export interface MpDecimateOptions {
  /** High threshold (see ffmpeg mpdecimate). */
  hi?: number;
  /** Low threshold (see ffmpeg mpdecimate). */
  lo?: number;
  /** Fraction threshold (see ffmpeg mpdecimate). */
  frac?: number;
  /** Max consecutive frames to drop (see ffmpeg mpdecimate). */
  max?: number;
}

export interface DedupeOptions {
  /**
   * Remove duplicate/near-duplicate frames to shorten pauses.
   * Uses ffmpeg's mpdecimate filter.
   *
   * @default false
   */
  enabled?: boolean;

  /**
   * Only start de-duplicating after this many seconds from the start of the (trimmed) video.
   *
   * This preserves the first part of the recording so viewers can see the initial state.
   * Set to 0 to apply de-dupe from the beginning.
   *
   * @default 0.5
   */
  startAfterSeconds?: number;

  /**
   * Ensure the final frame is visible for at least this long by padding (cloning) the last frame.
   *
   * This is especially useful when mpdecimate collapses a static end state down to a single frame,
   * which would otherwise display for only 1 frame (~40ms at 25fps).
   *
   * @default 0.5
   */
  endPadSeconds?: number;

  /** Optional mpdecimate tuning knobs */
  mpdecimate?: MpDecimateOptions;
}

export interface ConversionOptions {
  format?: VideoFormat;
  overwrite?: boolean;

  /** Optional frame de-duplication settings */
  dedupe?: boolean | DedupeOptions;

  /**
   * Optional time ranges to remove from the output.
   *
   * Notes:
   * - This currently applies to MP4 output only.
   * - Audio is not supported (Playwright videos are typically silent).
   */
  removeRanges?: RemoveTimeRange[];
}

export interface ConversionResult {
  inputPath: string;
  outputPath: string;
  skipped: boolean;
}

/**
 * Compute the total amount of time (seconds) that would be removed by removeRanges.
 *
 * Notes:
 * - Applies keepStartSeconds/keepEndSeconds buffers (same semantics as conversion).
 * - Uses the same validation rules as conversion (e.g., overlapping ranges are rejected).
 * - If durationSeconds is provided, ranges are clamped to [0, durationSeconds].
 */
export function tallyPlannedTrimSeconds(params: {
  removeRanges?: RemoveTimeRange[];
  durationSeconds?: number;
}): number {
  const remove = normalizeRemoveRanges(params.removeRanges);
  if (remove.length === 0) return 0;

  const durationSeconds = params.durationSeconds;
  if (durationSeconds !== undefined) {
    if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
      throw new Error(
        `durationSeconds must be a finite number >= 0. Got: ${String(durationSeconds)}`
      );
    }
  }

  let total = 0;
  for (const r of remove) {
    let start = r.startSeconds;
    let end = r.endSeconds;

    if (durationSeconds !== undefined) {
      start = Math.max(0, Math.min(start, durationSeconds));
      end = Math.max(0, Math.min(end, durationSeconds));
    }

    if (end > start) {
      total += end - start;
    }
  }

  return total;
}

/**
 * Check if ffmpeg is available on the system
 */
export function assertFfmpegAvailable(): void {
  const result = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  if (result.error || result.status !== 0) {
    throw new Error(
      "ffmpeg was not found on PATH. Install it (e.g. `brew install ffmpeg` on macOS, `apt-get install ffmpeg` on Ubuntu) and try again."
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

function coerceDedupeOptions(
  dedupe: boolean | DedupeOptions | undefined
): DedupeOptions {
  if (dedupe === true) return { enabled: true };
  if (dedupe === false || dedupe === undefined) return { enabled: false };
  return {
    enabled: dedupe.enabled ?? true,
    startAfterSeconds: dedupe.startAfterSeconds,
    endPadSeconds: dedupe.endPadSeconds,
    mpdecimate: dedupe.mpdecimate,
  };
}

function buildMpDecimateFilter(opts: MpDecimateOptions | undefined): string {
  if (!opts) return "mpdecimate";

  const parts: string[] = [];
  if (opts.hi !== undefined) parts.push(`hi=${opts.hi}`);
  if (opts.lo !== undefined) parts.push(`lo=${opts.lo}`);
  if (opts.frac !== undefined) parts.push(`frac=${opts.frac}`);
  if (opts.max !== undefined) parts.push(`max=${opts.max}`);
  return parts.length ? `mpdecimate=${parts.join(":")}` : "mpdecimate";
}

function normalizeRemoveRanges(
  ranges: RemoveTimeRange[] | undefined
): Array<{ startSeconds: number; endSeconds: number }> {
  if (!ranges || ranges.length === 0) return [];

  const normalized = ranges.map((r) => {
    if (!Number.isFinite(r.startSeconds) || !Number.isFinite(r.endSeconds)) {
      throw new Error(
        `Invalid remove range: startSeconds=${String(r.startSeconds)} endSeconds=${String(r.endSeconds)}`
      );
    }
    if (r.endSeconds <= r.startSeconds) {
      throw new Error(
        `Invalid remove range: endSeconds (${r.endSeconds}) must be > startSeconds (${r.startSeconds})`
      );
    }
    const keepStart = r.keepStartSeconds ?? 0;
    const keepEnd = r.keepEndSeconds ?? 0;
    if (!Number.isFinite(keepStart) || keepStart < 0) {
      throw new Error(`Invalid keepStartSeconds: ${String(keepStart)}`);
    }
    if (!Number.isFinite(keepEnd) || keepEnd < 0) {
      throw new Error(`Invalid keepEndSeconds: ${String(keepEnd)}`);
    }

    const cutStart = r.startSeconds + keepStart;
    const cutEnd = r.endSeconds - keepEnd;

    // If buffers consume the whole range, nothing is removed.
    if (cutEnd <= cutStart) {
      return null;
    }

    return { startSeconds: cutStart, endSeconds: cutEnd };
  });

  const compact = normalized.filter((x): x is { startSeconds: number; endSeconds: number } =>
    Boolean(x)
  );

  // Sort and validate non-overlap.
  compact.sort((a, b) => a.startSeconds - b.startSeconds);
  for (let i = 1; i < compact.length; i++) {
    const prev = compact[i - 1];
    const cur = compact[i];
    if (cur.startSeconds < prev.endSeconds) {
      throw new Error(
        `Overlapping removeRanges are not supported: (${prev.startSeconds},${prev.endSeconds}) overlaps (${cur.startSeconds},${cur.endSeconds})`
      );
    }
  }

  return compact;
}

function buildKeepSegmentsFromRemoveRanges(
  remove: Array<{ startSeconds: number; endSeconds: number }>
): Array<{ startSeconds: number; endSeconds?: number }> {
  if (remove.length === 0) return [{ startSeconds: 0 }];

  const keep: Array<{ startSeconds: number; endSeconds?: number }> = [];

  // Keep from 0 -> first cutStart
  const first = remove[0];
  if (first.startSeconds > 0) {
    keep.push({ startSeconds: 0, endSeconds: first.startSeconds });
  }

  // Keep gaps between remove ranges
  for (let i = 0; i < remove.length - 1; i++) {
    const a = remove[i];
    const b = remove[i + 1];
    if (b.startSeconds > a.endSeconds) {
      keep.push({ startSeconds: a.endSeconds, endSeconds: b.startSeconds });
    }
  }

  // Keep from last cutEnd -> end
  const last = remove[remove.length - 1];
  keep.push({ startSeconds: last.endSeconds });

  // Drop any empty segments
  return keep.filter((s) => s.endSeconds === undefined || s.endSeconds > s.startSeconds);
}

function buildTrimFilterComplex(
  keepSegments: Array<{ startSeconds: number; endSeconds?: number }>,
  perSegmentFilters: string[]
): { filterComplex: string; mapLabel: string } {
  if (keepSegments.length === 0) {
    throw new Error("No keep segments remain after applying removeRanges.");
  }

  const segmentLabels: string[] = [];
  const parts: string[] = [];

  for (let i = 0; i < keepSegments.length; i++) {
    const seg = keepSegments[i];
    const out = `v${i}`;
    segmentLabels.push(`[${out}]`);

    const trim = seg.endSeconds === undefined
      ? `trim=start=${seg.startSeconds}`
      : `trim=start=${seg.startSeconds}:end=${seg.endSeconds}`;

    const chain = [trim, "setpts=PTS-STARTPTS", ...perSegmentFilters].join(",");
    parts.push(`[0:v]${chain}[${out}]`);
  }

  if (segmentLabels.length === 1) {
    return { filterComplex: parts.join(";"), mapLabel: segmentLabels[0] };
  }

  const out = "vtrim";
  parts.push(`${segmentLabels.join("")}concat=n=${segmentLabels.length}:v=1:a=0[${out}]`);
  return { filterComplex: parts.join(";"), mapLabel: `[${out}]` };
}

function buildDedupeFilterChain(options: ConversionOptions): string[] {
  const dedupe = coerceDedupeOptions(options.dedupe);
  if (!dedupe.enabled) return [];

  const chain: string[] = [];
  // Force CFR for predictable timing.
  chain.push(`fps=${PLAYWRIGHT_RECORD_FPS}`);
  chain.push(buildMpDecimateFilter(dedupe.mpdecimate));
  // Re-timestamp frames to remove the original timing gaps and shorten pauses.
  chain.push("setpts=N/FRAME_RATE/TB");
  return chain;
}

function getDedupeStartAfterSeconds(options: ConversionOptions): number {
  const dedupe = coerceDedupeOptions(options.dedupe);
  if (!dedupe.enabled) return 0;

  const startAfterSeconds = dedupe.startAfterSeconds ?? 0.5;
  if (!Number.isFinite(startAfterSeconds) || startAfterSeconds < 0) {
    throw new Error(
      `dedupe.startAfterSeconds must be a finite number >= 0. Got: ${String(startAfterSeconds)}`
    );
  }
  return startAfterSeconds;
}

function getDedupeEndPadSeconds(options: ConversionOptions): number {
  const dedupe = coerceDedupeOptions(options.dedupe);
  if (!dedupe.enabled) return 0;

  const endPadSeconds = dedupe.endPadSeconds ?? 0.5;
  if (!Number.isFinite(endPadSeconds) || endPadSeconds < 0) {
    throw new Error(
      `dedupe.endPadSeconds must be a finite number >= 0. Got: ${String(endPadSeconds)}`
    );
  }
  return endPadSeconds;
}

/**
 * Check if file exists
 */
function fileExists(filePath: string): boolean {
  return fs.existsSync(filePath);
}

/**
 * Convert a webm video to MP4 format
 */
function convertToMp4(
  inputPath: string,
  outputPath: string,
  options: ConversionOptions
): void {
  const overwrite = options.overwrite ?? false;
  const dedupe = coerceDedupeOptions(options.dedupe);
  const dedupeFilters = buildDedupeFilterChain(options);
  const dedupeStartAfterSeconds = getDedupeStartAfterSeconds(options);
  const dedupeEndPadSeconds = getDedupeEndPadSeconds(options);

  // Playwright's recordVideo output in our tests is 25fps. Some ffmpeg filters we use (notably
  // setpts=N/FRAME_RATE/TB and tpad stop_duration) behave unexpectedly when the upstream stream
  // has an undefined / variable frame rate (e.g., after concat). Force CFR for predictable timing.
  const dedupeTargetFps = PLAYWRIGHT_RECORD_FPS;
  const minNonEmptySegmentSeconds = 1 / dedupeTargetFps;

  const remove = normalizeRemoveRanges(options.removeRanges);

  const args: string[] = [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    overwrite ? "-y" : "-n",
    "-i",
    inputPath,
  ];

  const needFilterComplex =
    remove.length > 0 ||
    (dedupe.enabled && (dedupeStartAfterSeconds > 0 || dedupeEndPadSeconds > 0));

  if (!needFilterComplex) {
    const vf = [...dedupeFilters];
    if (dedupe.enabled && dedupeEndPadSeconds > 0) {
      vf.push(`tpad=stop_mode=clone:stop_duration=${dedupeEndPadSeconds}`);
    }

    // H.264 + yuv420p requires even dimensions. Prefer padding (not scaling) when odd.
    vf.push("pad=ceil(iw/2)*2:ceil(ih/2)*2");

    if (vf.length) {
      args.push("-vf", vf.join(","));
    }
  } else {
    const filterParts: string[] = [];

    // Stage 1: optional time-range trimming (produces a single labeled output).
    let baseLabel = "[0:v]";
    if (remove.length > 0) {
      const keep = buildKeepSegmentsFromRemoveRanges(remove);
      const perSegmentFilters: string[] = [];
      const { filterComplex, mapLabel } = buildTrimFilterComplex(keep, perSegmentFilters);
      filterParts.push(filterComplex);
      baseLabel = mapLabel;

      // If we're doing trim/concat without de-dupe, normalize to CFR here to avoid odd timing.
      if (!dedupe.enabled) {
        filterParts.push(`${baseLabel}fps=${dedupeTargetFps}[vtrimCfr]`);
        baseLabel = "[vtrimCfr]";
      }
    }

    // Stage 2: optional de-duplication.
    let finalLabel = baseLabel;
    if (dedupe.enabled) {
      const mpdecimate = buildMpDecimateFilter(dedupe.mpdecimate);

      const dedupedLabel = "[vdeduped]";

      if (dedupeStartAfterSeconds > 0) {
        // Split once so we can feed two trims.
        filterParts.push(`${baseLabel}split=2[vpreIn][vpostIn]`);

        // Preserve the first segment with original timing.
        filterParts.push(
          `[vpreIn]trim=start=0:end=${dedupeStartAfterSeconds},setpts=PTS-STARTPTS,fps=${dedupeTargetFps}[vpre]`
        );

        // After the threshold, de-dupe and re-time frames to shorten pauses.
        filterParts.push(
          // Note: mpdecimate can collapse the post segment down to a single frame.
          // If that frame ends up with ~0 duration, concat can effectively drop the segment,
          // causing the output to end on the pre-segment (often the "initial page").
          // Pad by one frame to ensure the segment has non-zero duration before concat.
          `[vpostIn]trim=start=${dedupeStartAfterSeconds},setpts=PTS-STARTPTS,fps=${dedupeTargetFps},${mpdecimate},setpts=N/FRAME_RATE/TB,tpad=stop_mode=clone:stop_duration=${minNonEmptySegmentSeconds}[vpost]`
        );

        filterParts.push(`[vpre][vpost]concat=n=2:v=1:a=0${dedupedLabel}`);
        finalLabel = dedupedLabel;
      } else {
        // Apply to the full stream.
        filterParts.push(
          `${baseLabel}fps=${dedupeTargetFps},${mpdecimate},setpts=N/FRAME_RATE/TB${dedupedLabel}`
        );
        finalLabel = dedupedLabel;
      }
    }

    // Stage 3: optional end padding so the final state is visible.
    if (dedupe.enabled && dedupeEndPadSeconds > 0) {
      filterParts.push(
        `${finalLabel}fps=${dedupeTargetFps},tpad=stop_mode=clone:stop_duration=${dedupeEndPadSeconds}[vfinal]`
      );
      finalLabel = "[vfinal]";
    }

    // Stage 4: ensure encoder-friendly dimensions for yuv420p.
    filterParts.push(`${finalLabel}pad=ceil(iw/2)*2:ceil(ih/2)*2[vfinalPad]`);
    finalLabel = "[vfinalPad]";

    args.push("-filter_complex", filterParts.join(";"), "-map", finalLabel);
  }

  args.push(
    // webm (vp8/vp9) -> mp4 (h264) is broadly compatible
    "-c:v",
    "libx264",
    "-preset",
    DEFAULT_X264_PRESET,
    "-crf",
    String(DEFAULT_X264_CRF),
    // Make seeking consistent and avoid scene-cut variability.
    "-g",
    String(dedupeTargetFps * 2),
    "-keyint_min",
    String(dedupeTargetFps * 2),
    "-sc_threshold",
    "0",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-an",
    outputPath
  );

  const res = spawnSync("ffmpeg", args, { stdio: "inherit" });
  if (res.status !== 0) {
    throw new Error(`ffmpeg failed converting to MP4: ${inputPath}`);
  }
}

/**
 * Convert a webm video to GIF format
 */
function convertToGif(
  inputPath: string,
  outputPath: string,
  options: ConversionOptions
): void {
  const overwrite = options.overwrite ?? false;
  if (options.removeRanges && options.removeRanges.length > 0) {
    throw new Error(
      "removeRanges is currently supported for mp4 output only. Convert to mp4 first, then to gif if needed."
    );
  }

  // Two-pass conversion for better quality GIFs
  // First generate a palette
  const parsed = path.parse(outputPath);
  const paletteFile = path.join(
    parsed.dir,
    `${parsed.name}.palette.${process.pid}.${Date.now()}.png`
  );
  const dedupeFilters = buildDedupeFilterChain(options);
  const baseFilters = [...dedupeFilters];
  const paletteVf = [...baseFilters, "fps=10", "scale=640:-1:flags=lanczos", "palettegen"].join(",");

  const paletteArgs = [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-y",
    "-i",
    inputPath,
    "-vf",
    paletteVf,
    paletteFile,
  ];

  const paletteRes = spawnSync("ffmpeg", paletteArgs, { stdio: "inherit" });
  if (paletteRes.status !== 0) {
    throw new Error(`ffmpeg failed generating palette for GIF: ${inputPath}`);
  }

  // Then use the palette to create the GIF
  const base = baseFilters.length
    ? `[0:v]${baseFilters.join(",")},fps=10,scale=640:-1:flags=lanczos [x]; [x][1:v] paletteuse`
    : "fps=10,scale=640:-1:flags=lanczos [x]; [x][1:v] paletteuse";

  const gifArgs = [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    overwrite ? "-y" : "-n",
    "-i",
    inputPath,
    "-i",
    paletteFile,
    "-lavfi",
    base,
    outputPath,
  ];

  const gifRes = spawnSync("ffmpeg", gifArgs, { stdio: "inherit" });
  
  // Clean up palette file (best-effort)
  try {
    fs.unlinkSync(paletteFile);
  } catch {
    // ignore
  }

  if (gifRes.status !== 0) {
    throw new Error(`ffmpeg failed converting to GIF: ${inputPath}`);
  }
}

/**
 * Convert a single video file
 */
export function convertVideo(
  inputPath: string,
  options: ConversionOptions = {}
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
    convertToMp4(inputPath, outputPath, options);
  } else if (format === "gif") {
    convertToGif(inputPath, outputPath, options);
  } else {
    throw new Error(`Unsupported format: ${format}`);
  }

  return { inputPath, outputPath, skipped: false };
}
