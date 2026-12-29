import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import type { OpeningHours } from '../../../common/opening-hours/opening-hours';
import { PaginatedResultDto } from '../../../common/dto/paginated-result.dto';
import { EntityNotFoundException } from '../../../common/exceptions';
import { NodeLocationCheck } from '../domain/node-location-check';
import { NodeOnboardingType } from '../domain/node-onboarding-type.enum';
import { NodeStatus } from '../domain/node-status.enum';
import { NodeEntity } from '../infrastructure/entities/node.entity';
import { CreateNodeDto } from '../interface/dto/create-node.dto';
import { NearbyNodeResponseDto } from '../interface/dto/nearby-node-response.dto';
import { NearbyNodesQueryDto } from '../interface/dto/nearby-nodes-query.dto';
import { NodeQueryDto } from '../interface/dto/node-query.dto';
import { UpdateNodeDto } from '../interface/dto/update-node.dto';
import {
  NodeLocationInput,
  NodeLocationVerifierService,
} from './node-location-verifier.service';

export interface CreateNodeOptions {
  // Passed by node-operators' future self-registration flow so Node
  // creation participates in its own transaction (same pattern as
  // OutboxService.enqueueEmail's manager-passing).
  manager?: EntityManager;
  // Admin-initiated create (no manager) defaults to ACTIVE — Admin
  // authorship is itself the trust gate. The self-registration flow passes
  // PENDING explicitly; it's never client-settable through CreateNodeDto.
  status?: NodeStatus;
  // Default true. A private Node (false) only serves its owner's own
  // dispatches; it's never offered to the public or merchants.
  isPubliclyVisible?: boolean;
  // Pass when the pin was already checked (checkLocation) before opening the
  // caller's transaction — keeps the geocoding HTTP call out of it.
  // Otherwise create() checks it itself.
  locationCheck?: NodeLocationCheck;
  // A seller's shop (platform partners): the merchant it belongs to.
  merchantId?: string | null;
}

// A Node as offered to merchants' checkouts (merchants module). Plain data
// so other modules never depend on NodeEntity.
export interface AvailableNode {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
  openingHours: OpeningHours | null;
  contactPhone: string | null;
  // Set when the search was "near" a point.
  distanceKm: number | null;
  // False while the Node is full (it still exists; parcels already routed
  // there continue).
  acceptingParcels: boolean;
}

export interface AvailableNodeSearch {
  near?: { latitude: number; longitude: number; radiusKm: number };
  // Name, address or city contains this (case-insensitive).
  q?: string;
  state?: string;
  city?: string;
  // Which Nodes by shelf space. Default `available` (what a checkout
  // needs); `full` only full ones; `any` both (acceptingParcels says which).
  capacity?: 'available' | 'full' | 'any';
  // Default: distance when `near` is set, otherwise name.
  sort?: NodeSort;
  order?: 'asc' | 'desc';
  offset: number;
  limit: number;
}

export type NodeSort = 'distance' | 'name' | 'city' | 'state';

export interface NodeLocationCount {
  state: string;
  count: number;
  cities: { city: string; count: number }[];
}

// The current calendar month in Lagos: its first instant, and 'YYYY-MM'.
// A seller's shop holds that seller's parcels between "ready for pickup"
// and the courier's visit; generous, it's not a counter for the public.
const SELLER_NODE_CAPACITY = 200;

const LAGOS_MONTH_START = `(date_trunc('month', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos')`;
const LAGOS_MONTH_KEY = `to_char(now() AT TIME ZONE 'Africa/Lagos', 'YYYY-MM')`;

const escapeLike = (value: string): string =>
  value.replace(/[%_\\]/g, (match) => `\\${match}`);

@Injectable()
export class NodesService {
  constructor(
    @InjectRepository(NodeEntity)
    private readonly nodes: Repository<NodeEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly locationVerifier: NodeLocationVerifierService,
  ) {}

