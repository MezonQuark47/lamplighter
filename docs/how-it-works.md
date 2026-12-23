# How it works

## One loan, from start to end

1. **Stake.** The supporter stakes TRX for energy in their own account (`FreezeBalanceV2`). The stake
   also gives them votes, and votes earn rewards.
2. **Lend.** The supporter lends the energy to the builder's account (`DelegateResource`, without a
   lock). The stake and the votes stay where they are.
3. **Somebody uses it.** A visitor calls the builder's contract. It is set to
   `consume_user_resource_percent = 0`, so TRON takes the energy from the account that deployed it,
   which is the builder's. The visitor signs with a fee limit of 0: if the lamp cannot pay, the call
   fails instead of costing them something.
4. **Take it back.** The supporter calls the energy back (`UnDelegateResource`). What visitors spent
   today comes back spent and recovers over the next 24 hours.

None of these steps goes through a contract of ours. `Builders` reads the result with TRON's own
lookups, so a loan made anywhere shows up on the street.

## What each contract can do

**Builders** holds no TRX and has no owner. An account can `open` one page, and after that `edit` it,
`offer` up to three promises ("from 100 TRX: your notes are written in gold"), `say` something, and
`close` it, always only its own. `tierOf(id, who)` tells any other contract which promise somebody has
reached right now. The Wall uses it to write some notes in gold.

**Pool** belongs to one sponsor, and only the sponsor's TRX is in it.

| Call | Who | What it does |
| --- | --- | --- |
| `fund` | sponsor | stakes the TRX that comes with the call and votes with it |
| `seat`, `unseat` | sponsor | gives a builder a seat at the table or takes it away, 20 at most |
| `split` | anybody, once per `rest` | shares the energy and the vote rewards out again |
| `look` | anybody, any time | writes down what every seated builder is backed with, if that is less than before |
| `leave` | sponsor | calls energy back as far as needed and starts unstaking |
| `take` | anybody | sends what has finished unstaking to the sponsor, the one place it can go |
| `choose` | sponsor | changes the validator the pool votes for |

Why the split works the way it does:

- **Square root.** A builder's share grows with the square root of what people lend them. The best-lit
  house does not get everything, and a new one with a small following gets a real share.
- **The lowest backing counts.** TRON energy can be rented by the hour. Without this rule a builder
  could rent some just for the split. With it, backing has to be there the whole time, and anybody who
  doubts it can take a reading.
- **Nobody counts heads.** Accounts cost next to nothing on TRON, so a rule that rewards many small
  supporters would reward whoever opens the most accounts.
- **Rewards.** 5% of the pool's vote rewards go to the keeper of the street, the rest to the builders
  in the same shares as the energy.

## Why there is no vault

The first plan was a vault: people put TRX into a contract, the contract stakes it, the project gets
the energy. We dropped it. A vault has to be audited before the first TRX goes in, it has to split
the vote rewards of thousands of people, and one mistake loses other people's money. TRON can lend
energy between two accounts without any of that.

The price is that nobody can promise to stay. A loan can end at any minute, and then the lamp dims.
We think that is right: a builder who stops building should notice.

## The numbers

Read from mainnet on 23 December 2026:

| | |
| --- | --- |
| Energy one staked TRX makes in a day | 9.74 |
| TRX burned for one missing energy | 0.0001 |
| Energy in the whole network per day | 180 billion |
| Time to unstake | 14 days |

Measured on a TRON node with these contracts:

| | Energy |
| --- | --- |
| A first note on The Wall | 26,335 |
| The first ring of the bell, and later ones | 42,048 and 27,048 |
| A split between two builders | 103,544 |
| Opening a page | about 177,000 |

Ten million staked TRX make 97.4 million energy a day. Burned, that would be 9,740 TRX a day or 3.6
million a year, which is 0.36 TRX for every TRX in the pool. Energy can also be rented for less than
the burn price, so this is the most it is worth and not the least.

The USDT figures come from ten blocks, every sixtieth one from 89,115,451 to 89,115,991. They hold
1,122 calls to `TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t` with 77,023 energy each on average. The callers'
own or rented stake paid 88.2% of that energy, burned TRX paid 11.8%, and the account that deployed
USDT paid 0.00%. That account had 9,417 energy a day, less than one transfer needs.

## Things about TRON that surprised us

They are all in the model that the tests run on ([test/tron.ts](../test/tron.ts)), and
`npm run e2e` checks most of them against TRON's own node.

- Unstaking also pays out everything that has finished waiting, without telling the contract. A
  contract that adds up what `withdrawExpireUnfreeze` returns loses track of its TRX. The pool goes by
  its balance.
- Energy that was spent comes back spent when it is called back, and cannot be lent again until it
  has recovered. A split may therefore lend a little less than planned, and the next one fills it up.
- Asked how much an account lends to itself, TRON answers with that account's own stake. Until we
  noticed, every builder looked like their own supporter.
- An account can have 32 unstakes waiting, no more.
- The public nodes of Nile are not always at the same block. In 12 of 65 rounds of six questions one of
  them was a block behind, for about half a second. A transaction that builds on the one before it can
  reach such a node and fail, so the site waits 1.5 seconds after every confirmation.
- Energy can be lent from 1 TRX up, never to a contract, never to oneself.
- An account has to exist before it can do anything, even for free. It exists once it has received
  something, and a millionth of a TRX is enough.

## What can go wrong

**Somebody empties a lamp.** Using a builder's contract is free, so anybody can use it until the energy
for the day is gone. The Wall lets an account write once every ten minutes and The Bell once a
minute. Whoever wants more needs more accounts, and activating one costs about 1 TRX. A lamp fills up
again over 24 hours. Until there is enough for the next visitor, its flame burns low on the street and
the house says when that will be.

**Somebody writes something ugly on The Wall.** The chain does not forget it, but the site does not have
to show it. The wall's builder takes a note off with a note of their own, which says `hide` and how the
transaction of the other one begins (`npm run hide`). Everybody can look up on the chain what was taken off.

**Somebody rents backing for days.** The rule of the lowest backing makes short rents useless, not long
ones. A builder who pays for rented energy around the clock does get a larger share. It costs them
money every day, everybody sees one large lender on their page, and the sponsor can take the seat away.

**A page lies about its contract.** Anybody can write any address on their page, and a contract cannot
look up who deployed another one. The site asks the node, says so under "Who pays", and does not show
the note or the bell form if the account of the page did not deploy the contract.

**The sponsor leaves.** The pool's energy goes back, and what the public lends stays. A builder whose
users depend on one sponsor sees that on the page: the pool is listed among the lenders.
