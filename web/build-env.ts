/**
 * A production site must not take its contract or its RPC endpoint from the relayer, so both are fixed
 * when it is built.
 */
export function checkBuildEnv(env: Record<string, string | undefined>) {
  const problems: string[] = [];
  if (!/^0x[0-9a-fA-F]{40}$/.test(env.VITE_CONTRACT ?? "")) problems.push("VITE_CONTRACT (the game contract address)");
  if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(env.VITE_RPC_URL ?? "")) problems.push("VITE_RPC_URL (an https RPC endpoint)");
  if (problems.length) throw new Error(`A production build needs ${problems.join(" and ")}`);
}