  // Checks the map pin against the address — throws
  // NodeLocationMismatchException (400) when they clearly disagree, else
  // reports VERIFIED/UNVERIFIED (see NodeLocationVerifierService).
  // forceLocation is the Admin override and skips the lookup entirely.
  // Public so node-operators can run it before opening its own transaction.
  async checkLocation(
    input: Omit<NodeLocationInput, 'country'> & {
      country?: string;
      forceLocation?: boolean;
    },
  ): Promise<NodeLocationCheck> {
    if (input.forceLocation) {
      return NodeLocationCheck.ADMIN_OVERRIDE;
    }
    return this.locationVerifier.verify({
      ...input,
      country: input.country ?? 'Nigeria',
    });
  }

  // A single INSERT (not a plain repo.save followed by a raw UPDATE) — since
  // `location` is NOT NULL and isn't TypeORM-mapped, a two-step write would
  // leave the row briefly location-less between statements. Setting it in
  // the same statement means the row is only ever valid.
  async create(
    dto: CreateNodeDto,
    options: CreateNodeOptions = {},
  ): Promise<NodeEntity> {
    const locationCheck =
      options.locationCheck ?? (await this.checkLocation(dto));
    const runner = options.manager ?? this.dataSource.manager;

    // manager.query() on an INSERT ... RETURNING resolves to a flat rows
    // array (unlike UPDATE ... RETURNING, which resolves to a [rows,
    // rowCount] tuple — see OrdersService.transition/assignRider), so a
    // single destructure is correct here.
    const [row] = await runner.query<NodeEntity[]>(
      `INSERT INTO nodes
         (name, address, city, state, country, latitude, longitude, capacity,
          status, "onboardingType", "operatingHours", "openingHours",
          "contactPhone", "locationCheck", "locationCheckedAt", location,
          "isPubliclyVisible", "merchantId")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               now(), ST_SetSRID(ST_MakePoint($7, $6), 4326)::geography, $15,
               $16)
       RETURNING id, name, address, city, state, country, latitude, longitude,
                 capacity, status, "onboardingType", "operatingHours",
                 "openingHours", "contactPhone", "locationCheck",
                 "locationCheckedAt", "isPubliclyVisible",
                 "createdAt", "updatedAt"`,
      [
        dto.name,
        dto.address,
        dto.city,
        dto.state,
        dto.country ?? 'Nigeria',
        dto.latitude,
        dto.longitude,
        dto.capacity,
        options.status ?? NodeStatus.ACTIVE,
        dto.onboardingType ?? NodeOnboardingType.FIELD_RECRUITED,
        dto.operatingHours ?? null,
        dto.openingHours,
        dto.contactPhone,
        locationCheck,
        options.isPubliclyVisible ?? true,
        options.merchantId ?? null,
      ],
    );

    return row;
  }

  // Narrow entry point for merchants' platform partners: a seller's shop.
  // Private: active at once (only that seller's own parcels start there).
  // Public: pending, for ops to set up with Node-app staff first.
  async createSellerNode(
    dto: {
      name: string;
      address: string;
      city: string;
      state: string;
      latitude: number;
      longitude: number;
      contactPhone: string;
      openingHours: OpeningHours;
      isPubliclyVisible: boolean;
    },
    merchantId: string,
  ): Promise<NodeEntity> {
    const { isPubliclyVisible, ...fields } = dto;
    // Not in a caller's transaction: create() checks the pin (geocoding).
    return this.create(
      {
        ...fields,
        capacity: SELLER_NODE_CAPACITY,
        onboardingType: NodeOnboardingType.PLATFORM_SELLER,
      },
      {
        status: isPubliclyVisible ? NodeStatus.PENDING : NodeStatus.ACTIVE,
        isPubliclyVisible,
        merchantId,
      },
    );
  }

  // A merchant's own shop Nodes (sellers registered by a platform).
  async sellerNodes(merchantId: string): Promise<NodeEntity[]> {
    return this.nodes.find({
      where: { merchantId },
      order: { createdAt: 'ASC' },
    });
  }

