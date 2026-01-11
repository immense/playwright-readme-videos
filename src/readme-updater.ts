import fs from "node:fs";
import path from "node:path";

export interface ReadmeUpdaterOptions {
  readmePath: string;
  videoPaths: string[];
  startMarker?: string;
  endMarker?: string;
}

const DEFAULT_START_MARKER = "<!-- pw-videos:start -->";
const DEFAULT_END_MARKER = "<!-- pw-videos:end -->";

/**
 * Ensure directory exists
 */
export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

/**
 * Get file modification time in milliseconds
 */
export function statMtimeMsSafe(filePath: string): number {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * Format video paths as markdown
 */
function formatMarkdown(videosRelPaths: string[]): string {
  if (videosRelPaths.length === 0) {
    return "";
  }

  return videosRelPaths
    .map(
      (v) =>
        `<video src="${v}" controls muted playsinline style="max-width: 100%;"></video>`
    )
    .join("\n\n");
}

/**
 * Replace content between markers in text
 */
function replaceBlock(
  text: string,
  newBlock: string,
  startMarker: string,
  endMarker: string
): string {
  const startIdx = text.indexOf(startMarker);
  const endIdx = text.indexOf(endMarker);
  
  if (startIdx < 0 || endIdx < 0 || endIdx < startIdx) {
    throw new Error(
      `README is missing token block. Expected '${startMarker}' then '${endMarker}'.`
    );
  }

  const before = text.slice(0, startIdx + startMarker.length);
  const after = text.slice(endIdx);

  // Ensure block has exactly one leading newline after START
  return `${before}\n${newBlock}\n${after}`;
}

/**
 * Update README with video paths
 */
export function updateReadme(options: ReadmeUpdaterOptions): void {
  const {
    readmePath,
    videoPaths,
    startMarker = DEFAULT_START_MARKER,
    endMarker = DEFAULT_END_MARKER,
  } = options;

  if (!fs.existsSync(readmePath)) {
    throw new Error(`README not found: ${readmePath}`);
  }

  const repoRoot = path.dirname(readmePath);
  
  // Convert absolute paths to relative paths
  const relPaths = videoPaths.map((p) =>
    path.relative(repoRoot, p).replaceAll(path.sep, "/")
  );

  const readme = fs.readFileSync(readmePath, "utf8");
  const newBlock = formatMarkdown(relPaths);
  const updated = replaceBlock(readme, newBlock, startMarker, endMarker);
  
  fs.writeFileSync(readmePath, updated);
}

/**
 * Copy file from source to destination
 */
export function copyFile(src: string, dest: string): void {
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
}
