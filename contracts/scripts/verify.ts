import { readFileSync } from "node:fs";
import { join } from "node:path";
import { artifacts, network } from "hardhat";

const SOURCIFY = "https://sourcify.dev/server/v2";

/** The compiler input of the artifact's own build, so the verifier rebuilds exactly the same code. */
async function buildFor(name: string) {
  const { sourceName } = await artifacts.readArtifact(name);
  const info = await artifacts.getBuildInfo(`${sourceName}:${name}`);
  if (!info) throw new Error(`no build for ${name}; compile first`);
  return { stdJsonInput: info.input, compilerVersion: info.solcLongVersion, contractIdentifier: `${sourceName}:${name}` };
}

async function verify(chainId: number, name: string, address: string) {
  const res = await fetch(`${SOURCIFY}/verify/${chainId}/${address}`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "faxdrift-verify" },
    body: JSON.stringify(await buildFor(name)),
  });
  const body = await res.json();
  if (res.status === 409) return console.log(name, address, "already verified");
  if (!res.ok) throw new Error(`${name}: ${res.status} ${JSON.stringify(body)}`);
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const job = await (await fetch(`${SOURCIFY}/verify/${body.verificationId}`)).json();
    if (!job.isJobCompleted) continue;
    if (job.error) throw new Error(`${name}: ${job.error.message ?? job.error.customCode}`);
    return console.log(name, address, job.contract?.match);
  }
  throw new Error(`${name}: verification timed out`);
}

async function main() {
  const chainId = network.config.chainId!;
  const record = JSON.parse(readFileSync(join(__dirname, "../deployments", `${network.name}.json`), "utf8"));
  const targets: [string, string][] = [
    ...Object.entries(record.libraries as Record<string, string>),
    ["FaxDrift", record.address],
    ["StakedRooms", record.stakedRooms],
  ];
  for (const [name, address] of targets) await verify(chainId, name, address);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
