# Locoomo for Merchants: business decisions and the defaults in use

*As of 23 November 2026.* For the business, finance, legal and operations teams.

The merchant platform needs a number of business decisions. So that work could continue,
**each one has a sensible default**, listed below. Most defaults are already built into
the system, so changing one later is usually a setting rather than new work. Please
confirm or change each, and tell us which owner signs it off.

**Status:** ✅ built and running on staging with this default · 🛠 default agreed here,
not built yet · ⚖️ needs a legal/regulatory answer before production

## Commercial

| # | Decision | Default in use | Status | Owner | To confirm |
|---|---|---|---|---|---|
| 1 | Volume discounts | 0% under 500 parcels/month, 5% from 500, 10% from 5,000, 15% from 50,000 (last month's volume). Negotiated rates for large merchants replace the tiers. Discounts come out of Locoomo's share only, never from Node operators or riders | ✅ | Commercial | The tiers and percentages |
| 2 | SMS to buyers | Sent as "Locoomo", with the merchant's name in the message; Locoomo pays for SMS | ✅ | Commercial | Sender name; whether to pass SMS cost on |
| 3 | Return of an uncollected parcel | The trip back to the merchant is free | ✅ | Commercial | That returns stay free |
| 4 | Buyer's Node full or closed | Parcel rerouted to a nearby Node; **Locoomo absorbs any price difference** | ✅ | Commercial / ops | That we absorb the difference |
| 4a | Pick links (seller sends the buyer a link to choose their Node) | Each link works once and expires after **7 days**. The buyer sees their first name, the item and the seller's name; the seller chooses whether delivery prices are shown. The fee is taken from the seller's wallet only when the buyer picks | ✅ | Commercial / product | The 7 days; showing prices by default |

## Money and tax

| # | Decision | Default in use | Status | Owner | To confirm |
|---|---|---|---|---|---|
| 5 | Prepaid wallet | Merchants pay from a prepaid wallet ("prepaid service credit"). No withdrawals; unused balance refunded to their verified bank account only when they close the account | ✅ ⚖️ | Legal | **That this isn't regulated e-money / deposit-taking (CBN)** |
| 6 | Card top-up fees | Paystack's card fee is passed on (the merchant is credited the amount minus the fee). Bank-transfer top-ups are credited in full (Locoomo absorbs that fee) | ✅ | Finance | Who bears each fee |
| 7 | VAT | Prices include 7.5% VAT. Invoices do **not** show a VAT line until Locoomo confirms it charges VAT on these services (one switch turns it on) | ✅ | Finance / tax | Are we VAT-registered for this? Withholding tax for corporate merchants? |
| 8 | Tax invoice details | Monthly invoice per merchant, numbered per merchant and month. Seller shown as "Locoomo" until the registered company name, address and tax ID are set | ✅ | Finance | **Registered name, address, TIN.** Do we need gap-free sequential invoice numbers (FIRS)? |
| 9 | Overdraft after re-pricing | A wallet may go below zero when a parcel measures bigger than declared (the parcel keeps moving). Limits: ₦50,000 (individual sellers), ₦1,000,000 (businesses); finance is alerted beyond that | ✅ | Finance | The limits |
| 10 | Maximum wallet balance | ₦50,000,000 (individual sellers), ₦2,000,000,000 (businesses), no limit for enterprise | ✅ | Finance | The ceilings |

## Parcels, returns and claims

| # | Decision | Default in use | Status | Owner | To confirm |
|---|---|---|---|---|---|
| 11 | Collection window | Buyers have 7 working days (Mon–Fri, excluding Nigerian public holidays) to collect; reminders on days 5 and 6; then the parcel returns to the merchant | ✅ | Ops | The 7 working days |
| 12 | Storage of uncollected returns | Free for 10 working days, then **₦100 per parcel per day** from the merchant's wallet; **disposed of 30 days later**, with email notices when fees start and 7 days before disposal | ✅ ⚖️ | Ops / legal | Fee, periods, and **the merchant terms must say so** |
| 13 | Liability for lost or damaged parcels | Merchant gets the declared value, **capped at ₦50,000 per parcel** (higher by contract); claims within 30 days; payouts need two finance staff | ✅ | Legal / ops | The cap and window |
| 14 | Delivery fee when a parcel is lost | **Not refunded** today (the claim covers the goods only). Recommended default: refund the delivery fee too when a claim for a lost parcel is approved | 🛠 | Commercial | Refund the fee or not |
| 15 | Prohibited items | Nodes refuse at the counter (no charge). Default list: cash and negotiable instruments; firearms, ammunition and weapons; drugs and controlled substances; flammable, explosive or hazardous materials; perishable food; live animals; counterfeit goods; anything illegal to ship in Nigeria | 🛠 ⚖️ | Legal / ops | The list (goes in the merchant terms and Node training) |
| 16 | Consumer parcel refused or lost (not merchants) | Recommended default: refused at drop-off → full refund to the original payment; lost or damaged in our care → full refund of the delivery fee, plus goods up to ₦50,000 on a claim | 🛠 | Finance / ops | The policy (then we build it) |
| 27 | Pick links (seller sends the buyer a link to choose their Node) | Each link works **once, for 7 days**. The buyer sees the seller's name, their own first name and the item. Delivery prices are shown unless the seller hides them. The merchant is charged only when the buyer picks | ✅ | Commercial | The 7 days; whether buyers should see prices by default |

## Legal and privacy

| # | Decision | Default in use | Status | Owner | To confirm |
|---|---|---|---|---|---|
| 17 | How long we keep buyer details | 180 days after a parcel is finished, then removed automatically (delivery photos deleted too) | ✅ ⚖️ | DPO | The period |
| 18 | How long we keep KYC files | Deleted 90 days after an application is rejected; 5 years after a merchant closes their account | ✅ ⚖️ | DPO / legal | The periods |
| 19 | API logs and webhook records | 30 days | ✅ | DPO | 30 days (the original plan said 14 for API logs) |
| 20 | Sandbox (test) data | Deleted after 90 days | ✅ | DPO | — |
| 21 | Answering personal-data requests | Respond within **30 days** (export or erase; parcels still moving are done once delivered) | ✅ ⚖️ | DPO | The deadline the NDPA requires |
| 22 | Personal-data breach | Notify the NDPC within **72 hours**; tell affected people and merchants when the risk is high (runbook written) | ✅ ⚖️ | DPO | The procedure |
| 23 | NDPC registration | Assume Locoomo must register as a data controller of "major importance"; register before launch | ⚖️ | DPO / legal | **Whether it applies** |
| 24 | Merchant terms and data-processing agreement | Terms must cover: prepaid wallet (5), storage and disposal (12), liability (13), prohibited items (15), data processing for buyer data (we process it for the merchant) | ⚖️ | Legal | **The terms text** (the system records which version each merchant accepted) |

## Limits per merchant (safety nets, changeable per merchant)

| # | Decision | Default in use | Status | Owner | To confirm |
|---|---|---|---|---|---|
| 25 | Live parcels per day | 2,000 (individual sellers), 100,000 (businesses), unlimited (enterprise) | ✅ | Ops | The limits |
| 26 | Daily cap on small Nodes | None unless ops sets one per Node | ✅ | Ops | Which Nodes need one |
| 28 | Private Nodes (a shop's own counter, owned by the seller) | Shops choose public (default) or private when they register. A private Node is never offered to buyers or merchants and handles only its owner's own parcels. **50 orders per calendar month**; past that the orders **still go through** and ops are emailed (once a month) to agree a switch to public with the owner. An owner can't switch a Node back to private while it's over the limit that month | ✅ | Ops / commercial | The 50; whether going over should instead **block** new orders; whether a private Node earns the Node share of fees like a public one |

## Platform partners (e-commerce platforms such as Bumpa)

| # | Decision | Default in use | Status | Owner | To confirm |
|---|---|---|---|---|---|
| 29 | Seller checks (KYC) | A platform's sellers are **approved on registration**: the platform has verified them, and the partner agreement makes it answerable for them. No Locoomo KYC per seller | ✅ | Compliance / commercial | Whether some sellers (e.g. high volume) should still go through our KYC |
| 30 | Seller sign-in | Locoomo creates the seller's account at once and **emails the owner** the dashboard link and a **one-time password**, valid **7 days**, which they swap for their own password on first sign-in. The platform never sees it and can ask us to send a new one | ✅ | Product | The 7 days |
| 31 | Seller email already on Locoomo | An existing account (e.g. a shopper) is **connected** to the new seller and told by email; an email already on another merchant team is refused | ✅ | Product / legal | Whether connecting should need the owner's click first |
| 32 | Platform testing | Sellers can only be registered with **live** keys (they are real accounts and emails); platforms test on our staging environment | ✅ | Product | — |
| 33 | Who pays for a platform's sellers | The **platform** pays every seller parcel from its one wallet (fees, re-pricing, storage), and **receives** claim payouts for them; it bills its sellers itself, using our per-seller breakdown | ✅ | Finance / commercial | A monthly invoice on credit instead of prepaid, for large platforms |
| 34 | Price for a platform's sellers | The platform's rate: its negotiated discount, or the volume tier of the platform and all its sellers together | ✅ | Commercial | — |
| 35 | Sellers shipping on their own | A platform's seller can't create live parcels from its own Locoomo dashboard or keys; only through the platform (it pays). They can follow their parcels | ✅ | Product / commercial | Whether some sellers should also ship directly, paying from their own wallet |
| 36 | Who talks to buyers and sellers (silent mode) | When the platform has code relay on, **Locoomo sends buyers nothing** for its sellers' parcels; the platform tells them (codes come by webhook). Parcel emails (returns, claims) go to the platform's team. Sellers only get their sign-in email from us | ✅ | Product / support | Whether buyers should still get a Locoomo SMS as a fallback if the platform's message fails |
| 37 | Seller shops registered by a platform | **Private by default**: active at once, only that seller's parcels start there, 50 orders a month like other private Nodes. Public shops start pending until ops set them up with Node-app staff (a public Node must check in other people's parcels) | ✅ | Ops / product | Whether to offer public seller shops at all |
| 38 | Collecting from a seller's shop | The platform marks a parcel ready; the fee is charged then (as at a drop-off) and a courier is booked. The seller reads a **6-digit pickup code** (valid 7 days) to a Locoomo rider, who enters it. Partner couriers (Sendii) confirm in their own app, as today | ✅ | Ops | Whether Sendii riders should also be asked for the code |

## Before production, the must-haves

1. **Legal:** wallet (5), terms and DPA text (24), prohibited items (15), NDPC registration (23).
2. **Finance:** registered company details and TIN on invoices (8), VAT decision (7).
3. **Ops:** storage fee and disposal (12) agreed and written into the terms.

Everything else can launch on its default and be adjusted afterwards.
