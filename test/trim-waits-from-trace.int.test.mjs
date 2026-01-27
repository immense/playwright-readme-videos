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

test("adjacent sidecar ranges collapse spinner wait", async (t) => {
  assertCommandAvailable("ffmpeg");
  assertCommandAvailable("ffprobe");

  // Load built CJS outputs (tests run after build).
  const {
    processTestVideos,
    writeAdjacentSidecarFromTraceZip,
    tallyPlannedTrimSeconds,
  } = require("../dist/index.js");

  // Playwright is optional at runtime, but required for this test.
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch (e) {
    throw new Error(
      `This test requires the devDependency 'playwright'. Install it in external/playwright-test-videos. Import failed: ${e?.message ?? String(e)}`
    );
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pw-test-videos-"));
  t.after(() => {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  });

  const artifacts = getE2EArtifactPaths("trim-spinner");
  ensureReadmeWithMarkers(artifacts.readmeAbs);

  const videoDir = path.join(tmp, "videos");
  fs.mkdirSync(videoDir, { recursive: true });

  const spinnerPath = path.join(
    path.dirname(new URL(import.meta.url).pathname),
    "site",
    "spinner.html"
  );
  const url = pathToFileURL(spinnerPath).toString();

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

    // Align trace wallTime with video-relative timestamps by remembering the epoch
    // time at which the recording started.
    videoStartEpochMs = Date.now();

    await page.goto(url);

    // Give the viewer time to see the initial (pre-click) UI state.
    await page.waitForTimeout(2000);

    // Start the simulated load.
    await page.getByRole("button", { name: /load radically new content/i }).click();
    await page.locator("#spinner").waitFor({ state: "visible" });

    // Wait while ONLY the spinner is animating.
    // The page swaps content after 5s.
    await page.waitForTimeout(5200);

    await page.getByRole("heading", { name: /loaded: wildly different ui/i }).waitFor();

    // Verify the UI actually transitioned (not just DOM attachment).
    const uiState = await page.evaluate(() => {
      const stage = document.getElementById("stage");
      const spinner = document.getElementById("spinner");
      const result = document.getElementById("result");
      const stageLoaded = Boolean(stage && stage.classList.contains("loaded"));
      const spinnerHidden = Boolean(spinner && spinner.hidden === true);
      const resultDisplay = result ? window.getComputedStyle(result).display : "(missing)";
      return {
        stageLoaded,
        spinnerHidden,
        resultDisplay,
      };
    });

    assert.ok(
      uiState.stageLoaded && uiState.spinnerHidden && uiState.resultDisplay !== "none",
      `Expected loaded UI state after wait, but got ${JSON.stringify(uiState)}. This would explain a video that keeps spinning.`
    );

    await page.screenshot({ path: path.join(tmp, "post-load.png") });

    // Give the viewer time to see the post-load UI state.
    await page.waitForTimeout(2000);

    await context.tracing.stop({ path: traceZipPath });

    await context.close();

    // Video is written on context close.
    webmPath = await video.path();
  } finally {
    await browser.close();
  }

  assert.ok(webmPath && fs.existsSync(webmPath), `Expected webm to exist: ${webmPath}`);
  assert.ok(
    traceZipPath && fs.existsSync(traceZipPath),
    `Expected trace.zip to exist: ${traceZipPath}`
  );
  assert.ok(
    Number.isFinite(videoStartEpochMs),
    `Expected videoStartEpochMs to be set. Got: ${String(videoStartEpochMs)}`
  );

  // Process twice using separate input trees so output naming doesn't collide.
  const baselineSourceDir = path.join(tmp, "baseline");
  const removedSourceDir = path.join(tmp, "removed");
  fs.mkdirSync(baselineSourceDir, { recursive: true });
  fs.mkdirSync(removedSourceDir, { recursive: true });

  const baselineInput = path.join(baselineSourceDir, "spinner.webm");
  const removedInput = path.join(removedSourceDir, "spinner.webm");
  fs.copyFileSync(webmPath, baselineInput);
  fs.copyFileSync(webmPath, removedInput);

  // Write adjacent sidecar for the removed run by parsing the Playwright trace.
  // This will remove long "waitForTimeout" windows (e.g. the 5s spinner wait),
  // while keeping the 2s pre/post waits for human-visible before/after context.
  const sidecarPath = writeAdjacentSidecarFromTraceZip({
    traceZipPath,
    inputVideoPath: removedInput,
    sidecarSuffix: ".ranges.json",
    options: {
      videoStartEpochMs,
      minRemoveDurationMs: 3000,
      keepStartMs: 350,
      keepEndMs: 350,
      onlyWaitForTimeout: true,
    },
  });

  const sidecarJson = JSON.parse(fs.readFileSync(sidecarPath, "utf8"));
  assert.ok(
    Array.isArray(sidecarJson?.ranges) && sidecarJson.ranges.length > 0,
    `Expected trace-derived sidecar to contain at least 1 range. Got: ${JSON.stringify(sidecarJson)}`
  );

  // Sanity check:
  // - this fixture has exactly one long waitForTimeout (the spinner wait)
  // - the range should be substantial (seconds), and not accidentally point at the tail
  //   (post-load UI) of the recording.
  assert.equal(
    sidecarJson.ranges.length,
    1,
    `Expected exactly 1 long wait range (the 5.2s spinner wait). Got: ${sidecarJson.ranges.length}`
  );

  const r0 = sidecarJson.ranges[0];
  assert.ok(
    Number.isFinite(Number(r0?.startMs)) && Number.isFinite(Number(r0?.endMs)),
    `Expected range to have finite startMs/endMs. Got: ${JSON.stringify(r0)}`
  );

  const startMs = Number(r0.startMs);
  const endMs = Number(r0.endMs);
  const rangeMs = endMs - startMs;
  assert.ok(
    rangeMs >= 3500,
    `Expected the wait range to be long (>=3.5s). Got: ${rangeMs}ms (start=${startMs} end=${endMs})`
  );
  assert.ok(
    rangeMs <= 9000,
    `Expected the wait range to be reasonable (<9s). Got: ${rangeMs}ms (start=${startMs} end=${endMs})`
  );

  // Also ensure we're not (accidentally) trimming the final chunk of the recording.
  const inputDurMs = Math.round(getDurationSeconds(removedInput) * 1000);
  assert.ok(
    endMs < inputDurMs - 1000,
    `Expected range endMs (${endMs}) to be well before end of recording (${inputDurMs}). This may indicate time alignment drift causing the post-load content to be trimmed.`
  );

  const plannedTrimSeconds = tallyPlannedTrimSeconds({
    removeRanges: sidecarJson.ranges.map((r) => ({
      startSeconds: Number(r.startMs) / 1000,
      endSeconds: Number(r.endMs) / 1000,
      keepStartSeconds: (r.keepStartMs !== undefined ? Number(r.keepStartMs) : 0) / 1000,
      keepEndSeconds: (r.keepEndMs !== undefined ? Number(r.keepEndMs) : 0) / 1000,
    })),
  });
  assert.ok(
    plannedTrimSeconds > 2.5,
    `Expected plannedTrimSeconds to be > 2.5s. Got: ${plannedTrimSeconds}`
  );

  // Build a combined source tree so we can update one README with both videos.
  const combinedSourceDir = path.join(tmp, "combined");
  fs.mkdirSync(combinedSourceDir, { recursive: true });
  const baselineCombined = path.join(combinedSourceDir, "baseline.webm");
  const removedCombined = path.join(combinedSourceDir, "removed.webm");
  fs.copyFileSync(baselineInput, baselineCombined);
  fs.copyFileSync(removedInput, removedCombined);
  fs.copyFileSync(sidecarPath, `${removedCombined}.ranges.json`);

  const result = await processTestVideos({
    format: "mp4",
    sourceDir: combinedSourceDir,
    outputDir: artifacts.dirRel,
    readmePath: artifacts.readmeRel,
    testPattern: "**/*.webm",
    maxVideos: 2,
    overwrite: true,
    dedupe: false,
    sidecarMode: "adjacent",
    sidecarSuffix: ".ranges.json",
    // Baseline has no sidecar; that's expected.
    sidecarRequired: false,
  });

  assert.equal(result.copied.length, 2);
  const outBaseline = result.copied.find((p) => path.basename(p) === "baseline.mp4");
  const outRemoved = result.copied.find((p) => path.basename(p) === "removed.mp4");
  assert.ok(outBaseline, `Expected baseline.mp4 in outputs. Got: ${JSON.stringify(result.copied)}`);
  assert.ok(outRemoved, `Expected removed.mp4 in outputs. Got: ${JSON.stringify(result.copied)}`);
  assert.ok(fs.existsSync(outBaseline), `Expected output mp4 (baseline): ${outBaseline}`);
  assert.ok(fs.existsSync(outRemoved), `Expected output mp4 (removed): ${outRemoved}`);

  console.log(`\n[pw-test-videos] E2E README updated: ${artifacts.readmeAbs}`);
  updateCombinedE2EReadme({ pkgRoot: artifacts.pkgRoot });

  const durBaseline = getDurationSeconds(outBaseline);
  const durRemoved = getDurationSeconds(outRemoved);

  // We expect to cut ~5 seconds of waiting. Use a loose multiplier to avoid flakiness.
  assert.ok(
    durRemoved < durBaseline * 0.75,
    `Expected sidecar-removed duration to be much shorter. baseline=${durBaseline}s removed=${durRemoved}s`
  );
});

