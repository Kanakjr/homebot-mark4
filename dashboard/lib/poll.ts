/** Asking again and again, only while somebody can see the answer. A plain function, so it can be tested. */

export interface Page {
  hidden: () => boolean;
  /** Hears every change between hidden and shown; returns how to stop hearing. */
  onChange: (tell: () => void) => () => void;
}

export const thisPage: Page = {
  hidden: () => document.visibilityState === "hidden",
  onChange: (tell) => {
    document.addEventListener("visibilitychange", tell);
    return () => document.removeEventListener("visibilitychange", tell);
  },
};

/**
 * Runs `run` now, then every `ms` while the page is shown, and at once when it is shown again. With `ms` 0 it runs
 * only now and on return. Never use it for anything that has to happen on a hidden page, such as an alarm.
 */
export function pollWhileShown(run: () => unknown, ms: number, { now = true, page = thisPage }: { now?: boolean; page?: Page } = {}): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const pause = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const go = () => {
    pause();
    if (ms > 0 && !page.hidden()) timer = setInterval(run, ms);
  };
  if (now) run();
  go();
  const stop = page.onChange(() => {
    if (!page.hidden()) run();
    go();
  });
  return () => {
    stop();
    pause();
  };
}
