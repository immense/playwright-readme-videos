import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

import {
  assertCommandAvailable,
  createRunDirs,
  getDurationSeconds,
  loadChromiumOrThrow,
} from "./demo-common.mjs";

const require = createRequire(import.meta.url);

async function main() {
  assertCommandAvailable("ffmpeg");
  assertCommandAvailable("ffprobe");

  // Load built outputs (CJS)
  const { processTestVideos, writeAdjacentSidecarFromTraceZip } = require("../dist/index.js");

  const chromium = await loadChromiumOrThrow();

  const repoRoot = path.resolve(path.join(path.dirname(new URL(import.meta.url).pathname), ".."));
  const sitePath = path.join(repoRoot, "test", "site", "spinner.html");
  if (!fs.existsSync(sitePath)) {
    throw new Error(`Missing demo site at ${sitePath}`);
  }

  const outRoot = path.join(repoRoot, "test-artifacts", "spinner-demo");
  const { outDir, videoDir } = createRunDirs({ outRoot, prefix: "spinner" });

  const url = pathToFileURL(sitePath).toString();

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

    traceZipPath = path.join(outDir, "trace.zip");
    await context.tracing.start({ screenshots: false, snapshots: false, sources: false });

    const page = await context.newPage();
    const video = page.video();

    // Align trace wallTime with video-relative timestamps.
    videoStartEpochMs = Date.now();

    await page.goto(url);

    // Give the viewer time to see the initial (pre-click) UI state.
    await page.waitForTimeout(2000);

    // Trigger the spinner wait.
    await page.getByRole("button", { name: /load radically new content/i }).click();
    await page.locator("#spinner").waitFor({ state: "visible" });

    // Create an intentional "waiting" period dominated by spinner animation.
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

    if (!uiState.stageLoaded || !uiState.spinnerHidden || uiState.resultDisplay === "none") {
      throw new Error(
        `Spinner demo: expected loaded UI state after wait, but got ${JSON.stringify(uiState)}. This would explain a video that keeps spinning.`
      );
    }

    // Capture a post-load screenshot for debugging video/trace alignment issues.
    await page.screenshot({ path: path.join(outDir, "post-load.png") });

    // Give the viewer time to see the post-load UI state.
    await page.waitForTimeout(2000);

    await context.tracing.stop({ path: traceZipPath });

    await context.close();
    webmPath = await video.path();
  } finally {
    await browser.close();
  }

  if (!webmPath || !fs.existsSync(webmPath)) {
    throw new Error(`Recorded webm not found at: ${String(webmPath)}`);
  }

  const webmOut = path.join(outDir, "spinner.webm");
  fs.copyFileSync(webmPath, webmOut);

  if (!traceZipPath || !fs.existsSync(traceZipPath)) {
    throw new Error(`Expected trace.zip to exist at: ${String(traceZipPath)}`);
  }
  if (!Number.isFinite(videoStartEpochMs)) {
    throw new Error(
      `Expected videoStartEpochMs to be set. Got: ${String(videoStartEpochMs)}`
    );
  }

  // Use separate source dirs so per-input output files don't collide.
  const baselineSourceDir = path.join(outDir, "baseline");
  const shortenedSourceDir = path.join(outDir, "shortened");
  fs.mkdirSync(baselineSourceDir, { recursive: true });
  fs.mkdirSync(shortenedSourceDir, { recursive: true });

  const baselineInput = path.join(baselineSourceDir, "spinner.webm");
  const shortenedInput = path.join(shortenedSourceDir, "spinner.webm");
  fs.copyFileSync(webmOut, baselineInput);
  fs.copyFileSync(webmOut, shortenedInput);

  // Adjacent sidecar ranges for the shortened run (generated from trace.zip).
  const sidecarPath = writeAdjacentSidecarFromTraceZip({
    traceZipPath,
    inputVideoPath: shortenedInput,
    sidecarSuffix: ".ranges.json",
    options: {
      videoStartEpochMs,
      minRemoveDurationMs: 3000,
      keepStartMs: 350,
      keepEndMs: 350,
      onlyWaitForTimeout: true,
    },
  });

  // Sanity check for this demo fixture:
  // - 2s pre-wait
  // - 5.2s spinner wait
  // - 2s post-wait
  // We want to trim the spinner window (roughly [~2s, ~7.2s]), not the tail.
  const sidecarJson = JSON.parse(fs.readFileSync(sidecarPath, "utf8"));
  if (!Array.isArray(sidecarJson?.ranges) || sidecarJson.ranges.length !== 1) {
    throw new Error(
      `Expected exactly 1 long wait range in sidecar for spinner demo. Got: ${JSON.stringify(sidecarJson)}`
    );
  }
  const r0 = sidecarJson.ranges[0];
  const startMs = Number(r0?.startMs);
  const endMs = Number(r0?.endMs);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    throw new Error(
      `Expected sidecar range to have numeric startMs/endMs. Got: ${JSON.stringify(r0)}`
    );
  }

  const expectedStartMs = 2000;
  const expectedEndMs = 2000 + 5200;
  const toleranceMs = 1000;
  if (Math.abs(startMs - expectedStartMs) > toleranceMs) {
    throw new Error(
      `Spinner demo: expected startMs ≈ ${expectedStartMs}ms ± ${toleranceMs}ms, got ${startMs}ms. This likely indicates time alignment drift (videoStartEpochMs vs trace wallTime).`
    );
  }
  if (Math.abs(endMs - expectedEndMs) > toleranceMs) {
    throw new Error(
      `Spinner demo: expected endMs ≈ ${expectedEndMs}ms ± ${toleranceMs}ms, got ${endMs}ms. This likely indicates time alignment drift (videoStartEpochMs vs trace wallTime).`
    );
  }

  const demoWebmDurationMs = Math.round(getDurationSeconds(webmOut) * 1000);
  if (endMs >= demoWebmDurationMs - 1000) {
    throw new Error(
      `Spinner demo: sidecar endMs (${endMs}) is too close to end of recording (${demoWebmDurationMs}). This would trim away the post-load content.`
    );
  }

  const baselineReadme = path.join(outDir, "README.baseline.md");
  const shortenedReadme = path.join(outDir, "README.shortened.md");
  fs.writeFileSync(
    baselineReadme,
    "# spinner demo\n\n<!-- pw-videos:start -->\n<!-- pw-videos:end -->\n",
    "utf8"
  );
  fs.writeFileSync(
    shortenedReadme,
    "# spinner demo\n\n<!-- pw-videos:start -->\n<!-- pw-videos:end -->\n",
    "utf8"
  );

  const unshortened = await processTestVideos({
    format: "mp4",
    sourceDir: baselineSourceDir,
    outputDir: outDir,
    readmePath: baselineReadme,
    testPattern: "**/*.webm",
    maxVideos: 1,
    outputFilename: "unshortened.mp4",
    overwrite: true,
    dedupe: false,
    sidecarMode: "none",
  });

  const shortened = await processTestVideos({
    format: "mp4",
    sourceDir: shortenedSourceDir,
    outputDir: outDir,
    readmePath: shortenedReadme,
    testPattern: "**/*.webm",
    maxVideos: 1,
    outputFilename: "shortened.mp4",
    overwrite: true,
    // Intentionally disable mpdecimate here so the trimmed output retains
    // normal time progression for comparison.
    dedupe: false,
    sidecarMode: "adjacent",
    sidecarSuffix: ".ranges.json",
    sidecarRequired: true,
  });

  // Optional: show the extreme compression when mpdecimate is enabled after trimming.
  const shortenedDedupeReadme = path.join(outDir, "README.shortened-dedupe.md");
  fs.writeFileSync(
    shortenedDedupeReadme,
    "# spinner demo\n\n<!-- pw-videos:start -->\n<!-- pw-videos:end -->\n",
    "utf8"
  );

  const shortenedDedupe = await processTestVideos({
    format: "mp4",
    sourceDir: shortenedSourceDir,
    outputDir: outDir,
    readmePath: shortenedDedupeReadme,
    testPattern: "**/*.webm",
    maxVideos: 1,
    outputFilename: "shortened-dedupe.mp4",
    overwrite: true,
    // Make the duration contract explicit for the demo:
    // - keep ~0.5s initial context
    // - ensure >=1.0s output via end padding
    dedupe: { enabled: true, startAfterSeconds: 0.5, endPadSeconds: 0.6 },
    sidecarMode: "adjacent",
    sidecarSuffix: ".ranges.json",
    sidecarRequired: true,
  });

  const outUnshortened = unshortened.copied[0];
  const outShortened = shortened.copied[0];
  const outShortenedDedupe = shortenedDedupe.copied[0];

  const durWebm = getDurationSeconds(webmOut);
  const durUnshortened = getDurationSeconds(outUnshortened);
  const durShortened = getDurationSeconds(outShortened);
  const durShortenedDedupe = getDurationSeconds(outShortenedDedupe);

  // This demo is intended to produce an "extra short" clip that still shows
  // at least ~0.5s of initial context + a visible final dwell.
  if (durShortenedDedupe < 1.0) {
    throw new Error(
      `Expected shortened-dedupe.mp4 duration to be >= 1.0s, got ${durShortenedDedupe.toFixed(3)}s. ` +
        `This usually means the post-load segment collapsed to ~0 duration (often showing only the initial page).`
    );
  }

  const summary = {
    outDir,
    files: {
      webm: webmOut,
      traceZip: traceZipPath,
      mp4Unshortened: outUnshortened,
      mp4Shortened: outShortened,
      mp4ShortenedDedupe: outShortenedDedupe,
      sidecar: sidecarPath,
    },
    durationsSeconds: {
      webm: durWebm,
      mp4Unshortened: durUnshortened,
      mp4Shortened: durShortened,
      mp4ShortenedDedupe: durShortenedDedupe,
    },
    notes: {
      expectation:
        "mp4Shortened should be substantially shorter than mp4Baseline because the spinner window is removed using an adjacent sidecar time-range file.",
    },
  };

  const summaryPath = path.join(outDir, "summary.json");
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));

  // Print a very compact human summary.
  console.log("\nSpinner demo artifacts written:");
  console.log(`  ${outDir}`);
  console.log("\nDurations (seconds):");
  console.log(`  webm:       ${durWebm.toFixed(3)}`);
  console.log(`  mp4 unshrt: ${durUnshortened.toFixed(3)}`);
  console.log(`  mp4 short:  ${durShortened.toFixed(3)}`);
  console.log(`  mp4 xshort: ${durShortenedDedupe.toFixed(3)}`);
  console.log("\nFiles:");
  console.log(`  ${webmOut}`);
  console.log(`  ${outUnshortened}`);
  console.log(`  ${outShortened}`);
  console.log(`  ${outShortenedDedupe}`);
  console.log(`  ${sidecarPath}`);
  console.log(`  ${summaryPath}`);

  const compareHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Spinner demo: unshortened vs shortened</title>
    <style>
      body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 16px; }
      .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-items: start; }
      video { width: 100%; border: 1px solid #ddd; border-radius: 8px; background: #000; }
      h2 { margin: 0 0 8px; }
      .meta { color: #444; font-size: 14px; }
      code { background: #f6f8fa; padding: 2px 6px; border-radius: 6px; }
    </style>
  </head>
  <body>
    <h1>Spinner demo: unshortened vs shortened</h1>
    <p class="meta">Artifacts directory: <code>${outDir}</code></p>
    <div class="grid">
      <section>
        <h2>Unshortened</h2>
        <video controls preload="metadata" src="unshortened.mp4"></video>
      </section>
      <section>
        <h2>Shortened (sidecar time ranges removed)</h2>
        <video controls preload="metadata" src="shortened.mp4"></video>
      </section>
    </div>
    <p class="meta">Sidecar: <code>shortened/spinner.webm.ranges.json</code></p>
    <p class="meta">Optional extra-short: <code>shortened-dedupe.mp4</code></p>
  </body>
</html>
`;
  const comparePath = path.join(outDir, "compare.html");
  fs.writeFileSync(comparePath, compareHtml, "utf8");
  console.log(`  ${comparePath}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : String(e));
  process.exit(1);
});
