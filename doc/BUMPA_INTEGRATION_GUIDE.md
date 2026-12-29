# Locoomo for Bumpa: integration guide

Bumpa sellers ship their orders through Locoomo. The seller's buyer picks a Locoomo
pickup station (a **Node**) at checkout, and a Locoomo courier collects the parcel from
the seller's shop and delivers it to that Node. The buyer then collects it with a
one-time code. Bumpa makes every call, pays from one wallet, and receives every update
by webhook.

This guide is the short path. The full reference is the Locoomo Merchant API (§ numbers
below refer to it); the machine-readable spec is at `GET /api/v1/merchant/openapi.json`.

## Before you start

Your Locoomo account manager sets these up with you:

| | |
|---|---|
| **Platform partner** | Your merchant account is switched to a platform partner |
| **Staging** | A staging URL and account. Build and test there first: seller registration creates real accounts and sends real emails, so it works with live keys only |
| **Keys** | A **live secret key** with the `sellers:manage` scope, for your servers. Optionally a **publishable key** for your checkout, which can only read Nodes and quotes |
| **Wallet** | Your live wallet, funded. Every seller parcel is paid from it |
| **Silent mode** | Collection-code relay switched on, so Locoomo never messages your buyers and you tell them yourself |
| **Webhooks** | Your endpoint registered in the dashboard (§12) |

Base URL: `https://api.locoomo.com/api/v1/merchant`. Every request sends
`Authorization: Bearer sk_live_…`. Send an `Idempotency-Key` on every `POST`, so a retry
never creates anything twice.

## The flow

**1. Register a seller** (once per seller): `POST /platform/sellers`

```json
{
  "externalId": "store_48213",
  "type": "individual",
  "tradingName": "Ada Stores",
  "owner": { "firstName": "Ada", "lastName": "Obi", "email": "ada@example.com", "phone": "08031234567" }
}
```

Keep the returned `id`: it is the seller's Locoomo id. Locoomo emails the seller a link to
their dashboard and a one-time password; you never see it. `externalId` is your id for the
store; registering it again returns `409 SELLER_ALREADY_REGISTERED` with
`details.sellerId`, so you can recover a lost id. `GET /platform/sellers?externalId=` also
finds it.

**2. Register the seller's shop** (once per shop): `POST /platform/sellers/{id}/nodes`

```json
{ "address": "12 Allen Avenue", "city": "Ikeja", "state": "Lagos",
  "latitude": 6.6018, "longitude": 3.3515, "contactPhone": "08031234567" }
```

The shop is private and active at once: only that seller's parcels start there. Keep its
`id`. The courier calls `contactPhone` on arrival.

**3. At checkout, let the buyer pick a Node and show the price**

- `GET /nodes?near=6.52,3.37&radiusKm=5` lists Nodes near the buyer (§6).
- `GET /quotes?originNodeId={shop id}&destinationNodeId={node}&parcelSize=small` gives the
  price in kobo, at your rate.

Both work with the publishable key from the browser.

**4. When the order is paid, create the shipment for the seller**: `POST /shipments` with
the header `Locoomo-Seller: {seller id}`

```json
{
  "reference": "ORD-1001",
  "destinationNodeId": "{the Node the buyer picked}",
  "origin": { "type": "node", "nodeId": "{shop id}" },
  "receiver": { "name": "Chioma Okafor", "phone": "08031234567" },
  "parcel": { "description": "Ankara dress", "size": "small", "weightKg": 0.5 }
}
```

The fee is held on your wallet. Every later call about this parcel (read, cancel, label)
sends the same `Locoomo-Seller` header.

**5. When the seller has packed it**: `POST /shipments/{id}/ready-for-pickup` (with
`Locoomo-Seller`)

The fee is charged and a courier is booked. The response holds
`pickup.code`, a 6-digit code valid for 7 days. **Show it to the seller in their Bumpa
app.** The seller reads it to the courier, who enters it to confirm collection. Calling
again before the courier arrives issues a new code and retires the old one.

**6. Follow the parcel by webhook.** Each event carries `data.seller` (`id`,
`externalId`) and the full shipment. The ones to act on:

| Event | Do |
|---|---|
| `shipment.received` | The parcel is in Locoomo's hands; fee charged |
| `shipment.in_transit` | Tell the buyer it's on the way |
| `shipment.ready_for_collection` | **Send the buyer `data.collectionCode`** and the Node's address |
| `shipment.updated` with `changed: ["collectionCode"]` | The code was replaced: send the new one |
| `shipment.collected` | Done |
| `shipment.returning` … `shipment.returned` | Not collected in time; it goes back to the seller |
| `wallet.low_balance` | Top up your wallet |

Verify every webhook's signature (Standard Webhooks, §12.3), respond `2xx` within 10
seconds, deduplicate on the `webhook-id` header, and keep the highest `data.sequence` per
shipment (events can arrive out of order). Treat the collection code like a password:
show it only to the buyer and never log it.

**7. Bill your sellers monthly**: `GET /platform/sellers/usage?month=2026-12` returns
parcels and charges per seller. Your wallet entries and monthly statement also carry the
seller on each line.

## Errors to handle

| Code | Meaning |
|---|---|
| `402 INSUFFICIENT_WALLET_BALANCE` | Top up your wallet; `requiredKobo` says how much |
| `409 SELLER_ALREADY_REGISTERED` | Use `details.sellerId` |
| `409 SELLER_EMAIL_UNAVAILABLE` | The owner's email belongs to another merchant team: ask for another |
| `409 NOT_AT_SELLER_NODE` | The parcel doesn't start at the seller's shop, or was already collected |
| `422 DESTINATION_NODE_UNAVAILABLE` | The chosen Node closed: ask the buyer to pick another |
| `404` with `Locoomo-Seller` | The seller id isn't one of yours |

Retry `429` and `5xx` with the same `Idempotency-Key`, after `Retry-After`.

## Good to know

- **Sellers don't create parcels themselves.** Their Locoomo dashboard lets them follow
  their parcels, but live parcels are created only through you.
- **The seller's only email from Locoomo** is their sign-in details. With silent mode on,
  buyers get nothing from Locoomo; emails about returns and claims go to your team.
- **Resend sign-in details** with `POST /platform/sellers/{id}/resend-credentials`, until
  the seller first signs in.
- **Couriers from partner companies** may confirm collection in their own app instead of
  with the code. The parcel moves on the same way.
- **Private shop limit:** each shop handles up to 50 orders a month; above that we'll
  contact you.

## Go-live checklist

1. On staging: register a seller and a shop, create a parcel from the shop, call
   ready-for-pickup, and receive and verify the webhooks.
2. Confirm the seller received the welcome email and could sign in.
3. Confirm silent mode is on: the test buyer got no SMS or email from Locoomo.
4. Check the usage report shows the test parcels against the seller.
5. Switch to production keys and fund the production wallet.
