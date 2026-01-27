import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";

import { assertCommandAvailable } from "./_helpers.mjs";

const require = createRequire(import.meta.url);

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      ...opts,
      stdio: opts.stdio ?? "pipe",
    });

    let stderr = "";
    if (child.stderr) {
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (d) => (stderr += d));
    }

    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) {
        resolve({ code, signal, stderr });
      } else {
        reject(
          new Error(
            `${cmd} ${args.join(" ")} failed: code=${code} signal=${signal}\n${stderr}`
          )
        );
      }
    });
  });
}

function writeConverterRunner(tmpDirAbs) {
  const runnerAbs = path.join(tmpDirAbs, "run-convert.mjs");
  fs.writeFileSync(
    runnerAbs,
    `import { createRequire } from "node:module";\n` +
      `const require = createRequire(import.meta.url);\n` +
      `const pkgRoot = process.env.PKG_ROOT;\n` +
      `if (!pkgRoot) throw new Error("PKG_ROOT env var required");\n` +
      `const { convertVideo } = require(pkgRoot + "/dist/converter.js");\n` +
      `const input = process.argv[2];\n` +
      `const format = process.argv[3];\n` +
      `if (!input || !format) throw new Error("Usage: node run-convert.mjs <input> <format>");\n` +
      `convertVideo(input, { format, overwrite: true });\n`,
    "utf8"
  );
  return runnerAbs;
}

function createOddDimensionWebmFixtures(t) {
  assertCommandAvailable("ffmpeg");
  assertCommandAvailable("ffprobe");

  const pkgRoot = path.resolve(path.join(path.dirname(new URL(import.meta.url).pathname), ".."));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pw-test-videos-convert-"));
  t.after(() => {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // best-effort
    }
  });

  const aWebm = path.join(tmp, "a.webm");
  const bWebm = path.join(tmp, "b.webm");

  // Use intentionally odd dimensions to exercise the yuv420p/even-dimension constraint.
  const synthArgs = (out) => [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=801x601:r=25:d=1",
    "-c:v",
    "libvpx-vp9",
    "-pix_fmt",
    "yuv420p",
    out,
  ];

  {
    const resA = spawnSync("ffmpeg", synthArgs(aWebm), { stdio: "inherit" });
    assert.equal(resA.status, 0, "Expected ffmpeg to generate a.webm");
    const resB = spawnSync("ffmpeg", synthArgs(bWebm), { stdio: "inherit" });
    assert.equal(resB.status, 0, "Expected ffmpeg to generate b.webm");
  }

  return { pkgRoot, tmp, aWebm, bWebm };
}

test("converter: odd-dimension MP4 conversion succeeds", async (t) => {
  const { aWebm } = createOddDimensionWebmFixtures(t);

  // MP4 conversion should succeed even with odd input dimensions.
  {
    const { convertVideo } = require("../dist/converter.js");
    const mp4Result = convertVideo(aWebm, { format: "mp4", overwrite: true });
    assert.ok(fs.existsSync(mp4Result.outputPath), `Expected MP4 output: ${mp4Result.outputPath}`);

    const probe = spawnSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", mp4Result.outputPath],
      { encoding: "utf8" }
    );
    assert.equal(probe.status, 0, `Expected ffprobe to read MP4 output. stderr: ${probe.stderr}`);
  }
});

test("converter: concurrent GIF conversions do not collide on palette temp files", async (t) => {
  const { pkgRoot, tmp, aWebm, bWebm } = createOddDimensionWebmFixtures(t);

  // Concurrent GIF conversions in the same directory should not race on palette temp files.
  const runnerAbs = writeConverterRunner(tmp);

  await Promise.all([
    run(process.execPath, [runnerAbs, aWebm, "gif"], { env: { ...process.env, PKG_ROOT: pkgRoot } }),
    run(process.execPath, [runnerAbs, bWebm, "gif"], { env: { ...process.env, PKG_ROOT: pkgRoot } }),
  ]);

  assert.ok(fs.existsSync(path.join(tmp, "a.gif")), "Expected a.gif to exist");
  assert.ok(fs.existsSync(path.join(tmp, "b.gif")), "Expected b.gif to exist");
});
