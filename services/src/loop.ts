/** Runs a background task on a timer. A failed pass is logged and retried next time, never fatal. */
export function every(ms: number, label: string, task: () => Promise<unknown>): NodeJS.Timeout {
  return setInterval(() => {
    Promise.resolve()
      .then(task)
      .catch((e) => console.error(`${label} failed:`, (e as { shortMessage?: string }).shortMessage ?? e));
  }, ms);
}

/** Fails a call that never answers, so one stuck request cannot stop the loop that made it. */
export function withTimeout<T>(ms: number, label: string, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
