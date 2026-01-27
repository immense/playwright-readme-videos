import fs from "node:fs";
import type { RemoveTimeRange } from "./converter";

export interface VideoTimeRangesSidecarV1 {
  version: 1;
  /** Units for numeric values in this file. */
  unit: "ms";
  ranges: Array<{
    label?: string;
    startMs: number;
    endMs: number;
    /** Buffer to keep at the start of the range (ms). */
    keepStartMs?: number;
    /** Buffer to keep at the end of the range (ms). */
    keepEndMs?: number;
  }>;
}

export type VideoTimeRangesSidecar = VideoTimeRangesSidecarV1;

export function resolveAdjacentSidecarPath(inputVideoPath: string, suffix: string): string {
  if (!suffix || typeof suffix !== "string") {
    throw new Error(
      `Invalid sidecar suffix: ${JSON.stringify(suffix)}. Expected a non-empty string.`
    );
  }
  return `${inputVideoPath}${suffix}`;
}

export function loadSidecarRemoveRanges(sidecarPath: string): RemoveTimeRange[] {
  const raw = fs.readFileSync(sidecarPath, "utf8");
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    throw new Error(
      `Invalid sidecar JSON at ${sidecarPath}: ${e instanceof Error ? e.message : String(e)}`
    );
  }

  const obj = data as Partial<VideoTimeRangesSidecar>;
  if (obj.version !== 1) {
    throw new Error(
      `Unsupported sidecar version in ${sidecarPath}: ${String(obj.version)} (expected 1)`
    );
  }
  if (obj.unit !== "ms") {
    throw new Error(
      `Unsupported sidecar unit in ${sidecarPath}: ${String(obj.unit)} (expected 'ms')`
    );
  }

  const ranges = Array.isArray(obj.ranges) ? obj.ranges : null;
  if (!ranges || ranges.length === 0) {
    return [];
  }

  return ranges.map((r, idx) => {
    const startMs = Number((r as any).startMs);
    const endMs = Number((r as any).endMs);
    const keepStartMs = (r as any).keepStartMs;
    const keepEndMs = (r as any).keepEndMs;

    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      throw new Error(
        `Invalid sidecar range #${idx} in ${sidecarPath}: startMs/endMs must be finite numbers.`
      );
    }

    const rr: RemoveTimeRange = {
      startSeconds: startMs / 1000,
      endSeconds: endMs / 1000,
    };

    if (keepStartMs !== undefined) {
      const n = Number(keepStartMs);
      if (!Number.isFinite(n) || n < 0) {
        throw new Error(
          `Invalid keepStartMs in sidecar range #${idx} (${sidecarPath}): ${String(keepStartMs)}`
        );
      }
      rr.keepStartSeconds = n / 1000;
    }

    if (keepEndMs !== undefined) {
      const n = Number(keepEndMs);
      if (!Number.isFinite(n) || n < 0) {
        throw new Error(
          `Invalid keepEndMs in sidecar range #${idx} (${sidecarPath}): ${String(keepEndMs)}`
        );
      }
      rr.keepEndSeconds = n / 1000;
    }

    return rr;
  });
}
