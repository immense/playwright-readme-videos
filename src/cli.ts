#!/usr/bin/env node

import { processTestVideos, type PlaywrightTestVideosConfig } from "./index";
import { loadConfig } from "./config";

interface CliArgs extends Partial<PlaywrightTestVideosConfig> {
  configPath?: string;
}

function setDedupeStartAfterSeconds(
  config: CliArgs,
  startAfterSeconds: number
): void {
  if (!Number.isFinite(startAfterSeconds) || startAfterSeconds < 0) {
    throw new Error(
      `Invalid --dedupe-start-after value: ${String(startAfterSeconds)}. Expected a finite number >= 0.`
    );
  }

  if (config.dedupe === false) {
    throw new Error(
      "Cannot set --dedupe-start-after when dedupe is explicitly disabled. Remove the conflicting configuration."
    );
  }

  if (config.dedupe === true || config.dedupe === undefined) {
    config.dedupe = { startAfterSeconds };
    return;
  }

  // Merge into existing dedupe object.
  config.dedupe = {
    ...config.dedupe,
    startAfterSeconds,
  };
}

function setDedupeEndPadSeconds(config: CliArgs, endPadSeconds: number): void {
  if (!Number.isFinite(endPadSeconds) || endPadSeconds < 0) {
    throw new Error(
      `Invalid --dedupe-end-pad value: ${String(endPadSeconds)}. Expected a finite number >= 0.`
    );
  }

  if (config.dedupe === false) {
    throw new Error(
      "Cannot set --dedupe-end-pad when dedupe is explicitly disabled. Remove the conflicting configuration."
    );
  }

  if (config.dedupe === true || config.dedupe === undefined) {
    config.dedupe = { endPadSeconds };
    return;
  }

  config.dedupe = {
    ...config.dedupe,
    endPadSeconds,
  };
}

