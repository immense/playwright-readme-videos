import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import {
  assertCommandAvailable,
  ensureReadmeWithMarkers,
  getDurationSeconds,
  getE2EArtifactPaths,
  updateCombinedE2EReadme,
} from "./_helpers.mjs";

const require = createRequire(import.meta.url);

async function recordFixture({ fixtureFile, runSteps }) {
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch (e) {
    throw new Error(
      `This test requires the devDependency 'playwright'. Install it in external/playwright-test-videos. Import failed: ${e?.message ?? String(e)}`
    );
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pw-test-videos-dedupe-"));
  const videoDir = path.join(tmp, "videos");
  fs.mkdirSync(videoDir, { recursive: true });

  const fixturePath = path.join(
    path.dirname(new URL(import.meta.url).pathname),
    "site",
    fixtureFile
  );
  const url = pathToFileURL(fixturePath).toString();

  const browser = await chromium.launch();
  let webmPath;
  let traceZipPath;
  let videoStartEpochMs;

  try {
    const context = await browser.newContext({
      viewport: { width: 800, height: 600 },
      deviceScaleFactor: 1,
      recordVideo: { dir: videoDir, size: { width: 800, height: 600 } },
    });

    traceZipPath = path.join(tmp, "trace.zip");
    await context.tracing.start({ screenshots: false, snapshots: false, sources: false });

    const page = await context.newPage();
    const video = page.video();

    // Anchor trace → video time alignment.
    videoStartEpochMs = Date.now();

    await page.goto(url);
    await runSteps(page);

    await context.tracing.stop({ path: traceZipPath });
    await context.close();

    webmPath = await video.path();
  } finally {
    await browser.close();
  }

  assert.ok(webmPath && fs.existsSync(webmPath), `Expected webm to exist: ${webmPath}`);
  assert.ok(traceZipPath && fs.existsSync(traceZipPath), `Expected trace.zip to exist: ${traceZipPath}`);
  assert.ok(Number.isFinite(videoStartEpochMs), `Expected videoStartEpochMs to be set. Got: ${String(videoStartEpochMs)}`);

  return { tmp, webmPath, traceZipPath, videoStartEpochMs };
}

test("dedupe output duration is ~1s for spinner fixture", async (t) => {
  assertCommandAvailable("ffmpeg");
  assertCommandAvailable("ffprobe");

  const { processTestVideos, writeAdjacentSidecarFromTraceZip, tallyPlannedTrimSeconds } =
    require("../dist/index.js");

  const { tmp, webmPath, traceZipPath, videoStartEpochMs } = await recordFixture({
    fixtureFile: "spinner.html",
    runSteps: async (page) => {
      // Keep initial context short; this test is about long-wait trimming + dedupe.
      await page.waitForTimeout(200);

      await page.getByRole("button", { name: /load radically new content/i }).click();
      await page.locator("#spinner").waitFor({ state: "visible" });

      // Long wait dominated by spinner animation
      await page.waitForTimeout(5200);
      await page.getByRole("heading", { name: /loaded: wildly different ui/i }).waitFor();

      // Keep final context short; endPadSeconds provides the final dwell.
      await page.waitForTimeout(200);
    },
  });

  t.after(() => {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // best-effort
    }
  });

  const sourceDir = path.join(tmp, "source");
  fs.mkdirSync(sourceDir, { recursive: true });
  const input = path.join(sourceDir, "spinner.webm");
  fs.copyFileSync(webmPath, input);

  const sidecarPath = writeAdjacentSidecarFromTraceZip({
    traceZipPath,
    inputVideoPath: input,
    sidecarSuffix: ".ranges.json",
    options: {
      videoStartEpochMs,
      minRemoveDurationMs: 3000,
      // For this dedupe timing test, trim long waits entirely so the output is dominated by
      // startAfterSeconds (initial context) + endPadSeconds (final dwell).
      keepStartMs: 0,
      keepEndMs: 0,
      onlyWaitForTimeout: true,
    },
  });

  const sidecarJson = JSON.parse(fs.readFileSync(sidecarPath, "utf8"));
  assert.equal(
    Array.isArray(sidecarJson?.ranges) ? sidecarJson.ranges.length : -1,
    1,
    `Expected exactly one long wait range for spinner fixture. Got: ${JSON.stringify(sidecarJson)}`
  );

  const plannedTrimSeconds = tallyPlannedTrimSeconds({
    removeRanges: sidecarJson.ranges.map((r) => ({
      startSeconds: Number(r.startMs) / 1000,
      endSeconds: Number(r.endMs) / 1000,
      keepStartSeconds: (r.keepStartMs !== undefined ? Number(r.keepStartMs) : 0) / 1000,
      keepEndSeconds: (r.keepEndMs !== undefined ? Number(r.keepEndMs) : 0) / 1000,
    })),
  });

  // Spinner wait is ~5.2s. With 0 keep buffers, planned trim is ~5.2s.
  assert.ok(
    plannedTrimSeconds >= 4.5,
    `Expected plannedTrimSeconds to reflect removing the spinner wait. Got: ${plannedTrimSeconds}`
  );

  const artifacts = getE2EArtifactPaths("dedupe-spinner");
  ensureReadmeWithMarkers(artifacts.readmeAbs);

  const result = await processTestVideos({
    format: "mp4",
    sourceDir,
    outputDir: artifacts.dirRel,
    readmePath: artifacts.readmeRel,
    testPattern: "**/*.webm",
    maxVideos: 1,
    outputFilename: "deduped.mp4",
    overwrite: true,
    // Make the expectation explicit:
    // - preserve ~0.5s initial context
    // - guarantee >= 1.0s output via a slightly larger final dwell
    dedupe: { enabled: true, startAfterSeconds: 0.5, endPadSeconds: 0.6 },
    sidecarMode: "adjacent",
    sidecarSuffix: ".ranges.json",
    sidecarRequired: true,
  });

  assert.equal(result.copied.length, 1);
  const out = result.copied[0];
  assert.ok(fs.existsSync(out), `Expected output mp4: ${out}`);

  const dur = getDurationSeconds(out);

  // After trimming, mpdecimate collapses static sections. With 0.5s start-after and a 0.6s end pad,
  // the output should be >= 1s (give or take encoder rounding).
  assert.ok(
    dur >= 1.0,
    `Expected deduped output duration to be >= 1.0s. Got: ${dur}s`
  );
  assert.ok(
    dur <= 1.55,
    `Expected deduped output duration to be close to ~1s (<=1.55s). Got: ${dur}s`
  );

  console.log(`\n[pw-test-videos] E2E README updated: ${artifacts.readmeAbs}`);
  updateCombinedE2EReadme({ pkgRoot: artifacts.pkgRoot });
});

