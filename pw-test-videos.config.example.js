// Example JavaScript configuration file for playwright-test-videos
// Save as: pw-test-videos.config.js or pw-test-videos.config.mjs

export default {
  // Video format: 'mp4' or 'gif'
  format: 'mp4',

  // Source directory where Playwright saves test videos
  sourceDir: 'test-results',

  // Output directory for processed videos
  outputDir: 'docs/pw-videos',

  // README file to update
  readmePath: 'README.md',

  // Glob pattern(s) to select test videos
  // Can be a string or array of strings
  testPattern: '**/*.webm',
  // testPattern: ['**/smoke-*.webm', '**/critical-*.webm'],

  // Maximum number of videos to process
  maxVideos: 1,

  // Output filename (only used when maxVideos is 1)
  outputFilename: 'demo.mp4',

  // README markers
  startMarker: '<!-- pw-videos:start -->',
  endMarker: '<!-- pw-videos:end -->',

  // Overwrite existing converted videos
  overwrite: false,

  // Optional: de-duplicate frames (shortens long waits)
  // dedupe: true,

  // Optional: remove waiting windows by time (seconds)
  // removeRanges: [{ startSeconds: 3.1, endSeconds: 8.7, keepStartSeconds: 0.35, keepEndSeconds: 0.35 }],

  // Optional: read per-video trimming ranges from adjacent sidecar JSON files
  // sidecarMode: 'adjacent',
  // sidecarSuffix: '.ranges.json',
  // sidecarRequired: false,
};
