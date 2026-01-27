import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

test("tallyPlannedTrimSeconds applies keep buffers", () => {
  const { tallyPlannedTrimSeconds } = require("../dist/index.js");

  const planned = tallyPlannedTrimSeconds({
    removeRanges: [
      {
        startSeconds: 2,
        endSeconds: 7,
        keepStartSeconds: 0.35,
        keepEndSeconds: 0.35,
      },
    ],
  });

  // 5.0s window minus 0.7s kept = 4.3s trimmed
  assert.ok(Math.abs(planned - 4.3) < 1e-9, `Expected 4.3, got ${planned}`);
});

test("tallyPlannedTrimSeconds clamps to duration", () => {
  const { tallyPlannedTrimSeconds } = require("../dist/index.js");

  const planned = tallyPlannedTrimSeconds({
    durationSeconds: 5,
    removeRanges: [
      {
        startSeconds: 4,
        endSeconds: 8,
      },
    ],
  });

  // Only 4->5 overlaps the 0..5 duration.
  assert.equal(planned, 1);
});

test("tallyPlannedTrimSeconds returns 0 when buffers consume a range", () => {
  const { tallyPlannedTrimSeconds } = require("../dist/index.js");

  const planned = tallyPlannedTrimSeconds({
    removeRanges: [
      {
        startSeconds: 10,
        endSeconds: 11,
        keepStartSeconds: 1,
      },
    ],
  });

  assert.equal(planned, 0);
});

test("tallyPlannedTrimSeconds rejects overlapping ranges", () => {
  const { tallyPlannedTrimSeconds } = require("../dist/index.js");

  assert.throws(() => {
    tallyPlannedTrimSeconds({
      removeRanges: [
        { startSeconds: 1, endSeconds: 3 },
        { startSeconds: 2.5, endSeconds: 4 },
      ],
    });
  });
});
