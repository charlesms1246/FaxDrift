import { useEffect, useState, type ReactNode } from "react";
import { IdCard, Play, SquarePen, Trophy } from "lucide-react";
import { DISCLAIMER, type Feature } from "./config.ts";
import { Daily, Free, OddOneOut } from "./pages/Free.tsx";
import { Gallery, Roll, Verify } from "./pages/Gallery.tsx";
import { Host } from "./pages/Host.tsx";
import { Account } from "./pages/Account.tsx";
import { Community } from "./pages/Community.tsx";
import { Leaderboard } from "./pages/Leaderboard.tsx";
import { About, Events } from "./pages/Misc.tsx";
import { RoomPage } from "./pages/Room.tsx";
import { SKIP_EVENT, TickerContext, useUnlocked, type Note } from "./ui/shared.tsx";
import { X } from "lucide-react";
import { Btn, Plate, Wordmark } from "./ui/kit.tsx";
import { ConnectButton, FheChip, Status } from "./ui/Status.tsx";

const NAV = [
  { href: "#/", label: "Play", icon: Play, sections: ["", "daily", "odd", "room", "roll", "verify"] },
  { href: "#/leaderboard", label: "Ranks", icon: Trophy, sections: ["leaderboard"] },
  { href: "#/host", label: "Create", icon: SquarePen, sections: ["host", "events", "community"] },
  { href: "#/account", label: "Account", icon: IdCard, sections: ["account", "gallery", "about"] },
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

/** The message plate in the base bar. */
function Ticker({ note }: { note: Note | null }) {
  return (
    <div className="ticker screen" role="status">
      <span className="msg">{note?.text ?? "Only the next player can read your page."}</span>
      {note?.skippable && (
        <span className="skip-slot">
          <Btn tone="steel" onClick={() => dispatchEvent(new Event(SKIP_EVENT))}><X aria-hidden="true" />Skip</Btn>

        </span>
      )}
    </div>
  );
}

export function App() {
  const hash = useHash();
  const [note, setNote] = useState<Note | null>(null);
  const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
  const section = path.split("/")[1] ?? "";
  return (
    <TickerContext.Provider value={setNote}>
      <div className="cabinet">
        <header className="topbar unit">
          <Wordmark />
          <FheChip />
          <ConnectButton small />
        </header>
        <div className="rail">
          <nav aria-label="Main" className="unit">
            <Plate>Command</Plate>
            <ul className="screen cmd">
              {NAV.map(({ href, label, icon: Icon, sections }) => (
                <li key={href}>
                  <a href={href} className="tab" aria-current={(sections as readonly string[]).includes(section) ? "page" : undefined}>
                    <Icon aria-hidden="true" /><span>{label}</span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <Status />
        </div>
        <main><Page path={path} params={new URLSearchParams(query)} /></main>
        <footer className="base">
          <div className="legal unit"><p className="disclaimer">{DISCLAIMER}</p></div>
          <Ticker note={note} />
          <div className="brand unit"><Wordmark /></div>
        </footer>
      </div>
    </TickerContext.Provider>
  );
}