test("dedupe output duration is ~1s for multi-stage fixture", async (t) => {
  assertCommandAvailable("ffmpeg");
  assertCommandAvailable("ffprobe");

  const { processTestVideos, writeAdjacentSidecarFromTraceZip } = require("../dist/index.js");

  const { tmp, webmPath, traceZipPath, videoStartEpochMs } = await recordFixture({
    fixtureFile: "multi-stage.html",
    runSteps: async (page) => {
      // Keep initial context short to ensure the first wait begins near the start.
      await page.waitForTimeout(200);

      await page.getByRole("button", { name: /load stage a/i }).click();
      await page.getByLabel(/spinner a/i).waitFor({ state: "visible" });
      await page.waitForTimeout(4200);
      await page.getByText(/loaded a: wildly different ui/i).waitFor();

      // Give the viewer (and the recorder) time to observe stage A before stage B starts.
      // NOTE: this must be below minRemoveDurationMs so it isn't trimmed as a "long wait".
      await page.waitForTimeout(3000);

      await page.getByRole("button", { name: /load stage b/i }).click();
      await page.getByLabel(/spinner b/i).waitFor({ state: "visible" });
      await page.waitForTimeout(4200);
      await page.getByText(/loaded b: another different ui/i).waitFor();

      await page.waitForTimeout(200);
    },
  });

  t.after(() => {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // best-effort
    }
  });

  const sourceDir = path.join(tmp, "source");
  fs.mkdirSync(sourceDir, { recursive: true });
  const input = path.join(sourceDir, "multi.webm");
  fs.copyFileSync(webmPath, input);

  writeAdjacentSidecarFromTraceZip({
    traceZipPath,
    inputVideoPath: input,
    sidecarSuffix: ".ranges.json",
    options: {
      videoStartEpochMs,
      // Stage waits are ~4.2s; keep the 3s inter-stage dwell in the video.
      minRemoveDurationMs: 3500,
      keepStartMs: 0,
      keepEndMs: 0,
      onlyWaitForTimeout: true,
    },
  });

  const artifacts = getE2EArtifactPaths("dedupe-multi-stage");
  ensureReadmeWithMarkers(artifacts.readmeAbs);

  const result = await processTestVideos({
    format: "mp4",
    sourceDir,
    outputDir: artifacts.dirRel,
    readmePath: artifacts.readmeRel,
    testPattern: "**/*.webm",
    maxVideos: 1,
    outputFilename: "deduped.mp4",
    overwrite: true,
    dedupe: { enabled: true, startAfterSeconds: 0.5, endPadSeconds: 0.6 },
    sidecarMode: "adjacent",
    sidecarSuffix: ".ranges.json",
    sidecarRequired: true,
  });

  assert.equal(result.copied.length, 1);
  const out = result.copied[0];
  assert.ok(fs.existsSync(out), `Expected output mp4: ${out}`);

  const dur = getDurationSeconds(out);
  assert.ok(dur >= 1.0, `Expected deduped output duration to be >= 1.0s. Got: ${dur}s`);
  // Note: This is inherently a little fuzzy across environments (codec/container/ffmpeg
  // behavior, rounding, and CI host performance). Keep the upper bound tight enough to
  // catch regressions but loose enough to avoid flakes.
  assert.ok(dur <= 1.9, `Expected deduped output duration to be close to ~1s (<=1.9s). Got: ${dur}s`);

  console.log(`\n[pw-test-videos] E2E README updated: ${artifacts.readmeAbs}`);
  updateCombinedE2EReadme({ pkgRoot: artifacts.pkgRoot });
});
