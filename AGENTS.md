# Working on Lamplighter

The one command that starts the site against Nile:

```sh
npm install && npm run dev
```

No keys and no wallet are needed: guests can write on The Wall and ring The Bell.

## Checks

| Command | What | Needs |
| --- | --- | --- |
| `npm test` | compiles the contracts, then every rule and every refusal | Node 22.18 |
| `npm run build` | types and the static site | Node 22.18 |
| `npm run node`, then `npm run e2e` | the whole story on TRON's own node | Docker |

## Things to know before changing something

- The tests read the compiled contracts in `build/`. `npm test` compiles first, `npx vitest` does not.
- `web/src/abi.ts` is written by `npm run compile`. It is in the repository so that the site builds
  without a compiler.
- The contracts need TRON's own compiler. `tools/compile.ts` downloads it once and checks its hash.
- `test/tron.ts` models TRON's staking on a plain EVM. When java-tron and the model disagree, java-tron
  is right: fix the model and add the case to `tools/e2e.ts`.
- Energy can only be lent to a plain account, and TRON charges a contract's users to the account that
  deployed it. A builder's page must therefore be opened from the account that deployed the contract.
- `tron.burn()` works out what a call would take from the caller, bandwidth included. Every new button
  that sends a transaction has to tell people that number before they sign.
- TypeScript runs in Node without a build step, so only erasable syntax is allowed, and imports carry
  their `.ts`.
- The street on Nile stands. Its addresses are in `web/src/nile.json` and its throwaway keys in
  `.keys/`, a folder that must never be committed. With those keys, `npm run street:nile` turns the
  keeper's new test TRX into light. It builds a second street only if the addresses are empty.
- `npm run hide` lists the notes on The Wall and takes the ones you name off the site. It needs the
  same keys.
- The pictures in `web/public/street` come out of `studio/`: render the passes, then `pack.py`, then
  `pack.js`. The curves in `pack.py` and in the shader have to stay the same.
