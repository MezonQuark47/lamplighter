import "@fontsource/libre-caslon-condensed/400.css";
import "@fontsource/libre-caslon-condensed/500.css";
import "./style.css";
import { count, plural, short, trx } from "./format.ts";
import { network, tron } from "./network.ts";
import { strike } from "./sound.ts";
import { store } from "./store.ts";
import { EDGES, HOUSES, LAMPS, Street, type View } from "./street/scene.ts";
import { pause, toBase58 } from "./tron.ts";
import { $, el, put } from "./ui/dom.ts";
import { free, housePanel } from "./ui/house.ts";
import { pageForm } from "./ui/page.ts";
import { poolTable } from "./ui/pool.ts";
import { purse } from "./ui/purse.ts";
import { bellRang, proofLink } from "./ui/works.ts";
import { connect, words } from "./wallet.ts";

const face = getComputedStyle(document.documentElement).getPropertyValue("--face");

/** Builders move in spread over the street, so that it never has one bright end and one dark one. */
const ORDER = [3, 5, 0, 1, 6, 2, 4];
/** The house that plays the part in the story. It is the last one to find a builder. */
const ACTOR = 4;

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const span = (x: number, from: number, to: number) => {
  const t = clamp((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const canvas = $<HTMLCanvasElement>("#street");
let street: Street | null = null;
try {
  street = new Street(canvas);
} catch {
  document.body.classList.add("still");
}

// Who lives where. Lit houses come first, and nobody moves while a visitor is looking.
const order: number[] = [];
let stretch = 0;
const tenant = (place: number) => store.house(order[stretch * HOUSES + ORDER.indexOf(place)] ?? -1);
const placeOf = (id: number) => ORDER[order.indexOf(id) % HOUSES]!;
const vacancy = () => ORDER[order.length % HOUSES]!;
const lastStretch = () => Math.floor(order.length / HOUSES);

function settle() {
  const fresh = store.houses.filter(({ id }) => !order.includes(id));
  if (!order.length) fresh.sort((a, b) => Number(b.lent > 0n) - Number(a.lent > 0n) || a.id - b.id);
  order.push(...fresh.map(({ id }) => id));
}

let draft = "";
let shown: number | null = null;
let trial = 0n;
let woken = 0;
let painted = "";

function paint(at: number) {
  const names = Array.from({ length: HOUSES }, (_, place) => tenant(place)?.name ?? "");
  if (shown === null) {
    if (at > 0.3 && at < 5 && !names[ACTOR]) names[ACTOR] = "Any builder";
    if (draft && at > 6) names[vacancy()] = draft;
  }
  const key = names.join("\n");
  if (key === painted) return;
  painted = key;
  street?.names(names, face);
}

// The page is a walk along the street. Every section has a place where the visitor stands.
const sections = [...document.querySelectorAll<HTMLElement>("[data-scene]")];
const stands: Record<string, (street: Street) => View> = {
  street: (s) => s.whole(),
  rest: (s) => s.close(ACTOR, 0.42),
  lend: (s) => s.close(ACTOR, 0.42),
  users: (s) => s.near(ACTOR, 0.42),
  back: (s) => s.close(ACTOR, 0.42),
  never: (s) => s.whole(),
  pool: (s) => s.tower(0.5),
  open: (s) => s.close(vacancy(), -0.42),
  end: (s) => s.whole(),
};
let stops: [number, number][] = [];

function measure() {
  stops = sections.map((section) => {
    const { top, height } = section.getBoundingClientRect();
    const half = Math.min(height, innerHeight) / 2;
    return [top + scrollY + half, top + scrollY + height - half];
  });
}

/** How far down the story the visitor is: 2 is the middle of the third section, 2.5 half way to the next. */
function where() {
  const eye = scrollY + innerHeight / 2;
  for (let i = 0; i < stops.length - 1; i++) {
    if (eye <= stops[i]![1]) return i;
    const next = stops[i + 1]![0];
    if (eye < next) return i + (eye - stops[i]![1]) / (next - stops[i]![1]);
  }
  return stops.length - 1;
}

function stand(at: number): View {
  const s = street!;
  if (shown !== null) {
    const place = placeOf(shown);
    return s.close(place, place < 4 ? -0.27 : 0.27);
  }
  const i = Math.min(Math.floor(at), sections.length - 1);
  const from = stands[sections[i]!.dataset.scene!]!(s);
  const to = stands[sections[Math.min(i + 1, sections.length - 1)]!.dataset.scene!]!(s);
  const t = span(at - i, 0.05, 0.95);
  return { x: mix(from.x, to.x, t), y: mix(from.y, to.y, t), width: from.width * (to.width / from.width) ** t };
}

const pointer = { x: 0, y: 0, here: false };
addEventListener("pointermove", (event) => {
  if (event.pointerType === "mouse") Object.assign(pointer, { x: event.clientX, y: event.clientY, here: true });
});
document.addEventListener("pointerleave", () => (pointer.here = false));

const shades = Object.fromEntries([...document.querySelectorAll<HTMLElement>("#shades i")].map((shade) => [shade.className, shade]));
const fronts = Array.from({ length: HOUSES }, (_, place) => {
  const tag = el("span", { className: "tag" });
  const button = el("button", { type: "button", onclick: () => enter(place) }, tag);
  $("#fronts").append(button);
  return { button, tag };
});

// Seven houses fit in the window. The street goes on to both sides when there are more builders.
let turning = 0;
const ways = [-1, 1].map((step) => {
  const way = el("button", { type: "button", className: step < 0 ? "way back" : "way on", onclick: () => walkTo(stretch + step) }, step < 0 ? "Back up the street" : "Further down the street");
  $("#fronts").append(way);
  return way;
});

/** The lamps go out, the visitor walks on, and the next seven come on. */
function walkTo(next: number) {
  turning = performance.now() + 900;
  setTimeout(() => {
    stretch = next;
    draw();
  }, 700);
}

if (street) street.onFrame = () => {
  const s = street!;
  const at = where();
  const told = shown === null ? at : 0;
  // A new page opens where the street ends.
  if (told > 5.5 && told < 7.6 && stretch !== lastStretch()) {
    stretch = lastStretch();
    draw();
  }
  s.look(stand(at));
  paint(at);

  const quiet = span(told, 0.3, 0.9) * (1 - span(told, 4.6, 5.2));
  const act = Math.max(span(told, 1.50, 1.58) * 0.4, span(told, 1.5, 2.9) * 1) * (1 - span(told, 3.35, 3.75));
  const awake = woken && performance.now() > turning ? (performance.now() - Math.max(woken, turning)) / 1000 : 0;
  for (let place = 0; place < HOUSES; place++) {
    const house = tenant(place);
    const more = house?.id === shown ? trial : 0n;
    let level = house ? store.level(house, house.lent + more) : 0;
    let spent = Boolean(house && store.spent(house, more));
    level *= (1 - 0.85 * quiet) * span(awake, place * 0.32, place * 0.32 + 0.5);
    if (place === ACTOR && act > 0) {
      level = Math.max(level, act);
      spent = false;
    }
    if (draft && told > 6.2 && place === vacancy()) level = Math.max(level, 0.3);
    s.light(place, level, spent);
  }

  // In the story the visitor carries the light to the lamp. Everywhere else it follows the pointer.
  const walk = span(told, 1.02, 1.5);
  const carrying = span(told, 0.92, 1.05) * (1 - span(told, 1.5, 1.6));
  if (carrying > 0) {
    s.carry(mix(LAMPS[ACTOR]! - 11, LAMPS[ACTOR]!, walk), mix(1.3, 2.87, walk) + Math.sin(walk * 26) * 0.07, carrying * 1.4);
    s.step(0);
  } else {
    const place = s.toStreet(pointer.x, pointer.y);
    s.carry(place.x, place.y, pointer.here && (told < 0.5 || told > 6.5) ? 1 : 0);
    s.step(pointer.here ? (pointer.x / innerWidth - 0.5) * -1.6 : 0);
  }

  const over = shown === null ? at : -1;
  shades.left!.style.opacity = String(over < 0 ? 0 : span(over, 0.3, 0.95) * (1 - span(over, 6.2, 6.8)));
  shades.right!.style.opacity = String(span(over, 6.3, 6.9) * (1 - span(over, 7.3, 7.9)));
  shades.all!.style.opacity = String(span(over, 4.3, 4.9) * (1 - span(over, 5.2, 5.8)) * 0.72);

  document.documentElement.classList.toggle("walking", over > 0.25 && over < 7.8);
  const choosing = store.ready && (shown !== null || told < 0.3 || told > 7.7);
  $("#fronts").classList.toggle("open", choosing);
  if (choosing) {
    const ground = s.toWindow(0, 0).y;
    for (const [place, { button }] of fronts.entries()) {
      const left = s.toWindow(EDGES[place]!, 0).x;
      const roof = s.toWindow(0, 10.5).y;
      button.style.transform = `translate(${left}px, ${roof}px)`;
      button.style.width = `${s.toWindow(EDGES[place + 1]!, 0).x - left}px`;
      button.style.height = `${ground - roof + 74}px`;
    }
  }
};

function enter(place: number) {
  const house = tenant(place);
  if (house) go(house.id);
  else $("#open").scrollIntoView({ behavior: "smooth", block: "center" });
}

// One house at a time is open, and it has an address: #/3
let leaving = new AbortController();

function go(id: number | null) {
  history.pushState(null, "", id === null ? location.pathname + location.search : `#/${id}`);
  route();
}

function route() {
  const id = Number(location.hash.match(/^#\/(\d+)$/)?.[1] ?? NaN);
  const house = store.house(id);
  leaving.abort();
  leaving = new AbortController();
  trial = 0n;
  const before = shown;
  shown = house ? house.id : null;
  document.documentElement.classList.toggle("inside", shown !== null);
  const panel = $("#panel");
  panel.hidden = shown === null;
  if (shown === null) {
    if (before !== null) fronts[placeOf(before)]!.button.focus({ preventScroll: true });
    return;
  }
  closePurse();
  stretch = Math.floor(order.indexOf(shown) / HOUSES);
  draw();
  panel.className = placeOf(shown) < 4 ? "right" : "left";
  put(panel, el("button", { type: "button", className: "close", ariaLabel: "Back to the street", onclick: () => go(null) }, "Back to the street"), housePanel(shown, (more) => (trial = more), leaving.signal));
  panel.scrollTop = 0;
  panel.focus({ preventScroll: true });
}
addEventListener("popstate", route);
addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (!$("#purse").hidden) closePurse();
    else if (shown !== null) go(null);
  }
  if (shown === null || !["ArrowLeft", "ArrowRight"].includes(event.key) || (event.target as Element).matches("input, textarea")) return;
  const neighbours = [...order].filter((id) => Math.floor(order.indexOf(id) / HOUSES) === stretch).sort((a, b) => placeOf(a) - placeOf(b));
  const next = neighbours[neighbours.indexOf(shown) + (event.key === "ArrowLeft" ? -1 : 1)];
  if (next) go(next);
});

// The wallet, top right.
let pursing = new AbortController();
function closePurse() {
  pursing.abort();
  $("#purse").hidden = true;
}
$("#wallet").addEventListener("click", async () => {
  if (!$("#purse").hidden) return closePurse();
  const show = (...inside: (Node | string | null)[]) => {
    put($("#purse"), el("button", { type: "button", className: "close", ariaLabel: "Close", onclick: closePurse }, "Close"), ...inside);
    $("#purse").hidden = false;
  };
  try {
    if (!store.me) await connect();
    pursing = new AbortController();
    show(purse((id) => go(id), pursing.signal));
  } catch (error) {
    show(el("p", {}, words(error)), !(window as any).tron && !network.keys ? el("p", {}, el("a", { href: "https://www.tronlink.org/", target: "_blank", rel: "noopener" }, "Get TronLink")) : null);
  }
});

let known = store.me;
function draw() {
  settle();
  put($("#wallet"), store.me ? short(store.me) : "Connect wallet");
  // A builder who connects while looking at their own page gets their tools at once.
  if (store.me !== known) {
    known = store.me;
    if (shown !== null && store.house(shown)?.account === known) route();
  }
  const lent = store.houses.reduce((sum, house) => sum + house.lent, 0n);
  const uses = store.houses.reduce((sum, house) => sum + store.uses(house), 0);
  put($("#tonight"), el("b", {}, plural(store.houses.length, "builder")), " on the street tonight, ", el("b", {}, trx(lent)), " of stake lighting them, ", el("b", {}, count(uses)), " free uses a day. ", street ? "Click a house." : store.houses.map((house) => [el("button", { type: "button", className: "text", onclick: () => go(house.id) }, house.name), " "]).flat());
  ways[0]!.hidden = stretch === 0;
  ways[1]!.hidden = stretch >= lastStretch();
  for (const [place, { button, tag }] of fronts.entries()) {
    const house = tenant(place);
    button.classList.toggle("lit", Boolean(house && house.lent > 0n));
    button.setAttribute("aria-label", house ? `${house.name}: ${house.line}` : "An empty house. Open your page here");
    put(tag, house ? [el("b", {}, house.name), el("span", {}, house.line), el("em", {}, free(house))] : [el("b", {}, "Nobody lives here yet"), el("span", {}, "Open your page")]);
  }
}
store.addEventListener("change", draw);
store.addEventListener("edited", route);

/** The last note on the wall and its bill, straight from the chain. */
async function prove() {
  const [newest] = await tron.events<{ who: `0x${string}`; text: string }>(network.wall, "Wrote", 1);
  if (!newest) return;
  const [bill, writer] = await Promise.all([tron.receipt(newest.id), tron.account(newest.args.who)]);
  put(
    $("#proof"),
    el("blockquote", {}, newest.args.text),
    el(
      "ul",
      { className: "ledger" },
      el("li", {}, el("span", {}, "Written on The Wall by"), short(newest.args.who)),
      el("li", {}, el("span", {}, "The writer owns"), trx(writer.balance)),
      el("li", {}, el("span", {}, "The writer paid"), trx(BigInt(bill.burned))),
      el("li", {}, el("span", {}, "The lamp paid"), `${count(bill.byBuilder)} energy`),
    ),
    proofLink(newest.id) || null,
  );
}

let heard: string | null = null;
let tolled = 0;
function toll() {
  tolled = Date.now();
  street?.toll();
  strike();
}
bellRang.addEventListener("rang", toll);
async function listen() {
  const [newest] = await tron.events(network.bell, "Rang", 1);
  if (newest && heard !== null && newest.id !== heard && Date.now() - tolled > 40_000) toll();
  heard = newest?.id ?? "";
}

put($("#network"), network.label);
$("#network").title = "The TRX here is test TRX and has no value";
$("#table").append(poolTable((id) => go(id)));
$("#form").append(pageForm(null, (name) => (draft = name), (id) => {
  draft = "";
  settle();
  go(id);
}));
put(
  $("#papers"),
  el("p", {}, "Lamplighter is a public good in the making, by MezonQuark. MIT licence."),
  el("ul", { className: "ledger" }, ([["Builders", network.street], ["Pool", network.pool], ["The Wall", network.wall], ["The Bell", network.bell]] as const).map(([name, address]) => el("li", {}, el("span", {}, name), network.explorer ? el("a", { href: `${network.explorer}/contract/${toBase58(address)}`, target: "_blank", rel: "noopener" }, toBase58(address)) : toBase58(address)))),
);

new ResizeObserver(measure).observe($("main"));
addEventListener("resize", measure);
measure();

const pictures = street?.load("street/").catch(() => document.body.classList.add("still"));
void document.fonts.load(`500 30px ${face}`).then(() => (painted = ""));
void store.network().catch(() => {});

async function start() {
  // A public node can be out for a moment. Keep asking, so that nobody has to reload the page.
  while (!store.ready) {
    await store.refresh().catch(() => {
      put($("#tonight"), `${network.label} does not answer right now. The street keeps trying.`);
      return pause(8_000);
    });
  }
  await pictures;
  woken = performance.now();
  route();
  void prove().catch(() => {});
}
void start();

setInterval(() => {
  if (document.hidden) return;
  void store.refresh().catch(() => {});
  void listen().catch(() => {});
}, 20_000);
void listen().catch(() => {});

if (import.meta.env.DEV) Object.assign(window, { street, store, where });
