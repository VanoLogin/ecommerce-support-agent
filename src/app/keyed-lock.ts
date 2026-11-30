/** Runs work that shares a key one at a time, e.g. turns of the same conversation. */

export interface KeyedLock {
  /** Waits for earlier holders of the key and returns the function that releases it. */
  acquire(key: string): Promise<() => void>;
}

export function createKeyedLock(): KeyedLock {
  const tails = new Map<string, Promise<void>>();

  return {
    async acquire(key) {
      const previous = tails.get(key) ?? Promise.resolve();
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const tail = previous.then(() => held);
      tails.set(key, tail);
      await previous;
      return () => {
        release();
        if (tails.get(key) === tail) tails.delete(key);
      };
    },
  };
}
