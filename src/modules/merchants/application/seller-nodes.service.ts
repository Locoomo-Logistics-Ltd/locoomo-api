import { randomInt } from 'crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditActor, AuditService } from '../../../common/audit/audit.service';
import { EntityNotFoundException } from '../../../common/exceptions';
import type { OpeningHours } from '../../../common/opening-hours/opening-hours';
import {
  SELLER_PICKUP_CODE_TTL_DAYS,
  SellerPickupService,
} from '../../handoffs/application/seller-pickup.service';
import { NodesService } from '../../nodes/application/nodes.service';
import {
  NotAPlatformException,
  NotAtSellerNodeException,
} from '../domain/exceptions/merchant.exceptions';
import { MerchantStatus } from '../domain/merchant.enums';
import { ShipmentStatus } from '../domain/shipment';
import { MerchantEntity } from '../infrastructure/entities/merchant.entity';
import { MerchantShipmentService } from './merchant-shipment.service';
import type { MerchantCaller } from './merchant-state';
import { ShipmentPresenter } from './shipment-presenter';
import { ShipmentSimulatorService } from './shipment-simulator.service';
import type { ShipmentView } from '../interface/dto/shipment.dto';

export interface SellerNodeView {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
  contactPhone: string | null;
  openingHours: OpeningHours | null;
  // private: only this seller's parcels start here, no staff needed.
  // public: also a pickup point for others once Locoomo sets it up.
  visibility: 'private' | 'public';
  // pending (public, until ops set it up), active or inactive.
  status: string;
  createdAt: string;
}

export interface RegisterSellerNodeInput {
  name?: string;
  address: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
  contactPhone: string;
  openingHours?: OpeningHours;
  visibility?: 'private' | 'public';
}

export interface ReadyForPickup {
  shipment: ShipmentView;
  pickup: { code: string; expiresAt: string };
}

// Weekdays and Saturday, 9 to 6, when the platform doesn't say.
const DEFAULT_SHOP_HOURS: OpeningHours = {
  mon: [{ open: '09:00', close: '18:00' }],
  tue: [{ open: '09:00', close: '18:00' }],
  wed: [{ open: '09:00', close: '18:00' }],
  thu: [{ open: '09:00', close: '18:00' }],
  fri: [{ open: '09:00', close: '18:00' }],
  sat: [{ open: '09:00', close: '18:00' }],
};

