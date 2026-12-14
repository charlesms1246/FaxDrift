import { Button } from "../components/ui/button.tsx";
import { useState, type FormEvent } from "react";
import { parseAmount } from "../game/amount.ts";
import type { Address } from "../game/types.ts";
import { money, Oops, useAction, useGame, useUnlocked, Wait } from "./shared.tsx";

/** A tip for one page's author, paid by the wallet. Nothing shows for your own pages or unsent ones. */
export function Tip({ to }: { to: string }) {
  const game = useGame();
  const unlocked = useUnlocked("tips");
  const { stage, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("1");
  const [sent, setSent] = useState<bigint | null>(null);
  const me = game.player();
  if (!unlocked || !game.live || !me || !/^0x[0-9a-fA-F]{40}$/.test(to) || /^0x0{40}$/.test(to) || to === me) return null;
  const units = parseAmount(amount);

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!units) return;
    void run(async (p) => { await game.live!.tip(to as Address, units, p); setSent(units); setOpen(false); });
  };

  if (stage) return <Wait stage={stage} />;
  return (
    <div className="panel">
      {!open && <Button variant="outline" size="sm" onClick={() => { setSent(null); setOpen(true); }}>Tip the author</Button>}
      {open && (
        <form className="panel" onSubmit={send}>
          <label>cUSDT<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <p><small>To <code>{to}</code> from your wallet; you pay the gas. That you tipped is public, the amount is not.</small></p>
          <Button disabled={!units}>{units ? `Send ${money(units)}` : "Enter an amount"}</Button>
          <Button variant="outline" type="button" onClick={() => setOpen(false)}>Cancel</Button>
        </form>
      )}
      {sent !== null && <p>Sent {money(sent)}.</p>}
      <Oops error={error} />
    </div>
  );
}
