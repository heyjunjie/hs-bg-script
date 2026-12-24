'use strict';

// Files used by the stdin planner only. Full-catalogue adapters are outside this entry point.
const files = [
  'offline-recruit.cjs',
  'advisor-core/brain/action-timing.js',
  'advisor-core/brain/beam-selection.js',
  'advisor-core/brain/decision-budget.js',
  'advisor-core/brain/placement-value.js',
  'advisor-core/brain/state-semantics.js',
  'advisor-core/brain/survival-risk.js',
  'advisor-core/core-v5/tavern-curve.js',
];

process.stdout.write(JSON.stringify(files) + '\n');
