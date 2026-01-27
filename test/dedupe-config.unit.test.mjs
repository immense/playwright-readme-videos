import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function withEnv(vars, fn) {
  const prior = {};
  for (const [k, v] of Object.entries(vars)) {
    prior[k] = process.env[k];
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = String(v);
    }
  }

  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  }
}

test("loadConfigFromEnv enables dedupe when start-after is set", () => {
  const { loadConfigFromEnv } = require("../dist/config.js");

  const cfg = withEnv(
    {
      PW_TEST_VIDEOS_DEDUPE: undefined,
      PW_TEST_VIDEOS_DEDUPE_START_AFTER_SECONDS: "0.25",
    },
    () => loadConfigFromEnv()
  );

  assert.equal(typeof cfg.dedupe, "object");
  assert.equal(cfg.dedupe.startAfterSeconds, 0.25);
});

test("loadConfigFromEnv enables dedupe when end-pad is set", () => {
  const { loadConfigFromEnv } = require("../dist/config.js");

  const cfg = withEnv(
    {
      PW_TEST_VIDEOS_DEDUPE: undefined,
      PW_TEST_VIDEOS_DEDUPE_END_PAD_SECONDS: "0.5",
    },
    () => loadConfigFromEnv()
  );

  assert.equal(typeof cfg.dedupe, "object");
  assert.equal(cfg.dedupe.endPadSeconds, 0.5);
});

test("loadConfigFromEnv rejects dedupe=false with start-after", () => {
  const { loadConfigFromEnv } = require("../dist/config.js");

  assert.throws(() => {
    withEnv(
      {
        PW_TEST_VIDEOS_DEDUPE: "false",
        PW_TEST_VIDEOS_DEDUPE_START_AFTER_SECONDS: "0.5",
      },
      () => loadConfigFromEnv()
    );
  });
});

test("mergeConfigs preserves dedupe options when a higher-priority config enables dedupe", () => {
  const { mergeConfigs } = require("../dist/config.js");

  const merged = mergeConfigs(
    {
      dedupe: {
        startAfterSeconds: 0.75,
        mpdecimate: { max: 7 },
      },
    },
    {
      // Higher priority config turns it on.
      dedupe: true,
    }
  );

  assert.equal(typeof merged.dedupe, "object");
  assert.equal(merged.dedupe.startAfterSeconds, 0.75);
  assert.equal(merged.dedupe.mpdecimate.max, 7);
});

test("mergeConfigs overlays dedupe.startAfterSeconds without losing mpdecimate tuning", () => {
  const { mergeConfigs } = require("../dist/config.js");

  const merged = mergeConfigs(
    {
      dedupe: {
        startAfterSeconds: 0.5,
        mpdecimate: { max: 7 },
      },
    },
    {
      dedupe: {
        startAfterSeconds: 1.25,
      },
    }
  );

  assert.equal(typeof merged.dedupe, "object");
  assert.equal(merged.dedupe.startAfterSeconds, 1.25);
  assert.equal(merged.dedupe.mpdecimate.max, 7);
});

test("mergeConfigs overlays dedupe.endPadSeconds without losing other options", () => {
  const { mergeConfigs } = require("../dist/config.js");

  const merged = mergeConfigs(
    {
      dedupe: {
        startAfterSeconds: 0.5,
        endPadSeconds: 0.5,
        mpdecimate: { max: 7 },
      },
    },
    {
      dedupe: {
        endPadSeconds: 1.0,
      },
    }
  );

  assert.equal(typeof merged.dedupe, "object");
  assert.equal(merged.dedupe.startAfterSeconds, 0.5);
  assert.equal(merged.dedupe.endPadSeconds, 1.0);
  assert.equal(merged.dedupe.mpdecimate.max, 7);
});
