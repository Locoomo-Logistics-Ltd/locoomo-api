import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { seconds, Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsIn,
  IsLatitude,
  IsLongitude,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { RequireVerifiedEmail } from '../../../common/auth/decorators/account-requirements.decorator';
import { IdempotencyInterceptor } from '../../../common/idempotency/idempotency.interceptor';
import type { CursorPage } from '../../../common/pagination/cursor';
import {
  IsPhoneE164,
  NormalizePhone,
} from '../../../common/phone/phone-number';
import type { MerchantCaller } from '../application/merchant-state';
import {
  PlatformSellersService,
  SellerUsage,
  SellerView,
} from '../application/platform-sellers.service';
import {
  SellerNodesService,
  SellerNodeView,
} from '../application/seller-nodes.service';
import {
  IsOpeningHours,
  type OpeningHours,
} from '../../../common/opening-hours/opening-hours';
import { ApiKeyScope } from '../domain/api-key';
import { MerchantType } from '../domain/merchant.enums';
import { MerchantPermission } from '../domain/merchant-permissions';
import {
  CurrentMerchantCaller,
  MerchantApi,
  MerchantGuard,
} from './merchant.guard';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class SellerOwnerDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  firstName!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  lastName!: string;

  /** Where Locoomo sends the seller's sign-in details. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;

  /** e.g. +2348031234567 or 08031234567. */
  @NormalizePhone()
  @IsPhoneE164()
  phone!: string;
}

export class SellerAddressDto {
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  line1!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  line2?: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  city!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  state!: string;
}

export class RegisterSellerDto {
  /** Your own id for this seller. Unique per platform; send it again and you get 409 SELLER_ALREADY_REGISTERED with the seller's id. */
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Za-z0-9._:-]{1,100}$/, {
    message:
      'externalId must be 1-100 letters, digits, dots, dashes, underscores or colons',
  })
  externalId!: string;

  @IsEnum(MerchantType)
  type!: MerchantType;

  /** The store name buyers see. */
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  tradingName!: string;

  @ValidateNested()
  @Type(() => SellerOwnerDto)
  owner!: SellerOwnerDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => SellerAddressDto)
  address?: SellerAddressDto;

  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(300)
  storeUrl?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  category?: string;
}

export class ListSellersQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 25;

  @IsOptional()
  @IsString()
  cursor?: string;

  /** Find a seller by your own id. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  externalId?: string;
}

export class RegisterSellerNodeDto {
  /** Defaults to the seller's trading name. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  address!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  city!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  state!: string;

  @Type(() => Number)
  @IsLatitude()
  latitude!: number;

  @Type(() => Number)
  @IsLongitude()
  longitude!: number;

  /** Couriers call this number when they arrive. */
  @NormalizePhone()
  @IsPhoneE164()
  contactPhone!: string;

  /** Default Monday to Saturday, 09:00 to 18:00. */
  @IsOptional()
  @IsOpeningHours()
  openingHours?: OpeningHours;

  /** `private` (default): only this seller's parcels start here, no staff needed. `public`: also a pickup point for others, once Locoomo sets it up with Node staff. */
  @IsOptional()
  @IsIn(['private', 'public'])
  visibility?: 'private' | 'public';
}

export class SellerUsageQueryDto {
  /** Lagos calendar month, YYYY-MM. */
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'month must be YYYY-MM' })
  month!: string;
}

// MERCHANT_API.md §7.7. Platform partners only (admin-enabled).
@ApiTags('Platform sellers')
@ApiBearerAuth('apiKey')
@Controller('merchant/platform/sellers')
@UseGuards(MerchantGuard)
@RequireVerifiedEmail()
export class PlatformSellersController {
  constructor(
    private readonly sellers: PlatformSellersService,
    private readonly sellerNodes: SellerNodesService,
  ) {}

  /** Register a seller. Locoomo creates their account and emails them a one-time password to sign in. Live keys only. */
  @Post()
  @MerchantApi(ApiKeyScope.SELLERS_MANAGE, MerchantPermission.SELLERS_MANAGE)
  @UseInterceptors(IdempotencyInterceptor)
  register(
    @CurrentMerchantCaller() caller: MerchantCaller,
    @Body() dto: RegisterSellerDto,
  ): Promise<SellerView> {
    return this.sellers.register(caller, dto);
  }

  /** Your sellers, newest first. */
  @Get()
  @MerchantApi(ApiKeyScope.SELLERS_MANAGE, MerchantPermission.SELLERS_MANAGE)
  list(
    @CurrentMerchantCaller() caller: MerchantCaller,
    @Query() query: ListSellersQueryDto,
  ): Promise<CursorPage<SellerView>> {
    return this.sellers.list(caller, query);
  }

  /** What each seller's parcels cost your wallet in a month (per mode: Locoomo-Mode or the key's). */
  @Get('usage')
  @MerchantApi(ApiKeyScope.WALLET_READ, MerchantPermission.WALLET_MANAGE)
  usage(
    @CurrentMerchantCaller() caller: MerchantCaller,
    @Query() query: SellerUsageQueryDto,
  ): Promise<SellerUsage> {
    return this.sellers.usage(caller, query.month);
  }

  /** One seller, with whether they have signed in yet. */
  @Get(':id')
  @MerchantApi(ApiKeyScope.SELLERS_MANAGE, MerchantPermission.SELLERS_MANAGE)
  get(
    @CurrentMerchantCaller() caller: MerchantCaller,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SellerView> {
    return this.sellers.get(caller, id);
  }

  /** Register the seller's shop as a Node: parcels start there and the courier collects with a pickup code. */
  @Post(':id/nodes')
  @MerchantApi(ApiKeyScope.SELLERS_MANAGE, MerchantPermission.SELLERS_MANAGE)
  registerNode(
    @CurrentMerchantCaller() caller: MerchantCaller,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RegisterSellerNodeDto,
  ): Promise<SellerNodeView> {
    return this.sellerNodes.register(caller, id, dto);
  }

  /** The seller's shop Nodes. */
  @Get(':id/nodes')
  @MerchantApi(ApiKeyScope.SELLERS_MANAGE, MerchantPermission.SELLERS_MANAGE)
  nodes(
    @CurrentMerchantCaller() caller: MerchantCaller,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SellerNodeView[]> {
    return this.sellerNodes.list(caller, id);
  }

  /** Email the seller a new one-time password (only before their first sign-in). */
  @Post(':id/resend-credentials')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: seconds(60) } })
  @MerchantApi(ApiKeyScope.SELLERS_MANAGE, MerchantPermission.SELLERS_MANAGE)
  resendCredentials(
    @CurrentMerchantCaller() caller: MerchantCaller,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SellerView> {
    return this.sellers.resendCredentials(caller, id);
  }
}