function parseArgs(argv: string[]): CliArgs {
  const config: CliArgs = {};
  
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    
    if (arg === "--config" || arg === "-c") {
      config.configPath = argv[++i];
    } else if (arg === "--format") {
      const format = argv[++i];
      if (format !== "mp4" && format !== "gif") {
        throw new Error(`Invalid format: ${format}. Must be 'mp4' or 'gif'`);
      }
      config.format = format;
    } else if (arg === "--source" || arg === "--from") {
      config.sourceDir = argv[++i];
    } else if (arg === "--output" || arg === "--to") {
      config.outputDir = argv[++i];
    } else if (arg === "--readme") {
      config.readmePath = argv[++i];
    } else if (arg === "--pattern") {
      config.testPattern = argv[++i];
    } else if (arg === "--max") {
      config.maxVideos = Number(argv[++i]);
    } else if (arg === "--name") {
      config.outputFilename = argv[++i];
    } else if (arg === "--start-marker") {
      config.startMarker = argv[++i];
    } else if (arg === "--end-marker") {
      config.endMarker = argv[++i];
    } else if (arg === "--overwrite") {
      config.overwrite = true;
    } else if (arg === "--dedupe") {
      config.dedupe = true;
    } else if (arg === "--dedupe-start-after" || arg === "--dedupe-start-after-seconds") {
      const raw = argv[++i];
      const seconds = Number(raw);
      if (!Number.isFinite(seconds) || seconds < 0) {
        throw new Error(
          `Invalid --dedupe-start-after value: '${raw}'. Expected a finite number >= 0 (seconds).`
        );
      }
      setDedupeStartAfterSeconds(config, seconds);
    } else if (arg === "--dedupe-start-after-ms") {
      const raw = argv[++i];
      const ms = Number(raw);
      if (!Number.isFinite(ms) || ms < 0) {
        throw new Error(
          `Invalid --dedupe-start-after-ms value: '${raw}'. Expected a finite number >= 0 (milliseconds).`
        );
      }
      setDedupeStartAfterSeconds(config, ms / 1000);
    } else if (arg === "--dedupe-end-pad" || arg === "--dedupe-end-pad-seconds") {
      const raw = argv[++i];
      const seconds = Number(raw);
      if (!Number.isFinite(seconds) || seconds < 0) {
        throw new Error(
          `Invalid --dedupe-end-pad value: '${raw}'. Expected a finite number >= 0 (seconds).`
        );
      }
      setDedupeEndPadSeconds(config, seconds);
    } else if (arg === "--dedupe-end-pad-ms") {
      const raw = argv[++i];
      const ms = Number(raw);
      if (!Number.isFinite(ms) || ms < 0) {
        throw new Error(
          `Invalid --dedupe-end-pad-ms value: '${raw}'. Expected a finite number >= 0 (milliseconds).`
        );
      }
      setDedupeEndPadSeconds(config, ms / 1000);
    } else if (arg === "--remove-ranges") {
      const raw = argv[++i];
      try {
        config.removeRanges = JSON.parse(raw);
      } catch (e) {
        throw new Error(
          `Invalid --remove-ranges JSON: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    } else if (arg === "--remove-range") {
      const raw = argv[++i];
      const parts = raw.split(",").map((p) => p.trim());
      if (parts.length !== 2) {
        throw new Error(
          `Invalid --remove-range value: '${raw}'. Expected 'startSeconds,endSeconds'`
        );
      }
      const [startSeconds, endSeconds] = parts.map((p) => Number(p));
      if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds)) {
        throw new Error(
          `Invalid --remove-range numbers: '${raw}'. Expected finite numbers.`
        );
      }
      config.removeRanges = config.removeRanges ?? [];
      config.removeRanges.push({ startSeconds, endSeconds });
    } else if (arg === "--sidecar-adjacent") {
      config.sidecarMode = "adjacent";
    } else if (arg === "--sidecar-suffix") {
      config.sidecarSuffix = argv[++i];
    } else if (arg === "--sidecar-required") {
      config.sidecarRequired = true;
    } else if (arg === "-h" || arg === "--help") {
      console.log(`
playwright-test-videos - Convert Playwright test videos and update README

Usage:
  pw-test-videos [options]

Options:
  -c, --config <path>      Path to config file (auto-discovered if not specified)
  --format <mp4|gif>       Video format (default: mp4)
  --from <dir>             Source directory with test videos (default: test-results)
  --to <dir>               Output directory for processed videos (default: docs/pw-videos)
  --readme <path>          README file to update (default: README.md)
  --pattern <glob>         Glob pattern for test videos (default: **/*.webm)
  --max <n>                Maximum number of videos to process (default: 1)
  --name <filename>        Output filename when max=1 (default: demo.mp4 or demo.gif)
  --start-marker <text>    Start marker in README (default: <!-- pw-videos:start -->)
  --end-marker <text>      End marker in README (default: <!-- pw-videos:end -->)
  --overwrite              Overwrite existing converted videos
  --dedupe                 Remove duplicate/near-duplicate frames to shorten pauses
  --dedupe-start-after <s>  Only start de-duping after this many seconds (default: 0.5 when dedupe enabled)
  --dedupe-start-after-ms <ms>  Same as --dedupe-start-after, but in milliseconds
  --dedupe-end-pad <s>      Ensure the final view is visible for at least this many seconds (default: 0.5 when dedupe enabled)
  --dedupe-end-pad-ms <ms>  Same as --dedupe-end-pad, but in milliseconds
  --remove-range <s,e>     Remove a time range in seconds (can be specified multiple times)
  --remove-ranges <json>   Remove ranges as JSON array (e.g. '[{"startSeconds":1,"endSeconds":2}]')
  --sidecar-adjacent        Read per-video sidecar JSON ranges next to each input video
  --sidecar-suffix <text>   Sidecar suffix when using --sidecar-adjacent (default: .ranges.json)
  --sidecar-required        Fail if an expected sidecar file is missing
  -h, --help               Show this help message

Configuration Priority:
  CLI arguments > Environment variables > Config file > Defaults

Config File:
  Auto-discovered in current or parent directories:
    - pw-test-videos.config.js
    - pw-test-videos.config.mjs
    - pw-test-videos.config.json
    - .pw-test-videosrc
    - .pw-test-videosrc.json

Environment Variables:
  PW_TEST_VIDEOS_FORMAT            Video format (mp4 or gif)
  PW_TEST_VIDEOS_SOURCE_DIR        Source directory
  PW_TEST_VIDEOS_OUTPUT_DIR        Output directory
  PW_TEST_VIDEOS_README_PATH       README path
  PW_TEST_VIDEOS_TEST_PATTERN      Glob pattern
  PW_TEST_VIDEOS_MAX_VIDEOS        Max videos
  PW_TEST_VIDEOS_OUTPUT_FILENAME   Output filename
  PW_TEST_VIDEOS_START_MARKER      Start marker
  PW_TEST_VIDEOS_END_MARKER        End marker
  PW_TEST_VIDEOS_OVERWRITE         Overwrite (true/false)
  PW_TEST_VIDEOS_DEDUPE            Dedupe (true/false)
  PW_TEST_VIDEOS_DEDUPE_START_AFTER_SECONDS  Only start de-duping after N seconds
  PW_TEST_VIDEOS_DEDUPE_END_PAD_SECONDS      Ensure final view is visible for at least N seconds
  PW_TEST_VIDEOS_REMOVE_RANGES     Remove time ranges JSON array
  PW_TEST_VIDEOS_SIDECAR_MODE      Sidecar mode (none or adjacent)
  PW_TEST_VIDEOS_SIDECAR_SUFFIX    Sidecar suffix (e.g. .ranges.json)
  PW_TEST_VIDEOS_SIDECAR_REQUIRED  Sidecar required (true/false)

Examples:
  # Convert to MP4 and update README
  pw-test-videos

  # Convert to GIF instead
  pw-test-videos --format gif --name demo.gif

  # Process multiple videos
  pw-test-videos --max 3

  # Use custom directories
  pw-test-videos --from test-results --to assets/videos

  # Use config file
  pw-test-videos --config my-config.json

  # With environment variables
  PW_TEST_VIDEOS_FORMAT=gif pw-test-videos

  # Remove a waiting range (seconds)
  pw-test-videos --remove-range 1.2,5.9

  # Use adjacent sidecar files next to each input video
  pw-test-videos --sidecar-adjacent --sidecar-required
`);
      process.exit(0);
    } else {
      console.error(`Unknown option: ${arg}`);
      process.exit(1);
    }
  }
  
  return config;
}

async function main() {
  try {
    const cliArgs = parseArgs(process.argv);
    const { configPath, ...cliConfig } = cliArgs;
    
    // Load config from all sources (file, env, CLI)
    const config = await loadConfig(cliConfig, configPath);
    
    const result = await processTestVideos(config);
    
    if (result.converted.length === 0) {
      console.log("No videos to process.");
    } else {
      const skipped = result.converted.filter((r) => r.skipped).length;
      const converted = result.converted.length - skipped;
      
      console.log(
        `\nProcessed ${result.converted.length} video(s):`
      );
      console.log(`  - Converted: ${converted}`);
      console.log(`  - Skipped: ${skipped}`);
      console.log(`\nCopied to output:`);
      for (const p of result.copied) {
        console.log(`  - ${p}`);
      }
      console.log(`\n✓ README updated successfully`);
    }
  } catch (error) {
    console.error(`\n✗ Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

main();
