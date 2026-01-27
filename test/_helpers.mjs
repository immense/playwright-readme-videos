import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

export { assertCommandAvailable, getDurationSeconds } from "../scripts/demo-common.mjs";

const require = createRequire(import.meta.url);

export function ensureReadmeWithMarkers(readmePathAbs) {
  fs.mkdirSync(path.dirname(readmePathAbs), { recursive: true });
  if (!fs.existsSync(readmePathAbs)) {
    fs.writeFileSync(
      readmePathAbs,
      "# E2E video artifacts\n\n<!-- pw-videos:start -->\n<!-- pw-videos:end -->\n",
      "utf8"
    );
  }
}

export function listMp4FilesRecursively(rootDirAbs) {
  /** @type {string[]} */
  const out = [];

  /** @param {string} dir */
  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const ent of entries) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(p);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith(".mp4")) {
        out.push(p);
      }
    }
  }

  if (fs.existsSync(rootDirAbs)) {
    walk(rootDirAbs);
  }

  const parseRel = (abs) => path.relative(rootDirAbs, abs).replaceAll(path.sep, "/");
  const parseKey = (rel) => {
    const firstSlash = rel.indexOf("/");
    const dir = firstSlash >= 0 ? rel.slice(0, firstSlash) : rel;
    const m = /^(trim|dedupe)-(.+)$/.exec(dir);
    const stage = m ? m[1] : "";
    const fixture = m ? m[2] : dir;
    const stageRank = stage === "trim" ? 0 : stage === "dedupe" ? 1 : 2;
    return { fixture, stageRank, rel };
  };

  out.sort((a, b) => {
    const ka = parseKey(parseRel(a));
    const kb = parseKey(parseRel(b));
    const dFixture = ka.fixture.localeCompare(kb.fixture);
    if (dFixture !== 0) return dFixture;
    const dStage = ka.stageRank - kb.stageRank;
    if (dStage !== 0) return dStage;
    return ka.rel.localeCompare(kb.rel);
  });

  return out;
}

export function getE2EArtifactPaths(slug) {
  // This helper lives in <pkgRoot>/test/_helpers.mjs
  const pkgRoot = path.resolve(path.join(path.dirname(new URL(import.meta.url).pathname), ".."));
  const dirAbs = path.join(pkgRoot, "test-artifacts", "e2e", slug);
  const readmeAbs = path.join(dirAbs, "README.md");
  return {
    pkgRoot,
    dirAbs,
    dirRel: path.relative(pkgRoot, dirAbs),
    readmeAbs,
    readmeRel: path.relative(pkgRoot, readmeAbs),
  };
}

export function updateCombinedE2EReadme({ pkgRoot }) {
  const { updateReadme } = require("../dist/readme-updater.js");

  const e2eDirAbs = path.join(pkgRoot, "test-artifacts", "e2e");
  const readmeAbs = path.join(e2eDirAbs, "README.md");

  ensureReadmeWithMarkers(readmeAbs);

  const videoPaths = listMp4FilesRecursively(e2eDirAbs);
  updateReadme({
    readmePath: readmeAbs,
    videoPaths,
    includeHeadings: true,
    groupByTest: true,
  });

  console.log(`\n[pw-test-videos] Combined E2E README updated: ${readmeAbs}`);
}
