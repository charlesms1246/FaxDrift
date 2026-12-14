/** Runs a background task on a timer. A failed pass is logged and retried next time, never fatal. */
export function every(ms: number, label: string, task: () => Promise<unknown>): NodeJS.Timeout {
  return setInterval(() => {
    Promise.resolve()
      .then(task)
      .catch((e) => console.error(`${label} failed:`, (e as { shortMessage?: string }).shortMessage ?? e));
  }, ms);
}
