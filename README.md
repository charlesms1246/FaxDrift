# Fax Drift

A telephone drawing game where **nobody, not even the person who deployed it, can read a page before it is passed to them, or see how a chain drifted until it prints.**

Play: **https://faxdrift.charlesms.dev** (Ethereum Sepolia, Zama Protocol)

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

## The game

You start with a secret prompt: one word picked from a card. The next player draws it. The player after that sees only the drawing and taps one of the 8 words on its card. Nobody types, and you only ever see the page before yours. When the chain is complete the roll prints: the prompt, and how it drifted page by page. Each turn has a 45-second clock. Before connecting a wallet, visitors play a looping set of practice cards.

- **Rooms** of 4 to 12 seats, and **team relay** rooms where two teams race the same hidden prompt.
- **Free join:** a stack of live turns. Swipe to skip, tap to play.
- **Daily Roll, Streak, Odd One Out** (up to 24 readers of one drawing), a weekly leaderboard, and staked rooms.
- **Lossy Fax** (experimental rooms): the drawing is squeezed to 1,024 bits, sent as four FHE values, and rebuilt blurred for the next player.
- **Printed rolls** load from a cache on the game server, checked against the key management service signatures.
- **Community:** rooms that keep their history under a code, a voted prompt for the next day, awards, and private tips.
- **Scoring:** *relay* (your words still hit the original prompt) and *rarity* (you picked a word the other readers of the same drawing did not).
- **No gas, one signature.** You sign once to create a play-only session key. A relayer pays gas and can be revoked at any time.

## For judges

| Criterion | Where to look |
|---|---|
| Gameplay and UX | Open the site, sign once, host a room and leave bots enabled: one person can play a full room |
| Confidentiality | The table below; the game is solved if any of it is public |
| Fairness | Every random draw is `FHE.rand*` on-chain; the Verify page checks each printed roll with no wallet |
| End to end on Sepolia | Verified contracts below; the Prints tab shows rolls decrypted from chain data |
| ERC-7984 | Rewards, host fees and staked rooms use confidential cUSDT, so balances stay private |
| Code quality | `contracts/test`, `services/test`, `shared/test`, `web/test`, and a scripted full room in `services/scripts/e2e.ts` |

## What is encrypted, and why it matters

| Hidden value | Who can read it before the print | If it were public |
|---|---|---|
| Word pages (the picks) | The author and the next player | Copy the original prompt for a perfect score |
| The 8-word card of a drawing | The reader it was dealt to | The answer is visible in the card |
| Which card slots hold the real words | Nobody; the drawer's client applies it blind | Readers would know the right answers |
| Each drawing's AES key | The author and the next player | Anyone could follow the whole chain |
| Other readers' picks | Nobody | Rarity scoring collapses: everyone dodges the others |
| Token balances and stakes | The owner | Wealth and wagers on display |

Drawings are stored as AES-128-CTR sealed bytes in transaction calldata, with the key held on-chain as an encrypted value. A 512x512 image is too large to encrypt pixel by pixel.

In a Lossy Fax room there are no sealed bytes: a small autoencoder running in the browser turns the drawing into a 1,024-bit code held as four `euint256` values. The model is trained with `services/ml/train.py`.

Server-side secrecy does not work here because the operator would see every page. Commit-reveal does not work because it hides a page from the very player who has to see it.

## How it works

1. A player encrypts their picks in the browser and signs a move with their session key.
2. The relayer batches signed moves into `submitBatch`. It can delay a move but cannot read or forge one, and any player can submit directly.
3. Every encrypted input starts with the player's encrypted address. If it does not match the signer, the values are replaced with zero, so a copied ciphertext is useless.
4. The contract grants decryption to exactly the next player. It never branches on an encrypted value.
5. When a chain completes, a keeper requests public decryption and posts the result with `finalize`, which verifies it with `FHE.checkSignatures` before scoring.

## Attacks tried

Covered by tests in `contracts/test`:

