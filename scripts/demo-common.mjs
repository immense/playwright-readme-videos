import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

export function assertCommandAvailable(cmd) {
  const res = spawnSync(cmd, ["-version"], { stdio: "ignore" });
  if (res.error || res.status !== 0) {
    throw new Error(
      `${cmd} was not found on PATH. Install it (e.g. brew install ffmpeg) and try again.`
    );
  }
}

function parseFps(value) {
  if (!value || typeof value !== "string") return null;
  const s = value.trim();
  if (!s) return null;
  if (s.includes("/")) {
    const [a, b] = s.split("/").map((x) => Number(x));
    if (Number.isFinite(a) && Number.isFinite(b) && b !== 0) {
      return a / b;
    }
    return null;
  }

  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function getDurationSeconds(mediaPath) {
  const res = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_entries",
      "format=duration:stream=duration,nb_frames,r_frame_rate,avg_frame_rate",
      mediaPath,
    ],
    { encoding: "utf8" }
  );

  if (res.status !== 0) {
    throw new Error(
      `ffprobe failed for ${mediaPath}: ${res.stderr || res.stdout || "(no output)"}`
    );
  }

  let data;
  try {
    data = JSON.parse(String(res.stdout));
  } catch (e) {
    throw new Error(
      `ffprobe returned non-JSON output for ${mediaPath}: ${e instanceof Error ? e.message : String(e)}`
    );
  }

  const formatDuration = Number.parseFloat(String(data?.format?.duration ?? ""));
  if (Number.isFinite(formatDuration)) {
    return formatDuration;
  }

  const streams = Array.isArray(data?.streams) ? data.streams : [];
  const v = streams.find((s) => s);
  const streamDuration = Number.parseFloat(String(v?.duration ?? ""));
  if (Number.isFinite(streamDuration)) {
    return streamDuration;
  }

  const nbFrames = Number.parseInt(String(v?.nb_frames ?? ""), 10);
  const fps = parseFps(v?.avg_frame_rate) ?? parseFps(v?.r_frame_rate);

  if (Number.isFinite(nbFrames) && nbFrames >= 0 && Number.isFinite(fps) && fps > 0) {
    return nbFrames / fps;
  }

  throw new Error(
    `Could not determine duration for ${mediaPath}. ffprobe format.duration and stream.duration were unavailable, and nb_frames/fps could not be parsed.`
  );
}

export async function loadChromiumOrThrow() {
  try {
    const { chromium } = await import("playwright");
    return chromium;
  } catch (e) {
    throw new Error(
      `This demo requires devDependency 'playwright'. Run 'npm i' in external/playwright-test-videos. Import failed: ${e?.message ?? String(e)}`
    );
  }
}

export function createRunDirs({ outRoot, prefix }) {
  fs.mkdirSync(outRoot, { recursive: true });

  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
  const outDir = path.join(outRoot, `${prefix}-${runId}`);
  fs.mkdirSync(outDir, { recursive: true });

  const videoDir = path.join(outDir, "recording");
  fs.mkdirSync(videoDir, { recursive: true });

  return { outDir, videoDir, runId };
}

export function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
