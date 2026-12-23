import { type Hex, keccak256, toBytes } from "viem";
import { ChainError, type Signer, type Tron } from "./tron.ts";

// People who only want to look need no wallet. The street has a few guest accounts whose keys anybody can work out
// from this file. They own a millionth of a TRX each, so there is nothing in them to take, and what they sign is
// paid by the lamp like everybody else's calls.

export const GUESTS = 60;
export const guestKey = (number: number): Hex => keccak256(toBytes(`A guest of Lamplighter, number ${number}`));

/** What the longest note takes from the 600 bytes a day that TRON gives every account. */
const BYTES = 520;

export async function keySigner(key: Hex): Promise<Signer> {
  const { privateKeyToAddress, sign } = await import("viem/accounts");
  return {
    address: privateKeyToAddress(key).toLowerCase() as Hex,
    sign: async (transaction) => ({ ...transaction, signature: [(await sign({ hash: `0x${transaction.txID}`, privateKey: key, to: "hex" })).slice(2)] }),
  };
}

/** Do something as a guest who is free right now. The same few go first, because somebody's second note takes less than half the energy of their first. */
export async function asGuest<T>(tron: Tron, run: (guest: Signer) => Promise<T>): Promise<T> {
  let last: unknown = new ChainError("All guests are busy right now. Try again in a few minutes.");
  for (let i = Math.floor(Math.random() * 3); i < GUESTS; i++) {
    const guest = await keySigner(guestKey(i));
    if ((await tron.bandwidth(guest.address)) < BYTES) continue;
    try {
      return await run(guest);
    } catch (error) {
      if (!(error instanceof ChainError) || !error.message.startsWith("Wait(")) throw error;
      last = error;
    }
  }
  throw last;
}
