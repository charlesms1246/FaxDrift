import { useEffect, useState } from "react";
import { DISCLAIMER } from "./config.ts";
import { Free } from "./pages/Free.tsx";
import { Gallery, Roll, Verify } from "./pages/Gallery.tsx";
import { Host } from "./pages/Host.tsx";
import { About, Account, Events } from "./pages/Misc.tsx";
import { RoomPage } from "./pages/Room.tsx";
import { useGame } from "./ui/shared.tsx";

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

function Page({ path, params }: { path: string; params: URLSearchParams }) {
  const [, section = "", id = ""] = path.split("/");
  const numeric = /^\d{1,20}$/.test(id) ? id : null;
  if (section === "events") return <Events />;
  if (section === "host") return <Host />;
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
