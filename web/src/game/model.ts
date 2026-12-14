export const MODEL_CONSENT = "Let bots read drawings with a hosted model (drawings leave the game before the print; the provider may keep them)";
export const MODEL_NOTICE = "Bots in this room read drawings with a hosted model. Drawings leave the game before the print, and the provider may keep them.";

/** Rooms created in this tab whose opt-in the server turned down. */
export const modelFailed = new Set<string>();
