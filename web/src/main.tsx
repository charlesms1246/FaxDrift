import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { FakeGame } from "./game/fake.ts";
import type { Game } from "./game/types.ts";
import { GameContext } from "./ui/shared.tsx";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
const relayer = import.meta.env.VITE_RELAYER_URL;
const practice = !relayer || new URLSearchParams(location.search).has("practice");

async function load(): Promise<Game> {
  if (practice) return new FakeGame();
  const { connectChain } = await import("./game/connect.ts");
  const { VITE_CONTRACT: contract, VITE_DEPLOY_BLOCK: block, VITE_RPC_URL: rpcUrl } = import.meta.env;
  const game = await connectChain({ relayerUrl: relayer!, contract, rpcUrl, deployBlock: BigInt(block || 0) });
  // A returning player is picked up without a prompt, but never at the cost of a blank screen.
  await Promise.race([game.resume().catch(() => {}), new Promise((done) => setTimeout(done, 2500))]);
  return game;
}

root.render(<p className="oops" role="status">Warming up the line...</p>);

load().then(
  (game) => root.render(
    <StrictMode>
      <GameContext.Provider value={game}><App /></GameContext.Provider>
    </StrictMode>,
  ),
  () => root.render(<p className="oops">The line is down. <a href="?practice">Play the practice line</a> or reload to retry.</p>),
);
