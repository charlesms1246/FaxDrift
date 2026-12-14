import { ethers } from "hardhat";

export const LIBS = ["CardLib", "RoomLib", "PoolLib", "PrintLib", "RewardLib"] as const;

/** Deploys the linked libraries (dependencies first) and the game. */
export async function deployFaxDrift(
  token: string,
  ratePerPoint: bigint,
  dailyBudget: bigint,
  playerDailyCap: bigint,
) {
  const libraries: Record<string, string> = {};
  const deploy = async (name: string, needs: string[]) => {
    const factory = await ethers.getContractFactory(name, {
      libraries: Object.fromEntries(needs.map((n) => [n, libraries[n]!])),
    });
    const lib = await factory.deploy();
    await lib.waitForDeployment();
    libraries[name] = await lib.getAddress();
  };
  await deploy("CardLib", []);
  await deploy("RoomLib", ["CardLib"]);
  await deploy("PoolLib", ["CardLib"]);
  await deploy("PrintLib", ["PoolLib"]);
  await deploy("RewardLib", []);
  const links = { RoomLib: libraries.RoomLib!, PoolLib: libraries.PoolLib!, PrintLib: libraries.PrintLib!, RewardLib: libraries.RewardLib! };
  const factory = await ethers.getContractFactory("FaxDrift", { libraries: links });
  const game = await factory.deploy(token, ratePerPoint, dailyBudget, playerDailyCap);
  await game.waitForDeployment();
  return { game, libraries };
}
