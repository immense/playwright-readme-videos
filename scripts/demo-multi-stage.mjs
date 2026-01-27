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
  const sitePath = path.join(repoRoot, "test", "site", "multi-stage.html");
  if (!fs.existsSync(sitePath)) {
    throw new Error(`Missing demo site at ${sitePath}`);
  }

  const outRoot = path.join(repoRoot, "test-artifacts", "multi-stage-demo");
  const { outDir, videoDir } = createRunDirs({ outRoot, prefix: "multi-stage" });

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

    // Stage A
    await page.getByRole("button", { name: /load stage a/i }).click();
    await page.getByLabel(/spinner a/i).waitFor({ state: "visible" });

    // Intentional wait dominated by spinner animation.
    // The page swaps content after 4s.
    await page.waitForTimeout(4200);
    await page.getByText(/loaded a: wildly different ui/i).waitFor();

    // Give the viewer time to see stage A before moving on.
    await page.waitForTimeout(1200);

    // Stage B
    await page.getByRole("button", { name: /load stage b/i }).click();
    await page.getByLabel(/spinner b/i).waitFor({ state: "visible" });

    await page.waitForTimeout(4200);
    await page.getByText(/loaded b: another different ui/i).waitFor();

    // Capture a post-load screenshot for debugging video/trace alignment issues.
    await page.screenshot({ path: path.join(outDir, "post-load-b.png") });

    // Give the viewer time to see the final UI state.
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

  const webmOut = path.join(outDir, "multi-stage.webm");
  fs.copyFileSync(webmPath, webmOut);

  if (!traceZipPath || !fs.existsSync(traceZipPath)) {
    throw new Error(`Expected trace.zip to exist at: ${String(traceZipPath)}`);
  }
  if (!Number.isFinite(videoStartEpochMs)) {
    throw new Error(`Expected videoStartEpochMs to be set. Got: ${String(videoStartEpochMs)}`);
  }

  // Use separate source dirs so per-input output files don't collide.
  const baselineSourceDir = path.join(outDir, "baseline");
  const shortenedSourceDir = path.join(outDir, "shortened");
  fs.mkdirSync(baselineSourceDir, { recursive: true });
  fs.mkdirSync(shortenedSourceDir, { recursive: true });

  const baselineInput = path.join(baselineSourceDir, "multi-stage.webm");
  const shortenedInput = path.join(shortenedSourceDir, "multi-stage.webm");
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

  // Sanity check: this fixture has two long waits (stage A and stage B).
  const sidecarJson = JSON.parse(fs.readFileSync(sidecarPath, "utf8"));
  if (!Array.isArray(sidecarJson?.ranges) || sidecarJson.ranges.length !== 2) {
    throw new Error(
      `Expected exactly 2 long wait ranges in sidecar for multi-stage demo. Got: ${JSON.stringify(sidecarJson)}`
    );
  }

  const demoWebmDurationMs = Math.round(getDurationSeconds(webmOut) * 1000);
  for (const [i, r] of sidecarJson.ranges.entries()) {
    const startMs = Number(r?.startMs);
    const endMs = Number(r?.endMs);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      throw new Error(`Invalid range[${i}] in sidecar: ${JSON.stringify(r)}`);
    }

    const removeMs = endMs - startMs;
    if (removeMs < 3000) {
      throw new Error(
        `Expected range[${i}] remove window to be >= 3000ms, got ${removeMs}ms. Range: ${JSON.stringify(r)}`
      );
    }

    if (endMs >= demoWebmDurationMs - 1000) {
      throw new Error(
        `Multi-stage demo: sidecar range[${i}] endMs (${endMs}) is too close to end of recording (${demoWebmDurationMs}). This would trim away the final UI state.`
      );
    }
  }

  const baselineReadme = path.join(outDir, "README.baseline.md");
  const shortenedReadme = path.join(outDir, "README.shortened.md");
  fs.writeFileSync(
    baselineReadme,
    "# multi-stage demo\n\n<!-- pw-videos:start -->\n<!-- pw-videos:end -->\n",
    "utf8"
  );
  fs.writeFileSync(
    shortenedReadme,
    "# multi-stage demo\n\n<!-- pw-videos:start -->\n<!-- pw-videos:end -->\n",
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
    dedupe: false,
    sidecarMode: "adjacent",
    sidecarSuffix: ".ranges.json",
    sidecarRequired: true,
  });

  const shortenedDedupeReadme = path.join(outDir, "README.shortened-dedupe.md");
  fs.writeFileSync(
    shortenedDedupeReadme,
    "# multi-stage demo\n\n<!-- pw-videos:start -->\n<!-- pw-videos:end -->\n",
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

  if (durShortenedDedupe < 1.0) {
    throw new Error(
      `Expected shortened-dedupe.mp4 duration to be >= 1.0s, got ${durShortenedDedupe.toFixed(3)}s. ` +
        `This usually means the post-load segment collapsed to ~0 duration.`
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
  };

  const summaryPath = path.join(outDir, "summary.json");
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));

  console.log("\nMulti-stage demo artifacts written:");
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
    <title>Multi-stage demo: unshortened vs shortened</title>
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
    <h1>Multi-stage demo: unshortened vs shortened</h1>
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