  // The merchant's own active shop Node, usable as a parcel's origin even
  // when private. Null if it isn't theirs or isn't active.
  async ownActiveNode(
    nodeId: string,
    merchantId: string,
  ): Promise<AvailableNode | null> {
    const node = await this.nodes.findOneBy({ id: nodeId, merchantId });
    if (!node || node.status !== NodeStatus.ACTIVE) {
      return null;
    }
    return {
      id: node.id,
      name: node.name,
      address: node.address,
      city: node.city,
      state: node.state,
      latitude: node.latitude,
      longitude: node.longitude,
      openingHours: node.openingHours,
      contactPhone: node.contactPhone,
      distanceKm: null,
      acceptingParcels: true,
    };
  }

  // Narrow entry point for node-operators' self-registration flow — takes a
  // plain field bag (no NodeOnboardingType/NodeStatus in its signature) so
  // the caller never needs those enums, which live in nodes' domain/ and
  // can't be imported cross-module. `manager` is required, not optional,
  // since this only makes sense as part of the caller's own transaction
  // (creating the linked NodeOperatorProfile alongside it).
  async createPendingPortalNode(
    dto: {
      name: string;
      address: string;
      city: string;
      state: string;
      country?: string;
      latitude: number;
      longitude: number;
      capacity: number;
      operatingHours?: string;
      openingHours: OpeningHours;
      contactPhone: string;
      isPubliclyVisible?: boolean;
    },
    manager: EntityManager,
    // From checkLocation(), run by the caller before its transaction began.
    locationCheck: NodeLocationCheck,
  ): Promise<NodeEntity> {
    const { isPubliclyVisible, ...fields } = dto;
    return this.create(
      { ...fields, onboardingType: NodeOnboardingType.PORTAL },
      {
        manager,
        status: NodeStatus.PENDING,
        locationCheck,
        isPubliclyVisible: isPubliclyVisible ?? true,
      },
    );
  }

  // Narrow entry point for node-operators' Admin-approval flow — same
  // enum-hiding reasoning as createPendingPortalNode.
  async activate(id: string, manager: EntityManager): Promise<NodeEntity> {
    return this.update(id, { status: NodeStatus.ACTIVE }, manager);
  }

  // Narrow cross-module write for node-operators' SetNodeVisibilityService —
  // a plain boolean, so unlike createPendingPortalNode/activate there's no
  // enum to hide; still kept as its own method (not update()) so the caller
  // never needs to reach for nodes' own UpdateNodeDto shape.
  async setVisibility(
    nodeId: string,
    isPubliclyVisible: boolean,
  ): Promise<void> {
    const result = await this.nodes.update(nodeId, { isPubliclyVisible });
    if (result.affected === 0) {
      throw new EntityNotFoundException('Node', nodeId);
    }
  }

  // Narrow cross-module write for node-operators' SetNodeContactService —
  // owner-editable fields only, so the caller never needs UpdateNodeDto
  // (which also carries Admin-only fields like status and capacity).
  async setContactDetails(
    nodeId: string,
    details: { contactPhone?: string; openingHours?: OpeningHours },
  ): Promise<void> {
    const changes: Partial<NodeEntity> = {};
    if (details.contactPhone !== undefined) {
      changes.contactPhone = details.contactPhone;
    }
    if (details.openingHours !== undefined) {
      changes.openingHours = details.openingHours;
    }

    const exists = await this.nodes.existsBy({ id: nodeId });
    if (!exists) {
      throw new EntityNotFoundException('Node', nodeId);
    }
    if (Object.keys(changes).length > 0) {
      await this.nodes.update(nodeId, changes);
    }
  }

