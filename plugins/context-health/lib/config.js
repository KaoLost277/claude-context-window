'use strict';
// Every tunable number lives here. Steps are [value reached, points], highest first.
module.exports = {
  warnAt: 40,
  highAt: 70,
  repeatWarningAfterTurns: 20,
  recentTools: 40, // sliding window for loop signals, in tool calls
  contextRatio: [[0.85, 35], [0.7, 20]],
  compactions: [[3, 25], [2, 15], [1, 5]],
  sameFailure: [[5, 65], [4, 50], [3, 40]],
  sameRead: [[5, 30], [3, 15]],
  reverts: [[2, 40], [1, 15]],
  churn: { edits: 8, failures: 3, points: 30 },
  folderMax: 15,
  folder: {
    maxEntries: 5000, maxMs: 1500, maxDepth: 6,
    instructionChars: 40000, duplicateLines: 5,
    logBytes: 1024 * 1024, dataBytes: 5 * 1024 * 1024,
  },
};
