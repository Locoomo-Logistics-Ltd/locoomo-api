import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EntityNotFoundException } from '../../../common/exceptions';
import { IdempotencyService } from '../../../common/idempotency/idempotency.service';
import { DeliveryEventsService } from '../../logistics/application/delivery-events.service';
import { DeliveryEventType } from '../../logistics/application/delivery-vocabulary';
import { HandoffCodeType } from '../domain/handoff-code-type.enum';
import { HandoffCodeIssued } from '../domain/handoff-code-issued';
import { OrderTransitionResult } from '../domain/order-transition-result';
import { ConfirmDropOffService } from './confirm-drop-off.service';
import { HandoffCodeIssuerService } from './handoff-code-issuer.service';
import { HandoffCodeValidatorService } from './handoff-code-validator.service';

// A seller's shop Node has no staff: the seller says when a parcel is ready
// and reads a pickup code to the courier, who enters it in the rider app.
export const SELLER_PICKUP_CODE_TTL_DAYS = 7;

interface SellerOrder {
  status: string;
  riderId: string | null;
  originMerchantId: string | null;
}

@Injectable()
export class SellerPickupService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly dropOff: ConfirmDropOffService,
    private readonly codes: HandoffCodeIssuerService,
    private readonly validator: HandoffCodeValidatorService,
    private readonly idempotency: IdempotencyService,
    private readonly deliveryEvents: DeliveryEventsService,
  ) {}

  // Merchants (`ready-for-pickup`): the parcel is packed at the seller's
  // shop. First time: received there (fee charged, courier booked), as a
  // drop-off would. Again before the courier comes: a new code, the old
  // one stops working. Null when the order isn't at its seller Node.
  async markReady(
    orderId: string,
    merchantId: string,
  ): Promise<HandoffCodeIssued | null> {
    const order = await this.sellerOrder(orderId);
    if (!order || order.originMerchantId !== merchantId) {
      return null;
    }
    if (order.status === 'awaiting_drop_off') {
      await this.dropOff.confirmAtSellerNode(orderId);
    } else if (
      order.status !== 'parcel_received_at_origin' &&
      order.status !== 'rider_assigned'
    ) {
      return null;
    }
    return this.dataSource.transaction((manager) =>
      this.codes.issueUntil(
        manager,
        orderId,
        HandoffCodeType.SELLER_PICKUP,
        null,
        new Date(Date.now() + SELLER_PICKUP_CODE_TTL_DAYS * 86_400_000),
      ),
    );
  }

  // Rider app: the assigned rider enters the code the seller read out.
  async confirmByRider(
    orderId: string,
    riderId: string,
    code: string,
  ): Promise<OrderTransitionResult> {
    const order = await this.sellerOrder(orderId);
    if (!order?.originMerchantId || order.riderId !== riderId) {
      throw new EntityNotFoundException('Order', orderId);
    }
    await this.dataSource.transaction((manager) =>
      this.idempotency.withIdempotency(
        'handoffs.seller-pickup',
        orderId,
        manager,
        async () => {
          await this.validator.validate(
            manager,
            orderId,
            HandoffCodeType.SELLER_PICKUP,
            code,
          );
          await this.deliveryEvents.recordInHouseHandover(
            orderId,
            DeliveryEventType.PICKED_UP,
            manager,
          );
          return null;
        },
      ),
    );
    const [row] = await this.dataSource.query<OrderTransitionResult[]>(
      `SELECT id, "trackingCode", status, "originNodeId", "destinationNodeId",
              "shelfNumber"
         FROM orders WHERE id = $1`,
      [orderId],
    );
    return row;
  }

  private async sellerOrder(orderId: string): Promise<SellerOrder | null> {
    const [row] = await this.dataSource.query<SellerOrder[]>(
      `SELECT o.status, o."riderId", n."merchantId" AS "originMerchantId"
         FROM orders o
         JOIN nodes n ON n.id = o."originNodeId"
        WHERE o.id = $1`,
      [orderId],
    );
    return row ?? null;
  }
}
