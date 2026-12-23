import type { Hex } from "viem";
import nile from "./nile.json";
import { Tron } from "./tron.ts";

export interface Network {
  label: string;
  url: string;
  chainId: string;
  explorer: string | null;
  faucet: string | null;
  street: Hex;
  pool: Hex;
  wall: Hex;
  bell: Hex;
  /** Only on the network that runs on the developer's own computer. */
  keys?: Hex[];
}

const load = async (): Promise<Network> => {
  if (__NETWORK__ === "local") {
    const deployed = await (await fetch("local.json")).json();
    return { label: "Local network", url: "http://localhost:9090", chainId: "", explorer: null, faucet: null, ...deployed };
  }
  return {
    label: "Nile test network",
    url: "https://nile.trongrid.io",
    chainId: "0xcd8690dc",
    explorer: "https://nile.tronscan.org/#",
    faucet: "https://nileex.io/join/getJoinPage",
    ...(nile as { street: Hex; pool: Hex; wall: Hex; bell: Hex }),
  };
};

export const network = await load();
export const tron = new Tron(network.url);
if (!network.url.includes("localhost")) tron.settle = 1_500;
