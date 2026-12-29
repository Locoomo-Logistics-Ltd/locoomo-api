import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Query,
} from '@nestjs/common';
import { ReturnCollectionService } from '../application/return-collection.service';
import { ReturnIntakeService } from '../application/return-intake.service';
import { CourierHandoverQueryService } from '../application/courier-handover-query.service';
import { ConfirmDropOffDto } from './dto/confirm-drop-off.dto';
import { CourierHandoverResponseDto } from './dto/courier-handover-response.dto';
import { DeliveryQueryService } from '../../logistics/application/delivery-query.service';
import { Throttle, seconds } from '@nestjs/throttler';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user';
import { CurrentUser } from '../../../common/auth/decorators/current-user.decorator';
import { Roles } from '../../../common/auth/decorators/roles.decorator';
import { UserRole } from '../../../common/auth/user-role.enum';
import { PaginatedResultDto } from '../../../common/dto/paginated-result.dto';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { AcceptOrderService } from '../application/accept-order.service';
import { BrowseAvailableOrdersService } from '../application/browse-available-orders.service';
import { ConfirmCollectionService } from '../application/confirm-collection.service';
import { ConfirmDropOffService } from '../application/confirm-drop-off.service';
import { ConfirmHandoffService } from '../application/confirm-handoff.service';
import { ConfirmIntakeService } from '../application/confirm-intake.service';
import { ListMyNodeOrdersService } from '../application/list-my-node-orders.service';
import { ListMyOrdersService } from '../application/list-my-orders.service';
import { OrderLookupService } from '../application/order-lookup.service';
import { RequestHandoffCodeService } from '../application/request-handoff-code.service';
import { ResendCollectionCodeService } from '../application/resend-collection-code.service';
import { AvailableOrderResponseDto } from './dto/available-order-response.dto';
import { AvailableOrdersQueryDto } from './dto/available-orders-query.dto';
import { CollectionCodeResendResponseDto } from './dto/collection-code-resend-response.dto';
import { ConfirmCollectionDto } from './dto/confirm-collection.dto';
import { ConfirmHandoffDto } from './dto/confirm-handoff.dto';
import { HandoffCodeResponseDto } from './dto/handoff-code-response.dto';
import { MyNodeOrdersQueryDto } from './dto/my-node-orders-query.dto';
import { MyNodeOrderResponseDto } from './dto/my-node-order-response.dto';
import { MyOrderResponseDto } from './dto/my-order-response.dto';
import { OrderPreviewResponseDto } from './dto/order-preview-response.dto';
import { OrderTransitionResponseDto } from './dto/order-transition-response.dto';
import { RequestHandoffCodeDto } from './dto/request-handoff-code.dto';
import type { Request } from 'express';
import type { UploadSignature } from '../../../common/cloudinary/cloudinary.service';
import { auditContextFrom } from '../../../common/audit/audit.service';
import { CollectWithIdService } from '../application/collect-with-id.service';
import { CounterUploadsService } from '../application/counter-uploads.service';
import { RefuseDropOffService } from '../application/refuse-drop-off.service';
import { SellerPickupService } from '../application/seller-pickup.service';
import { SellerPickupDto } from './dto/seller-pickup.dto';
import { CollectWithIdDto, RefuseDropOffDto } from './dto/counter.dto';

@Controller('handoffs')
export class HandoffsController {
  constructor(
    private readonly browseAvailableOrdersService: BrowseAvailableOrdersService,
    private readonly acceptOrderService: AcceptOrderService,
    private readonly orderLookupService: OrderLookupService,
    private readonly confirmDropOffService: ConfirmDropOffService,
    private readonly requestHandoffCodeService: RequestHandoffCodeService,
    private readonly confirmHandoffService: ConfirmHandoffService,
    private readonly sellerPickupService: SellerPickupService,
    private readonly confirmIntakeService: ConfirmIntakeService,
    private readonly resendCollectionCodeService: ResendCollectionCodeService,
    private readonly confirmCollectionService: ConfirmCollectionService,
    private readonly listMyOrdersService: ListMyOrdersService,
    private readonly listMyNodeOrdersService: ListMyNodeOrdersService,
    private readonly deliveryQueryService: DeliveryQueryService,
    private readonly courierHandoverQueryService: CourierHandoverQueryService,
    private readonly returnIntakeService: ReturnIntakeService,
    private readonly returnCollectionService: ReturnCollectionService,
    private readonly refuseDropOffService: RefuseDropOffService,
    private readonly collectWithIdService: CollectWithIdService,
    private readonly counterUploadsService: CounterUploadsService,
  ) {}

  // Signed upload for a counter photo (refused parcel, ID-check collection).
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Post('upload-signature')
  @HttpCode(HttpStatus.OK)
  uploadSignature(@CurrentUser() user: AuthenticatedUser): UploadSignature {
    return this.counterUploadsService.signature(user.id);
  }