  // manager: passed by node-operators' Admin-approval flow so Node.status
  // flips to ACTIVE in the same transaction as User.status — same
  // manager-passing convention as create().
  async update(
    id: string,
    dto: UpdateNodeDto,
    manager?: EntityManager,
  ): Promise<NodeEntity> {
    const repo = manager ? manager.getRepository(NodeEntity) : this.nodes;

    const node = await repo.findOneBy({ id });
    if (!node) {
      throw new EntityNotFoundException('Node', id);
    }
    const previous = { ...node };

    node.name = dto.name ?? node.name;
    node.address = dto.address ?? node.address;
    node.city = dto.city ?? node.city;
    node.state = dto.state ?? node.state;
    node.country = dto.country ?? node.country;
    node.latitude = dto.latitude ?? node.latitude;
    node.longitude = dto.longitude ?? node.longitude;
    node.capacity = dto.capacity ?? node.capacity;
    node.operatingHours = dto.operatingHours ?? node.operatingHours;
    node.openingHours = dto.openingHours ?? node.openingHours;
    node.contactPhone = dto.contactPhone ?? node.contactPhone;
    node.status = dto.status ?? node.status;
    node.isHub = dto.isHub ?? node.isHub;
    node.isPubliclyVisible = dto.isPubliclyVisible ?? node.isPubliclyVisible;
    if (dto.merchantDailyArrivalCap !== undefined) {
      node.merchantDailyArrivalCap = dto.merchantDailyArrivalCap;
    }

    // Re-check only when something the check depends on actually changed —
    // a status-only update (Admin approval, which runs inside a transaction)
    // never makes a geocoding call.
    const locationChanged = (
      ['address', 'city', 'state', 'country', 'latitude', 'longitude'] as const
    ).some(
      (field) => dto[field] !== undefined && dto[field] !== previous[field],
    );
    if (locationChanged || dto.forceLocation) {
      node.locationCheck = await this.checkLocation({
        ...node,
        forceLocation: dto.forceLocation,
      });
      node.locationCheckedAt = new Date();
    }

    const saved = await repo.save(node);

    if (dto.latitude !== undefined || dto.longitude !== undefined) {
      await this.syncLocation(
        manager ?? this.dataSource.manager,
        saved.id,
        saved.latitude,
        saved.longitude,
      );
    }

    return saved;
  }

  async findOne(id: string, isAdmin: boolean): Promise<NodeEntity> {
    const node = await this.nodes.findOneBy({ id });
    // Hides existence of non-active Nodes from non-Admins rather than
    // distinguishing 404-vs-403 — same rationale as not leaking whether an
    // email is registered elsewhere in identity.
    if (!node || (!isAdmin && node.status !== NodeStatus.ACTIVE)) {
      throw new EntityNotFoundException('Node', id);
    }
    return node;
  }

  async findAll(
    query: NodeQueryDto,
    isAdmin: boolean,
  ): Promise<PaginatedResultDto<NodeEntity>> {
    // Admin sees every Node regardless of status/visibility (optionally
    // filtered by query.status) — non-Admin is forced to active + publicly
    // visible only, same reasoning as findNearby.
    const where = isAdmin
      ? query.status
        ? { status: query.status }
        : {}
      : { status: NodeStatus.ACTIVE, isPubliclyVisible: true };

    const [items, total] = await this.nodes.findAndCount({
      where,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      order: { createdAt: 'DESC' },
    });

    return new PaginatedResultDto(items, query.page, query.limit, total);
  }

