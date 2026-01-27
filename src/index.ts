import type { ConversionResult, VideoFormat } from "./converter";
import path from "node:path";
import { globSync } from "glob";
import {
  assertFfmpegAvailable,

  convertVideo,

} from "./converter";
import {
  copyFile,
  statMtimeMsSafe,
  updateReadme,
} from "./readme-updater";
import { Pointer, setPlaywrightAnimationOptions } from "./pointer/Pointer";

export interface PlaywrightTestVideosConfig {
  /**
   * Video format: 'mp4' or 'gif'
   * @default 'mp4'
   */
  format?: VideoFormat;

  /**
   * Directory where Playwright saves test videos
   * @default 'test-results'
   */
  sourceDir?: string;

  /**
   * Directory where processed videos should be saved
   * @default 'docs/pw-videos'
   */
  outputDir?: string;

  /**
   * Path to the README file to update
   * @default 'README.md'
   */
  readmePath?: string;

  /**
   * Glob pattern(s) to select which test videos to include
   * @default '**\/*.webm'
   */
  testPattern?: string | string[];

  /**
   * Maximum number of videos to include
   * @default 1
   */
  maxVideos?: number;

  /**
   * Output filename when maxVideos is 1
   * @default 'demo.mp4' or 'demo.gif' based on format
   */
  outputFilename?: string;

  /**
   * Start marker for README video block
   * @default '<!-- pw-videos:start -->'
   */
  startMarker?: string;

  /**
   * End marker for README video block
   * @default '<!-- pw-videos:end -->'
   */
  endMarker?: string;

  /**
   * Whether to overwrite existing converted videos
   * @default false
   */
  overwrite?: boolean;
}

export interface ProcessResult {
  converted: ConversionResult[];
  copied: string[];
}

/**
 * Process Playwright test videos and update README
 */
export async function processTestVideos(
  config: PlaywrightTestVideosConfig = {},
): Promise<ProcessResult> {
  const {
    format = "mp4",
    sourceDir = "test-results",
    outputDir = "docs/pw-videos",
    readmePath = "README.md",
    testPattern = "**/*.webm",
    maxVideos = 1,
    outputFilename,
    startMarker,
    endMarker,
    overwrite = false,
  } = config;

  const repoRoot = process.cwd();
  const sourceDirAbs = path.resolve(repoRoot, sourceDir);
  const outputDirAbs = path.resolve(repoRoot, outputDir);
  const readmePathAbs = path.resolve(repoRoot, readmePath);

  // Check ffmpeg availability
  assertFfmpegAvailable();

  // Find source videos
  const patterns = Array.isArray(testPattern) ? testPattern : [testPattern];
  const allVideos: string[] = [];

  for (const pattern of patterns) {
    const videos = globSync(pattern, {
      cwd: sourceDirAbs,
      absolute: true,
      nodir: true,
    });
    allVideos.push(...videos);
  }

  if (allVideos.length === 0) {
    console.log(`No videos found in: ${sourceDirAbs}`);
    return { converted: [], copied: [] };
  }

  // Sort by modification time (newest first)
  const sortedVideos = allVideos.sort(
    (a, b) => statMtimeMsSafe(b) - statMtimeMsSafe(a),
  );

  // Select videos to process
  const selectedVideos = sortedVideos.slice(0, maxVideos);

  // Convert videos
  const converted: ConversionResult[] = [];
  for (const video of selectedVideos) {
    const result = convertVideo(video, { format, overwrite });
    converted.push(result);
  }

  // Copy to output directory and collect paths
  const copiedPaths: string[] = [];

  if (selectedVideos.length === 1 && outputFilename) {
    // Single video with custom filename
    const destPath = path.join(
      outputDirAbs,
      outputFilename,
    );
    copyFile(converted[0].outputPath, destPath);
    copiedPaths.push(destPath);
  }
  else {
    // Multiple videos or no custom filename
    for (const result of converted) {
      const basename = path.basename(result.outputPath);
      const destPath = path.join(outputDirAbs, basename);
      copyFile(result.outputPath, destPath);
      copiedPaths.push(destPath);
    }
  }

  // Update README
  updateReadme({
    readmePath: readmePathAbs,
    videoPaths: copiedPaths,
    startMarker,
    endMarker,
  });

  return { converted, copied: copiedPaths };
}

export {
  loadConfig,
  loadConfigFromEnv,
  loadConfigFromFile,
  mergeConfigs,
} from "./config";
// Re-export types and utilities
export { ConversionResult, VideoFormat } from "./converter";
export { ReadmeUpdaterOptions } from "./readme-updater";

// Playwright pointer animation helper (used by ImmyBot POM tooling).
export {
  AfterPointerClick,
  AfterPointerClickInfo,
  PlaywrightAnimationOptions,
  Pointer,
  setPlaywrightAnimationOptions,
} from "./pointer/Pointer";

// Default export (helps ESM toolchains interop with the CJS build).
export default {
  processTestVideos,
  Pointer,
  setPlaywrightAnimationOptions,
};
