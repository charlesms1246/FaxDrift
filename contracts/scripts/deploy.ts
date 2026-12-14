import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ethers, network } from "hardhat";
import { deployEnv } from "./env";
import { deployFaxDrift } from "./lib";

const CUSDT = "0x4E7B06D78965594eB5EF5414c357ca21E1554491";
const RATE_PER_POINT = 100_000n; // 0.1 cUSDT
const DAILY_BUDGET = 20_000_000n; // 20 cUSDT a day for everyone
const PLAYER_DAILY_CAP = 2_000_000n; // 2 cUSDT a day each
const TREASURY = 1_000_000_000n; // 1,000 cUSDT
const POOL_LENGTH = 5;
const DAILY_TURNS = 3;
const ROOM_FEE = 1_000_000n; // 1 cUSDT past the free daily rooms

async function dictionaryHash(): Promise<string> {
  // the shared package is ESM; load it natively instead of through the CommonJS loader
  const load = new Function("url", "return import(url)") as (url: string) => Promise<any>;
  const shared = await load(pathToFileURL(join(__dirname, "../../shared/src/dictionary.ts")).href);
  return shared.buildDictionary().hash;
}

/** Sepolia uses the public cUSDT mock; a local chain gets a test token of its own. */
async function rewardToken() {
  if (network.config.chainId === 11155111) return CUSDT;
  const token = await (await ethers.getContractFactory("MockToken")).deploy();
  await token.waitForDeployment();
  return token.getAddress();
}

async function fundTreasury(game: string, token: string) {
  if (token !== CUSDT) {
    const mock = await ethers.getContractAt("MockToken", token);
    await (await mock.mint(game, TREASURY)).wait();
    return;
  }
  // mint test USDT and wrap it straight into the game
  const [deployer] = await ethers.getSigners();
  const wrapper = await ethers.getContractAt(
    ["function underlying() view returns (address)", "function wrap(address to, uint256 amount)"],
    CUSDT,
  );
  const usdt = await ethers.getContractAt(
    ["function mint(address to, uint256 amount)", "function approve(address spender, uint256 amount) returns (bool)"],
    await wrapper.getFunction("underlying")(),
  );
  await (await usdt.getFunction("mint")(deployer!.address, TREASURY)).wait();
  await (await usdt.getFunction("approve")(CUSDT, TREASURY)).wait();
  await (await wrapper.getFunction("wrap")(game, TREASURY)).wait();
}

/** Addresses only; the keys are read and dropped here. */
function botAddresses(): string[] {
  const env = deployEnv();
  return (env.BOT_PRIVATE_KEYS ?? env.BOT_PRIVATE_KEY ?? "")
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean)
    .map((key) => new ethers.Wallet(key).address);
}

async function main() {
  // FHE calls from a script need a running node; the in-process network only serves tests
  if (network.name === "hardhat") throw new Error("use --network localhost or --network sepolia");
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("no deployer key: set DEPLOYER_PRIVATE_KEY");
  if ((await ethers.provider.getBalance(deployer.address)) === 0n) throw new Error(`fund ${deployer.address} first`);

  const hash = await dictionaryHash();
  const token = await rewardToken();
  const { game, libraries } = await deployFaxDrift(token, RATE_PER_POINT, DAILY_BUDGET, PLAYER_DAILY_CAP);
  const address = await game.getAddress();
  const record = {
    address,
    libraries,
    constructorArgs: [token, ...[RATE_PER_POINT, DAILY_BUDGET, PLAYER_DAILY_CAP].map(String)],
    dictHash: hash,
    stakedRooms: "",
    block: (await game.deploymentTransaction()!.wait())!.blockNumber,
  };
  // written before the setup transactions so a failure there never loses the address
  const dir = join(__dirname, "../deployments");
  mkdirSync(dir, { recursive: true });
  const save = () => writeFileSync(join(dir, `${network.name}.json`), `${JSON.stringify(record, null, 2)}\n`);
  save();
  console.log("FaxDrift", address);

  const staking = await (await ethers.getContractFactory("StakedRooms")).deploy(address, token);
  await staking.waitForDeployment();
  record.stakedRooms = await staking.getAddress();
  save();
  await (await game.setStakedRooms(record.stakedRooms)).wait();
  console.log("StakedRooms", record.stakedRooms);

  await (await game.createPool(POOL_LENGTH, hash)).wait(); // pool 0: free join
  await (await game.createModePool(POOL_LENGTH, hash, DAILY_TURNS, true)).wait(); // pool 1: daily roll
  await (await game.createFanPool(hash, DAILY_TURNS)).wait(); // pool 2: odd one out
  const curator = deployEnv().KEEPER_ADDRESS;
  if (curator) await (await game.setCurator(curator)).wait();
  await (await game.setRoomFee(ROOM_FEE)).wait();
  for (const bot of botAddresses()) {
    await (await game.setBot(bot, true)).wait();
    console.log("bot", bot);
  }
  await fundTreasury(address, token);
  console.log("treasury funded");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
