import { CfError, type FrameRate, TICKS_PER_SECOND } from '@cuttingfloor/schema';

/** Ticks in one frame at `fps`. Rates are validated to divide the tick rate exactly. */
export function ticksPerFrame(fps: FrameRate): number {
  const t = (TICKS_PER_SECOND * fps.den) / fps.num;
  if (!Number.isInteger(t)) {
    throw new CfError('bad_request', `Unsupported frame rate ${fps.num}/${fps.den}`);
  }
  return t;
}

export function framesToTicks(frames: number, fps: FrameRate): number {
  return frames * ticksPerFrame(fps);
}

/** Nearest frame. Positions are frame-aligned unless the sequence rate changed since. */
export function ticksToFrames(ticks: number, fps: FrameRate): number {
  return Math.round(ticks / ticksPerFrame(fps));
}

export function secondsToTicks(seconds: number): number {
  return Math.round(seconds * TICKS_PER_SECOND);
}

export function ticksToSeconds(ticks: number): number {
  return ticks / TICKS_PER_SECOND;
}

/** The frame at `fps` a time in seconds lands on: the nearest one. */
export function frameAt(seconds: number, fps: FrameRate): number {
  return Math.round((seconds * fps.num) / fps.den);
}

/**
 * A frame position as seconds, to 6 places: what tools show. Sent back, it lands on the same
 * frame (6 places is well under half a frame at any rate a sequence takes).
 */
export function frameSeconds(frames: number, fps: FrameRate): number {
  return Math.round(((frames * fps.den) / fps.num) * 1e6) / 1e6;
}

/** Ticks as seconds to 6 places, for times that are not frame positions (media lengths). */
export function ticksToShownSeconds(ticks: number): number {
  return Math.round((ticks / TICKS_PER_SECOND) * 1e6) / 1e6;
}
