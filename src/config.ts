import fs from "node:fs";
import path from "node:path";
import type { PlaywrightTestVideosConfig } from "./index";
import type { DedupeOptions } from "./converter";

/**
 * Environment variable prefix
 */
const ENV_PREFIX = "PW_TEST_VIDEOS_";

/**
 * Default config file names to search for
 */
const CONFIG_FILE_NAMES = [
  "pw-test-videos.config.js",
  "pw-test-videos.config.mjs",
  "pw-test-videos.config.json",
  ".pw-test-videosrc",
  ".pw-test-videosrc.json",
];

/**
 * Load configuration from environment variables
 */
export function loadConfigFromEnv(): Partial<PlaywrightTestVideosConfig> {
  const config: Partial<PlaywrightTestVideosConfig> = {};

  // Format
  if (process.env[`${ENV_PREFIX}FORMAT`]) {
    const format = process.env[`${ENV_PREFIX}FORMAT`];
    if (format === "mp4" || format === "gif") {
      config.format = format;
    }
  }

  // Source directory
  if (process.env[`${ENV_PREFIX}SOURCE_DIR`]) {
    config.sourceDir = process.env[`${ENV_PREFIX}SOURCE_DIR`];
  }

  // Output directory
  if (process.env[`${ENV_PREFIX}OUTPUT_DIR`]) {
    config.outputDir = process.env[`${ENV_PREFIX}OUTPUT_DIR`];
  }

  // README path
  if (process.env[`${ENV_PREFIX}README_PATH`]) {
    config.readmePath = process.env[`${ENV_PREFIX}README_PATH`];
  }

  // Test pattern
  if (process.env[`${ENV_PREFIX}TEST_PATTERN`]) {
    config.testPattern = process.env[`${ENV_PREFIX}TEST_PATTERN`];
  }

  // Max videos
  if (process.env[`${ENV_PREFIX}MAX_VIDEOS`]) {
    const max = Number(process.env[`${ENV_PREFIX}MAX_VIDEOS`]);
    if (Number.isFinite(max) && max >= 1) {
      config.maxVideos = max;
    }
  }

  // Output filename
  if (process.env[`${ENV_PREFIX}OUTPUT_FILENAME`]) {
    config.outputFilename = process.env[`${ENV_PREFIX}OUTPUT_FILENAME`];
  }

  // Start marker
  if (process.env[`${ENV_PREFIX}START_MARKER`]) {
    config.startMarker = process.env[`${ENV_PREFIX}START_MARKER`];
  }

  // End marker
  if (process.env[`${ENV_PREFIX}END_MARKER`]) {
    config.endMarker = process.env[`${ENV_PREFIX}END_MARKER`];
  }

  // Overwrite
  if (process.env[`${ENV_PREFIX}OVERWRITE`]) {
    config.overwrite = process.env[`${ENV_PREFIX}OVERWRITE`] === "true";
  }

  // Dedupe
  if (process.env[`${ENV_PREFIX}DEDUPE`]) {
    const v = process.env[`${ENV_PREFIX}DEDUPE`];
    if (v === "true") config.dedupe = true;
    if (v === "false") config.dedupe = false;
  }

  // Dedupe start-after (seconds)
  if (process.env[`${ENV_PREFIX}DEDUPE_START_AFTER_SECONDS`]) {
    const raw = process.env[`${ENV_PREFIX}DEDUPE_START_AFTER_SECONDS`];
    const seconds = Number(raw);
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw new Error(
        `Invalid ${ENV_PREFIX}DEDUPE_START_AFTER_SECONDS: ${String(raw)}. Expected a finite number >= 0.`
      );
    }

    if (config.dedupe === false) {
      throw new Error(
        `Invalid environment configuration: ${ENV_PREFIX}DEDUPE=false conflicts with ${ENV_PREFIX}DEDUPE_START_AFTER_SECONDS.`
      );
    }

    if (config.dedupe === true || config.dedupe === undefined) {
      config.dedupe = { startAfterSeconds: seconds };
    } else {
      config.dedupe = {
        ...(config.dedupe as DedupeOptions),
        startAfterSeconds: seconds,
      };
    }
  }

  // Dedupe end pad (seconds)
  if (process.env[`${ENV_PREFIX}DEDUPE_END_PAD_SECONDS`]) {
    const raw = process.env[`${ENV_PREFIX}DEDUPE_END_PAD_SECONDS`];
    const seconds = Number(raw);
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw new Error(
        `Invalid ${ENV_PREFIX}DEDUPE_END_PAD_SECONDS: ${String(raw)}. Expected a finite number >= 0.`
      );
    }

    if (config.dedupe === false) {
      throw new Error(
        `Invalid environment configuration: ${ENV_PREFIX}DEDUPE=false conflicts with ${ENV_PREFIX}DEDUPE_END_PAD_SECONDS.`
      );
    }

    if (config.dedupe === true || config.dedupe === undefined) {
      config.dedupe = { endPadSeconds: seconds };
    } else {
      config.dedupe = {
        ...(config.dedupe as DedupeOptions),
        endPadSeconds: seconds,
      };
    }
  }

  // Remove ranges (JSON)
  if (process.env[`${ENV_PREFIX}REMOVE_RANGES`]) {
    const raw = process.env[`${ENV_PREFIX}REMOVE_RANGES`];
    try {
      config.removeRanges = JSON.parse(raw ?? "");
    } catch (e) {
      throw new Error(
        `Invalid ${ENV_PREFIX}REMOVE_RANGES JSON: ${e instanceof Error ? e.message : String(e)}`
      );
    }
  }

  // Sidecar mode
  if (process.env[`${ENV_PREFIX}SIDECAR_MODE`]) {
    const mode = process.env[`${ENV_PREFIX}SIDECAR_MODE`];
    if (mode === "none" || mode === "adjacent") {
      config.sidecarMode = mode;
    }
  }

  // Sidecar suffix
  if (process.env[`${ENV_PREFIX}SIDECAR_SUFFIX`]) {
    config.sidecarSuffix = process.env[`${ENV_PREFIX}SIDECAR_SUFFIX`];
  }

  // Sidecar required
  if (process.env[`${ENV_PREFIX}SIDECAR_REQUIRED`]) {
    config.sidecarRequired = process.env[`${ENV_PREFIX}SIDECAR_REQUIRED`] === "true";
  }

  return config;
}

