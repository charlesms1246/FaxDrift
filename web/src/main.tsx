import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { FakeGame } from "./game/fake.ts";
import { GameContext } from "./ui/shared.tsx";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <GameContext.Provider value={new FakeGame()}><App /></GameContext.Provider>
  </StrictMode>,
);
