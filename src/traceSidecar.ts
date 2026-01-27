import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";

export interface TraceToSidecarOptions {
  /**
   * Video start epoch timestamp (ms).
   *
   * This is used to convert trace wall-clock timestamps into video-relative ms.
   */
  videoStartEpochMs: number;

  /**
   * Only remove waits >= this duration (ms).
   *
   * This prevents removing short "viewer comfort" waits (e.g. 2s pre/post).
   *
   * @default 3000
   */
  minRemoveDurationMs?: number;

  /**
   * Buffer to keep at the start of each removed range.
   *
   * @default 350
   */
  keepStartMs?: number;

  /**
   * Buffer to keep at the end of each removed range.
   *
   * @default 350
   */
  keepEndMs?: number;

  /**
   * Restrict removal to Playwright waitForTimeout calls.
   *
   * @default true
   */
  onlyWaitForTimeout?: boolean;
}

export interface VideoTimeRangesSidecarV1 {
  version: 1;
  unit: "ms";
  ranges: Array<{
    label?: string;
    startMs: number;
    endMs: number;
    keepStartMs?: number;
    keepEndMs?: number;
  }>;
}

type TraceEvent = any;

type TraceAnchor = {
  wallTimeEpochMs: number;
  monotonicTimeMs: number;
};

function readTestTraceJsonlFromZip(traceZipPath: string): string {
  if (!traceZipPath || typeof traceZipPath !== "string") {
    throw new Error(`traceZipPath must be a string. Got: ${typeof traceZipPath}`);
  }
  if (!fs.existsSync(traceZipPath)) {
    throw new Error(`Trace zip not found: ${traceZipPath}`);
  }

  const zip = new AdmZip(traceZipPath);

  const entries = zip.getEntries() as Array<{ entryName: string; getData(): Buffer }>;

  // Playwright trace zips have used a few different names over time.
  // Prefer known canonical names; otherwise accept a single *.trace entry.
  const preferredNames = new Set(["test.trace", "trace.trace"]);
  const preferred = entries.find((e) => preferredNames.has(e.entryName));
  const traceEntries = entries.filter((e) => (e.entryName || "").endsWith(".trace"));

  const entry = preferred ?? (traceEntries.length === 1 ? traceEntries[0] : undefined);

  if (!entry) {
    const names = entries.map((e) => e.entryName).slice(0, 20);
    throw new Error(
      `trace.zip did not contain a supported trace entry. Expected one of: ${Array.from(preferredNames).join(
        ", "
      )} (or exactly one '*.trace' entry). First entries: ${names.join(", ")}`
    );
  }

  const buf = entry.getData();
  return buf.toString("utf8");
}

function parseJsonl(text: string): TraceEvent[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const events: TraceEvent[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    try {
      events.push(JSON.parse(line));
    } catch (e) {
      throw new Error(
        `Failed to parse JSONL line ${i + 1} in test.trace: ${e instanceof Error ? e.message : String(e)}`
      );
    }
  }
  return events;
}

function findTraceAnchor(events: TraceEvent[]): TraceAnchor {
  // The trace includes a "context-options" record early with both:
  // - wallTime: epoch milliseconds
  // - monotonicTime: milliseconds since an arbitrary origin
  // We use it as an anchor to map call startTime/endTime -> epoch ms.
  for (const e of events) {
    if (String(e?.type ?? "") !== "context-options") continue;
    if (e?.wallTime === undefined || e?.monotonicTime === undefined) continue;

    return {
      wallTimeEpochMs: coerceNumber(e.wallTime, "anchor.wallTime"),
      monotonicTimeMs: coerceNumber(e.monotonicTime, "anchor.monotonicTime"),
    };
  }

  throw new Error(
    "Trace did not contain a context-options anchor with wallTime + monotonicTime; cannot align trace to video."
  );
}

function isWaitForTimeoutEvent(e: TraceEvent): boolean {
  const apiName = String(e?.apiName ?? e?.metadata?.apiName ?? "");
  const method = String(e?.method ?? "");
  return (
    apiName.endsWith("waitForTimeout") ||
    apiName.includes("waitForTimeout") ||
    method.endsWith("waitForTimeout") ||
    method.includes("waitForTimeout")
  );
}

function coerceNumber(value: unknown, label: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new Error(`Expected ${label} to be a finite number, got: ${String(value)}`);
  }
  return n;
}

