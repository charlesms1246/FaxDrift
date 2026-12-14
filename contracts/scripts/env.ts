import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";

/** Keys live outside the repository; real environment variables take precedence. */
export function deployEnv(): Record<string, string | undefined> {
  try {
    return { ...parseEnv(readFileSync(join(homedir(), ".faxdrift", "sepolia.env"), "utf8")), ...process.env };
  } catch {
    return process.env;
  }
}