  // Origin staff turn a parcel away at drop-off (plan §5.3).
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Post('orders/:id/refuse')
  @HttpCode(HttpStatus.OK)
  async refuse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefuseDropOffDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<OrderTransitionResponseDto> {
    const order = await this.refuseDropOffService.refuse(
      id,
      user.id,
      dto,
      auditContextFrom(request),
    );
    return OrderTransitionResponseDto.fromResult(order);
  }

  // Receiver without their code: photo ID + phone last 4 (plan §5.4).
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Throttle({ default: { limit: 10, ttl: seconds(60) } })
  @Post('orders/:id/collect-with-id')
  @HttpCode(HttpStatus.OK)
  async collectWithId(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CollectWithIdDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<OrderTransitionResponseDto> {
    const order = await this.collectWithIdService.collect(
      id,
      user.id,
      dto,
      auditContextFrom(request),
    );
    return OrderTransitionResponseDto.fromResult(order);
  }

  @Roles(UserRole.RIDER)
  @Get('available-orders')
  browse(
    @Query() query: AvailableOrdersQueryDto,
  ): Promise<PaginatedResultDto<AvailableOrderResponseDto>> {
    return this.browseAvailableOrdersService.browse(query);
  }

  // The counterpart to browse()/accept() — every order this rider has ever
  // been assigned, current and past, so they have both a work queue (filter
  // client-side on status: rider_assigned/in_transit) and a personal record.
  @Roles(UserRole.RIDER)
  @Get('my-orders')
  myOrders(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaginatedResultDto<MyOrderResponseDto>> {
    return this.listMyOrdersService.list(user.id, query);
  }

  @Roles(UserRole.RIDER)
  @Post('orders/:id/accept')
  @HttpCode(HttpStatus.OK)
  async accept(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<OrderTransitionResponseDto> {
    const order = await this.acceptOrderService.accept(id, user.id);
    return OrderTransitionResponseDto.fromResult(order);
  }

  // Node-operator counterpart to my-orders — every order that's ever
  // touched this operator's Node, either as origin or destination, current
  // and past. myRole on each item disambiguates which side of that order
  // their Node played.
  // NODE_STAFF alongside NODE_OPERATOR — operating a Node's handoffs isn't
  // owner-only. OrderLookupService/ListMyNodeOrdersService already scope by
  // every Node the caller has *any* membership at (getNodeIdsForUser), so
  // this is the only change needed to actually grant staff that access.
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Get('my-node/orders')
  myNodeOrders(
    @Query() query: MyNodeOrdersQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaginatedResultDto<MyNodeOrderResponseDto>> {
    return this.listMyNodeOrdersService.list(user.id, query);
  }

  // NODE_STAFF alongside NODE_OPERATOR — operating a Node's handoffs isn't
  // owner-only. OrderLookupService/ListMyNodeOrdersService already scope by
  // every Node the caller has *any* membership at (getNodeIdsForUser), so
  // this is the only change needed to actually grant staff that access.
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Get('orders/by-tracking-code/:code')
  async findByTrackingCode(
    @Param('code') code: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<OrderPreviewResponseDto> {
    const { row, myNodeIds } =
      await this.orderLookupService.findByTrackingCodeForNode(code, user.id);
    return OrderPreviewResponseDto.fromRow(
      row,
      myNodeIds,
      await this.deliveryQueryService.viewFor(row.id, 'node'),
    );
  }

  // NODE_STAFF alongside NODE_OPERATOR — operating a Node's handoffs isn't
  // owner-only. OrderLookupService/ListMyNodeOrdersService already scope by
  // every Node the caller has *any* membership at (getNodeIdsForUser), so
  // this is the only change needed to actually grant staff that access.
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Post('orders/:id/drop-off')
  @HttpCode(HttpStatus.OK)
  async dropOff(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ConfirmDropOffDto,
  ): Promise<OrderTransitionResponseDto> {
    const order = await this.confirmDropOffService.confirm(id, user.id, {
      nodeId: dto.nodeId,
      measured: dto.measured,
    });
    return OrderTransitionResponseDto.fromResult(order);
  }

  // External couriers only: the code staff read out to the courier (who
  // enters it in their own app). Fetched live from the courier on every
  // call — never cached, so no-store.
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Throttle({ default: { limit: 20, ttl: seconds(60) } })
  @Header('Cache-Control', 'no-store')
  @Get('orders/:id/courier-handover')
  courierHandover(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CourierHandoverResponseDto> {
    return this.courierHandoverQueryService.forNode(id, user.id);
  }

  // A seller's shop Node (no staff): the assigned rider enters the pickup
  // code the seller reads out. Same throttle as confirm-handoff, plus the
  // per-code failedAttempts lockout.
  @Roles(UserRole.RIDER)
  @Throttle({ default: { limit: 10, ttl: seconds(60) } })
  @Post('orders/:id/seller-pickup')
  @HttpCode(HttpStatus.OK)
  async sellerPickup(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SellerPickupDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<OrderTransitionResponseDto> {
    return OrderTransitionResponseDto.fromResult(
      await this.sellerPickupService.confirmByRider(id, user.id, dto.code),
    );
  }

  @Roles(UserRole.RIDER)
  @Post('orders/:id/request-code')
  @HttpCode(HttpStatus.CREATED)
  async requestCode(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RequestHandoffCodeDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<HandoffCodeResponseDto> {
    const issued = await this.requestHandoffCodeService.request(
      id,
      user.id,
      dto.type,
    );
    return HandoffCodeResponseDto.fromResult(issued);
  }

  // Rate-limited on top of the per-code failedAttempts lockout — defense in
  // depth against a wrong-code guessing spree from one IP.
  // NODE_STAFF alongside NODE_OPERATOR — operating a Node's handoffs isn't
  // owner-only. OrderLookupService/ListMyNodeOrdersService already scope by
  // every Node the caller has *any* membership at (getNodeIdsForUser), so
  // this is the only change needed to actually grant staff that access.
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Throttle({ default: { limit: 10, ttl: seconds(60) } })
  @Post('orders/:id/confirm-handoff')
  @HttpCode(HttpStatus.OK)
  async confirmHandoff(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmHandoffDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<OrderTransitionResponseDto> {
    const order = await this.confirmHandoffService.confirm(
      id,
      user.id,
      dto.type,
      dto.code,
    );
    return OrderTransitionResponseDto.fromResult(order);
  }

  // Destination-side equivalent of drop-off — mints and emails the
  // receiver's collection code as part of the same transition.
  // NODE_STAFF alongside NODE_OPERATOR — operating a Node's handoffs isn't
  // owner-only. OrderLookupService/ListMyNodeOrdersService already scope by
  // every Node the caller has *any* membership at (getNodeIdsForUser), so
  // this is the only change needed to actually grant staff that access.
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Post('orders/:id/intake')
  @HttpCode(HttpStatus.OK)
  async intake(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<OrderTransitionResponseDto> {
    const order = await this.confirmIntakeService.confirm(id, user.id);
    return OrderTransitionResponseDto.fromResult(order);
  }

  // Origin side of a return: the courier has brought the parcel back;
  // staff shelve it and the sender is emailed a collection code.
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Post('orders/:id/return-intake')
  @HttpCode(HttpStatus.OK)
  async returnIntake(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<OrderTransitionResponseDto> {
    const order = await this.returnIntakeService.confirm(id, user.id);
    return OrderTransitionResponseDto.fromResult(order);
  }

  // The sender collects a returned parcel at the origin Node — same code and
  // identity rules as the receiver's collect.
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Throttle({ default: { limit: 10, ttl: seconds(60) } })
  @Post('orders/:id/return-collect')
  @HttpCode(HttpStatus.OK)
  async returnCollect(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmCollectionDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<OrderTransitionResponseDto> {
    const order = await this.returnCollectionService.confirm(
      id,
      user.id,
      dto.code,
      dto.identityConfirmed,
    );
    return OrderTransitionResponseDto.fromResult(order);
  }

  // Rate-limited — this triggers a real email send, not just a lockout
  // counter concern.
  // NODE_STAFF alongside NODE_OPERATOR — operating a Node's handoffs isn't
  // owner-only. OrderLookupService/ListMyNodeOrdersService already scope by
  // every Node the caller has *any* membership at (getNodeIdsForUser), so
  // this is the only change needed to actually grant staff that access.
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Throttle({ default: { limit: 5, ttl: seconds(60) } })
  @Post('orders/:id/collection-code/resend')
  @HttpCode(HttpStatus.OK)
  async resendCollectionCode(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CollectionCodeResendResponseDto> {
    const issued = await this.resendCollectionCodeService.resend(id, user.id);
    return CollectionCodeResendResponseDto.fromResult(issued);
  }

  // NODE_STAFF alongside NODE_OPERATOR — operating a Node's handoffs isn't
  // owner-only. OrderLookupService/ListMyNodeOrdersService already scope by
  // every Node the caller has *any* membership at (getNodeIdsForUser), so
  // this is the only change needed to actually grant staff that access.
  @Roles(UserRole.NODE_OPERATOR, UserRole.NODE_STAFF)
  @Throttle({ default: { limit: 10, ttl: seconds(60) } })
  @Post('orders/:id/collect')
  @HttpCode(HttpStatus.OK)
  async collect(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmCollectionDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<OrderTransitionResponseDto> {
    const order = await this.confirmCollectionService.confirm(
      id,
      user.id,
      dto.code,
      dto.identityConfirmed,
    );
    return OrderTransitionResponseDto.fromResult(order);
  }
}
