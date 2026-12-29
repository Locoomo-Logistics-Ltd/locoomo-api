import { IsString, Length } from 'class-validator';

export class SellerPickupDto {
  /** The 6-digit pickup code the seller reads out. */
  @IsString()
  @Length(6, 6)
  code!: string;
}