// Platform partners register their sellers' shops as Nodes (MERCHANT_API.md
// §7.7). Parcels start there; the courier collects with a pickup code the
// seller reads out, since a shop has no Node staff.
@Injectable()
export class SellerNodesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly nodes: NodesService,
    private readonly pickups: SellerPickupService,
    private readonly shipments: MerchantShipmentService,
    private readonly simulator: ShipmentSimulatorService,
    private readonly presenter: ShipmentPresenter,
  ) {}

  async register(
    caller: MerchantCaller,
    sellerId: string,
    input: RegisterSellerNodeInput,
  ): Promise<SellerNodeView> {
    const seller = await this.sellerOf(caller, sellerId, true);
    const visibility = input.visibility ?? 'private';
    const node = await this.nodes.createSellerNode(
      {
        name: input.name ?? seller.tradingName,
        address: input.address,
        city: input.city,
        state: input.state,
        latitude: input.latitude,
        longitude: input.longitude,
        contactPhone: input.contactPhone,
        openingHours: input.openingHours ?? DEFAULT_SHOP_HOURS,
        isPubliclyVisible: visibility === 'public',
      },
      seller.id,
    );
    await this.audit.record({
      actor: this.callerActor(caller),
      action: 'merchant.seller_node_registered',
      merchantId: seller.id,
      target: { type: 'node', id: node.id },
      after: { visibility, platformMerchantId: caller.merchantId },
      context: caller.context,
    });
    return nodeView(node);
  }

  async list(
    caller: MerchantCaller,
    sellerId: string,
  ): Promise<SellerNodeView[]> {
    const seller = await this.sellerOf(caller, sellerId, false);
    return (await this.nodes.sellerNodes(seller.id)).map(nodeView);
  }

  // The parcel is packed at the seller's shop: received there (fee charged,
  // courier booked) and a pickup code for the seller. Again before the
  // courier comes: a new code. Test mode simulates it (code not checked).
  async readyForPickup(
    caller: MerchantCaller,
    shipmentId: string,
  ): Promise<ReadyForPickup> {
    const shipment = await this.shipments.shipmentOf(
      this.dataSource.manager,
      caller,
      shipmentId,
    );
    const originId = shipment.origin.nodeId;
    const ownNode = originId
      ? await this.nodes.ownActiveNode(originId, caller.merchantId)
      : null;
    if (!ownNode) {
      throw new NotAtSellerNodeException();
    }

    let pickup: { code: string; expiresAt: Date };
    if (caller.mode === 'test') {
      if (shipment.status === ShipmentStatus.CREATED) {
        await this.simulator.simulate(caller, shipment.id, {
          to: ShipmentStatus.RECEIVED,
        });
      } else if (shipment.status !== ShipmentStatus.RECEIVED) {
        throw new NotAtSellerNodeException(shipment.status);
      }
      pickup = {
        code: String(randomInt(0, 1_000_000)).padStart(6, '0'),
        expiresAt: new Date(
          Date.now() + SELLER_PICKUP_CODE_TTL_DAYS * 86_400_000,
        ),
      };
    } else {
      const issued = shipment.orderId
        ? await this.pickups.markReady(shipment.orderId, caller.merchantId)
        : null;
      if (!issued) {
        throw new NotAtSellerNodeException(shipment.status);
      }
      pickup = issued;
    }
    await this.audit.record({
      actor: this.callerActor(caller),
      action: 'merchant.shipment_ready_for_pickup',
      merchantId: caller.merchantId,
      target: { type: 'merchant_shipment', id: shipment.id },
      context: caller.context,
    });
    return {
      shipment: this.presenter.view(
        await this.shipments.shipmentOf(
          this.dataSource.manager,
          caller,
          shipment.id,
        ),
      ),
      pickup: { code: pickup.code, expiresAt: pickup.expiresAt.toISOString() },
    };
  }

  // A platform's own seller, for its own requests.
  private async sellerOf(
    caller: MerchantCaller,
    sellerId: string,
    writing: boolean,
  ): Promise<MerchantEntity> {
    const platform = await this.dataSource.manager.findOneBy(MerchantEntity, {
      id: caller.merchantId,
    });
    if (
      !platform?.isPlatform ||
      (writing && platform.status !== MerchantStatus.APPROVED)
    ) {
      throw new NotAPlatformException();
    }
    const seller = await this.dataSource.manager.findOneBy(MerchantEntity, {
      id: sellerId,
      platformMerchantId: platform.id,
    });
    if (!seller) {
      throw new EntityNotFoundException('Seller', sellerId);
    }
    return seller;
  }

  private callerActor(caller: MerchantCaller): AuditActor {
    return caller.via === 'api_key'
      ? { type: 'api_key', id: caller.keyId, role: null }
      : { type: 'user', id: caller.userId };
  }
}

function nodeView(node: {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
  contactPhone: string | null;
  openingHours: OpeningHours | null;
  isPubliclyVisible: boolean;
  status: string;
  createdAt: Date;
}): SellerNodeView {
  return {
    id: node.id,
    name: node.name,
    address: node.address,
    city: node.city,
    state: node.state,
    latitude: Number(node.latitude),
    longitude: Number(node.longitude),
    contactPhone: node.contactPhone,
    openingHours: node.openingHours,
    visibility: node.isPubliclyVisible ? 'public' : 'private',
    status: node.status,
    createdAt: new Date(node.createdAt).toISOString(),
  };
}
