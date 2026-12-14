import type { Room, RoomStatus } from "../game/types.ts";
import { money, Oops, useAction, useGame, useLoad, Wait } from "./shared.tsx";

export function PayPanel({ id, status, host, onDone }: { id: string; status: RoomStatus; host: boolean; onDone: () => void }) {
  const live = useGame().live!;
  const { stage, error, run } = useAction();
  if (!host) return <p>Waiting for the host to pay for this room.</p>;
  if (stage) return <Wait stage={stage} />;
  return (
    <section className="sheet">
      <p>You have used today's free rooms. This one opens once your wallet pays {money(status.fee)}. You pay the gas for this step.</p>
      <button className="primary" onClick={() => run(async (p) => { await live.payRoom(id, p); onDone(); })}>
        {status.paymentPending ? "Finish the payment" : `Pay ${money(status.fee)}`}
      </button>
      <Oops error={error} />
    </section>
  );
}

export function StakePanel({ id, secret, room, onDone }: { id: string; secret: string; room: Room; onDone: () => void }) {
  const live = useGame().live!;
  const { stage, error, run } = useAction();
  const table = useLoad(() => live.stakedTable(id), [id], 5000);
  if (stage) return <Wait stage={stage} />;
  const t = table.data;
  if (!t) return <Oops error={table.error} />;
  const act = (action: (progress: (s: string) => void) => Promise<void>) =>
    run(async (p) => { await action(p); table.reload(); onDone(); });
  const stale = t.open && !room.started && Date.now() / 1000 > t.createdAt + 86400;
  return (
    <section className="sheet panel">
      <p><strong>Staked room:</strong> {money(t.stake)} per seat. The highest relay score takes the pot.</p>
      <p className="warn">Nothing stops one person holding several seats or players colluding.</p>
      {t.open && !room.started && !t.seated && (
        <button className="primary" onClick={() => act((p) => live.stake(id, secret, p))}>
          {t.pending ? "Finish your stake" : `Stake ${money(t.stake)} and sit down`}
        </button>
      )}
      {t.open && t.seated && room.finished && <button className="primary" onClick={() => act((p) => live.settleStake(id, p))}>Settle the pot</button>}
      {stale && <button onClick={() => act((p) => live.cancelStake(id, p))}>Never filled: cancel and refund</button>}
      {t.owed > 0n && <button className="primary" onClick={() => act((p) => live.claimStake(id, p))}>Claim {money(t.owed)}</button>}
      {!t.open && t.owed === 0n && <p>This table is closed. Winnings and refunds are sent to wallets automatically.</p>}
      <Oops error={error} />
    </section>
  );
}