- Reading a page that is not yours: decryption is refused.
- Ignoring the card mask when drawing: the real words are lost.
- Replaying another player's encrypted bundle: it becomes zeros.
- Forged, replayed, expired or revoked moves: each fails on its own without blocking the batch.
- Starving a batch of gas to force a false failure: the whole batch reverts.
- Forged decryption results at finalize: rejected.
- Taking a free-join chain twice: never offered again.
- Stakes that were not actually paid: the seat is not granted.
- Copying an invite out of a transaction: it is signed for one player and is useless to anyone else.
- A drawer replacing the words they received with their own: the drawing scores nothing.
- Farming rewards with many accounts: payouts are capped per player and per day, and unpaid rewards stay owed.
- A short reward treasury: nothing is written off; what was not sent can still be claimed.

## Deployment (Sepolia)

| Contract | Address |
|---|---|
| FaxDrift | [`0xDaE9E4d9CDcfFdeA0a0E7b9d16bF26555A7C26aA`](https://sepolia.etherscan.io/address/0xDaE9E4d9CDcfFdeA0a0E7b9d16bF26555A7C26aA) |
| StakedRooms | [`0x50baa7b9E7ec4bf32c36fFD0a6392c33d4B50974`](https://sepolia.etherscan.io/address/0x50baa7b9E7ec4bf32c36fFD0a6392c33d4B50974) |

Sources are verified on Sourcify (exact match), libraries included. Full record: `contracts/deployments/sepolia.json`.

### Measured gas

From one 4-seat room on Sepolia (one scripted player, three bots):

| Move | Gas |
|---|---|
| Create room | 1.28M |
| Join room | 0.82M to 0.83M |
| Submit words | 1.56M |
| Submit drawing, with the next card | 2.40M |
| Submit the last drawing | 1.11M |
| Submit a Lossy Fax code, with the next card (last drawing) | 3.85M (2.21M) |
| Print one chain | 0.92M |
| Finalize four chains | 2.33M |

## Limits

- Who handed you a page is public. Only contents are hidden.
- A player can screenshot what they received, or share it outside the game.
- Skipping a free-join turn still shows you the page.
- `FHE.rand` relies on the threshold of the key management service. It is not a VRF, and the random draws cannot be recomputed by a third party.
- The relayer can delay or censor moves. It cannot read or forge them.
- Rarity needs several readers of one drawing, so it is earned in free join, not in rooms.
- Free join needs a different player at each step and offers only the oldest open chains.
- In a daily pool, after about 32 chains are completed in one day, newer open chains are no longer offered until the day ends.
- Staked rooms cannot stop players colluding, or one person taking several seats.
- The daily reward budget is first come, first served: many accounts can use up a day of it.
- Only the drawer's card is enforced. A drawer can still draw something unrelated.
- A voted community prompt is public, so it earns no relay points.
- A host can allow bots in their room to show drawings, with the card words, to a hosted vision model before the roll prints. A free model provider may log them. It is off unless the host ticks the box, never applies to free join, and needs the operator to set a model key.
- A Lossy Fax drawing loses colour and fine detail, including handwriting.
- The relayer limits how many moves it pays for; a busy day can exhaust its budget.
- The free hosting quota is per account, so it can be farmed with new accounts.
- Not audited.

## Repository

| Folder | Contents |
|---|---|
| `contracts/` | Solidity (FHEVM), tests, deploy and verify scripts |
| `web/` | React app, including a practice mode that needs no wallet |
| `services/` | Relayer, keeper, bots and indexer |
| `shared/` | Stroke format, sealing, move encoding, scoring and the dictionary |

### Run it

Requires Node 22, npm and pnpm.

```sh
(cd shared && pnpm install && pnpm test)
(cd services && pnpm install && pnpm test)
(cd contracts && npm ci && npx hardhat test)
(cd web && npm ci && npm test && npm run dev)
```

A full room against a local node, played by a script and three bots:

```sh
(cd contracts && npx hardhat node)                                  # first terminal
(cd contracts && npx hardhat run scripts/deploy.ts --network localhost)
cd services
CONTRACT=$(node -p 'require("../contracts/deployments/localhost.json").address') \
  node --experimental-strip-types scripts/e2e.ts
```

To host the relayer, see `services/deploy`. Keys are read from environment variables and are never stored in the repository.

## Credits

Bot drawings, and the training data of the Lossy Fax model, come from the [Quick, Draw! dataset](https://github.com/googlecreativelab/quickdraw-dataset) by Google, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), converted to the game's stroke format.
