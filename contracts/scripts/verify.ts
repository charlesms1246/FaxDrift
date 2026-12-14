import { readFileSync } from "node:fs";
import { join } from "node:path";
import { network, run } from "hardhat";

async function main() {
  const file = join(__dirname, "../deployments", `${network.name}.json`);
  const { address, libraries, constructorArgs, stakedRooms } = JSON.parse(readFileSync(file, "utf8"));
  for (const [name, lib] of Object.entries(libraries)) {
    await run("verify:verify", { address: lib, contract: `contracts/libs/${name}.sol:${name}` });
  }
  const { RoomLib, PoolLib, PrintLib } = libraries;
  await run("verify:verify", {
    address,
    constructorArguments: constructorArgs,
    libraries: { RoomLib, PoolLib, PrintLib },
  });
  await run("verify:verify", { address: stakedRooms, constructorArguments: [address, constructorArgs[0]] });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
