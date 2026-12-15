import { useEffect, useState, type ReactNode } from "react";
import { CircleUser, Layers, PlusSquare, Trophy } from "lucide-react";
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
import { Badge } from "./components/ui/badge.tsx";

const NAV = [
  { href: "#/", label: "Play", icon: Layers, sections: ["", "daily", "odd", "room", "roll", "verify"] },
  { href: "#/leaderboard", label: "Ranks", icon: Trophy, sections: ["leaderboard"] },
  { href: "#/host", label: "Create", icon: PlusSquare, sections: ["host", "events", "community"] },
  { href: "#/account", label: "Account", icon: CircleUser, sections: ["account", "gallery", "about"] },
] as const;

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
  const game = useGame();
  const hash = useHash();
  const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
  const section = path.split("/")[1] ?? "";
  return (
    <div className="shell">
      <nav aria-label="Main">
        <a href="#/" className="logo"><img src="/icon.svg" alt="" width="32" height="32" />Fax Drift</a>
        {NAV.map(({ href, label, icon: Icon, sections }) => (
          <a key={href} href={href} className="tab" aria-current={(sections as readonly string[]).includes(section) ? "page" : undefined}>
            <Icon aria-hidden="true" />{label}
          </a>
        ))}
        <p className="disclaimer">{DISCLAIMER}</p>
      </nav>
      <div className="view">
        {game.mode === "practice" && (
          <p className="mode"><Badge variant="secondary">Practice line</Badge> Bots answer; nothing leaves this tab. {import.meta.env.VITE_RELAYER_URL && <a href="./">Go live</a>}</p>
        )}
        <header><a href="#/" className="marquee"><img src="/icon.svg" alt="" width="28" height="28" />Fax Drift</a></header>
        <main><Page path={path} params={new URLSearchParams(query)} /></main>
        <footer>{DISCLAIMER}</footer>
      </div>
    </div>
  );
}
