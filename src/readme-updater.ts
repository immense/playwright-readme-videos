import fs from "node:fs";
import path from "node:path";

export interface ReadmeUpdaterOptions {
  readmePath: string;
  videoPaths: string[];
  startMarker?: string;
  endMarker?: string;
  /**
   * When true, inject a markdown heading before each video.
   *
   * This is useful for README blocks that include many videos (e.g. E2E artifact indexes).
    *
    * When `groupByTest` is enabled, this controls whether each video gets its own subheading.
   *
   * @default false
   */
  includeHeadings?: boolean;

  /**
    * When true, group videos by fixture name and render grouped headings.
    *
    * Example: 'trim-spinner/...' and 'dedupe-spinner/...' are grouped under 'spinner'.
   *
   * Intended for "index" READMEs that include many test outputs.
   *
   * @default false
   */
  groupByTest?: boolean;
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
function formatMarkdown(videosRelPaths: string[], includeHeadings: boolean): string {
  if (videosRelPaths.length === 0) {
    return "";
  }

  if (!includeHeadings) {
    return videosRelPaths
      .map(
        (v) =>
          `<video src="${v}" controls muted playsinline style="max-width: 100%;"></video>`
      )
      .join("\n\n");
  }

  const labelFromRelPath = (v: string): string => {
    // Paths are already normalized to POSIX separators.
    // Example: 'trim-spinner/baseline.mp4' => 'trim-spinner — baseline'
    const lastSlash = v.lastIndexOf("/");
    const dir = lastSlash >= 0 ? v.slice(0, lastSlash) : "";
    const file = lastSlash >= 0 ? v.slice(lastSlash + 1) : v;
    const dot = file.lastIndexOf(".");
    const base = dot > 0 ? file.slice(0, dot) : file;
    return dir ? `${dir} — ${base}` : base;
  };

  return videosRelPaths
    .map((v) => {
      const heading = `### ${labelFromRelPath(v)}`;
      const video = `<video src="${v}" controls muted playsinline style="max-width: 100%;"></video>`;
      return `${heading}\n\n${video}`;
    })
    .join("\n\n");
}

function formatMarkdownGroupedByTest(
  relPaths: string[],
  includeHeadings: boolean
): string {
  if (relPaths.length === 0) return "";

  type Group = {
    test: string;
    items: Array<{ relPath: string; base: string }>;
  };

  const groupsByTest = new Map<string, Group>();

  for (const relPath of relPaths) {
    // relPath is normalized to POSIX separators.
    const firstSlash = relPath.indexOf("/");
    const testDir = firstSlash >= 0 ? relPath.slice(0, firstSlash) : relPath;

    // Group by the underlying fixture/test name rather than the pipeline stage directory.
    // Example: 'trim-spinner/...' and 'dedupe-spinner/...' should group under 'spinner'.
    // If the directory doesn't match a known stage prefix, keep it as-is.
    const stagePrefixMatch = /^(trim|dedupe)-(.+)$/.exec(testDir);
    const test = stagePrefixMatch ? stagePrefixMatch[2] : testDir;

    const file = firstSlash >= 0 ? relPath.slice(firstSlash + 1) : "";
    const dot = file.lastIndexOf(".");
    const base = dot > 0 ? file.slice(0, dot) : file;

    const existing = groupsByTest.get(test);
    if (!existing) {
      groupsByTest.set(test, {
        test,
        items: [{ relPath, base }],
      });
    } else {
      existing.items.push({ relPath, base });
    }
  }

  const groups = Array.from(groupsByTest.values());

  // Groups are rendered in caller-provided order (i.e., the first time we see a fixture).
  // Within each group, items are also rendered in caller-provided order.

  return groups
    .map((g) => {
      const header = `### ${g.test}`;
      const body = g.items
        .map((it) => {
          const subheading = includeHeadings && it.base ? `#### ${it.base}` : "";
          const video = `<video src="${it.relPath}" controls muted playsinline style="max-width: 100%;"></video>`;
          return subheading ? `${subheading}\n\n${video}` : video;
        })
        .join("\n\n");
      return `${header}\n\n${body}`;
    })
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
    includeHeadings = false,
    groupByTest = false,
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

  let newBlock: string;
  if (groupByTest) {
    newBlock = formatMarkdownGroupedByTest(relPaths, includeHeadings);
  } else {
    newBlock = formatMarkdown(relPaths, includeHeadings);
  }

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
