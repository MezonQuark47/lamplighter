import type { Hex } from "viem";
import { keySigner } from "./guests.ts";
import { network } from "./network.ts";
import { store } from "./store.ts";
import { type Signer, type Transaction, fromBase58 } from "./tron.ts";

interface Provider {
  request(ask: { method: string; params?: unknown[] }): Promise<any>;
  on(event: string, listener: (value: any) => void): void;
  tronWeb: false | { fullNode?: { host: string }; trx: { sign(transaction: Transaction): Promise<Transaction> } };
}

let provider: Provider | undefined;

window.addEventListener("TIP6963:announceProvider", (event) => {
  const { info, provider: found } = (event as CustomEvent).detail;
  if (!provider || info?.rdns === "org.tronlink.www") provider = found;
});
window.dispatchEvent(new Event("TIP6963:requestProvider"));

export let signer: Signer | null = null;

function become(next: Signer | null) {
  signer = next;
  store.me = next?.address ?? null;
  store.account = null;
  return store.refresh();
}

export async function connect(): Promise<void> {
  if (network.keys) return practise(network.keys);
  provider ??= (window as any).tron;
  if (!provider) throw new Error("The street is on Nile, TRON’s test network, and TronLink is the wallet that can go there. Install it, then reload the page.");
  const wallet = provider;

  const [account] = await wallet.request({ method: "eth_requestAccounts" });
  const { tronWeb } = wallet;
  if (!account || !tronWeb) throw new Error("The wallet is locked");
  if (!tronWeb.fullNode?.host.includes("nile")) {
    await wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId: network.chainId }] });
  }
  wallet.on("accountsChanged", ([next]: string[]) => become(next ? signing(wallet, next) : null));
  await become(signing(wallet, account));
}

const signing = (wallet: Provider, account: string): Signer => ({
  address: fromBase58(account)!,
  sign: (transaction) => {
    if (!wallet.tronWeb) throw new Error("The wallet is locked");
    return wallet.tronWeb.trx.sign(transaction);
  },
});

/** On the local network the page signs by itself, with the test keys that the node prints when it starts. */
async function practise(keys: Hex[]) {
  await become(await keySigner(keys[Number(new URLSearchParams(location.search).get("as") ?? 0)]!));
}

const REFUSALS: Record<string, string> = {
  AlreadyOpen: "This account already has a page.",
  OnlyPlainAccounts: "Only a plain account can open a page, not a contract.",
  NotAContract: "There is no contract at that address.",
  BadText: "One of the texts is empty or too long.",
  BadPerks: "Every promise needs more TRX than the one before it, and at least 1.",
  TooSoon: "It is not time for the next split yet.",
  NothingYet: "Nothing has finished unstaking yet.",
  WholeTrxOnly: "Whole TRX only, please.",
  BadSeat: "This builder cannot sit at the table: the page is closed, or all 20 seats are taken.",
};

/** The words of an error, whatever kind of thing the wallet or the node threw. */
export function words(error: any): string {
  if (error?.code === 4001 || String(error).includes("declined")) return "You said no in the wallet. Nothing was sent.";
  const message = typeof error === "string" ? error : (error?.message ?? "Something went wrong");
  if (message.startsWith("Wait(")) return `You can do that again in ${Math.max(1, Math.ceil((Number(message.slice(5, -1)) - Date.now() / 1000) / 60))} min.`;
  const refusal = REFUSALS[message.split("(")[0]!];
  if (refusal) return refusal;
  if (message.startsWith("Not enough energy")) return "This lamp is used up for now. It fills again over the day, or somebody can light it brighter.";
  if (/balance is not sufficient|not enough|less than or equal to accountBalance/i.test(message)) return "There is not enough TRX in your wallet for this.";
  return message;
}
