import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function writeReadmeWithMarkers(readmeAbs) {
  fs.mkdirSync(path.dirname(readmeAbs), { recursive: true });
  fs.writeFileSync(
    readmeAbs,
    [
      "# Title",
      "",
      "<!-- pw-videos:start -->",
      "(placeholder)",
      "<!-- pw-videos:end -->",
      "",
    ].join("\n"),
    "utf8"
  );
}

test("updateReadme can inject headings per video when enabled", () => {
  // Tests run after build, so dist/*.js exists.
  const { updateReadme } = require("../dist/readme-updater.js");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pw-test-videos-readme-updater-"));
  const readmeAbs = path.join(tmp, "README.md");
  writeReadmeWithMarkers(readmeAbs);

  // Create fake mp4s; updater only needs paths.
  const outDir = path.join(tmp, "videos");
  fs.mkdirSync(outDir, { recursive: true });
  const a = path.join(outDir, "a.mp4");
  const b = path.join(outDir, "b.mp4");
  fs.writeFileSync(a, "fake", "utf8");
  fs.writeFileSync(b, "fake", "utf8");

  updateReadme({ readmePath: readmeAbs, videoPaths: [a, b], includeHeadings: true });

  const updated = fs.readFileSync(readmeAbs, "utf8");

  // Headings present
  assert.match(updated, /###\s+videos\s+—\s+a/i);
  assert.match(updated, /###\s+videos\s+—\s+b/i);

  // Video tags still present
  assert.match(updated, /<video\s+src="videos\/a\.mp4"/);
  assert.match(updated, /<video\s+src="videos\/b\.mp4"/);
});

test("updateReadme default output has no headings", () => {
  const { updateReadme } = require("../dist/readme-updater.js");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pw-test-videos-readme-updater-"));
  const readmeAbs = path.join(tmp, "README.md");
  writeReadmeWithMarkers(readmeAbs);

  const outDir = path.join(tmp, "videos");
  fs.mkdirSync(outDir, { recursive: true });
  const a = path.join(outDir, "a.mp4");
  fs.writeFileSync(a, "fake", "utf8");

  updateReadme({ readmePath: readmeAbs, videoPaths: [a] });

  const updated = fs.readFileSync(readmeAbs, "utf8");
  assert.ok(!updated.includes("###"), "Did not expect headings when includeHeadings is omitted");
  assert.match(updated, /<video\s+src="videos\/a\.mp4"/);
});

test("updateReadme can group by test and uses natural output ordering", () => {
  const { updateReadme } = require("../dist/readme-updater.js");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pw-test-videos-readme-updater-"));
  const readmeAbs = path.join(tmp, "README.md");
  writeReadmeWithMarkers(readmeAbs);

  const a = path.join(tmp, "trim-spinner", "baseline.mp4");
  const b = path.join(tmp, "trim-spinner", "removed.mp4");
  const c = path.join(tmp, "dedupe-spinner", "deduped.mp4");

  fs.mkdirSync(path.dirname(a), { recursive: true });
  fs.mkdirSync(path.dirname(c), { recursive: true });
  fs.writeFileSync(a, "fake", "utf8");
  fs.writeFileSync(b, "fake", "utf8");
  fs.writeFileSync(c, "fake", "utf8");

  updateReadme({
    readmePath: readmeAbs,
    // Expect grouping to preserve the caller-provided order within a group.
    // (We don't want readme-updater to hardcode what "natural" means.)
    videoPaths: [a, b, c],
    groupByTest: true,
  });

  const updated = fs.readFileSync(readmeAbs, "utf8");

  // Group heading should be based on the fixture name (not the stage prefix).
  assert.ok(updated.includes("### spinner"));
  assert.ok(!updated.includes("### trim-spinner"));

  // baseline should appear before removed within trim-spinner because the caller passed it first.
  assert.ok(
    updated.indexOf('src="trim-spinner/baseline.mp4"') <
      updated.indexOf('src="trim-spinner/removed.mp4"')
  );
  assert.ok(updated.includes('src="dedupe-spinner/deduped.mp4"'));
});
