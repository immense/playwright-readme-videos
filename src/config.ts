import type { PlaywrightTestVideosConfig } from "./index";
import fs from "node:fs";
import path from "node:path";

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
  configPath?: string,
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
    }
    else if (ext === ".js" || ext === ".mjs") {
      // JavaScript config - use dynamic import
      const absolutePath = path.resolve(filePath);
      const configModule = await import(absolutePath);
      return configModule.default || configModule;
    }
  }
  catch (error) {
    throw new Error(
      `Failed to load config from ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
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
  };

  for (const config of configs) {
    if (!config)
      continue;

    if (config.format !== undefined)
      merged.format = config.format;
    if (config.sourceDir !== undefined)
      merged.sourceDir = config.sourceDir;
    if (config.outputDir !== undefined)
      merged.outputDir = config.outputDir;
    if (config.readmePath !== undefined)
      merged.readmePath = config.readmePath;
    if (config.testPattern !== undefined)
      merged.testPattern = config.testPattern;
    if (config.maxVideos !== undefined)
      merged.maxVideos = config.maxVideos;
    if (config.outputFilename !== undefined)
      merged.outputFilename = config.outputFilename;
    if (config.startMarker !== undefined)
      merged.startMarker = config.startMarker;
    if (config.endMarker !== undefined)
      merged.endMarker = config.endMarker;
    if (config.overwrite !== undefined)
      merged.overwrite = config.overwrite;
  }

  return merged;
}

/**
 * Load complete configuration from all sources
 */
export async function loadConfig(
  cliConfig?: Partial<PlaywrightTestVideosConfig>,
  configFilePath?: string,
): Promise<PlaywrightTestVideosConfig> {
  const fileConfig = await loadConfigFromFile(configFilePath);
  const envConfig = loadConfigFromEnv();

  // Priority: CLI > ENV > File > Defaults
  return mergeConfigs(fileConfig, envConfig, cliConfig);
}
