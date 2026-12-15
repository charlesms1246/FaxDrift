import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Play, SquarePen, Trophy, User } from "lucide-react";
import { DISCLAIMER, type Feature } from "./config.ts";
import { Daily, Free, OddOneOut } from "./pages/Free.tsx";
import { Gallery, Roll, Verify } from "./pages/Gallery.tsx";
import { Host } from "./pages/Host.tsx";
import { Account } from "./pages/Account.tsx";
import { Community } from "./pages/Community.tsx";
import { Leaderboard } from "./pages/Leaderboard.tsx";
import { About } from "./pages/Misc.tsx";
import { RoomPage } from "./pages/Room.tsx";
import { useUnlocked } from "./ui/shared.tsx";
import { FaxGlyph, Round } from "./ui/kit.tsx";
import { Backdrop } from "./ui/Backdrop.tsx";
import { KeyHelp, KeyHints } from "./ui/Help.tsx";
import { useKeys } from "./ui/keys.ts";
import { ConnectButton } from "./ui/Status.tsx";

const NAV = [
  { href: "#/", label: "Play", icon: Play, sections: ["", "daily", "odd", "room", "roll", "verify"] },
  { href: "#/leaderboard", label: "Ranks", icon: Trophy, sections: ["leaderboard"] },
  { href: "#/host", label: "Create", icon: SquarePen, sections: ["host", "community"] },
  { href: "#/account", label: "Account", icon: User, sections: ["account", "gallery", "about"] },
] as const;

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const onChange = () => setHash(location.hash);
    addEventListener("hashchange", onChange);
    return () => removeEventListener("hashchange", onChange);
  }, []);
  return hash;
}

/** A feature that is not ready cannot be reached by typing its address either. */
function Unlocked({ feature, children }: { feature: Feature; children: ReactNode }) {
  return useUnlocked(feature) ? <>{children}</> : <Free />;
}

function Page({ path, params }: { path: string; params: URLSearchParams }) {
  const [, section = "", id = ""] = path.split("/");
  const numeric = /^\d{1,20}$/.test(id) ? id : null;
  if (section === "host") return <Host preset={params.get("preset") ?? ""} code={params.get("code") ?? ""} />;
  if (section === "daily") return <Unlocked feature="daily"><Daily /></Unlocked>;
  if (section === "odd") return <Unlocked feature="oddOneOut"><OddOneOut /></Unlocked>;
  if (section === "leaderboard") return <Leaderboard />;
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
  const hash = useHash();
  const [help, setHelp] = useState(false);
  const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
  const section = path.split("/")[1] ?? "";
  const home = section === "" || section === "daily" || section === "odd";
  useKeys("none", (a) => {
    if (a.type === "help") { setHelp((v) => !v); return true; }
    if (a.type === "back") {
      if (help) { setHelp(false); return true; }
      if (!home) { history.length > 1 ? history.back() : (location.hash = "#/"); return true; }
    }
    return false;
  });
  return (
    <>
      <Backdrop />
      <div className="app">
        <header className="topbar">
          {home
            ? <a className="round round-ghost round-md" href="#/" aria-label="Fax Drift, home"><FaxGlyph /></a>
            : <Round label="Back" tone="ghost" onClick={() => (history.length > 1 ? history.back() : (location.hash = "#/"))}><ArrowLeft aria-hidden="true" /></Round>}
          <span className="grow" />
          <ConnectButton />
          <a className="round round-ghost round-md" href="#/account" aria-label="Account"><User aria-hidden="true" /></a>
        </header>
        <main><Page path={path} params={new URLSearchParams(query)} /></main>
        <nav aria-label="Main" className="dock">
          {NAV.map(({ href, label, icon: Icon, sections }) => (
            <a key={href} href={href} title={label} aria-label={label} aria-current={(sections as readonly string[]).includes(section) ? "page" : undefined}>
              <Icon aria-hidden="true" />
            </a>
          ))}
        </nav>
        <footer>
          <p className="disclaimer">{DISCLAIMER}</p>
          <KeyHints />
        </footer>
      </div>
      {help && <KeyHelp onClose={() => setHelp(false)} />}
    </>
  );
}