  // Always active-only regardless of caller — this endpoint exists to
  // answer "where can I actually drop off a parcel right now." Also excludes
  // Nodes at capacity — a full Node still exists and still shows up for
  // Admin/riders elsewhere, it just isn't offered as a place to start a new
  // order (see CLAUDE.md's destination-Node-full decision: hidden from new
  // bookings, but a rider already routed there on an existing order can
  // still complete drop-off regardless of this filter).
  async findNearby(
    query: NearbyNodesQueryDto,
  ): Promise<PaginatedResultDto<NearbyNodeResponseDto>> {
    const radiusMeters = query.radiusKm * 1000;
    const offset = (query.page - 1) * query.limit;
    const origin = `ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography`;

    const rows = await this.dataSource.query<
      (NodeEntity & { distance: number })[]
    >(
      `SELECT id, name, address, city, state, country, latitude, longitude,
              capacity, status, "onboardingType", "operatingHours",
              "openingHours", "contactPhone", "createdAt", "updatedAt",
              ST_Distance(location, ${origin}) AS distance
         FROM nodes
        WHERE status = $3
          AND "currentCount" + "destinationHeldCount" < capacity
          AND "isPubliclyVisible" = true
          AND ST_DWithin(location, ${origin}, $4)
        ORDER BY distance ASC
        LIMIT $5 OFFSET $6`,
      [
        query.longitude,
        query.latitude,
        NodeStatus.ACTIVE,
        radiusMeters,
        query.limit,
        offset,
      ],
    );

    const [{ total }] = await this.dataSource.query<{ total: number }[]>(
      `SELECT COUNT(*)::int AS total
         FROM nodes
        WHERE status = $3
          AND "currentCount" + "destinationHeldCount" < capacity
          AND "isPubliclyVisible" = true
          AND ST_DWithin(location, ${origin}, $4)`,
      [query.longitude, query.latitude, NodeStatus.ACTIVE, radiusMeters],
    );

    const items = rows.map((row) => NearbyNodeResponseDto.fromRow(row));

    return new PaginatedResultDto(items, query.page, query.limit, total);
  }

  // Merchant checkout picker: active, publicly visible Nodes with shelf
  // space, nearest first when searching near a point, else by name.
  // Fetches limit + 1 so the caller can tell whether there's another page.
  async searchAvailable(search: AvailableNodeSearch): Promise<AvailableNode[]> {
    const params: unknown[] = [NodeStatus.ACTIVE];
    const hasSpace = `"currentCount" + "destinationHeldCount" < capacity`;
    const where = [`status = $1`, `"isPubliclyVisible" = true`];
    const capacity = search.capacity ?? 'available';
    if (capacity === 'available') {
      where.push(hasSpace);
    } else if (capacity === 'full') {
      where.push(`NOT (${hasSpace})`);
    }
    let distance = 'NULL::double precision';
    if (search.near) {
      params.push(search.near.longitude, search.near.latitude);
      const point = `ST_SetSRID(ST_MakePoint($${params.length - 1}, $${params.length}), 4326)::geography`;
      distance = `ST_Distance(location, ${point})`;
      params.push(search.near.radiusKm * 1000);
      where.push(`ST_DWithin(location, ${point}, $${params.length})`);
    }
    if (search.q) {
      params.push(`%${escapeLike(search.q)}%`);
      const p = `$${params.length}`;
      where.push(`(name ILIKE ${p} OR address ILIKE ${p} OR city ILIKE ${p})`);
    }
    if (search.state) {
      params.push(search.state);
      where.push(`lower(state) = lower($${params.length})`);
    }
    if (search.city) {
      params.push(search.city);
      where.push(`lower(city) = lower($${params.length})`);
    }
    // Fixed column lists only: sort and order never reach the SQL as text.
    const sort: NodeSort = search.sort ?? (search.near ? 'distance' : 'name');
    const dir = search.order === 'desc' ? 'DESC' : 'ASC';
    const keys: Record<NodeSort, string[]> = {
      distance: search.near ? ['distance'] : [],
      name: ['lower(name)'],
      city: ['lower(city)', 'lower(name)'],
      state: ['lower(state)', 'lower(city)', 'lower(name)'],
    };
    const orderBy = [
      ...keys[sort].map((key) => `${key} ${dir}`),
      'lower(name) ASC',
      'id ASC',
    ].join(', ');
    params.push(search.limit + 1, search.offset);
    const rows = await this.dataSource.query<
      (Omit<AvailableNode, 'distanceKm'> & {
        distance: number | null;
      })[]
    >(
      `SELECT id, name, address, city, state, latitude, longitude,
              "openingHours", "contactPhone", ${distance} AS distance,
              (${hasSpace}) AS "acceptingParcels"
         FROM nodes
        WHERE ${where.join(' AND ')}
        ORDER BY ${orderBy}
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return rows.map(({ distance: meters, ...node }) => ({
      ...node,
      distanceKm: meters === null ? null : Math.round(meters / 10) / 100,
    }));
  }

  // Orders this Lagos calendar month that start or end at this Node
  // (cancelled ones don't count): a private Node's usage against its limit.
  async monthlyOrderCount(nodeId: string): Promise<number> {
    const [row] = await this.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM orders
        WHERE ("originNodeId" = $1 OR "destinationNodeId" = $1)
          AND status <> 'cancelled'
          AND "createdAt" >= ${LAGOS_MONTH_START}`,
      [nodeId],
    );
    return row.count;
  }

