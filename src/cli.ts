#!/usr/bin/env node

import { processTestVideos, type PlaywrightTestVideosConfig } from "./index";

function parseArgs(argv: string[]): PlaywrightTestVideosConfig {
  const config: PlaywrightTestVideosConfig = {};
  
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    
    if (arg === "--format") {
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
    } else if (arg === "-h" || arg === "--help") {
      console.log(`
playwright-test-videos - Convert Playwright test videos and update README

Usage:
  pw-test-videos [options]

Options:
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

Examples:
  # Convert to MP4 and update README
  pw-test-videos

  # Convert to GIF instead
  pw-test-videos --format gif --name demo.gif

  # Process multiple videos
  pw-test-videos --max 3

  # Use custom directories
  pw-test-videos --from test-results --to assets/videos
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
    const config = parseArgs(process.argv);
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
