# Lamplighter

**Light a builder. Keep your TRX.**

Staked TRX makes energy every day, and energy is what pays for calls to smart contracts on TRON.
Lamplighter is a street of builders. You lend your energy to one of them, and the people who use
what that builder made stop paying for it. Your TRX stays staked in your own wallet, goes on earning
its vote rewards, and you can take the energy back the same minute.

**[Open the street](https://mezonquark47.github.io/lamplighter/)**: it runs on Nile, TRON's test
network, and you need no wallet to try it.

![Seven houses at night in the rain, three of them lit](web/public/card.jpg)

## Try it in a minute

1. Click **The Wall** and leave a note. You have no wallet connected and no TRX. The note still goes
   on the chain, and the receipt says who paid: the lamp over the door.
2. Click **The Bell** and ring it. Everybody who has the street open hears it.
3. Connect TronLink. Move the slider and watch the lamp get brighter before you sign anything, then
   light the house for real. One signature stakes TRX in your own account, the other lends its
   energy.
4. Press **Take it back**. The lamp dims.
5. Do you have a contract on Nile? Open your page. The form asks the node who pays for your contract
   today, and can change that with one click.

## What happens on TRON

TRON has had both halves of this for years:

- An account can lend the energy of its stake to another account and call it back at any time.
- Whoever deploys a contract can pay for the people who use it. With `consume_user_resource_percent`
  at 0, the network takes the energy from the account that deployed the contract.

Put together, energy lent to a builder's account pays for the builder's visitors. Lamplighter is the
place where the two meet: a page for every builder, a lamp that shows how much energy they have, and
a pool for somebody who wants to light many builders at once.

USDT shows that the second half is there and stands empty. Its contract is set so that the account
that deployed it pays 70% of the energy. In ten mainnet blocks on 23 December 2026 that account had
paid 0.00% of it, because it has almost no energy. 128 of the 1,122 calls to USDT in those blocks
burned TRX instead, about 8 TRX each.

| Contract | What it does | Whose TRX is in it |
| --- | --- | --- |
| [Builders](contracts/Builders.sol) | keeps the pages, the promises and the news, and looks up on TRON who lends what | nobody's |
| [Pool](contracts/Pool.sol) | one sponsor's stake, lent to the builders the public already lights | the sponsor's, who can take all of it out |
| [Wall](contracts/Wall.sol), [Bell](contracts/Bell.sol) | the first two things to use on the street | nobody's |

Supporters never send TRX to a contract of ours. Staking and lending are ordinary TRON transactions
between two accounts, so a loan made from TronScan or from any wallet lights the lamp just the same.
None of the contracts can be upgraded. The details, with the numbers and how we got them, are in
[How it works](docs/how-it-works.md).

## The pool

A sponsor, say a foundation or an exchange, stakes TRX and picks up to 20 builders. It does not have
to guess the winners, because the public decides the shares by lending: four times the backing brings
twice the energy. What counts is the lowest backing since the last split, so energy rented for an
hour brings nothing.

At today's mainnet numbers one TRX in such a pool covers calls that would burn 0.36 TRX a year, and at
the end the sponsor still has the TRX. Ten million TRX would pay for about 1,260 calls to USDT or 3,700 notes
on The Wall every day.

## What we learned from others

Backing a project with staked coins has been tried on Polkadot, Solana, Cardano and Ethereum. What
worked there and what went wrong decided most of the design: no lock, no given-up rewards, no vault.
See [Lessons](docs/lessons.md).

## Limits

- It runs on a test network. The contracts have tests and no audit.
- Lamplighter makes no new energy. TRON hands out 180 billion a day and all of it gets used. A lamp
  moves some of it to the people who use a builder's work. If you rent your energy out today,
  lending it here costs you that rent.
- A lamp pays for calls that start at the builder's own contract, including what that contract does
  with USDT on the way. It does not pay for a plain USDT transfer.
- It pays for energy only. For bandwidth TRON gives every account 600 bytes a day, which is one note
  or two rings of the bell. After that the sender burns 0.3 to 0.5 TRX a call, and the site says so
  before anybody signs.
- A lamp can be used up. Its flame then burns low, and the house says from when on it works again. The
  Wall and The Bell make every account wait between two calls, and other builders need something like
  that too.
- The site makes 60 guest accounts available whose keys anybody can work out. They own a millionth
  of a TRX each. That is fine for a test network and not for mainnet.
- Desktop only for now.

## On the chain

All of it is on Nile since 23 December 2026:

| | |
| --- | --- |
| Builders | [`TWv9pv7GBYFMc9k7JsSJpPoCPqLfbAZWkm`](https://nile.tronscan.org/#/contract/TWv9pv7GBYFMc9k7JsSJpPoCPqLfbAZWkm) |
| Pool | [`TDg5t59FtAArw2zWDXvv1pbkh1G9LWFYe8`](https://nile.tronscan.org/#/contract/TDg5t59FtAArw2zWDXvv1pbkh1G9LWFYe8) |
| The Wall | [`TBvQwwLqb1x8ceAUmnU8hhHHDXdEfqd5Jm`](https://nile.tronscan.org/#/contract/TBvQwwLqb1x8ceAUmnU8hhHHDXdEfqd5Jm) |
| The Bell | [`TFfyQmbu7Dzqs1VSAuJJb7ryB7qjphc8nb`](https://nile.tronscan.org/#/contract/TFfyQmbu7Dzqs1VSAuJJb7ryB7qjphc8nb) |
| A loan lights The Wall: 528 TRX stay with their owner, the energy goes | [`6a9b8e37`](https://nile.tronscan.org/#/transaction/6a9b8e372f114b6ebe755621dad0e6ece639f24de779923deccc3055d9073cb5) |
| The pool shares the energy of 1,320 TRX out | [`9d5de50c`](https://nile.tronscan.org/#/transaction/9d5de50cea22aedb61726fbf1e879f34182b52ae5fb077550c581385a01d45cd) |
| Somebody who owns a millionth of a TRX writes a note, and the fee is 0 | [`a72670b3`](https://nile.tronscan.org/#/transaction/a72670b3e92f9becad70ccb033403b299fb41718802a8d7d6e03da76307c7937) |

## Run it yourself

With Node 22.18 or newer:

```sh
npm install
npm run dev     # the site, against Nile
npm test        # every rule and every refusal of the contracts
```

To run everything against a TRON node of your own, with Docker:

```sh
npm run node    # TRON's own node with a private network, on port 9090
npm run e2e     # the whole story, from the first loan to the last TRX back
```

The story moves the node's clock by days. For a street to walk around in, start over with a fresh node:

```sh
docker stop lamplighter-node && npm run node
npm run street:local                    # builds the street on it
LAMPLIGHTER_NETWORK=local npm run dev   # and opens it, with test accounts instead of a wallet
```

```
contracts/       the four contracts
test/            a small TRON to test them on, and the tests
tools/           compiler, deployment, the end-to-end run, the test node
web/src          the site: talking to TRON, the wallet, the panels
web/src/street   the street: one shader that mixes the light of seven lamps
studio/          the Blender script that builds and renders the street
```

## Licence

The code and the street are under the [MIT licence](LICENSE). The street was modelled and lit for this
project, without models or pictures from elsewhere. The typeface is Libre Caslon Condensed, under the
SIL Open Font License.
