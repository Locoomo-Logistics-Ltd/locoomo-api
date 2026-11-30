# Locoomo Merchant API

Ship parcels to your customers through Locoomo's network of pickup stations ("Nodes")
across Nigeria. Your buyer picks a Node at checkout. You create a shipment and drop the
parcel at a Locoomo hub or Node. We move it, notify the buyer, and hold it until they
collect it with a one-time code. You follow every step by webhook.

> **Status: v1. The sandbox is open** (test keys, Nodes and quotes, test shipments,
> simulator, webhooks, wallet). **Live shipments** (drop-off at a Node) are built and open
> per environment as Locoomo switches them on. This document is the agreed contract for the
> v1 Merchant API. Endpoints are rolled out in the
> order of the [Changelog](#18-changelog). Within v1 we only make
> [additive changes](#3-versioning-and-stability); anything marked *Preview* may still be
> refined before it goes live, and we'll announce it here.

## Contents

1. [How it works](#1-how-it-works)
2. [Quick start (sandbox, 10 minutes)](#2-quick-start-sandbox-10-minutes)
3. [Versioning and stability](#3-versioning-and-stability)
4. [Authentication and API keys](#4-authentication-and-api-keys)
5. [Requests and responses](#5-requests-and-responses)
6. [Nodes and quotes: your checkout picker](#6-nodes-and-quotes-your-checkout-picker)
7. [Shipments](#7-shipments)
8. [Shipment statuses](#8-shipment-statuses)
9. [Labels and parcel identification](#9-labels-and-parcel-identification)
10. [Manifests: bulk drop-off at a hub](#10-manifests-bulk-drop-off-at-a-hub)
11. [Collection, delivery exceptions and returns](#11-collection-delivery-exceptions-and-returns)
12. [Webhooks](#12-webhooks)
13. [Sandbox and testing](#13-sandbox-and-testing)
14. [Billing: wallet, pricing, invoices](#14-billing-wallet-pricing-invoices)
15. [Claims (lost or damaged parcels)](#15-claims-lost-or-damaged-parcels)
16. [Errors](#16-errors)
17. [Go-live checklist](#17-go-live-checklist)
18. [Changelog](#18-changelog)

---

## 1. How it works

```
 Your checkout                 Your warehouse              Locoomo                       Your buyer
 ─────────────                 ──────────────              ───────                       ──────────
 Buyer picks a Node ◄── GET /nodes, GET /quotes
 (you store nodeId)
                               POST /shipments ──────────► hold on your wallet
                               print label, pack
                               POST /manifests (optional)
                               drop at hub/Node ─────────► scanned in, charged ─────► webhook: received
                                                           moved to buyer's Node ───► webhook: in_transit
                                                           shelved, code sent ──────► SMS/email with code
                                                                                       webhook: ready_for_collection
                                                           buyer shows code ────────► webhook: collected
```

| Term | Meaning |
|---|---|
| **Node** | A Locoomo pickup station (shop counter) where buyers collect parcels. |
| **Hub** | A Node that accepts bulk drop-offs from merchants. Your account manager assigns yours. |
| **Shipment** | One parcel to one buyer, identified by your `reference` and our `trackingCode` (`LCM-7K3M-Q9TD`). |
| **Manifest** | A batch of shipments you drop at a hub together. Optional, but recommended above about 20 parcels a day. |
| **Test / live** | Two separate worlds on one account, chosen by the API key you use. Test never touches real Nodes or money. |

**What Locoomo does not do:** we don't collect payment from your buyer. There is no cash on
delivery. You charge your buyer however you like. Locoomo charges **you** per shipment from
a prepaid wallet.

---

## 2. Quick start (sandbox, 10 minutes)

1. **Create an account** at the merchant dashboard (`merchant.locoomo.com`), verify your
   email and create your business. Test keys are available immediately (from the API-keys
   release, see the [changelog](#18-changelog)). You don't need approval to build.
2. **Copy your test secret key** from *Developers › API keys*: `sk_test_…`.
3. **Find a Node** (your checkout would show this list to the buyer):

   ```bash
   curl "https://api.locoomo.com/api/v1/merchant/nodes?near=6.5244,3.3792&radiusKm=5" \
     -H "Authorization: Bearer sk_test_…"
   ```

4. **Create a shipment** to one of the returned Node ids:

   ```bash
   curl https://api.locoomo.com/api/v1/merchant/shipments \
     -H "Authorization: Bearer sk_test_…" \
     -H "Content-Type: application/json" \
     -H "Idempotency-Key: 6f1d2c1e-9a7b-4f1e-8d2a-3b9c0e5f7a11" \
     -d '{
       "reference": "ORDER-10001",
       "destinationNodeId": "8b0e…",
       "origin": { "type": "node", "nodeId": "<the Node you drop at>" },
       "receiver": { "name": "Chioma Okafor", "phone": "08031234567", "email": "chioma@example.com" },
       "parcel": { "description": "Phone case", "size": "small", "weightKg": 0.3 }
     }'
   ```

5. **Add a webhook endpoint** in *Developers › Webhooks*. Use any HTTPS URL; for a quick
   look, a request-inspector service works.
6. **Simulate delivery**: in the dashboard's test simulator, or with
   `POST /test/shipments/{id}/simulate` ([§13](#13-sandbox-and-testing)). Watch
   `shipment.received` → `shipment.in_transit` → `shipment.ready_for_collection` →
   `shipment.collected` arrive at your endpoint.

When that loop works, follow the [go-live checklist](#17-go-live-checklist).

**OpenAPI and Postman.** The contract is served as OpenAPI 3 at
`GET /api/v1/merchant/openapi.json` (for code generators such as openapi-typescript) and as a
ready-made Postman collection at `GET /api/v1/merchant/postman.json`. Import the collection,
set its `secretKey` variable to your `sk_test_…` key, and every endpoint is there, grouped as
in this guide, with example bodies and an `Idempotency-Key` on each POST. Both are generated
from the code, so they always match the API.

---

## 3. Versioning and stability

- Base URL: `https://api.locoomo.com/api/v1/merchant` (production). The sandbox uses the
  same URL; your test key selects test mode. The version is in the path.
- **Within v1 we only add**: new endpoints, new optional request fields, new response
  fields, new enum values (statuses, error codes, event types) and new webhook event
  types. Build your integration to **ignore unknown fields and tolerate unknown enum
  values**. For example, treat an unknown status as "in progress" and keep the last known
  state.
- Removing or renaming anything, or changing a field's meaning, only happens in a new
  version (`/v2`). v1 keeps working for at least **6 months** after v2 ships. Responses
  from deprecated endpoints carry `Deprecation` and `Sunset` headers.
- The machine-readable spec is at `GET /api/v1/merchant/openapi.json` (OpenAPI 3.1).
  Generate typed clients from it.

---

## 4. Authentication and API keys

| Key | Prefix | Use from | Can do |
|---|---|---|---|
| Secret key | `sk_test_…` / `sk_live_…` | **Your servers only** | Everything its scopes allow |
| Publishable key | `pk_test_…` / `pk_live_…` | Browsers and mobile apps (your checkout) | Read Nodes and quotes only |

```
Authorization: Bearer sk_live_9fQ2…
```

- The **key decides the mode**: a `_test_` key only ever sees test data; a `_live_` key
  only live data. Ids from one mode don't exist in the other.
- **Secret keys are shown once**, when you create them. Store them in a secrets manager.
  We only keep a hash, so a lost key must be rolled.
- **Live keys** need an approved account and two-factor authentication on the account
  owner. Creating one also requires a fresh identity confirmation in the dashboard.
- **Scopes** (secret keys): `shipments:read`, `shipments:write`, `manifests:write`,
  `webhooks:manage`, `wallet:read`, `claims:write`, and `sellers:manage` (platform partners
  only, §7.7). New keys get all of them except `webhooks:manage` and `sellers:manage`. A key used on an endpoint outside its scopes gets
  `403 INSUFFICIENT_SCOPE`.
- **Optional restrictions**: an IP allow-list per secret key; an allowed-origins list per
  publishable key; and "hide prices" on a publishable key if your negotiated rates
  shouldn't be visible in the browser.
- **Rotation without downtime**: *Roll key* creates a new key and keeps the old one working
  for a period you choose (now, 1 hour, 24 hours or 7 days). Deploy the new key, then let
  the old one expire.
- **Leaked key?** Roll it immediately (choose "now"). The dashboard also has *Revoke all
  live keys*.
- Never put a secret key in a URL. Keys in query strings are rejected.

Invalid, revoked or expired keys all return the same `401 INVALID_API_KEY`. So do keys
used from an IP or browser origin outside their allow-list. A missing `Authorization` header,
or one that isn't a `Bearer sk_…`/`pk_…` key, is `401 UNAUTHENTICATED`.

**Check a key**: `GET /ping` (any key) tells you which account and mode it belongs to and
what it may do:

```bash
curl https://api.locoomo.com/api/v1/merchant/ping -H "Authorization: Bearer sk_test_…"
```

```json
{
  "success": true,
  "data": {
    "merchantId": "5d0c…",
    "mode": "test",
    "keyKind": "secret",
    "scopes": ["shipments:read", "shipments:write", "manifests:write", "wallet:read", "claims:write", "nodes:read", "quotes:read"]
  }
}
```

Every key, secret or publishable, can read Nodes and quotes (`nodes:read`, `quotes:read`).
Changes to a key (revoke, roll, new restrictions) apply immediately.

---

## 5. Requests and responses

### 5.1 Envelope

Every response is JSON in an envelope. Read `data`.

```json
{
  "success": true,
  "data": { "id": "…", "status": "created" },
  "meta": { "correlationId": "b1f2c3d4-…", "timestamp": "2026-11-12T09:14:00.000Z" }
}
```

```json
{
  "success": false,
  "error": {
    "code": "INSUFFICIENT_WALLET_BALANCE",
    "message": "Your wallet balance is too low for this shipment",
    "correlationId": "b1f2c3d4-…",
    "details": [{ "field": "receiver.phone", "constraint": "isPhoneE164", "message": "receiver.phone must be a valid phone number" }]
  }
}
```

- Branch on **`error.code`** (stable). `message` is human-readable and may change.
- `details` appears on validation errors (`400 VALIDATION_FAILED`). `field` is the full
  path, e.g. `receiver.phone`, or `items[3].receiver.phone` in bulk requests.
- Quote the **`correlationId`** (also in the `X-Correlation-Id` response header) when you
  contact support.

### 5.2 Conventions

| | |
|---|---|
| Money | Integer **kobo** (`₦1 = 100`), field names end in `Kobo`: `434400` = ₦4,344.00 |
| Time | ISO-8601 UTC (`2026-11-12T09:14:00.000Z`). Working-day rules use Africa/Lagos time |
| Phone numbers | Any Nigerian format is accepted (`0803…`, `234803…`, `+234 803…`). Responses are E.164 (`+2348031234567`) |
| Ids | UUIDs. Look up by your own id with `?reference=` |
| Request body | JSON, UTF-8, max **1 MB** (`413 PAYLOAD_TOO_LARGE`). Larger batches go through [imports](#73-bulk-create) |
| Unknown request fields | Rejected (`400 VALIDATION_FAILED`). This catches typos in field names |

### 5.3 Idempotency: retry without duplicates

Send an `Idempotency-Key` header (we recommend a UUID v4) on every `POST`. If the request
times out or the connection drops, **retry with the same key and the same body**:

| Situation | Result |
|---|---|
| First request with this key | Processed normally |
| Same key + same body again | The **original response**, header `Idempotent-Replayed: true`. Nothing is created twice |
| Same key + different body | `422 IDEMPOTENCY_KEY_REUSED` |
| Same key while the first is still running | `409 IDEMPOTENCY_IN_PROGRESS`. Retry in a second |
| First attempt failed with an error | Retrying with the same key runs it again |

Keys are kept for **24 hours** and are scoped to your account and mode. Your shipment
`reference` is a second safety net: it's unique per account and mode
(`409 DUPLICATE_REFERENCE` returns the existing shipment's id).

### 5.4 Pagination and syncing

List endpoints use cursors:

```
GET /shipments?limit=100&updatedSince=2026-11-12T00:00:00Z
→ { "items": [...], "nextCursor": "eyJ0IjoiMjAy…", "hasMore": true }
GET /shipments?limit=100&updatedSince=2026-11-12T00:00:00Z&cursor=eyJ0IjoiMjAy…
```

- `limit` is 1–200 (default 50). Pass `nextCursor` back until `hasMore` is `false`.
- **Keeping your system in sync**: webhooks are the primary channel. As a safety net, poll
  `updatedSince=<last successful sync time minus 5 minutes>` every 15–60 minutes and apply
  any changes you missed.

### 5.5 Rate limits

| Key | Limit |
|---|---|
| `sk_live_…` | 50 requests/second burst, 3,000/minute |
| `sk_test_…` | 25 requests/second |
| `pk_…` | 30 requests/second per key per end-user IP |

Every response carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`
(seconds until the window resets; for live secret keys these describe the per-minute window).
Over the limit you get `429 RATE_LIMITED` with `Retry-After` (seconds). Back off and retry.
Need more? Ask your account manager.

Many invalid keys from one IP (30 in a minute) block that IP's key attempts for a minute
(`429`), so fix a misconfigured key before retrying in a loop.

**Daily volume:** accounts also have a daily live-shipment limit (generous: individual
sellers 2,000, businesses 100,000). We email you at 80%. At 100%, creation returns
`429 DAILY_LIMIT_REACHED` until midnight Lagos time.

---

## 6. Nodes and quotes: your checkout picker

At checkout your buyer chooses the Node where they'll collect. You can call these
endpoints from the browser with a **publishable key** (CORS is enabled for your allowed
origins), or from your server with a secret key.

### `GET /nodes`

| Query | |
|---|---|
| `near=lat,lng` | Sort by distance from this point (e.g. the buyer's address or device location) |
| `radiusKm` | With `near`. Default 10, max 50 |
| `q` | Search name, address and area |
| `state`, `city` | Filters |
| `parcelSize` | Only Nodes that can currently accept this size (`small` · `medium` · `large` · `extra_large`) |
| `limit`, `cursor` | Pagination (§5.4): `limit` 1–200, default 50 |

Only Nodes that are open for business **and have shelf space** are returned: nearest first
with `near`, otherwise by name. `distanceKm` is `null` without `near`. Test and live keys see
the same Nodes (test shipments point at real Nodes but never reach them).

```json
{
  "items": [
    {
      "id": "8b0e2f4a-…",
      "name": "Yaba Node — Herbert Macaulay",
      "address": "312 Herbert Macaulay Way, Yaba",
      "city": "Lagos",
      "state": "Lagos",
      "latitude": 6.5095,
      "longitude": 3.3711,
      "distanceKm": 1.42,
      "openingHours": {
        "mon": [{ "open": "08:00", "close": "20:00" }],
        "sun": []
      },
      "contactPhone": "+2348090000000",
      "acceptingParcels": true
    }
  ],
  "nextCursor": null,
  "hasMore": false
}
```

### `GET /nodes/{id}`

One Node, same shape. Use it to re-check a stored Node before creating a shipment:
`404 NOT_FOUND` if it has closed or been withdrawn. A Node that's temporarily full is still
returned, with `acceptingParcels: false`; shipments to it still go ahead, and we reroute
if it's still full when the parcel arrives (§6, picker tips).

### `GET /quotes`

| Query | |
|---|---|
| `destinationNodeId` | Required |
| `parcelSize` | Required: `small` · `medium` · `large` · `extra_large` |
| `weightKg`, `lengthCm`, `widthCm`, `heightCm` | Optional; more accurate price |
| `originNodeId` | Where you'll drop the parcel. Optional once a hub is assigned to your account (it defaults to that hub); until then required (`422 ORIGIN_REQUIRED`) |

```json
{
  "currency": "NGN",
  "amountKobo": 180000,
  "breakdown": { "baseKobo": 120000, "distanceKobo": 69000, "volumeDiscountKobo": -9000, "vatKobo": 12558 },
  "vehicleClass": "motorbike",
  "estimatedReadyInWorkingDays": 2
}
```

- `baseKobo + distanceKobo + volumeDiscountKobo = amountKobo`. Prices include VAT;
  `vatKobo` is the VAT **already included** in `amountKobo` (not added on top), and is
  `0` until VAT is itemised on your invoices.
- `estimatedReadyInWorkingDays` runs from drop-off to ready for collection. An estimate.
- Errors: `404 NOT_FOUND` (a Node isn't available), `422 NO_DELIVERY_OPTION` (too big or
  heavy for any vehicle, or no courier covers the route), `422 ORIGIN_REQUIRED`.

**Quotes are estimates.** The price is fixed when you create the shipment, and adjusted
once when we measure the parcel at drop-off ([§14](#14-billing-wallet-pricing-invoices)).
Publishable keys with "hide prices" return `amountKobo: null` and `breakdown: null`.

**Picker tips:**
- Show a map and list, sorted by distance, with opening hours.
- Store `destinationNodeId` with your order, not the name.
- If the buyer's Node is full or closed when the parcel is dropped off, **we handle it**:
  the parcel waits at its origin while we pick a nearby Node (within a working day),
  then we tell the buyer and send you `shipment.destination_changed` (`destination` is
  the new Node, `destination.changed: true`, `data.previousDestination` the old one).
  You don't need to ask the buyer again, and you aren't charged any difference.
- Small Nodes may cap how many merchant parcels a day can be addressed to them; a capped
  Node answers `422 DESTINATION_NODE_UNAVAILABLE` at creation. Offer the buyer another.

---

## 7. Shipments

### 7.1 Create: `POST /shipments`

Scope `shipments:write`. Send `Idempotency-Key`.

```json
{
  "reference": "TEMU-ORD-88412-1",
  "destinationNodeId": "8b0e2f4a-…",
  "origin": { "type": "hub" },
  "receiver": {
    "name": "Chioma Okafor",
    "phone": "08031234567",
    "email": "chioma@example.com"
  },
  "parcel": {
    "description": "Wireless earbuds",
    "size": "small",
    "weightKg": 0.4,
    "lengthCm": 15,
    "widthCm": 10,
    "heightCm": 6,
    "handling": ["fragile"],
    "declaredValueKobo": 2500000
  },
  "externalBarcode": "TM123456789NG",
  "notifyReceiver": "locoomo",
  "metadata": { "orderId": "88412", "warehouse": "CN-SZ-2" }
}
```

| Field | Rules |
|---|---|
| `reference` | Required. Your id for this parcel, 1–64 chars, unique per account and mode |
| `destinationNodeId` | Required. From `/nodes` |
| `origin` | `{ "type": "hub" }` (your assigned hub; the default once you have one) or `{ "type": "node", "nodeId": "…" }` for drop-off at a specific Node. **Required as `node` until a hub is assigned to your account** (`422 ORIGIN_REQUIRED`). You may still drop it at any other Node (not the buyer's): it's accepted there, becomes the `origin`, and the fee is re-priced from where it really arrived (`shipment.received` carries `previousOrigin`, then `shipment.fee_adjusted` if the price changed) |
| `receiver.name` | Required, 2–100 chars |
| `receiver.phone` | Required, valid phone |
| `receiver.email` | Optional. We recommend it: email is always sent, SMS where available |

Receiver details are personal data. We keep them **180 days after the shipment is
finished** (collected, returned, cancelled, refused, disposed or lost), then redact them:
the shipment's `receiver.name` reads `[redacted]` and phone and email are emptied. Keep
your own copy if you need it longer (you're responsible for it under your privacy
policy). Sandbox shipments are deleted after 90 days.
| `parcel.description` | Required, ≤ 500 chars. Be specific ("Wireless earbuds", not "Item") |
| `parcel.size` | Required: `small` · `medium` · `large` · `extra_large` |
| `parcel.weightKg` | Optional, 0.1–1000 |
| `parcel.lengthCm` / `widthCm` / `heightCm` | Optional, 1–500 each; send all three or none |
| `parcel.handling` | Optional: any of `fragile`, `keep_upright`, `perishable`, `liquid` |
| `parcel.declaredValueKobo` | Optional. Basis for claims; compensation is capped (see [§15](#15-claims-lost-or-damaged-parcels)) |
| `externalBarcode` | Optional. A barcode already on the parcel; our hub scanners accept it instead of our label ([§9](#9-labels-and-parcel-identification)) |
| `notifyReceiver` | Optional. `locoomo` (default): we send the collection code by SMS/email. `merchant`: you relay it in your own app, since we include it in the `ready_for_collection` webhook. `both`: both. `merchant`/`both` must be enabled on your account first |
| `metadata` | Optional. Up to 50 keys (≤ 40 chars) with string values (≤ 500 chars), 8 KB total, echoed back everywhere |

Response `201`: the [Shipment object](#74-the-shipment-object), status `created`.

What happens at creation:
- The quoted fee is **held** on your wallet (not charged yet). Insufficient balance →
  `402 INSUFFICIENT_WALLET_BALANCE` with `requiredKobo` and `availableKobo`.
- We check the receiver can be reached. With `notifyReceiver: "locoomo"` and no email,
  SMS must be available; otherwise `422 RECEIVER_UNREACHABLE`. Add an email, or use
  `merchant`/`both`.
- If the parcel isn't dropped within **60 days** (hub) or **14 days** (Node), the shipment
  expires, the hold is released and you get `shipment.expired`. The deadline is in
  `dropDeadline`.
- Other errors: `422 DESTINATION_NODE_UNAVAILABLE` (closed or withdrawn; a full Node is
  accepted, see §6), `422 ORIGIN_NODE_UNAVAILABLE`, `422 RECEIVER_RELAY_NOT_ENABLED`
  (`notifyReceiver` `merchant`/`both` not enabled yet), `422 NO_DELIVERY_OPTION`.
- **Live mode** needs an approved account and a funded live wallet. Until Locoomo opens
  live shipments, live creation returns `403 LIVE_SHIPMENTS_NOT_AVAILABLE`; reads work.
  Live shipments get an `LCM-` tracking code and a public `trackingUrl`. Also refused in
  live mode: `403 MERCHANT_SUSPENDED` (no new shipments while suspended; existing ones
  continue), `403 SHIPMENT_CREATION_PAUSED` (paused by Locoomo for your account),
  and `429 DAILY_LIMIT_REACHED` (§5.5).

### 7.2 Read and list

- `GET /shipments/{id}`
- `GET /shipments?reference=TEMU-ORD-88412-1`
- `GET /shipments?status=ready_for_collection&destinationNodeId=…&manifestId=…&createdFrom=…&createdTo=…&updatedSince=…&limit=&cursor=`
- `GET /shipments/{id}/timeline`: the event history (what, when, which Node), oldest
  first. Besides statuses it includes `updated`, `fee_adjusted` and `destination_changed`.

Lists are newest first. With `updatedSince` they're **oldest change first** (`updatedAt`
ascending), which is what a sync loop wants: page through to the end and remember the
time you started.

```json
[
  { "type": "created", "at": "2026-11-12T09:14:00.000Z", "nodeName": null, "sequence": 1, "data": null },
  { "type": "received", "at": "2026-11-14T11:02:00.000Z", "nodeName": "Ikeja Hub", "sequence": 2, "data": null },
  { "type": "fee_adjusted", "at": "2026-11-14T11:02:00.000Z", "nodeName": "Ikeja Hub", "sequence": 3,
    "data": { "adjustment": { "previousKobo": 180000, "newKobo": 210000, "differenceKobo": 30000, "reason": "measured" } } },
  { "type": "in_transit", "at": "2026-11-14T15:40:00.000Z", "nodeName": "Ikeja Hub", "sequence": 4, "data": null },
  { "type": "ready_for_collection", "at": "2026-11-15T10:05:00.000Z", "nodeName": "Yaba Node — Herbert Macaulay", "sequence": 5, "data": null }
]
```

`data` holds the same details as the matching webhook's extras (§12.2): `reason`,
`adjustment`, `previousOrigin`, `changed`, … It never contains collection codes.

### 7.3 Bulk create

- `POST /shipments/bulk` takes up to **100** shipments in one synchronous call
  (`{ "items": [ …same shape as create… ] }`). Each item succeeds or fails on its own:

  ```json
  {
    "results": [
      { "index": 0, "ok": true, "shipment": { "id": "…", "trackingCode": "LCM-…", "…": "the full Shipment object" } },
      { "index": 1, "ok": false, "error": { "code": "VALIDATION_FAILED", "details": [{ "field": "items[1].receiver.phone", "constraint": "isPhoneE164", "message": "…" }] } }
    ]
  }
  ```

- **`POST /shipment-imports`** (scope `shipments:write`) takes up to **10,000** shipments
  and creates them in the background, each exactly as `POST /shipments` would (same
  validation, wallet hold, limits). Send either:
  - JSON: `{ "items": [ …same shape as create… ] }` (the 1 MB body limit applies, about
    3,000 shipments), or
  - a CSV file as `multipart/form-data` field `file` (up to 5 MB).

  Response `201` straight away: `{ "id", "status": "queued", "source", "totalRows",
  "created", "failed", "pending", … }`. Up to 3 imports per mode can be waiting or running
  (`409 IMPORTS_IN_PROGRESS`); a file we can't read is `422 INVALID_IMPORT_FILE`; 0 or
  more than 10,000 shipments is `422 IMPORT_SIZE`.
- **`GET /shipment-imports/{id}`**: `status` `queued` → `processing` → `done` (or `failed`
  with `failureReason`, when the account stops being able to create shipments mid-way).
  Poll every few seconds; thousands of rows take a few minutes. Each created shipment
  also fires `shipment.created` as usual.
- **`GET /shipment-imports/{id}/rows?status=failed&limit=&cursor=`**: rows in file order,
  `{ index, line, status, reference, shipmentId, error }`. `line` is the CSV line (1 is
  the header); `error` is the same as `POST /shipments` would return, with field names
  like `receiver.phone`. Fix the failed rows and import them again.
- **`GET /shipment-imports`** lists your imports, newest first.
- **CSV format** (`GET /shipment-imports/template.csv` gives the header and an example
  row): comma-separated, UTF-8 (a BOM from Excel is fine), fields with commas or line
  breaks in double quotes. Columns, in any order and any case:

  | Column | Maps to | Required |
  |---|---|---|
  | `reference` | `reference` | ✓ |
  | `destination_node_id` | `destinationNodeId` | ✓ |
  | `origin_node_id` | `origin: { type: "node", nodeId }` | until your hub is assigned |
  | `receiver_name`, `receiver_phone` | `receiver.name`, `receiver.phone` | ✓ |
  | `receiver_email` | `receiver.email` | |
  | `description`, `size` | `parcel.description`, `parcel.size` | ✓ |
  | `weight_kg`, `length_cm`, `width_cm`, `height_cm` | `parcel.*` | |
  | `handling` | `parcel.handling`, several separated by `;` or `\|` | |
  | `declared_value_ngn` | `parcel.declaredValueKobo` (**naira** in the file, × 100) | |
  | `external_barcode`, `notify_receiver` | as in create | |
  | `meta_<key>` | `metadata.<key>` | |

  Unknown columns are refused (so typos don't silently drop data).

### 7.4 The Shipment object

```json
{
  "id": "0c7e5a7b-…",
  "mode": "live",
  "reference": "TEMU-ORD-88412-1",
  "trackingCode": "LCM-7K3M-Q9TD",
  "trackingUrl": "https://app.locoomo.com/track/LCM-7K3M-Q9TD?t=Vd3…",
  "status": "ready_for_collection",
  "sequence": 5,
  "statusChangedAt": "2026-11-15T10:05:00.000Z",
  "origin": { "type": "hub", "nodeId": "…", "nodeName": "Ikeja Hub" },
  "destination": {
    "nodeId": "8b0e2f4a-…",
    "nodeName": "Yaba Node — Herbert Macaulay",
    "address": "312 Herbert Macaulay Way, Yaba",
    "city": "Lagos",
    "state": "Lagos",
    "changed": false
  },
  "receiver": { "name": "Chioma Okafor", "phone": "+2348031234567", "email": "chioma@example.com" },
  "parcel": {
    "description": "Wireless earbuds",
    "size": "small",
    "weightKg": 0.4,
    "lengthCm": 15,
    "widthCm": 10,
    "heightCm": 6,
    "handling": ["fragile"],
    "declaredValueKobo": 2500000,
    "measured": { "weightKg": 0.45, "size": "small" }
  },
  "externalBarcode": "TM123456789NG",
  "manifestId": null,
  "fee": {
    "currency": "NGN",
    "quotedKobo": 180000,
    "chargedKobo": 180000,
    "state": "charged",
    "breakdown": { "baseKobo": 120000, "distanceKobo": 60000, "volumeDiscountKobo": -9000, "vatKobo": 9000 }
  },
  "collection": {
    "deadline": "2026-11-26T22:59:59.000Z",
    "collectedAt": null,
    "method": null,
    "collectorName": null
  },
  "return": null,
  "exception": null,
  "notifyReceiver": "locoomo",
  "metadata": { "orderId": "88412", "warehouse": "CN-SZ-2" },
  "createdAt": "2026-11-12T09:14:00.000Z",
  "updatedAt": "2026-11-15T10:05:00.000Z"
}
```

| Field | Notes |
|---|---|
| `trackingUrl` | Public tracking page. Put it in your order emails; it's safe to share with the buyer. `null` in test mode |
| `dropDeadline` | Drop the parcel off before this, or the shipment expires |
| `sequence` | Increases on every change. Use it to discard out-of-order webhooks ([§12.4](#124-ordering-and-duplicates)) |
| `destination.changed` | `true` if we rerouted to another Node (the buyer was told) |
| `parcel.measured` | What we measured at drop-off, if it differed |
| `fee.state` | `held` (created) → `charged` (received), or `released` (cancelled, expired or refused before drop-off) |
| `collection.deadline` | End of the 7-working-day collection window |
| `collection.method` | `code` or `id_check` (buyer showed photo ID at the counter) |
| `return` | When returning: `{ "reason": "not_collected" \| "delivery_failed" \| "merchant_request", "readyForCollectionAt": … }` |
| `exception` | `{ "type": "lost" \| "damaged", "reportedAt": …, "claimId": … }` |

### 7.5 Change, cancel, return

| Endpoint | Allowed when | Effect |
|---|---|---|
| `PATCH /shipments/{id}` | `receiver.*`: until `collected` (the buyer gets a fresh code; `"email": null` removes it). `destinationNodeId`, `parcel` (send the whole object): only while `created` (re-quoted; the hold is adjusted). `metadata`: replaced, any time | Updated shipment; `shipment.updated` webhook. Otherwise `409 SHIPMENT_NOT_EDITABLE` |
| `POST /shipments/{id}/cancel` | Only while `created` (not yet dropped off) | `cancelled`, hold released. Otherwise `409 SHIPMENT_NOT_CANCELLABLE` |
| `POST /shipments/{id}/return-to-sender` | From `received` until `ready_for_collection` (e.g. the buyer cancelled their order) | Status `returning`. On the buyer's shelf, it comes back straight away and the buyer's code stops working. Still on its way, it finishes the trip and turns round at the buyer's Node without being offered to the buyer. Either way it comes back to your hub/Node ([§11](#11-collection-delivery-exceptions-and-returns)). No extra fee in v1. Asking twice, or too late, is `409 SHIPMENT_NOT_RETURNABLE` |

A cancel that races with the drop-off scan has one winner. If the parcel was scanned
first, you get `409 SHIPMENT_NOT_CANCELLABLE`; use return-to-sender instead.

### 7.6 Pick links: let the buyer choose their Node

No checkout to put a Node picker in (you sell on WhatsApp or Instagram)? Create a **pick
link** and send it to the buyer. They open it, choose the Node nearest them, and the
shipment is created at that moment, exactly as if you had called `POST /shipments`: the fee
is held on your wallet, `shipment.created` fires and the buyer is told how to collect.

```bash
curl https://api.locoomo.com/api/v1/merchant/pick-links \
  -H "Authorization: Bearer sk_test_…" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: 0b8e6f8e-2b1a-4b8e-9d55-6a4f3f1e0c21" \
  -d '{
    "shipment": {
      "reference": "IG-2041",
      "origin": { "type": "node", "nodeId": "<the Node you drop at>" },
      "receiver": { "name": "Ngozi Adeyemi", "phone": "08035550123" },
      "parcel": { "description": "Sandals", "size": "small", "weightKg": 0.6 }
    },
    "hidePrices": false
  }'
```

`shipment` is a `POST /shipments` body **without** `destinationNodeId`. It's checked now, so
mistakes surface to you, not to the buyer (`400 VALIDATION_FAILED`, fields prefixed
`shipment.`). The response:

```json
{
  "id": "5f0c…",
  "reference": "IG-2041",
  "status": "open",
  "url": "https://locoomo.com/pick/q8V0c3n9…",
  "receiverName": "Ngozi Adeyemi",
  "hidePrices": false,
  "expiresAt": "2026-11-30T10:00:00.000Z",
  "shipmentId": null,
  "usedAt": null,
  "createdAt": "2026-11-23T10:00:00.000Z"
}
```

- **One use, 7 days.** `status` is `open`, `used` (then `shipmentId` is set), `cancelled`
  or `expired`.
- **One open link per reference**: a second link with it is `409 DUPLICATE_REFERENCE`
  (`existingPickLinkId`). An expired link frees it. Don't create a shipment with the same
  reference yourself while the link is open: the link then stops working (`cancelled`).
- **Checked at creation**, so they fail to you rather than to the buyer: your account must
  be able to create shipments in that mode (approved, not paused) and the draft needs an
  `origin` unless you have a hub (`422 ORIGIN_REQUIRED`).
- **What the buyer sees:** your trading name, their first name, the parcel description and
  size, and the Nodes near them. With `"hidePrices": true` no prices are shown; otherwise
  each Node shows the delivery price you'll be charged.
- **If the pick can't go through** (the Node can't take it, your wallet can't cover it, your
  account is paused), the buyer is asked to pick again or to contact you, and the link stays
  open. We don't email you when that happens, so watch your wallet (a low-balance alert
  helps) and check the link's status.

| Endpoint | |
|---|---|
| `POST /pick-links` | Create (scope `shipments:write`) |
| `GET /pick-links` | Newest first, `limit` (≤ 100) and `cursor` |
| `GET /pick-links/{id}` | One link, with its `url` |
| `POST /pick-links/{id}/cancel` | Only while `open`, otherwise `410 PICK_LINK_UNAVAILABLE` |

### 7.7 Platform partners: registering your sellers

For e-commerce platforms (for example a store builder) whose sellers ship with Locoomo.
Your account is enabled as a **platform partner** by your Locoomo account manager. You then
register each seller once, from your server, and Locoomo:

- creates the seller's own merchant account, approved on your word (you verified the
  seller; your partner agreement covers it);
- creates a Locoomo login for the seller's owner, and **emails them directly** a link to
  the seller dashboard, their sign-in email and a **one-time password**. You never see the
  password. The seller chooses their own password the first time they sign in. The one-time
  password expires after 7 days.

If the owner's email already has a Locoomo account, that account is connected to the new
seller instead, and the email tells them to sign in with the password they already have.
An email that already belongs to another merchant team is refused
(`409 SELLER_EMAIL_UNAVAILABLE`).

Use a **live** secret key with the `sellers:manage` scope (not given to new keys by default:
tick it when you create the key). Seller registration creates real accounts and sends real
emails, so test keys get `403 LIVE_MODE_ONLY`: build and test your integration on our
staging environment.

```bash
curl https://api.locoomo.com/api/v1/merchant/platform/sellers \
  -H "Authorization: Bearer sk_live_…" \
  -H "Idempotency-Key: 7c4e…" \
  -H "Content-Type: application/json" \
  -d '{
    "externalId": "store_48213",
    "type": "individual",
    "tradingName": "Ada Stores",
    "owner": {
      "firstName": "Ada",
      "lastName": "Obi",
      "email": "ada@example.com",
      "phone": "08031234567"
    },
    "address": { "line1": "12 Allen Avenue", "city": "Ikeja", "state": "Lagos" },
    "storeUrl": "https://adastores.example.com"
  }'
```

`201` returns the Seller:

```json
{
  "success": true,
  "data": {
    "id": "9f2b…",
    "externalId": "store_48213",
    "type": "individual",
    "status": "approved",
    "tradingName": "Ada Stores",
    "owner": { "firstName": "Ada", "lastName": "Obi", "email": "ada@example.com" },
    "contactPhone": "+2348031234567",
    "address": { "line1": "12 Allen Avenue", "line2": null, "city": "Ikeja", "state": "Lagos" },
    "storeUrl": "https://adastores.example.com",
    "category": null,
    "account": {
      "state": "awaiting_first_sign_in",
      "temporaryPasswordExpiresAt": "2026-12-07T10:00:00.000Z"
    },
    "createdAt": "2026-11-30T10:00:00.000Z"
  }
}
```

| Field | |
|---|---|
| `externalId` | Your id for the seller, 1–100 of `A-Z a-z 0-9 . _ : -`. Unique per platform: sending it again answers `409 SELLER_ALREADY_REGISTERED` with `details.sellerId` |
| `type` | `business` or `individual` |
| `tradingName` | The store name buyers see in notifications |
| `owner` | `firstName`, `lastName`, `email` (where the sign-in details go), `phone` |
| `address`, `storeUrl`, `category` | Optional |
| `account.state` | `awaiting_first_sign_in` until the owner chooses their password, then `active` |

| Endpoint | |
|---|---|
| `POST /platform/sellers` | Register a seller (above) |
| `GET /platform/sellers` | Newest first, `limit` (≤ 100), `cursor`; `?externalId=` finds one by your id |
| `GET /platform/sellers/{id}` | One seller |
| `POST /platform/sellers/{id}/resend-credentials` | Emails the owner a new one-time password (the old one stops working). Only before their first sign-in, otherwise `409 SELLER_ALREADY_SIGNED_IN`: they can use *Forgot password* |

#### Acting for a seller: `Locoomo-Seller`

Send the seller's Locoomo `id` in a `Locoomo-Seller` header and the request is made **as
that seller**, with your own key (its scopes apply as usual):

```bash
curl https://api.locoomo.com/api/v1/merchant/shipments \
  -H "Authorization: Bearer sk_live_…" \
  -H "Locoomo-Seller: 9f2b…" \
  -H "Content-Type: application/json" \
  -d '{ "reference": "ORD-1001", "destinationNodeId": "…", "origin": { "type": "node", "nodeId": "…" }, "receiver": { … }, "parcel": { … } }'
```

The shipment belongs to the seller: read, change, cancel, label and track it with the same
header (without it you get `404`). The header works on shipments (§7.1–7.5, labels and the
sandbox simulator), pick links (§7.6), imports (§7.3), returns and return batches (§11.3),
claims (§15), `GET /reports/summary` and `POST /exports/shipments`. Anywhere else it is
refused with `400 SELLER_CONTEXT_NOT_SUPPORTED`. An id that isn't one of your sellers is
`404`; using it without being a platform partner is `403 NOT_A_PLATFORM`.

A seller's **live** parcels are created only through you (your key or your team, directly
or through your pick links and imports). The seller's own dashboard and keys get
`403 SHIPS_THROUGH_PLATFORM` for live shipments; they can still follow their parcels there.

#### Billing: one wallet

You pay for your sellers' parcels from **your** wallet (§14): the fee is held on your wallet
at creation and charged at drop-off, and re-pricing and storage fees land there too. Claim
payouts for a seller's parcel are credited to you. Your sellers are priced at **your** rate:
your negotiated discount, or the volume tier of you and all your sellers together. Your
wallet lines carry `sellerId` (`GET /wallet/entries`, the wallet export), and your monthly
statement CSV has `seller_id` and `seller` columns. Your tax invoice is one invoice for you.

**`GET /platform/sellers/usage?month=YYYY-MM`** (scope `wallet:read`) is the per-seller
breakdown for one Lagos month and mode, so you can bill your sellers:

```json
{
  "month": "2026-11",
  "mode": "live",
  "sellers": [
    { "sellerId": "9f2b…", "externalId": "store_48213", "tradingName": "Ada Stores",
      "parcels": 42, "chargedKobo": 7350000, "claimCreditsKobo": 0 }
  ],
  "totals": { "parcels": 42, "chargedKobo": 7350000, "claimCreditsKobo": 0 }
}
```

`chargedKobo` is fees, re-pricing and storage, net of refunds of those.

#### Webhooks and silent mode

Every event about a seller's parcel (§12) is also sent to **your** webhook endpoints, as an
event of your own (it is in your delivery log and replays), with the seller named:

```json
{
  "id": "msg_…",
  "type": "shipment.ready_for_collection",
  "mode": "live",
  "data": {
    "shipment": { "id": "…", "reference": "ORD-1001", "status": "ready_for_collection", … },
    "sequence": 4,
    "collectionCode": "482913",
    "seller": { "id": "9f2b…", "externalId": "store_48213" }
  }
}
```

**Silent mode.** Ask your account manager to switch on collection-code relay (§11.1) for your
platform account. Your sellers' parcels then default to `notifyReceiver: "merchant"`: Locoomo
sends the buyer **nothing**, the collection code arrives in `shipment.ready_for_collection`,
and you tell the buyer yourself. You can still choose `locoomo` or `both` per shipment. Without
relay, Locoomo tells the buyer as for any merchant.

Emails about a seller's parcels (returns waiting or being disposed of, claim decisions) go to
**your** team, not the seller's, with the seller's name in them. The only email a seller gets
from Locoomo is their sign-in details at registration.

#### Seller shops as Nodes, collected with a pickup code

Register a seller's shop as a Node, so their parcels start there and a courier collects them:

```bash
curl https://api.locoomo.com/api/v1/merchant/platform/sellers/9f2b…/nodes \
  -H "Authorization: Bearer sk_live_…" -H "Content-Type: application/json" \
  -d '{ "address": "12 Allen Avenue", "city": "Ikeja", "state": "Lagos",
        "latitude": 6.6018, "longitude": 3.3515, "contactPhone": "08031234567" }'
```

| Field | |
|---|---|
| `name` | Optional, defaults to the seller's trading name |
| `address`, `city`, `state`, `latitude`, `longitude` | Where the courier goes |
| `contactPhone` | The courier calls it on arrival |
| `openingHours` | Optional, as for Nodes (§6). Default Monday to Saturday, 09:00–18:00 |
| `visibility` | `private` (default) or `public` |

A **private** shop is active at once. Only that seller's own parcels start there (it is never
offered to buyers or other merchants), and it keeps the private-Node limit of 50 orders a
month (above that we contact you). A **public** shop is also a pickup point for buyers, so it
needs Node staff with the Locoomo Node app: it starts `pending` and our team sets it up with
you. `GET /platform/sellers/{id}/nodes` lists a seller's shops.

**Sending from the shop.** Quote it at checkout with `GET /quotes?originNodeId=<shop id>&…`
(you and the seller can quote from the shop; anyone else gets `404`). Create the shipment for
the seller with `"origin": { "type": "node", "nodeId": "<shop id>" }`. When the seller has packed it, call:

**`POST /shipments/{id}/ready-for-pickup`** (with `Locoomo-Seller`, scope `shipments:write`)

```json
{
  "success": true,
  "data": {
    "shipment": { "id": "…", "status": "received", … },
    "pickup": { "code": "482913", "expiresAt": "2026-12-07T10:00:00.000Z" }
  }
}
```

The parcel counts as received at the shop (the fee is charged then, as at a drop-off,
`shipment.received` fires) and a courier is booked. **Show the pickup code to the seller**:
they read it to the courier, who enters it in the rider app, and the parcel is `in_transit`.
Calling it again before the courier comes gives a new code (the old one stops working). Once
collected, or for a parcel that doesn't start at the seller's shop, it answers
`409 NOT_AT_SELLER_NODE`. In test mode it simulates the drop-off and the code isn't checked.

Couriers from partner companies (e.g. Sendii) confirm collection in their own app rather than
with the code; the parcel moves on the same way.

---

## 8. Shipment statuses

```
created ──► received ──► in_transit ──► ready_for_collection ──► collected ✔
   │            │             │                   │
   │            └─────────────┴───────────────────┴──► returning ──► return_ready ──► returned ✔
   │                                                                      │
   ├──► cancelled ✔  (you cancelled before drop-off)                      └──► disposed ✔ (uncollected return, see §11)
   ├──► expired ✔    (never dropped off)
   └──► refused ✔    (refused at the counter: prohibited, unsafe or badly packed)

   any active status ──► exception (lost / damaged, see §15)
```

| Status | Meaning | What you might do |
|---|---|---|
| `created` | Registered; fee held; waiting for drop-off | Print the label, drop it off |
| `received` | Scanned in at the hub/Node; fee charged | Tell the buyer it's on the way |
| `in_transit` | Moving to the buyer's Node | |
| `ready_for_collection` | On the shelf at the buyer's Node; buyer notified | Remind your buyer; relay the code if you use `merchant` notifications |
| `collected` | Buyer collected it (proof in `collection`) | Mark the order delivered |
| `returning` | Coming back (not collected in time, delivery failed, or you asked) | |
| `return_ready` | Back at your hub/Node, waiting for you | Collect it ([§11.3](#113-collecting-your-returns)) |
| `returned` | You collected the return | |
| `cancelled` · `expired` · `refused` | Ended before drop-off; nothing charged | |
| `exception` | Lost or damaged in our custody | A claim is opened automatically |
| `disposed` | An uncollected return was disposed of under the terms, after notices | |

**Tolerate unknown statuses** ([§3](#3-versioning-and-stability)).

---

## 9. Labels and parcel identification

- **`GET /shipments/{id}/label?format=a6|a4`** (scope `shipments:read`) returns a PDF
  label (`Content-Type: application/pdf`, not the JSON envelope): the tracking code in
  large type, as a **Code 128 barcode and a QR code**, the destination Node and address,
  the receiver's first name and the last 4 digits of their phone, your business name,
  the drop-off Node, your reference, size and handling flags. `a6` (105 × 148 mm, the
  default) is one label per page; `a4` puts it in the top-left quarter. Test labels say
  *TEST LABEL · NOT FOR SHIPPING*. Print it and stick it on the parcel.
- **`POST /shipments/labels`** with `{ "shipmentIds": ["…"], "format": "a4" }` (1–100 ids,
  printed in that order) returns one PDF: `a6` one label per page, `a4` four per page
  (cut along the dashed lines). An id that isn't yours (or is in the other mode) is
  `404 NOT_FOUND`.
- **Already have your own barcode on the parcel?** Send it as `externalBarcode` when you
  create the shipment. Our hub scanners accept your barcode, your `reference`, or our
  tracking code, so cross-border parcels don't need relabelling.
- **No printer?** (small sellers) Write the tracking code clearly on the parcel in marker.
  The counter staff check it at drop-off.

---

## 10. Manifests: bulk drop-off at a hub

A manifest tells the hub what's coming, so a truckload is checked in quickly and anything
missing is reported back to you.

Your account manager assigns your **hub**. From then on `origin: { "type": "hub" }` is the
default for shipments and quotes without an origin use it. Scope `manifests:write` for
changes, `shipments:read` to read.

1. **`POST /manifests`** `{ "hubNodeId"?: "…", "expectedDropAt"?: "2026-11-14T09:00:00Z",
   "shipmentIds"?: ["…"] }` (`hubNodeId` defaults to your hub; up to 1,000 shipments per
   call, 10,000 per manifest; `Idempotency-Key` supported). Add more with
   **`POST /manifests/{id}/shipments`** `{ "shipmentIds": [...] }`. Shipments must be
   `created` and not on another open manifest (`422 MANIFEST_INVALID` with
   `details.problems`: `not_found`, `not_awaiting_drop_off`, `in_another_manifest`). Each
   shipment's `manifestId` is set, and `GET /shipments?manifestId=` lists them.
2. **`POST /manifests/{id}/close`** when the truck leaves (no more additions:
   `409 MANIFEST_NOT_EDITABLE`). Print **`GET /manifests/{id}/document`** (PDF: the
   manifest reference as text and QR, the hub, and every parcel) for the driver.
   **`POST /manifests/{id}/cancel`** frees its shipments for another manifest.
3. At the hub, staff scan the manifest and then each parcel: our label, your reference or
   your own barcode (`externalBarcode`). Each one is received exactly like a counter
   drop-off and fires `shipment.received` (and `shipment.fee_adjusted` if re-priced).
4. When the hub finishes, you get **`manifest.received`**:

   ```json
   {
     "manifestId": "…",
     "reference": "MF-3HX9-0QWE",
     "received": 482,
     "missing": [{ "shipmentId": "…", "reference": "TEMU-ORD-88413-1" }],
     "unexpected": [{ "shipmentId": "…", "reference": "TEMU-ORD-90001-1" }]
   }
   ```

   Missing parcels stay `created`, so you can drop them later (put them on your next
   manifest) or cancel them. Unexpected parcels that belong to you are accepted normally.

At the hub, your parcels are sorted into sealed bags, one per destination Node, and each
bag travels as one trip. Nothing changes for you: every shipment still moves through
`received` → `in_transit` → `ready_for_collection` with its own webhooks.

A manifest: `{ id, reference, status: "open" | "closed" | "received" | "cancelled", hub:
{ id, name, address, city }, expectedDropAt, shipmentCount, receivedCount,
unexpectedCount, missingCount (once received), closedAt, receivedAt, createdAt }`.
`GET /manifests?status=&limit=&cursor=` and `GET /manifests/{id}`.

---

## 11. Collection, delivery exceptions and returns

### 11.1 How the buyer collects

When the parcel is shelved at their Node, the buyer gets a **one-time collection code**:

| `notifyReceiver` | The buyer gets the code by |
|---|---|
| `locoomo` (default) | SMS (where available) **and** email (if you gave one) |
| `merchant` | You: the code is in the `shipment.ready_for_collection` webhook (`data.collectionCode`). Show it in your app or send it yourself. We send the buyer nothing about this parcel (no "on its way", code or reminder messages) |
| `both` | Both of the above |

If the code is replaced (Node staff resend it, or you change the receiver's contact
details), the new code reaches you as `shipment.updated` with `data.changed:
["collectionCode"]` and `data.collectionCode`; the old one stops working. Codes are never
stored on the shipment or its timeline: the webhook is your only copy.

Treat a relayed code like a password: show it only to the buyer, never log it, and never
display it to your support staff. `merchant`/`both` must be enabled on your account.

A buyer without their code can still collect by showing **photo ID** that matches the
receiver name, plus the last 4 digits of the phone number. Staff verify it and the event
is logged (`collection.method: "id_check"`).

### 11.2 The collection window

The buyer has **7 working days** (Monday–Friday, excluding Nigerian public holidays) after
`ready_for_collection`. We send reminders on working days 5 and 6, and you get
`shipment.collection_reminder`. If they don't come, the parcel returns to you
(`returning` → `return_ready`). The return trip is free.

### 11.3 Collecting your returns

Returns come back to the hub/Node they left from.

**Today:** when a return is shelved there (`shipment.return_ready`), we email a
**collection code** to your account's contact email (or the owner's email). It's valid for
10 working days, and Node staff can resend it. Show it at the counter with your name; the
parcel becomes `returned` (`shipment.returned`).

**Collecting many at once: return batches.**

1. **`GET /returns?state=ready&nodeId=&limit=&cursor=`** (scope `shipments:read`) lists
   returns waiting at a Node, oldest first (`state=incoming`: still on the way back):

   ```json
   { "shipmentId": "3f0c…", "reference": "ORDER-1042", "trackingCode": "LCM-2611-7KQ2",
     "status": "return_ready", "returnReason": "not_collected",
     "readyForCollectionAt": "2026-11-15T10:05:00.000Z",
     "node": { "id": "7a1d…", "name": "Yaba Node", "address": "12 Herbert Macaulay Way", "city": "Lagos" },
     "returnBatch": null }
   ```

2. **`POST /return-batches`** `{ "nodeId": "7a1d…", "shipmentIds": ["3f0c…", …] }`
   (1–200 shipments, all `return_ready` at that Node; scope `shipments:write`,
   `Idempotency-Key` supported) → `201` with the batch:

   ```json
   { "id": "b51e…", "reference": "RB-7KQ2-M9XD", "status": "open",
     "node": { "id": "7a1d…", "name": "Yaba Node", "address": "…", "city": "Lagos" },
     "code": "840814", "codeExpiresAt": "2026-11-29T22:59:59.000Z", "shipmentCount": 2,
     "shipments": [ { "id": "3f0c…", "reference": "ORDER-1042", "trackingCode": "LCM-2611-7KQ2", "status": "return_ready", "collectedAt": null } ],
     "collectedAt": null, "collectorName": null, "createdAt": "2026-11-15T10:05:00.000Z" }
   ```

   `422 RETURN_BATCH_INVALID` lists what's wrong in `details.problems`
   (`[{ "shipmentId", "problem": "not_found" | "not_ready" | "other_node" | "in_batch" }]`).
3. Your staff go to the Node with the **reference and code** and their ID. Staff hand over
   every parcel in the batch; each becomes `returned` (`shipment.returned`) and the batch
   `collected`. Parcels' individual codes stop working. The code lasts 10 working days.

Also: **`GET /return-batches?status=`**, **`GET /return-batches/{id}`** (the code shows
while the batch is open), **`POST /return-batches/{id}/code`** (a new code; the old one
stops working) and **`POST /return-batches/{id}/cancel`** (the returns go back to waiting
on their own codes). These need scope `shipments:write`, since a batch carries its code.
`409 RETURN_BATCH_NOT_OPEN` once a batch is collected or cancelled.

**Uncollected returns.** Storage is free for **10 working days** after `return_ready`.
After that a **storage fee of ₦100 per parcel per day** is charged to your wallet (one
`storage_fee` line per parcel per day). **30 days** after fees start, a return still not
collected is **disposed of** under the merchant terms: the shipment becomes `disposed`
(`shipment.disposed`) and fees stop. We email your team (owner, admins, operations) when
fees start and **7 days** before disposal. A return's `return` object shows both dates:

```json
"return": { "reason": "not_collected", "readyForCollectionAt": "2026-11-02T10:05:00.000Z",
            "storageFeesFrom": "2026-11-16T10:05:00.000Z", "disposeAt": "2026-12-16T10:05:00.000Z" }
```

They're on `GET /returns` items too. Collecting (on its own code or in a return batch)
stops the fees. Test returns go through the same steps on your test wallet.

---

## 12. Webhooks

### 12.1 Setting up

Add endpoints in *Developers › Webhooks*, or over the API with a key that has the
`webhooks:manage` scope (not given to new keys by default). The key's mode decides which
mode the endpoint is for; test and live are configured separately, up to 5 endpoints each.

| Endpoint | |
|---|---|
| `GET /webhook-endpoints` | Your endpoints, without secrets |
| `POST /webhook-endpoints` | `{ "url", "events"?, "description"? }` → `{ "endpoint", "secret" }`. The **signing secret** (`whsec_…`) is shown once. `events`: event types to receive; omit or `[]` for all, including types added later |
| `PATCH /webhook-endpoints/{id}` | Any of `url`, `events`, `description`, `enabled` (`true` re-enables an endpoint we disabled) |
| `DELETE /webhook-endpoints/{id}` | Stop sending and forget it |
| `POST /webhook-endpoints/{id}/roll-secret` | New secret, shown once; the old one keeps signing for 24 hours (§12.3) |
| `POST /webhook-endpoints/{id}/test` | Sends a `webhook.test` event now and answers `{ "delivered", "responseStatus", "durationMs", "error" }` |
| `POST /webhook-endpoints/{id}/replay` | `{ "since": "<ISO time>" }` (within 30 days) → `{ "queued" }`: resends every subscribed event since then (up to 10,000) |
| `GET /webhook-deliveries?endpointId=&status=&limit=&cursor=` | Delivery log, newest first (§12.5) |

URLs must be public `https://` addresses (`422 INVALID_WEBHOOK_URL`); a 6th endpoint is
`409 WEBHOOK_ENDPOINT_LIMIT_REACHED`.

### 12.2 What we send

```http
POST /your/webhook HTTP/1.1
Content-Type: application/json
webhook-id: msg_2b7e1c0a9f…
webhook-timestamp: 1763039100
webhook-signature: v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4=
```

```json
{
  "id": "msg_2b7e1c0a9f…",
  "type": "shipment.ready_for_collection",
  "version": 1,
  "mode": "live",
  "occurredAt": "2026-11-15T10:05:00.000Z",
  "data": {
    "shipment": { "…": "the full Shipment object, as it was at that moment" },
    "sequence": 4
  }
}
```

Extras in `data` for some events: `collectionCode` (`ready_for_collection`, and
`updated` with `changed: ["collectionCode"]` for a replacement; only when you relay codes,
§11.1), `adjustment` (`fee_adjusted`: `previousKobo`, `newKobo`,
`differenceKobo`, `reason`: `measured`, `dropped_elsewhere` or
`measured_and_dropped_elsewhere`), `previousOrigin` (`received`, when the parcel was
dropped at a different Node than you declared: `{ nodeId, nodeName }`; the shipment's
`origin` is now where it really is), `previousDestination` (`destination_changed`),
`changed` (`updated`: which parts changed). `merchant.status_changed` carries
`data.merchant: { id, status, previousStatus }`.

Respond with any **2xx within 10 seconds**. Do the heavy work after responding: queue it.

### 12.3 Verify every webhook

We follow the open [Standard Webhooks](https://www.standardwebhooks.com) spec. The
signature is `base64(HMAC-SHA256(secret, "{webhook-id}.{webhook-timestamp}.{raw body}"))`,
keyed with the bytes after `whsec_` (base64-decoded). Verify against the **raw** request
body, before parsing JSON. Reject timestamps more than 5 minutes old. Official Standard
Webhooks libraries exist for most languages.

**Node.js**

```js
import crypto from 'node:crypto';

export function verifyLocoomoWebhook(rawBody, headers, secret) {
  const id = headers['webhook-id'];
  const timestamp = headers['webhook-timestamp'];
  const signatures = String(headers['webhook-signature'] || '');
  if (!id || !timestamp) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;

  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = crypto.createHmac('sha256', key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest('base64');

  return signatures.split(' ').some((part) => {
    const [version, sig] = part.split(',');
    return version === 'v1' && sig && sig.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  });
}
// Express: app.post('/webhooks/locoomo', express.raw({ type: 'application/json' }), (req, res) => {
//   if (!verifyLocoomoWebhook(req.body.toString('utf8'), req.headers, process.env.LOCOOMO_WHSEC)) return res.sendStatus(400);
//   res.sendStatus(200); queue(JSON.parse(req.body));
// });
```

**PHP**

```php
function verifyLocoomoWebhook(string $rawBody, array $headers, string $secret): bool {
    $id = $headers['webhook-id'] ?? '';
    $ts = $headers['webhook-timestamp'] ?? '';
    $sigs = $headers['webhook-signature'] ?? '';
    if ($id === '' || $ts === '' || abs(time() - (int) $ts) > 300) return false;

    $key = base64_decode(preg_replace('/^whsec_/', '', $secret));
    $expected = base64_encode(hash_hmac('sha256', "$id.$ts.$rawBody", $key, true));
    foreach (explode(' ', $sigs) as $part) {
        [$v, $sig] = array_pad(explode(',', $part, 2), 2, '');
        if ($v === 'v1' && hash_equals($expected, $sig)) return true;
    }
    return false;
}
// $raw = file_get_contents('php://input'); // the raw body, before json_decode
```

**Python**

```python
import base64, hashlib, hmac, time

def verify_locoomo_webhook(raw_body: bytes, headers: dict, secret: str) -> bool:
    wid, ts = headers.get("webhook-id"), headers.get("webhook-timestamp")
    if not wid or not ts or abs(time.time() - int(ts)) > 300:
        return False
    key = base64.b64decode(secret.removeprefix("whsec_"))
    expected = base64.b64encode(
        hmac.new(key, f"{wid}.{ts}.".encode() + raw_body, hashlib.sha256).digest()
    ).decode()
    for part in headers.get("webhook-signature", "").split(" "):
        version, _, sig = part.partition(",")
        if version == "v1" and hmac.compare_digest(sig, expected):
            return True
    return False
```

When you roll your signing secret, both the old and new secrets sign for 24 hours, so the
header carries two `v1,…` signatures. The code above accepts either.

### 12.4 Ordering and duplicates

- **Delivery is at-least-once.** The same event can arrive twice; deduplicate on
  `webhook-id`.
- **Order is not guaranteed.** Retries can deliver an older event after a newer one. Keep
  the highest `data.sequence` you've applied per shipment and ignore anything lower.
  Because each event carries the **whole shipment**, you never need to merge partial
  updates.

### 12.5 Retries and failures

A delivery that doesn't get a 2xx in 10 seconds is retried after 5 seconds, 1 minute,
5 minutes, 30 minutes, 2 hours, 5 hours, then three times 10 hours apart (about 1.5 days in
total). Each endpoint gets at most 4 requests in flight at once, so a slow endpoint only
delays its own events. If every delivery to an endpoint fails for 36 hours, we **disable
the endpoint** and email your developers. Fix it, re-enable it, then
`POST /webhook-endpoints/{id}/replay` with `{ "since": "…" }` to resend what you missed.
The delivery log (`GET /webhook-deliveries`) keeps 30 days: each delivery's event, status
(`pending`, `delivering`, `succeeded`, `failed`), attempts, next attempt, and your last
response (status and its first 2 KB).

Webhook URLs must be public HTTPS. Private and internal addresses are refused, also when a
hostname resolves to one at send time. Redirects are not followed (a `3xx` counts as a
failure), so register the final URL.

### 12.6 Events

| Event | When |
|---|---|
| `shipment.created` | Created (API, import or dashboard) |
| `shipment.updated` | You changed it, or we corrected parcel details |
| `shipment.cancelled` · `shipment.expired` · `shipment.refused` | Ended before drop-off |
| `shipment.received` | Scanned in; fee charged |
| `shipment.fee_adjusted` | Re-priced after we measured it (`data.adjustment`) |
| `shipment.in_transit` | On its way to the buyer's Node |
| `shipment.destination_changed` | Rerouted to another Node (buyer told) |
| `shipment.ready_for_collection` | Shelved; buyer notified (`data.collectionCode` if you relay codes) |
| `shipment.collection_reminder` | Reminder sent to the buyer |
| `shipment.collected` | Collected; proof in `shipment.collection` |
| `shipment.returning` · `shipment.return_ready` · `shipment.returned` | Return progress |
| `shipment.disposed` | An uncollected return was disposed of |
| `shipment.exception` | Lost or damaged |
| `manifest.received` | Hub finished checking a manifest in |
| `claim.decided` | Claim approved (paid into your wallet) or rejected: `data.claim` (§15) |
| `wallet.funded` | A top-up was credited: `data.topUp` (§14.1) and `data.wallet` (the wallet after it) |
| `wallet.low_balance` | Available balance fell below your threshold: `data.wallet`, `data.thresholdKobo`. Once per crossing |
| `merchant.status_changed` | Your account was submitted, approved, suspended, etc. Sent to test and live endpoints |
| `webhook.test` | Only from *Send test event*, only to that endpoint |

Sent today: every `shipment.*` event above except `collection_reminder` for live parcels
(test mode simulates it), plus `wallet.funded`,
`wallet.low_balance`, `claim.decided`, `manifest.received`, `merchant.status_changed` and
`webhook.test`. Expect new event types over time
([§3](#3-versioning-and-stability)). Ignore the ones you
don't handle and still respond 2xx.

---

## 13. Sandbox and testing

- Use `sk_test_…` / `pk_test_…`. Test mode has its own shipments, webhooks and a **test
  wallet that starts with ₦1,000,000**. It works exactly like a live wallet
  ([§14](#14-billing-wallet-pricing-invoices)): creating a shipment holds its fee, a
  simulated drop-off charges it, and a shipment that can't be paid for is refused with
  `402 INSUFFICIENT_WALLET_BALANCE`. Top it back up to ₦1,000,000 any time with
  `POST /test/wallet/reset` (open holds stay). Nothing reaches real Nodes, couriers, buyers
  or money. **Test tracking codes start with `LCT-`**, and real Nodes refuse them if one is
  ever scanned by mistake.
- Test shipments don't move on their own. Drive them:

  ```bash
  curl https://api.locoomo.com/api/v1/merchant/test/shipments/{id}/simulate \
    -H "Authorization: Bearer sk_test_…" -H "Content-Type: application/json" \
    -d '{ "to": "ready_for_collection" }'
  ```

  `to` accepts any status from [§8](#8-shipment-statuses), plus `fee_adjusted` and
  `destination_changed`. Intermediate steps fire their webhooks in order, exactly as in
  live: `created` → `collected` goes through `received`, `in_transit` and
  `ready_for_collection`. Returns go via `ready_for_collection` (not collected).
  Options: `exceptionType` (`lost` | `damaged`) with `to: "exception"`, and
  `destinationNodeId` with `to: "destination_changed"` (default: the nearest other Node).
  `fee_adjusted` needs a received parcel and raises the charge by 15% with a `measured`
  weight. An impossible move returns `409 INVALID_SIMULATION`; a live shipment
  `403 TEST_MODE_ONLY`.
- Test top-ups use Paystack's test cards.
- Test manifests are checked in with `POST /test/manifests/{id}/receive`
  `{ "missingShipmentIds"?: [...] }`: every other declared shipment still `created` is
  received (with its webhooks), then `manifest.received` is sent.
- Test return batches are handed over with `POST /test/return-batches/{id}/collect`:
  each waiting shipment becomes `returned` (with its webhook) and the batch `collected`.
- Test claims ([§15](#15-claims-lost-or-damaged-parcels)) are decided by you:
  `POST /test/claims/{id}/decide` with `{ "decision": "approve" | "reject", "amountKobo"?,
  "note"? }` (scope `claims:write`). Approving credits the test wallet and both send
  `claim.decided`. `amountKobo` defaults to the most the claim can pay.

---

## 14. Billing: wallet, pricing, invoices

- **Prepaid wallet**, one per mode. Top up by card in the dashboard (*Wallet › Top up*),
  or by **bank transfer to your dedicated account number** (live wallet; shown in
  *Wallet* once approved, credited automatically, usually within minutes). Card top-ups
  are credited minus the card processor's fee; bank transfers are credited in full. You
  get a `wallet.funded` webhook and an emailed receipt for each.
- **Hold, then charge.** Creating a shipment **holds** the quoted fee. When we receive the
  parcel, we **charge** the final fee: re-priced from where it was actually dropped and
  what we measured (`shipment.fee_adjusted` if different). Cancelled, expired or refused
  shipments release their hold. Nothing is charged.
- **Measured bigger than declared?** We charge the difference automatically. The parcel is
  never held up for money. If that takes your wallet below zero, existing parcels keep
  moving, but **new** shipments are refused (`402`) until you top up.
- **Volume discounts.** Your discount for the month is set by last calendar month's
  shipments (Lagos time, counted per mode) that were collected or came back to you:
  0% (0–499), 5% (500–4,999), 10% (5,000–49,999), 15% (50,000+). Negotiated rates
  replace the tier for large volumes. The discount is taken off every quote and shipment
  (`breakdown.volumeDiscountKobo`). **`GET /pricing`** shows yours:

  ```json
  { "percent": 5, "source": "tier", "basis": { "month": "2026-10", "shipments": 812 },
    "tier": { "minShipments": 500, "percent": 5 }, "nextTier": { "minShipments": 5000, "percent": 10 } }
  ```

  `source` is `negotiated` when your account manager set a rate (then `nextTier` is
  `null`). Locoomo may cap the discount on very cheap routes.
- **VAT** is included in the price and shown in the fee breakdown.
- **Documents.** A monthly statement (`GET /statements/{yyyy-mm}`), a monthly tax invoice
  (`GET /invoices/{yyyy-mm}`), both PDF or CSV (§14.2), and an emailed receipt for every
  top-up.
- **Low balance.** Set an alert line in the dashboard (*Wallet › Settings*). When your
  available balance drops below it you get `wallet.low_balance` and an email (once; it
  re-arms after you're back above it). `GET /wallet` shows it as
  `lowBalanceThresholdKobo`.
- Wallet funds are prepaid service credit, used for Locoomo services. Unused balance is
  refunded to your verified bank account when you close your account.

### 14.1 Reading your wallet

Scope `wallet:read` (given to new secret keys by default). The key's mode picks the wallet.

**`GET /wallet`**

```json
{
  "mode": "live",
  "currency": "NGN",
  "balanceKobo": 5000000,
  "heldKobo": 360000,
  "availableKobo": 4640000,
  "updatedAt": "2026-11-15T10:05:00.000Z"
}
```

`availableKobo = balanceKobo − heldKobo` is what new shipments can use. `balanceKobo` can
be negative after a re-measure (see above).

**`GET /wallet/entries?type=&from=&to=&limit=&cursor=`**: your statement, newest first
(cursor pagination, §5.4). `from` is inclusive and `to` exclusive (ISO times).

```json
{
  "items": [
    {
      "id": "…",
      "type": "shipment_charge",
      "amountKobo": -180000,
      "balanceAfterKobo": 4820000,
      "description": "Shipment LCM-7K3M-Q9TD",
      "shipmentId": "0c7e5a7b-…",
      "createdAt": "2026-11-14T11:02:00.000Z"
    }
  ],
  "nextCursor": null,
  "hasMore": false
}
```

| `type` | Meaning | Sign |
|---|---|---|
| `top_up` | Card or bank-transfer top-up | + |
| `shipment_charge` | A shipment's fee, charged when we received it | − |
| `shipment_adjustment` | Re-priced after we measured it | − (or + if it came out cheaper) |
| `adjustment` | A correction by Locoomo (approved by two Locoomo staff) | ± |
| `claim_credit` | An approved claim's payout (§15) | + |
| `storage_fee` | A day's storage for a return left past its free period (§11.3) | − |
| `refund` | Balance refunded to your bank account *(on closure)* | − |
| `test_funding` | Test mode only: the starting ₦1,000,000 and resets | ± |

New types may be added (§3).

**`GET /wallet/holds?status=active|captured|released&limit=&cursor=`**: fees set aside
for shipments, newest first: `{ id, shipmentId, status, amountKobo, capturedKobo,
createdAt, resolvedAt }`. `capturedKobo` is what was finally charged.

**`GET /wallet/top-ups?limit=&cursor=`** and **`GET /wallet/top-ups/{id}`**: card
payments and bank transfers, newest first:

```json
{
  "id": "…",
  "mode": "live",
  "method": "bank_transfer",
  "status": "succeeded",
  "amountKobo": 1000000,
  "feeKobo": 0,
  "creditedKobo": 1000000,
  "reference": "T1234567890abcd",
  "paidAt": "2026-11-15T09:30:00.000Z",
  "createdAt": "2026-11-15T09:30:04.000Z"
}
```

`method`: `card` or `bank_transfer`. `status`: `pending`, `succeeded`, `failed` or
`abandoned` (a card payment not completed within a day). `creditedKobo` is what reached
the wallet (`amountKobo − feeKobo`). Card top-ups themselves are started in the dashboard.

**`GET /wallet/funding-account`**: your live wallet's bank-transfer details, or `null`
before one is opened (and always in test mode):
`{ "bankName", "accountNumber", "accountName", "createdAt" }`.

**`POST /test/wallet/reset`** (test mode only, scope `shipments:write`): sets the test
balance back to ₦1,000,000 and returns the wallet. Holds for shipments not yet dropped off
stay. Live mode → `403 TEST_MODE_ONLY`.

### 14.2 Statements and tax invoices

Scope `wallet:read` (dashboard: `wallet.manage`). Months are **Lagos calendar months**,
written `YYYY-MM`. Add `?format=csv` for a spreadsheet; the default is `pdf`. Both come
back as file downloads (`Content-Disposition: attachment`), not JSON.

**`GET /statements/{yyyy-mm}`**: the wallet for the key's mode. Opening balance, every
line in the month (date, type, description, your `reference`, `trackingCode`, amount,
balance after), closing balance. The current month works too and reads "to date". The PDF
lists up to 500 lines and points you to the CSV for the rest. CSV columns:

```
date,type,description,reference,tracking_code,amount_ngn,balance_after_ngn
```

Amounts in the CSV are plain naira with two decimals (`-1075.00`). The first and last rows
are `opening_balance` and `closing_balance`.

**`GET /invoices/{yyyy-mm}`**: the tax invoice for the delivery fees charged in a
**finished** month, live mode only. Numbered `LCM-INV-YYYYMM-XXXXXXXX` (the same number
every time you download it), dated the last day of the month. It bills:

- *Parcel delivery to Locoomo Nodes*: the fees charged when parcels were received, with
  the number of parcels.
- *Re-pricing after measuring at drop-off*: the net of extra charges and refunds.

Prices include VAT. When Locoomo charges VAT, the invoice shows the 7.5% included in the
total; otherwise it says VAT is not charged. Top-ups and adjustments aren't billed (the
top-up receipt covers those).

Errors: `422 INVALID_STATEMENT_MONTH` (not `YYYY-MM`, or in the future),
`409 INVOICE_NOT_AVAILABLE` (test mode, or the month hasn't ended).

### 14.3 Reports and exports

**`GET /reports/summary?from=&to=`** (scope `shipments:read`; default the last 30 days,
at most 93) for the key's mode:

```json
{
  "from": "2026-10-17T00:00:00.000Z", "to": "2026-11-16T00:00:00.000Z", "mode": "live",
  "shipments": { "created": 1240, "byStatus": { "collected": 1102, "in_transit": 40, "returned": 31 }, "collectionRate": 0.973 },
  "times": { "dropOffToReadyHours": 26.5, "readyToCollectedHours": 19.0 },
  "money": { "shippingCharged": 133400000, "storageCharged": 120000, "claimsCredited": 0, "toppedUp": 150000000 },
  "topDestinations": [ { "nodeName": "Yaba Node", "shipments": 210 } ]
}
```

Counts are for shipments **created** in the range (by their status now). `collectionRate`
= collected ÷ (collected + sent back because nobody collected), `null` with none finished.
Times are medians in hours. Money is wallet movement in the range, in kobo.

**CSV exports** (range ≤ 93 days, `from`/`to` required): **`POST /exports/shipments`**
(scope `shipments:read`) or **`POST /exports/wallet-entries`** (scope `wallet:read`)
with `{ "from": "…", "to": "…" }` → `{ "downloadPath": "/api/v1/merchant/exports/download?token=…",
"expiresAt": "…" }`. **GET** the path on the API host within **15 minutes**; it needs no
API key (the token is the credential), so a browser can open it. Shipments columns:
`created_at, reference, tracking_code, status, status_changed_at, origin_node,
destination_node, receiver_name, parcel_size, declared_value_ngn, quoted_ngn, charged_ngn,
return_reason`. Wallet columns: `created_at, type, description, amount_ngn,
balance_after_ngn, reference, tracking_code`. Amounts are plain naira (`1075.00`).

Errors: `422 REPORT_RANGE_INVALID`, `403 EXPORT_LINK_INVALID` (expired or altered link:
create the export again).

---

## 15. Claims (lost or damaged parcels)

If a parcel is lost or damaged while Locoomo has it, or arrives with something missing,
file a claim. We investigate, decide, and pay approved claims into your wallet.

**What we pay:** the parcel's declared value (`parcel.declaredValueKobo`), **capped at
₦50,000** per parcel unless your contract says otherwise. Without a declared value we
assess the loss, up to the cap. Each claim shows its ceiling as `maxPayoutKobo`. Declare
values accurately and insure high-value goods yourself.

**When you can claim** (within **30 days** of the shipment's last status change):

| `type` | Allowed when the shipment is |
|---|---|
| `lost` | In our care: `received`, `in_transit`, `ready_for_collection`, `returning`, `return_ready` or `exception` |
| `damaged`, `missing_item` | Any of those, or after hand-over: `collected`, `returned` |

Never for `created`, `cancelled`, `expired`, `refused` or `disposed` shipments. One open
or approved claim per shipment; after a rejection you may file again (for example with
better evidence).

**When we find the problem first:** if we record a parcel lost or damaged, we open a claim
for you (`source: "exception"`); its id is in the shipment's `exception.claimId` and the
`shipment.exception` webhook.

**Evidence (optional, up to 10 files).** For each photo or PDF, get a signed upload with
**`POST /claims/uploads`** (scope `claims:write`), upload the file straight to our file
store with it, and send the returned `public_id` in `evidence`.

**`POST /claims`** (scope `claims:write`, `Idempotency-Key` supported):

```json
{
  "shipmentId": "3f0c…",
  "type": "damaged",
  "description": "Screen cracked on arrival, box crushed.",
  "evidence": ["merchants/…/claims/abc123"]
}
```

→ `201` with the Claim:

```json
{
  "id": "9b1d…", "shipmentId": "3f0c…", "reference": "ORDER-1042", "trackingCode": "LCM-2611-7KQ2",
  "type": "damaged", "source": "merchant", "status": "open",
  "description": "Screen cracked on arrival, box crushed.", "evidence": ["merchants/…/claims/abc123"],
  "declaredValueKobo": 2000000, "maxPayoutKobo": 2000000, "payoutKobo": null,
  "decisionNote": null, "decidedAt": null,
  "createdAt": "2026-11-15T10:05:00.000Z", "updatedAt": "2026-11-15T10:05:00.000Z"
}
```

`status`: `open` (we're looking at it), `approved` (`payoutKobo` was credited to your
wallet as a `claim_credit` entry) or `rejected`. `decisionNote` explains the decision.

**`GET /claims?status=&shipmentId=&limit=&cursor=`** and **`GET /claims/{id}`** (scope
`shipments:read`). You also get `claim.decided` with `data.claim` and an email when we
decide.

Errors: `409 CLAIM_NOT_ALLOWED` (wrong status for that type), `422 CLAIM_WINDOW_CLOSED`,
`409 CLAIM_ALREADY_OPEN` (`details.claimId`), `422 UPLOAD_NOT_FOUND` (an evidence id that
isn't one of your uploads).

Prohibited items (listed in the merchant terms) are refused at drop-off.

---

## 16. Errors

| HTTP | `error.code` | Meaning / what to do |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Fix the fields in `details` |
| 400 | `MALFORMED_JSON` | Body isn't valid JSON |
| 400 | `INVALID_IDEMPOTENCY_KEY` | Use 1–255 printable characters (a UUID) |
| 400 | `INVALID_CURSOR` | The pagination cursor was altered; restart the listing without it |
| 401 | `INVALID_API_KEY` | Unknown, revoked or expired key, or IP not allowed |
| 401 | `UNAUTHENTICATED` | No `Authorization: Bearer` key, or not key-shaped |
| 415 | `UNSUPPORTED_REQUEST_BODY` | Send `application/json` in UTF-8 (or multipart for imports) |
| 402 | `INSUFFICIENT_WALLET_BALANCE` | Top up; see `requiredKobo` and `availableKobo` |
| 403 | `INSUFFICIENT_SCOPE` | The key lacks the scope for this endpoint |
| 403 | `MERCHANT_NOT_APPROVED` | Live mode before approval |
| 403 | `MERCHANT_SUSPENDED` | Contact support. Reads still work and in-flight parcels continue |
| 404 | `NOT_FOUND` | Unknown id, or it belongs to the other mode |
| 409 | `DUPLICATE_REFERENCE` | `reference` already used; `existingShipmentId` included (or `existingPickLinkId` when an open pick link holds it) |
| 410 | `PICK_LINK_UNAVAILABLE` | The pick link was used, cancelled or has expired (§7.6) |
| 403 | `NOT_A_PLATFORM` | Seller registration is for platform partners; ask your account manager (§7.7) |
| 403 | `LIVE_MODE_ONLY` | Use a live key (seller registration, §7.7) |
| 409 | `SELLER_ALREADY_REGISTERED` | That `externalId` is registered; `details.sellerId` (§7.7) |
| 409 | `SELLER_EMAIL_UNAVAILABLE` | The owner's email is on another merchant team; use another email (§7.7) |
| 409 | `SELLER_ALREADY_SIGNED_IN` | The seller chose their own password; they can use *Forgot password* (§7.7) |
| 400 | `SELLER_CONTEXT_NOT_SUPPORTED` | `Locoomo-Seller` isn't accepted on this endpoint (§7.7) |
| 403 | `SHIPS_THROUGH_PLATFORM` | A platform's seller creates live parcels through its platform (§7.7) |
| 409 | `NOT_AT_SELLER_NODE` | Ready-for-pickup is for parcels still waiting at the seller's own shop Node (§7.7) |
| 409 | `SHIPMENT_NOT_CANCELLABLE` | Already dropped off; use return-to-sender |
| 409 | `SHIPMENT_NOT_EDITABLE` | That field can't change in the current status |
| 409 | `SHIPMENT_NOT_RETURNABLE` | Return to sender only from `received` to `ready_for_collection` |
| 409 | `INVALID_SIMULATION` | (Sandbox) that move isn't possible from the current status |
| 403 | `TEST_MODE_ONLY` | (Sandbox) the simulator only works on test shipments |
| 403 | `LIVE_SHIPMENTS_NOT_AVAILABLE` | Live shipments aren't open yet; use test mode |
| 403 | `SHIPMENT_CREATION_PAUSED` | Locoomo paused new live shipments on your account; contact your account manager |
| 409 | `IDEMPOTENCY_IN_PROGRESS` | Retry shortly with the same key |
| 413 | `PAYLOAD_TOO_LARGE` | Over 1 MB; use imports |
| 409 | `IMPORTS_IN_PROGRESS` | Too many imports running; wait for one to finish (§7.3) |
| 422 | `INVALID_IMPORT_FILE` / `IMPORT_SIZE` | The CSV can't be read, or has no rows or too many (§7.3) |
| 422 | `UPLOAD_NOT_FOUND` | A claim's evidence wasn't uploaded through `POST /claims/uploads` (§15) |
| 503 | `PRICING_NOT_CONFIGURED` | Temporary on our side: retry later and tell support |
| 422 | `DESTINATION_NODE_UNAVAILABLE` | That Node isn't accepting parcels; pick another from `/nodes` |
| 422 | `ORIGIN_NODE_UNAVAILABLE` | The origin Node isn't available for drop-off |
| 422 | `RECEIVER_RELAY_NOT_ENABLED` | `notifyReceiver` `merchant`/`both` must be enabled on your account first |
| 422 | `NO_DELIVERY_OPTION` | Too big or heavy for any vehicle, or no courier covers the route |
| 422 | `ORIGIN_REQUIRED` | Quote without `originNodeId` and no hub assigned yet |
| 422 | `RECEIVER_UNREACHABLE` | Add `receiver.email`, or relay the code yourself |
| 422 | `IDEMPOTENCY_KEY_REUSED` | New request, new key |
| 422 | `INVALID_WEBHOOK_URL` | Use a public `https://` URL |
| 409 | `WEBHOOK_ENDPOINT_LIMIT_REACHED` | 5 endpoints per mode |
| 422 | `REPLAY_WINDOW_EXCEEDED` | Replays reach back 30 days at most |
| 422 | `CLAIM_WINDOW_CLOSED` | More than 30 days |
| 409 | `CLAIM_NOT_ALLOWED` | That claim type doesn't fit the shipment's status (§15) |
| 409 | `CLAIM_ALREADY_OPEN` | One open or approved claim per shipment; `details.claimId` |
| 409 | `CLAIM_ALREADY_DECIDED` | Test claims: already approved or rejected |
| 422 | `CLAIM_PAYOUT_TOO_HIGH` | Test claims: more than `maxPayoutKobo` |
| 422 | `RETURN_BATCH_INVALID` | See `details.problems` (§11.3) |
| 422 | `REPORT_RANGE_INVALID` | `from` before `to`, at most 93 days (§14.3) |
| 403 | `EXPORT_LINK_INVALID` | The export link expired or was altered: create it again |
| 422 | `MANIFEST_INVALID` | See `details.problems` (§10) |
| 409 | `MANIFEST_NOT_EDITABLE` | Closed, received or cancelled |
| 422 | `NOT_A_HUB` | No hub assigned (or that Node isn't an active hub): ask your account manager |
| 409 | `RETURN_BATCH_NOT_OPEN` | The batch was already collected or cancelled |
| 422 | `INVALID_STATEMENT_MONTH` | Use `YYYY-MM`, not in the future |
| 409 | `INVOICE_NOT_AVAILABLE` | Invoices are live-only, for months that have ended |
| 429 | `RATE_LIMITED` | Back off; honour `Retry-After` |
| 429 | `DAILY_LIMIT_REACHED` | Resets at midnight Lagos time; ask to raise it |
| 500 | `INTERNAL_ERROR` | Retry with the same `Idempotency-Key`; contact support with the `correlationId` if it persists |
| 503 | `MERCHANT_PLATFORM_DISABLED` | Temporary maintenance; retry later |

New codes may be added ([§3](#3-versioning-and-stability)). Handle unknown codes by HTTP
status.

---

## 17. Go-live checklist

The dashboard's *Home* shows these as a checklist. `GET /go-live-checklist` returns the
same, checked live against your account:

```json
{
  "ready": false,
  "items": [
    { "key": "approved", "label": "Account approved", "kind": "auto", "required": true, "done": true, "hint": "…" },
    { "key": "live_webhook", "label": "Live webhook endpoint answering", "kind": "auto", "required": true, "done": false, "hint": "…" },
    { "key": "webhook_dedupe", "label": "Webhooks deduplicated and in order", "kind": "manual", "required": false, "done": null, "hint": "…" }
  ]
}
```

`kind: "auto"` items we check: `approved`, `two_factor`, `live_secret_key`, `live_webhook`
(a live endpoint has answered 2xx), `wallet_funded`, `low_balance_alert` (optional),
`test_collected`, `test_returned`, `hub_assigned` (optional). `kind: "manual"` items only you
can know (`done: null`). `ready` is true once every required automatic item is done.
Tolerate new keys.

The list:

- [ ] Account **approved** (business details, CAC for businesses, owner/director ID, bank
      account, terms accepted; see below)
- [ ] **Two-factor authentication** on for the owner and admins
- [ ] **Live secret key** created and stored in your secrets manager, not in code
- [ ] **Live webhook endpoint** added, signature verification on, test event answered 2xx
- [ ] Dedupe on `webhook-id`; ignore lower `sequence`; ignore unknown event types and
      statuses
- [ ] `Idempotency-Key` on every POST, and retries reuse it
- [ ] **Wallet funded** (and low-balance alert set)
- [ ] At least one **test shipment simulated to `collected`**, and one to `returned`
- [ ] Hub assigned (bulk shippers) and labels printing correctly
- [ ] `trackingUrl` included in your order emails

**What approval needs** (submitted from the dashboard's onboarding checklist; reviews
usually take one working day):

| | Registered business | Individual seller |
|---|---|---|
| Business profile | Legal and trading name, category, contact email and phone, address, expected monthly volume | Your full name, the rest as for a business |
| CAC | RC or BN number + certificate | — |
| Identity | A director's government ID (NIN, international passport, driver's licence or voter's card) with a photo of it; up to 10 directors | Your own government ID |
| Settlement bank account | A Nigerian account, ideally in the business's name. We confirm the holder name with the bank | An account in your name |
| Terms | Merchant terms and Data Processing Agreement | Same |

If something needs fixing, we tell you which section and why; fix it and submit again.

Support: contact your Locoomo account manager. Include the `correlationId` from the
error or response.

---

## 18. Changelog

| Date | Change |
|---|---|
| 2026-11-30 | **Quotes from a seller's shop** (§7.7): `GET /quotes` accepts a seller's private shop as `originNodeId` for that seller and its platform |
| 2026-11-30 | **Seller shops and pickup codes** (§7.7): `POST /platform/sellers/{id}/nodes` registers a seller's shop as a Node (private by default), usable as the origin of that seller's parcels. `POST /shipments/{id}/ready-for-pickup` marks a parcel packed at the shop, books the courier and returns the pickup code the seller reads out. New code `NOT_AT_SELLER_NODE` |
| 2026-11-30 | **Silent mode for platforms** (§7.7): events about a seller's parcels also go to the platform's endpoints with `data.seller` (`id`, `externalId`). With relay enabled on the platform, its sellers' parcels default to `notifyReceiver: "merchant"` (no Locoomo messages to buyers). Return and claim emails about a seller's parcels go to the platform's team |
| 2026-11-30 | **Acting for a seller and platform billing** (§7.7): `Locoomo-Seller: <seller id>` makes a platform's request as that seller on shipments, pick links, imports, returns, claims and reports. Sellers' parcels are paid from the platform's wallet at the platform's rate; wallet lines get `sellerId`, statements a seller column, and `GET /platform/sellers/usage` breaks a month down per seller. New codes `SELLER_CONTEXT_NOT_SUPPORTED`, `SHIPS_THROUGH_PLATFORM`. The wallet-lines export adds a `seller_id` column |
| 2026-11-30 | **Platform partners** (§7.7): `POST /platform/sellers` registers a seller with a live key that has the new `sellers:manage` scope. Locoomo creates the seller's account and emails the owner a one-time password (7 days); they choose their own password on first sign-in. List, get and `resend-credentials`. New codes: `NOT_A_PLATFORM`, `SELLER_ALREADY_REGISTERED`, `SELLER_EMAIL_UNAVAILABLE`, `SELLER_ALREADY_SIGNED_IN` |
| 2026-11-23 | **Fixes from a review**: pick links are checked at creation (account can create in that mode; `origin` or a hub needed: `422 ORIGIN_REQUIRED`), a link whose reference you then use on your own shipment is cancelled, and cancel no longer races with the buyer. Closing an account is refused while live parcels are in flight or the live wallet is below zero; a positive balance is refunded to your verified bank account. §16 now lists `UNAUTHENTICATED`, `UNSUPPORTED_REQUEST_BODY`, the import codes, `UPLOAD_NOT_FOUND` and `PRICING_NOT_CONFIGURED` (all existing behaviour) |
| 2026-11-23 | **Pick links** (§7.6): `POST /pick-links` and friends. Share a link; the buyer picks their Node and the shipment is created then. **Go-live checklist API** (§17): `GET /go-live-checklist`. **Postman collection** (§2) at `GET /api/v1/merchant/postman.json`, generated with the OpenAPI document. `DUPLICATE_REFERENCE` may carry `existingPickLinkId` |
| 2026-11-16 | **Data retention** (§7): receiver details are redacted 180 days after a shipment finishes; sandbox shipments, manifests and return batches are deleted after 90 days |
| 2026-11-16 | **Reports and exports** (§14.3): `GET /reports/summary` (volumes, collection rate, median times, spend, top destinations) and CSV exports of shipments or wallet lines through a 15-minute signed link |
| 2026-11-16 | **Storage fees and disposal for uncollected returns** (§11.3): ₦100 per parcel per day after 10 free working days (`storage_fee` wallet lines, on your monthly invoice), disposal 30 days later (`shipment.disposed`), with email notices. `return.storageFeesFrom` and `return.disposeAt` on shipments and `GET /returns` |
| 2026-11-15 | **Reroutes for live parcels**: a parcel whose buyer's Node is full or closed at drop-off waits at its origin until a nearby Node is picked (within a working day), then `shipment.destination_changed` (§6). Returns heading back to your hub travel in bags too. Node daily caps can make creation answer `422 DESTINATION_NODE_UNAVAILABLE` |
| 2026-11-15 | **Hub bags** (§10): parcels checked in at a hub travel in sealed bags per destination Node. No API change; shipment statuses and webhooks are as before |
| 2026-11-15 | **Hubs and manifests** (§10): hub assignment makes `origin: { "type": "hub" }` the default (and quotes work without `originNodeId`); manifests (create, add, close, cancel, PDF document); hub check-in by our label, your reference or your barcode; `manifest.received`; sandbox check-in |
| 2026-11-15 | **Return batches** (§11.3): `GET /returns`, `POST /return-batches` (one code for up to 200 returns at a Node), get, list, new code, cancel; `POST /test/return-batches/{id}/collect` in the sandbox. Storage fees for uncollected returns are not charged yet |
| 2026-11-15 | **Claims** (§15): `POST /claims` with optional evidence uploads (`POST /claims/uploads`), `GET /claims`, `claim.decided`, payouts as `claim_credit` wallet entries. A parcel we record lost or damaged opens a claim for you (`exception.claimId`). In test mode, decide your own claims with `POST /test/claims/{id}/decide` |
| 2026-11-15 | **Statements and tax invoices** (§14.2): `GET /statements/{yyyy-mm}` (either mode, current month to date) and `GET /invoices/{yyyy-mm}` (live, finished months), as PDF or CSV |
| 2026-11-15 | **Volume discounts and low-balance alerts** (§14): your discount is applied to quotes and shipments, `GET /pricing` explains it, and `wallet.low_balance` fires when available balance drops below the line you set in the dashboard. `GET /wallet` adds `lowBalanceThresholdKobo` |
| 2026-11-15 | **Shipment imports** (§7.3): up to 10,000 shipments from JSON or a CSV file, created in the background with per-row results (`GET /shipment-imports/{id}/rows`) and a CSV template |
| 2026-11-15 | **Labels** (§9): `GET /shipments/{id}/label` and `POST /shipments/labels` (up to 100 in one PDF, A6 or four-up A4), with Code 128 and QR barcodes. Replaces the planned `POST /label-batches` |
| 2026-11-15 | **Relaying collection codes works for live parcels** (§11.1): with `notifyReceiver` `merchant` or `both` (enabled on your account by Locoomo), the code arrives in `shipment.ready_for_collection`, and a replacement code in `shipment.updated` (`changed: ["collectionCode"]`). With `merchant`, we send the buyer nothing |
| 2026-11-15 | **Drop off anywhere; re-priced at drop-off** (live). A live parcel can be dropped at any Node except the buyer's: that Node becomes its `origin` (`shipment.received` carries `previousOrigin`). The Node may measure it. The fee is re-priced from the real origin and measurements, and the difference is charged or refunded (`shipment.fee_adjusted`, `reason`: `measured`, `dropped_elsewhere`, `measured_and_dropped_elsewhere`). Measurements show in `parcel.measured` |
| 2026-11-15 | **Live shipments are built** (§7.1), drop-off at a Node: each live shipment is a real parcel in our network with an `LCM-` code and a public `trackingUrl`. The fee is held at creation and charged when the Node receives it. Every status change reaches you as a webhook. Cancel, edit and return-to-sender work live (§7.5; a parcel already on its way turns round at the buyer's Node). Unshipped shipments expire after their drop-off deadline in both modes. Live opens per environment as Locoomo switches it on. Not yet for live parcels: relaying collection codes, return batches |
| 2026-11-14 | **Top-ups are live** (§14): card payments from the dashboard (test and live), and a dedicated bank-transfer account for the live wallet once approved. New: `GET /wallet/top-ups`, `/wallet/top-ups/{id}`, `/wallet/funding-account`, and the `wallet.funded` webhook. Card fees are deducted from what's credited; transfers are credited in full |
| 2026-11-14 | **Wallets are live** (§14.1): `GET /wallet`, `/wallet/entries` (your statement) and `/wallet/holds`, per mode. **The test wallet is now a real ledger**: a simulated drop-off charges it, re-measures adjust it, and `POST /test/wallet/reset` tops it back up to ₦1,000,000. **Fixed:** cursor pagination could skip rows (newest-first lists) or repeat them (`updatedSince` sync) when several rows shared a timestamp; cursors issued before the fix still work. Next: top-ups, then live shipments |
| 2026-11-14 | **Webhooks are live; the sandbox is complete.** Endpoints (API and dashboard), Standard Webhooks signing with 24-hour secret rolls, retries, auto-disable, replay, *Send test event* and the delivery log. Next: live shipments and the wallet |
| 2026-11-14 | **Test shipments and the simulator are live**: create (single and bulk), read, list and sync, timeline, edit, cancel, return to sender, and `POST /test/shipments/{id}/simulate`. `origin` is required until hubs open. Webhooks are next; imports and labels come with live shipments |
| 2026-11-14 | **Nodes and quotes are live**: `GET /nodes`, `GET /nodes/{id}` (now with `acceptingParcels`), `GET /quotes`, from your server or the buyer's browser with a publishable key. `originNodeId` is required on quotes until hubs open. Quote breakdowns show VAT as included, not added |
| 2026-11-14 | **API keys are live**: create test keys in *Developers › API keys* (live keys once approved), restrict them by IP or origin, roll and revoke them, and see every request in *Developers › API logs*. `GET /ping` checks a key. Rate limits apply as in §5.5. Nodes/quotes, test shipments and webhooks are next |
| 2026-11-14 | **Accounts and onboarding are live** in the merchant dashboard: create a business, invite your team with roles, complete KYC and submit for review. API keys, the sandbox, Nodes/quotes, test shipments and webhooks are next |
| 2026-11-12 | v1 contract published (Preview). Rollout order: accounts and onboarding → API keys, sandbox, Nodes/quotes, test shipments and webhooks → live shipments and wallet → hubs, manifests and bulk → reporting and claims |