/**
 * Find config file in current directory or parent directories
 */
function findConfigFile(startDir: string = process.cwd()): string | null {
  let currentDir = startDir;

  // Search up to 10 levels
  for (let i = 0; i < 10; i++) {
    for (const fileName of CONFIG_FILE_NAMES) {
      const filePath = path.join(currentDir, fileName);
      if (fs.existsSync(filePath)) {
        return filePath;
      }
    }

    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {
      // Reached root
      break;
    }
    currentDir = parentDir;
  }

  return null;
}

/**
 * Load configuration from file
 */
export async function loadConfigFromFile(
  configPath?: string
): Promise<Partial<PlaywrightTestVideosConfig>> {
  const filePath = configPath || findConfigFile();

  if (!filePath) {
    return {};
  }

  if (!fs.existsSync(filePath)) {
    if (configPath) {
      // User explicitly specified a config file that doesn't exist
      throw new Error(`Config file not found: ${configPath}`);
    }
    return {};
  }

  const ext = path.extname(filePath);

  try {
    if (ext === ".json" || filePath.endsWith("rc")) {
      // JSON config
      const content = fs.readFileSync(filePath, "utf8");
      return JSON.parse(content);
    } else if (ext === ".js" || ext === ".mjs") {
      // JavaScript config - use dynamic import
      const absolutePath = path.resolve(filePath);
      const configModule = await import(absolutePath);
      return configModule.default || configModule;
    }
  } catch (error) {
    throw new Error(
      `Failed to load config from ${filePath}: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  return {};
}

/**
 * Merge configurations with priority: CLI args > ENV vars > Config file > Defaults
 */
export function mergeConfigs(
  ...configs: Array<Partial<PlaywrightTestVideosConfig> | undefined>
): PlaywrightTestVideosConfig {
  const merged: PlaywrightTestVideosConfig = {
    format: "mp4",
    sourceDir: "test-results",
    outputDir: "docs/pw-videos",
    readmePath: "README.md",
    testPattern: "**/*.webm",
    maxVideos: 1,
    overwrite: false,
    dedupe: false,
    sidecarMode: "none",
    sidecarSuffix: ".ranges.json",
    sidecarRequired: false,
  };

  function mergeDedupeSetting(
    base: PlaywrightTestVideosConfig["dedupe"],
    incoming: PlaywrightTestVideosConfig["dedupe"]
  ): PlaywrightTestVideosConfig["dedupe"] {
    // Disable always wins.
    if (incoming === false) return false;

    // If incoming is boolean true, enable without clobbering any existing object options.
    if (incoming === true) {
      if (typeof base === "object" && base !== null) {
        return { ...(base as DedupeOptions), enabled: true };
      }
      return true;
    }

    // incoming is an options object.
    if (typeof base === "object" && base !== null) {
      const a = base as DedupeOptions;
      const b = incoming as DedupeOptions;
      return {
        ...a,
        ...b,
        mpdecimate: {
          ...(a.mpdecimate ?? {}),
          ...(b.mpdecimate ?? {}),
        },
      };
    }

    return incoming;
  }

  for (const config of configs) {
    if (!config) continue;

    if (config.format !== undefined) merged.format = config.format;
    if (config.sourceDir !== undefined) merged.sourceDir = config.sourceDir;
    if (config.outputDir !== undefined) merged.outputDir = config.outputDir;
    if (config.readmePath !== undefined) merged.readmePath = config.readmePath;
    if (config.testPattern !== undefined)
      merged.testPattern = config.testPattern;
    if (config.maxVideos !== undefined) merged.maxVideos = config.maxVideos;
    if (config.outputFilename !== undefined)
      merged.outputFilename = config.outputFilename;
    if (config.startMarker !== undefined)
      merged.startMarker = config.startMarker;
    if (config.endMarker !== undefined) merged.endMarker = config.endMarker;
    if (config.overwrite !== undefined) merged.overwrite = config.overwrite;
    if (config.dedupe !== undefined) {
      merged.dedupe = mergeDedupeSetting(merged.dedupe, config.dedupe);
    }
    if (config.removeRanges !== undefined) merged.removeRanges = config.removeRanges;
    if (config.sidecarMode !== undefined) merged.sidecarMode = config.sidecarMode;
    if (config.sidecarSuffix !== undefined)
      merged.sidecarSuffix = config.sidecarSuffix;
    if (config.sidecarRequired !== undefined)
      merged.sidecarRequired = config.sidecarRequired;
  }

  return merged;
}

/**
 * Load complete configuration from all sources
 */
export async function loadConfig(
  cliConfig?: Partial<PlaywrightTestVideosConfig>,
  configFilePath?: string
): Promise<PlaywrightTestVideosConfig> {
  const fileConfig = await loadConfigFromFile(configFilePath);
  const envConfig = loadConfigFromEnv();

  // Priority: CLI > ENV > File > Defaults
  return mergeConfigs(fileConfig, envConfig, cliConfig);
}
