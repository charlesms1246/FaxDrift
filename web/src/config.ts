/** Phase-2 features stay visible but locked until their flag is turned on. */
export const FEATURES = {
  daily: true,
  streak: true,
  leaderboard: true,
  staked: true,
  paidRooms: true,
  teamRelay: true,
  tips: true,
  community: true,
  oddOneOut: true,
  lossyFax: true,
  communityPrompts: true,
  badges: false,
  seasonPrizes: false,
  notifications: false,
  drawingProof: false,
} as const;

/** Features that move tokens or need the relayer's index; locked on the practice line. */
export const LIVE_ONLY: ReadonlySet<string> = new Set(["daily", "leaderboard", "staked", "paidRooms", "teamRelay", "tips", "community", "oddOneOut", "communityPrompts"]);
export type Feature = keyof typeof FEATURES;

export const DISCLAIMER = "This project is not audited, endorsed or operated by Zama. Use at your own risk.";
