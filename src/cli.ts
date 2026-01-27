#!/usr/bin/env node

import type { PlaywrightTestVideosConfig } from "./index";
import { loadConfig } from "./config";
import { processTestVideos } from "./index";

interface CliArgs extends Partial<PlaywrightTestVideosConfig> {
  configPath?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const config: CliArgs = {};

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === "--config" || arg === "-c") {
      config.configPath = argv[++i];
    }
    else if (arg === "--format") {
      const format = argv[++i];
      if (format !== "mp4" && format !== "gif") {
        throw new Error(`Invalid format: ${format}. Must be 'mp4' or 'gif'`);
      }
      config.format = format;
    }
    else if (arg === "--source" || arg === "--from") {
      config.sourceDir = argv[++i];
    }
    else if (arg === "--output" || arg === "--to") {
      config.outputDir = argv[++i];
    }
    else if (arg === "--readme") {
      config.readmePath = argv[++i];
    }
    else if (arg === "--pattern") {
      config.testPattern = argv[++i];
    }
    else if (arg === "--max") {
      config.maxVideos = Number(argv[++i]);
    }
    else if (arg === "--name") {
      config.outputFilename = argv[++i];
    }
    else if (arg === "--start-marker") {
      config.startMarker = argv[++i];
    }
    else if (arg === "--end-marker") {
      config.endMarker = argv[++i];
    }
    else if (arg === "--overwrite") {
      config.overwrite = true;
    }
    else if (arg === "-h" || arg === "--help") {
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
`);
      process.exit(0);
    }
    else {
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
    }
    else {
      const skipped = result.converted.filter(r => r.skipped).length;
      const converted = result.converted.length - skipped;

      console.log(
        `\nProcessed ${result.converted.length} video(s):`,
      );
      console.log(`  - Converted: ${converted}`);
      console.log(`  - Skipped: ${skipped}`);
      console.log(`\nCopied to output:`);
      for (const p of result.copied) {
        console.log(`  - ${p}`);
      }
      console.log(`\n✓ README updated successfully`);
    }
  }
  catch (error) {
    console.error(`\n✗ Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

main();
