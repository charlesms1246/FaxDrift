import { useEffect, useState, type ReactNode } from "react";
import { DISCLAIMER, type Feature } from "./config.ts";
import { Daily, Free, OddOneOut } from "./pages/Free.tsx";
import { Gallery, Roll, Verify } from "./pages/Gallery.tsx";
import { Host } from "./pages/Host.tsx";
import { Account } from "./pages/Account.tsx";
import { Community } from "./pages/Community.tsx";
import { Leaderboard } from "./pages/Leaderboard.tsx";
import { About, Events } from "./pages/Misc.tsx";
import { RoomPage } from "./pages/Room.tsx";
import { useGame, useUnlocked } from "./ui/shared.tsx";

const NAV = [["#/", "Free join"], ["#/events", "Events"], ["#/host", "Host"], ["#/gallery", "Prints"], ["#/account", "Account"]] as const;

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const onChange = () => { setHash(location.hash); window.scrollTo(0, 0); };
    addEventListener("hashchange", onChange);
    return () => removeEventListener("hashchange", onChange);
  }, []);
  return hash;
}

/** A locked screen cannot be reached by typing its address either. */
function Unlocked({ feature, children }: { feature: Feature; children: ReactNode }) {
  return useUnlocked(feature) ? <>{children}</> : <Events />;
}

function Page({ path, params }: { path: string; params: URLSearchParams }) {
  const [, section = "", id = ""] = path.split("/");
  const numeric = /^\d{1,20}$/.test(id) ? id : null;
  if (section === "events") return <Events />;
  if (section === "host") return <Host preset={params.get("preset") ?? ""} code={params.get("code") ?? ""} />;
  if (section === "daily") return <Unlocked feature="daily"><Daily /></Unlocked>;
  if (section === "odd") return <Unlocked feature="oddOneOut"><OddOneOut /></Unlocked>;
  if (section === "leaderboard") return <Unlocked feature="leaderboard"><Leaderboard /></Unlocked>;
  if (section === "community") return <Unlocked feature="community"><Community code={params.get("code") ?? ""} /></Unlocked>;
  if (section === "gallery") return <Gallery />;
  if (section === "account") return <Account />;
  if (section === "about") return <About />;
  if (section === "room" && numeric) return <RoomPage key={numeric} id={numeric} params={params} />;
  if (section === "roll" && numeric) return <Roll key={numeric} id={numeric} />;
  if (section === "verify" && numeric) return <Verify key={numeric} id={numeric} />;
  return <Free />;
}

export function App() {
  const game = useGame();
  const hash = useHash();
  const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
  return (
    <>
      <header className="top">
        <a href="#/" className="logo">FAX&nbsp;DRIFT</a>
        {game.mode === "practice" && <span className="stamp">practice line</span>}
      </header>
      <main><Page path={path} params={new URLSearchParams(query)} /></main>
      <nav>{NAV.map(([href, label]) => <a key={href} href={href} aria-current={(hash || "#/") === href ? "page" : undefined}>{label}</a>)}</nav>
      <footer>{DISCLAIMER} <a href="#/about">About</a></footer>
    </>
  );
}
