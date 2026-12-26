/** How hard the dashboard works for a camera. Plain functions, so they can be tested without a browser. */

const MINUTE = 60_000;
/** A still picture that neither arrives nor fails is given up, so the next one can be asked for. */
export const FRAME_TIMEOUT = 10_000;
/** A live connection nobody looks at is closed after this long. */
export const HIDDEN_GRACE = 30_000;

/** The wait before the next try at live video: 6 s, 12 s, 24 s, 48 s, then once a minute. */
export function retryWait(failures: number): number {
  return Math.min(MINUTE, 6_000 * 2 ** failures);
}

/**
 * The wait before the next still picture. Pictures that stand in for video come twice a second, but not all
 * night: less often when nobody has touched the page for a while, and much less when none arrive.
 */
export function frameWait(every: number, misses: number, quietMs: number): number {
  const paced = quietMs >= 15 * MINUTE ? Math.max(every, 5_000) : quietMs >= 5 * MINUTE ? Math.max(every, 2_000) : every;
  if (misses <= 2) return paced;
  return Math.max(paced, misses > 30 ? 30_000 : 5_000);
}

export interface Timers {
  now: () => number;
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const realTimers: Timers = {
  now: () => Date.now(),
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface Frame {
  cancel: () => void;
}

export interface StillsOptions {
  every: number;
  /** Starts one picture and says how it ended. */
  load: (done: (ok: boolean) => void) => Frame;
  /** After each picture, with the number that failed in a row. */
  told: (ok: boolean, misses: number) => void;
  timers?: Timers;
}

/** Asks for one picture after the other, never two at a time. */
export function startStills({ every, load, told, timers = realTimers }: StillsOptions) {
  let over = false;
  let misses = 0;
  let touched = timers.now();
  let next: unknown = null;
  let limit: unknown = null;
  let frame: Frame | null = null;

  const ask = () => {
    next = null;
    let answered = false;
    const done = (ok: boolean) => {
      if (over || answered) return;
      answered = true;
      timers.clear(limit);
      frame = null;
      misses = ok ? 0 : misses + 1;
      told(ok, misses);
      next = timers.set(ask, frameWait(every, misses, timers.now() - touched));
    };
    limit = timers.set(() => {
      frame?.cancel();
      done(false);
    }, FRAME_TIMEOUT);
    const started = load(done);
    if (!answered) frame = started;
  };
  ask();

  return {
    /** Somebody is using the page: back to the full pace, at once if it had slowed. */
    touch() {
      const slowed = frameWait(every, misses, timers.now() - touched) > frameWait(every, misses, 0);
      touched = timers.now();
      if (!slowed || next === null) return;
      timers.clear(next);
      ask();
    },
    stop() {
      over = true;
      timers.clear(next);
      timers.clear(limit);
      frame?.cancel();
    },
  };
}