  // Private Nodes over `limit` orders this Lagos month that ops haven't
  // been told about yet this month.
  async privateNodesOverLimit(limit: number): Promise<
    {
      nodeId: string;
      name: string;
      city: string;
      state: string;
      orders: number;
      month: string;
    }[]
  > {
    return this.dataSource.query(
      `SELECT n.id AS "nodeId", n.name, n.city, n.state, u.orders,
              ${LAGOS_MONTH_KEY} AS month
         FROM nodes n
         JOIN LATERAL (
           SELECT count(*)::int AS orders FROM orders o
            WHERE (o."originNodeId" = n.id OR o."destinationNodeId" = n.id)
              AND o.status <> 'cancelled'
              AND o."createdAt" >= ${LAGOS_MONTH_START}
         ) u ON true
        WHERE NOT n."isPubliclyVisible" AND n.status = 'active'
          AND u.orders > $1
          AND n."privateLimitAlertedMonth" IS DISTINCT FROM ${LAGOS_MONTH_KEY}
        ORDER BY u.orders DESC`,
      [limit],
    );
  }

  async markPrivateLimitAlerted(
    nodeId: string,
    month: string,
    manager?: EntityManager,
  ): Promise<void> {
    await (manager ?? this.dataSource.manager).query(
      `UPDATE nodes SET "privateLimitAlertedMonth" = $2 WHERE id = $1`,
      [nodeId, month],
    );
  }

  // States and cities that have a listed Node, with counts: the options
  // for a directory's filters.
  async availableLocations(): Promise<NodeLocationCount[]> {
    const rows = await this.dataSource.query<
      { state: string; city: string; count: number }[]
    >(
      `SELECT state, city, count(*)::int AS count
         FROM nodes
        WHERE status = $1 AND "isPubliclyVisible" = true
        GROUP BY state, city
        ORDER BY lower(state), lower(city)`,
      [NodeStatus.ACTIVE],
    );
    const states = new Map<string, NodeLocationCount>();
    for (const row of rows) {
      const entry = states.get(row.state) ?? {
        state: row.state,
        count: 0,
        cities: [],
      };
      entry.count += row.count;
      entry.cities.push({ city: row.city, count: row.count });
      states.set(row.state, entry);
    }
    return [...states.values()];
  }

  // One Node for a merchant: active and publicly visible, full or not.
  async getAvailable(id: string): Promise<AvailableNode> {
    const node = await this.nodes.findOneBy({ id });
    if (!node || node.status !== NodeStatus.ACTIVE || !node.isPubliclyVisible) {
      throw new EntityNotFoundException('Node', id);
    }
    return {
      id: node.id,
      name: node.name,
      address: node.address,
      city: node.city,
      state: node.state,
      latitude: node.latitude,
      longitude: node.longitude,
      openingHours: node.openingHours,
      contactPhone: node.contactPhone,
      distanceKm: null,
      acceptingParcels:
        node.currentCount + node.destinationHeldCount < node.capacity,
    };
  }

