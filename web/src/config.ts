/** Phase-2 features stay visible but locked until their flag is turned on. */
export const FEATURES = {
  events: false,
  leaderboard: false,
  staked: false,
  paidRooms: false,
  ports: false,
} as const;
export type Feature = keyof typeof FEATURES;

export const DISCLAIMER = "This project is not audited, endorsed or operated by Zama. Use at your own risk.";
