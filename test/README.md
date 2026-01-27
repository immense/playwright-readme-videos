# Tests

This folder contains integration tests for `playwright-test-videos`.

## Trim waits (trace.zip → removeRanges)

`trim-waits-from-trace.int.test.mjs` records Playwright videos + a `trace.zip`, derives long-wait removal ranges by parsing the trace, and asserts that trimming:

- removes the spinner-dominated wait window, and
- works with multiple removed ranges (without timestamp-shift bugs).

This does **not** require any manual hard-coded timestamps for where to trim: the trim windows come from parsing the trace.

## De-dupe timing (after trim)

`dedupe-after-trim.int.test.mjs` validates the de-dupe timing contract after trimming long waits:

- preserve initial context via `dedupe.startAfterSeconds` (default 0.5s)
- preserve final context via `dedupe.endPadSeconds` (default 0.5s)

It asserts the deduped output duration is roughly ~1s.

### Run locally

- Quick run (assumes Playwright browsers are already installed):
  - `npm test`

- CI-style run (installs Chromium first):
  - `npm run test:ci`

The static site used by the test lives at `test/site/spinner.html`.

## E2E video README outputs

The integration tests write viewable MP4 artifacts into `test-artifacts/e2e/**` (this folder is gitignored) and update a `README.md` in each subfolder.

They also regenerate a single combined index at:

- `test-artifacts/e2e/README.md`

After `npm test`, open one of these:

- `test-artifacts/e2e/trim-spinner/README.md`
- `test-artifacts/e2e/trim-multi-stage/README.md`
- `test-artifacts/e2e/dedupe-spinner/README.md`
- `test-artifacts/e2e/dedupe-multi-stage/README.md`