  // Narrow cross-module write for payments' order-placement flow (decision
  // #6: capacity reservation is a locking transaction, never check-then-
  // insert). `manager` is required — SELECT...FOR UPDATE only holds its lock
  // for the lifetime of the caller's transaction, so calling this outside
  // one would take a lock and release it immediately, defeating the point.
  // Returns false (not a thrown exception) when the Node is full — payments
  // owns what that means for its own order-placement flow, this method just
  // reports the fact.
  async reserveCapacitySlot(
    nodeId: string,
    manager: EntityManager,
  ): Promise<boolean> {
    const rows = await manager.query<
      { capacity: number; currentCount: number; destinationHeldCount: number }[]
    >(
      `SELECT capacity, "currentCount", "destinationHeldCount" FROM nodes WHERE id = $1 FOR UPDATE`,
      [nodeId],
    );
    const node = rows[0];
    if (!node) {
      throw new EntityNotFoundException('Node', nodeId);
    }
    // Full counts both sides of the counter (E3).
    if (node.currentCount + node.destinationHeldCount >= node.capacity) {
      return false;
    }
    await manager.query(
      `UPDATE nodes SET "currentCount" = "currentCount" + 1 WHERE id = $1`,
      [nodeId],
    );
    return true;
  }

  // A returned parcel coming back onto the origin Node's shelf. Unlike
  // reserveCapacitySlot this never refuses: the parcel is physically back
  // whether or not the Node is full, so the count may exceed capacity (the
  // Node simply stops being offered for new drop-offs until it frees up).
  async holdReturnedParcel(
    nodeId: string,
    manager: EntityManager,
  ): Promise<void> {
    await manager.query(
      `UPDATE nodes SET "currentCount" = "currentCount" + 1 WHERE id = $1`,
      [nodeId],
    );
  }

  // Destination side (E3). Never refuses: the parcel is already dropped
  // off and paid for — a destination that turns out full is a reroute for
  // ops (plan §6.5), not a refusal at the counter. Callers keep this
  // idempotent per order (orders.destinationSlotHeld).
  async holdDestinationSlot(
    nodeId: string,
    manager: EntityManager,
  ): Promise<void> {
    await manager.query(
      `UPDATE nodes SET "destinationHeldCount" = "destinationHeldCount" + 1 WHERE id = $1`,
      [nodeId],
    );
  }

  async releaseDestinationSlot(
    nodeId: string,
    manager: EntityManager,
  ): Promise<void> {
    await manager.query(
      `UPDATE nodes SET "destinationHeldCount" = GREATEST("destinationHeldCount" - 1, 0) WHERE id = $1`,
      [nodeId],
    );
  }

  // Releases a hold taken by reserveCapacitySlot — payment failure, DRAFT
  // expiry, or (later) order cancellation. A single atomic UPDATE is already
  // race-safe without FOR UPDATE; `manager` is optional so the expiry
  // poller can still batch it into its own transaction alongside the
  // PaymentIntent status flip.
  async releaseCapacitySlot(
    nodeId: string,
    manager?: EntityManager,
  ): Promise<void> {
    const runner = manager ?? this.dataSource.manager;
    await runner.query(
      `UPDATE nodes SET "currentCount" = GREATEST("currentCount" - 1, 0) WHERE id = $1`,
      [nodeId],
    );
  }

  private async syncLocation(
    runner: EntityManager,
    id: string,
    latitude: number,
    longitude: number,
  ): Promise<void> {
    await runner.query(
      `UPDATE nodes SET location = ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography WHERE id = $3`,
      [longitude, latitude, id],
    );
    // Road distances couriers measured to/from this Node were for the old
    // pin — drop them so pricing falls back to the estimate until the
    // routes are measured again (admin "Refresh routes").
    await runner.query(
      `DELETE FROM node_route_distances WHERE "originNodeId" = $1 OR "destinationNodeId" = $1`,
      [id],
    );
  }
}