export function generateSidecarFromTraceZip(
  traceZipPath: string,
  options: TraceToSidecarOptions
): VideoTimeRangesSidecarV1 {
  const videoStartEpochMs = coerceNumber(options.videoStartEpochMs, "videoStartEpochMs");
  const minRemoveDurationMs = options.minRemoveDurationMs ?? 3000;
  const keepStartMs = options.keepStartMs ?? 350;
  const keepEndMs = options.keepEndMs ?? 350;
  const onlyWaitForTimeout = options.onlyWaitForTimeout ?? true;

  if (!Number.isFinite(minRemoveDurationMs) || minRemoveDurationMs < 0) {
    throw new Error(`minRemoveDurationMs must be >= 0. Got: ${String(minRemoveDurationMs)}`);
  }
  if (!Number.isFinite(keepStartMs) || keepStartMs < 0) {
    throw new Error(`keepStartMs must be >= 0. Got: ${String(keepStartMs)}`);
  }
  if (!Number.isFinite(keepEndMs) || keepEndMs < 0) {
    throw new Error(`keepEndMs must be >= 0. Got: ${String(keepEndMs)}`);
  }

  const traceText = readTestTraceJsonlFromZip(traceZipPath);
  const events = parseJsonl(traceText);
  const anchor = findTraceAnchor(events);

  // The trace is a JSONL stream with paired before/after records keyed by callId.
  // We match them and derive wall-clock end times using monotonic duration.
  const beforeByCallId = new Map<string, TraceEvent>();
  const afterByCallId = new Map<string, TraceEvent>();

  for (const e of events) {
    const type = String(e?.type ?? "");
    const callId = e?.callId;
    if (!callId || typeof callId !== "string") continue;

    if (type === "before") beforeByCallId.set(callId, e);
    if (type === "after") afterByCallId.set(callId, e);
  }

  const ranges: VideoTimeRangesSidecarV1["ranges"] = [];

  for (const [callId, before] of beforeByCallId.entries()) {
    const after = afterByCallId.get(callId);
    if (!after) continue;

    if (onlyWaitForTimeout && !isWaitForTimeoutEvent(before)) {
      continue;
    }

    const startTime = before?.startTime;
    const endTime = after?.endTime;

    if (startTime === undefined || endTime === undefined) {
      // We require startTime/endTime to align with the monotonic anchor.
      continue;
    }

    const startMonoMs = coerceNumber(startTime, "before.startTime");
    const endMonoMs = coerceNumber(endTime, "after.endTime");

    const durationMs = endMonoMs - startMonoMs;
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      continue;
    }

    if (durationMs < minRemoveDurationMs) {
      continue;
    }

    const startEpochMs = anchor.wallTimeEpochMs + (startMonoMs - anchor.monotonicTimeMs);
    const endEpochMs = anchor.wallTimeEpochMs + (endMonoMs - anchor.monotonicTimeMs);

    // Convert to video-relative ms.
    // videoStartEpochMs is an approximation (captured around start recording); small negative
    // timestamps can happen due to scheduling and clock sampling order.
    let startMsRel = Math.round(startEpochMs - videoStartEpochMs);
    let endMsRel = Math.round(endEpochMs - videoStartEpochMs);

    // If the whole range is before the recording, drop it.
    if (endMsRel <= 0) {
      continue;
    }

    // Clamp small negatives to 0 so downstream trimming doesn't attempt trim(start<0).
    if (startMsRel < 0) {
      startMsRel = 0;
    }

    if (endMsRel <= startMsRel) {
      continue;
    }

    ranges.push({
      label: `trace:${String(before?.apiName ?? before?.metadata?.apiName ?? "call")}`,
      startMs: startMsRel,
      endMs: endMsRel,
      keepStartMs,
      keepEndMs,
    });
  }

  // Sort and ensure deterministic ordering.
  ranges.sort((a, b) => a.startMs - b.startMs);

  return {
    version: 1,
    unit: "ms",
    ranges,
  };
}

export function writeAdjacentSidecarFromTraceZip(params: {
  traceZipPath: string;
  inputVideoPath: string;
  sidecarSuffix?: string;
  options: TraceToSidecarOptions;
}): string {
  const sidecarSuffix = params.sidecarSuffix ?? ".ranges.json";
  if (!sidecarSuffix || typeof sidecarSuffix !== "string") {
    throw new Error(
      `sidecarSuffix must be a non-empty string. Got: ${JSON.stringify(sidecarSuffix)}`
    );
  }

  const sidecar = generateSidecarFromTraceZip(params.traceZipPath, params.options);
  const outPath = `${params.inputVideoPath}${sidecarSuffix}`;

  fs.writeFileSync(outPath, JSON.stringify(sidecar, null, 2), "utf8");
  return outPath;
}

export function resolveDefaultTraceZipPath(dir: string): string {
  return path.join(dir, "trace.zip");
}
