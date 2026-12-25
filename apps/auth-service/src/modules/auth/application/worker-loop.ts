/** Repeats `once` while it reports work, then pauses; `stop` wakes the pause. */
export function workerLoop(options: {
  name: string;
  /** `true` = something was processed, ask again immediately. */
  once: () => Promise<boolean>;
  onError: () => void;
  pauseMs: number;
}) {
  let stopping = false;
  let running: Promise<void> | undefined;
  let wake: (() => void) | undefined;
  function pause() {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        wake = undefined;
        resolve();
      }, options.pauseMs);
      wake = () => {
        clearTimeout(timer);
        wake = undefined;
        resolve();
      };
    });
  }
  return {
    start() {
      if (running) throw new Error(`${options.name} already started`);
      running = (async () => {
        while (!stopping) {
          try {
            if (await options.once()) continue;
          } catch {
            options.onError();
          }
          if (!stopping) await pause();
        }
      })();
    },
    async stop() {
      stopping = true;
      wake?.();
      await running;
    },
  };
}
