const PREVIEW_INTERVAL_MS = 1000 / 30;
const PAUSE_AFTER_MS = 30000;

/**
 * How long to wait between idle preview frames. The full scene costs as much as a benchmark, so rendering it
 * while nobody is looking heats the chip before the next run.
 */
export function idleFrameIntervalMs({ modalOpen, recording, interacting, msSinceInput }) {
  if (modalOpen) return Infinity;
  if (recording || interacting) return 0;
  return msSinceInput > PAUSE_AFTER_MS ? Infinity : PREVIEW_INTERVAL_MS;
}