test("multiple wait ranges are trimmed without timestamp shift", async (t) => {
  assertCommandAvailable("ffmpeg");
  assertCommandAvailable("ffprobe");

  const {
    processTestVideos,
    writeAdjacentSidecarFromTraceZip,
    tallyPlannedTrimSeconds,
  } = require("../dist/index.js");

  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch (e) {
    throw new Error(
      `This test requires the devDependency 'playwright'. Install it in external/playwright-test-videos. Import failed: ${e?.message ?? String(e)}`
    );
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pw-test-videos-multi-"));
  t.after(() => {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  });

  const videoDir = path.join(tmp, "videos");
  fs.mkdirSync(videoDir, { recursive: true });

  const artifacts = getE2EArtifactPaths("trim-multi-stage");
  ensureReadmeWithMarkers(artifacts.readmeAbs);

  const fixturePath = path.join(
    path.dirname(new URL(import.meta.url).pathname),
    "site",
    "multi-stage.html"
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
    videoStartEpochMs = Date.now();

    await page.goto(url);

    // Intentionally keep initial context short so the first long wait begins near the start.
    // This protects against a common bug: sequential trimming where earlier cuts shift later timestamps.
    await page.waitForTimeout(200);

    // Stage A (spinner A)
    await page.getByRole("button", { name: /load stage a/i }).click();
    await page.getByLabel(/spinner a/i).waitFor({ state: "visible" });
    await page.waitForTimeout(4200);
    assert.equal(
      await page.locator("#stage").getAttribute("data-phase"),
      "loadedA",
      "Expected to reach loadedA after first wait"
    );

    // Briefly show loaded A UI
    await page.waitForTimeout(600);

    // Stage B (spinner B)
    await page.getByRole("button", { name: /load stage b/i }).click();
    await page.getByLabel(/spinner b/i).waitFor({ state: "visible" });
    await page.waitForTimeout(4200);
    assert.equal(
      await page.locator("#stage").getAttribute("data-phase"),
      "loadedB",
      "Expected to reach loadedB after second wait"
    );

    // Final context.
    await page.waitForTimeout(600);

    await context.tracing.stop({ path: traceZipPath });
    await context.close();
    webmPath = await video.path();
  } finally {
    await browser.close();
  }

  assert.ok(webmPath && fs.existsSync(webmPath), `Expected webm to exist: ${webmPath}`);
  assert.ok(
    traceZipPath && fs.existsSync(traceZipPath),
    `Expected trace.zip to exist: ${traceZipPath}`
  );
  assert.ok(
    Number.isFinite(videoStartEpochMs),
    `Expected videoStartEpochMs to be set. Got: ${String(videoStartEpochMs)}`
  );

  const baselineSourceDir = path.join(tmp, "baseline");
  const removedSourceDir = path.join(tmp, "removed");
  fs.mkdirSync(baselineSourceDir, { recursive: true });
  fs.mkdirSync(removedSourceDir, { recursive: true });

  const baselineInput = path.join(baselineSourceDir, "multi.webm");
  const removedInput = path.join(removedSourceDir, "multi.webm");
  fs.copyFileSync(webmPath, baselineInput);
  fs.copyFileSync(webmPath, removedInput);

  const sidecarPath = writeAdjacentSidecarFromTraceZip({
    traceZipPath,
    inputVideoPath: removedInput,
    sidecarSuffix: ".ranges.json",
    options: {
      videoStartEpochMs,
      minRemoveDurationMs: 3000,
      keepStartMs: 350,
      keepEndMs: 350,
      onlyWaitForTimeout: true,
    },
  });

  const sidecarJson = JSON.parse(fs.readFileSync(sidecarPath, "utf8"));
  assert.ok(
    Array.isArray(sidecarJson?.ranges) && sidecarJson.ranges.length === 2,
    `Expected exactly 2 long wait ranges. Got: ${JSON.stringify(sidecarJson)}`
  );

  const [a, b] = sidecarJson.ranges;
  const aStart = Number(a.startMs);
  const aEnd = Number(a.endMs);
  const bStart = Number(b.startMs);
  const bEnd = Number(b.endMs);
  for (const [label, v] of [
    ["a.startMs", aStart],
    ["a.endMs", aEnd],
    ["b.startMs", bStart],
    ["b.endMs", bEnd],
  ]) {
    assert.ok(Number.isFinite(v), `Expected ${label} to be finite. Got: ${String(v)}`);
  }

  assert.ok(aStart < aEnd, `Expected first range start < end. Got ${aStart}..${aEnd}`);
  assert.ok(bStart < bEnd, `Expected second range start < end. Got ${bStart}..${bEnd}`);
  assert.ok(
    aEnd <= bStart,
    `Expected non-overlapping, ordered ranges. Got first=${aStart}..${aEnd} second=${bStart}..${bEnd}`
  );

  const inputDurMs = Math.round(getDurationSeconds(removedInput) * 1000);
  assert.ok(
    bEnd < inputDurMs - 250,
    `Expected second range to end before end of recording (leaving some final context). bEnd=${bEnd} inputDurMs=${inputDurMs}`
  );

  const plannedTrimSeconds = tallyPlannedTrimSeconds({
    removeRanges: sidecarJson.ranges.map((r) => ({
      startSeconds: Number(r.startMs) / 1000,
      endSeconds: Number(r.endMs) / 1000,
      keepStartSeconds:
        (r.keepStartMs !== undefined ? Number(r.keepStartMs) : 0) / 1000,
      keepEndSeconds: (r.keepEndMs !== undefined ? Number(r.keepEndMs) : 0) / 1000,
    })),
  });
  assert.ok(
    plannedTrimSeconds > 5.5,
    `Expected plannedTrimSeconds to be > 5.5s for two waits. Got: ${plannedTrimSeconds}`
  );

  const combinedSourceDir = path.join(tmp, "combined");
  fs.mkdirSync(combinedSourceDir, { recursive: true });
  const baselineCombined = path.join(combinedSourceDir, "baseline.webm");
  const removedCombined = path.join(combinedSourceDir, "removed.webm");
  fs.copyFileSync(baselineInput, baselineCombined);
  fs.copyFileSync(removedInput, removedCombined);
  fs.copyFileSync(sidecarPath, `${removedCombined}.ranges.json`);

  const result = await processTestVideos({
    format: "mp4",
    sourceDir: combinedSourceDir,
    outputDir: artifacts.dirRel,
    readmePath: artifacts.readmeRel,
    testPattern: "**/*.webm",
    maxVideos: 2,
    overwrite: true,
    dedupe: false,
    sidecarMode: "adjacent",
    sidecarSuffix: ".ranges.json",
    sidecarRequired: false,
  });

  const outBaseline = result.copied.find((p) => path.basename(p) === "baseline.mp4");
  const outRemoved = result.copied.find((p) => path.basename(p) === "removed.mp4");
  assert.ok(outBaseline, `Expected baseline.mp4 in outputs. Got: ${JSON.stringify(result.copied)}`);
  assert.ok(outRemoved, `Expected removed.mp4 in outputs. Got: ${JSON.stringify(result.copied)}`);

  const durBaseline = getDurationSeconds(outBaseline);
  const durRemoved = getDurationSeconds(outRemoved);

  // Two long waits should be removed, so the trimmed output should be much shorter.
  assert.ok(
    durRemoved < durBaseline * 0.6,
    `Expected multi-range removed duration to be much shorter. baseline=${durBaseline}s removed=${durRemoved}s`
  );

  console.log(`\n[pw-test-videos] E2E README updated: ${artifacts.readmeAbs}`);
  updateCombinedE2EReadme({ pkgRoot: artifacts.pkgRoot });
});
