'use strict';

/**
 * Dependency-inversion hook so L4 turn-planner can emit optional diagnostics
 * recordings when L5 diagnostics/planner-replay registers its capture handler,
 * without introducing a compile-time dependency from L4 -> L5.
 */

let captureImpl = (run, input) => run(input);

function registerPlannerCapture(fn) {
  if (typeof fn === 'function') captureImpl = fn;
}

function maybeCapturePlanner(run, input) {
  return captureImpl(run, input);
}

module.exports = { registerPlannerCapture, maybeCapturePlanner };
