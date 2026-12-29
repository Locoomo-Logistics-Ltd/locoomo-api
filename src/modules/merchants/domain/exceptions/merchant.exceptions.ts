import {
  AuthorizationException,
  BusinessException,
} from '../../../../common/exceptions';
import { MerchantStatus, ReviewItemKey } from '../merchant.enums';

export class MerchantPlatformDisabledException extends BusinessException {
  readonly errorCode = 'MERCHANT_PLATFORM_DISABLED';
  readonly httpStatus = 503;

  constructor() {
    super(
      'Merchant services are temporarily unavailable. Please try again later.',
    );
  }
}

export class NotAMerchantMemberException extends AuthorizationException {
  readonly errorCode = 'NOT_A_MERCHANT_MEMBER';
  readonly httpStatus = 403;

  constructor() {
    super('You are not part of a merchant account yet');
  }
}

export class MerchantPermissionDeniedException extends AuthorizationException {
  readonly errorCode = 'MERCHANT_PERMISSION_DENIED';
  readonly httpStatus = 403;

  constructor(permission: string) {
    super('Your team role does not allow this');
    this.details = { permission };
  }
}

export class AdminsCannotJoinMerchantsException extends AuthorizationException {
  readonly errorCode = 'ADMINS_CANNOT_JOIN_MERCHANTS';
  readonly httpStatus = 403;

  constructor() {
    super('Locoomo admin accounts cannot create or join a merchant account');
  }
}

export class AlreadyAMerchantMemberException extends BusinessException {
  readonly errorCode = 'ALREADY_A_MERCHANT_MEMBER';
  readonly httpStatus = 409;

  constructor() {
    super('You already belong to a merchant account');
  }
}

export class MerchantNotEditableException extends BusinessException {
  readonly errorCode = 'MERCHANT_NOT_EDITABLE';
  readonly httpStatus = 409;

  constructor(status: MerchantStatus) {
    super(
      status === MerchantStatus.SUBMITTED || status === MerchantStatus.IN_REVIEW
        ? 'Your details are being reviewed and can’t be changed right now'
        : `This can’t be changed while the account is ${status.replace('_', ' ')}`,
    );
    this.details = { status };
  }
}

export class MerchantDetailsLockedException extends BusinessException {
  readonly errorCode = 'MERCHANT_DETAILS_LOCKED';
  readonly httpStatus = 409;

  constructor(fields: string[]) {
    super(
      'Verified business details can’t be changed after approval. Contact your account manager.',
    );
    this.details = { fields };
  }
}

export class InvalidMerchantTransitionException extends BusinessException {
  readonly errorCode = 'INVALID_MERCHANT_TRANSITION';
  readonly httpStatus = 409;

  constructor(from: MerchantStatus, to: MerchantStatus) {
    super(`A ${from.replace('_', ' ')} merchant can’t become ${to}`);
    this.details = { from, to };
  }
}

export class MerchantCloseBlockedException extends BusinessException {
  readonly errorCode = 'MERCHANT_CLOSE_BLOCKED';
  readonly httpStatus = 409;

  constructor(blockers: {
    inFlightShipments: number;
    heldKobo: number;
    balanceKobo: number;
  }) {
    super(
      blockers.inFlightShipments > 0 || blockers.heldKobo > 0
        ? 'Live parcels are still on their way. Cancel unshipped ones and wait for the rest to finish before closing.'
        : 'Your live wallet is below zero. Top it up to ₦0 before closing.',
    );
    this.details = blockers;
  }
}

export class OnboardingIncompleteException extends BusinessException {
  readonly errorCode = 'ONBOARDING_INCOMPLETE';
  readonly httpStatus = 422;

  constructor(sections: { key: ReviewItemKey; missing: string[] }[]) {
    super('Complete every section before submitting');
    this.details = { sections };
  }
}

export class ReviewHasRejectedItemsException extends BusinessException {
  readonly errorCode = 'REVIEW_HAS_REJECTED_ITEMS';
  readonly httpStatus = 409;

  constructor(keys: ReviewItemKey[]) {
    super(
      'Some sections are rejected. Request changes instead, or accept them first.',
    );
    this.details = { keys };
  }
}

export class NoRejectedItemsException extends BusinessException {
  readonly errorCode = 'NO_REJECTED_ITEMS';
  readonly httpStatus = 422;

  constructor() {
    super(
      'Reject at least one section, with a reason, before requesting changes',
    );
  }
}

export class UploadNotFoundException extends BusinessException {
  readonly errorCode = 'UPLOAD_NOT_FOUND';
  readonly httpStatus = 422;

  constructor() {
    super('We couldn’t find that upload. Upload the file again.');
  }
}

export class DirectorLimitReachedException extends BusinessException {
  readonly errorCode = 'DIRECTOR_LIMIT_REACHED';
  readonly httpStatus = 409;

  constructor(limit: number) {
    super(
      limit === 1
        ? 'An individual seller account has one owner. Remove the existing one first.'
        : `You can add up to ${limit} directors`,
    );
    this.details = { limit };
  }
}

export class TermsVersionOutdatedException extends BusinessException {
  readonly errorCode = 'TERMS_VERSION_OUTDATED';
  readonly httpStatus = 409;

  constructor(currentVersion: string) {
    super('The terms have been updated. Review the latest version.');
    this.details = { currentVersion };
  }
}

// Unknown, expired, revoked or already used — one error on purpose.
export class InvalidMerchantInviteException extends BusinessException {
  readonly errorCode = 'INVALID_MERCHANT_INVITE';
  readonly httpStatus = 404;

  constructor() {
    super('This invitation is no longer valid. Ask for a new one.');
  }
}

export class InviteEmailMismatchException extends AuthorizationException {
  readonly errorCode = 'INVITE_EMAIL_MISMATCH';
  readonly httpStatus = 403;

  constructor() {
    super(
      'This invitation was sent to a different email address. Sign in with that address to accept it.',
    );
  }
}

export class AlreadyATeamMemberException extends BusinessException {
  readonly errorCode = 'ALREADY_A_TEAM_MEMBER';
  readonly httpStatus = 409;

  constructor() {
    super('That person is already on your team');
  }
}

export class OwnerRoleProtectedException extends BusinessException {
  readonly errorCode = 'OWNER_ROLE_PROTECTED';
  readonly httpStatus = 409;

  constructor() {
    super(
      'The owner can’t be removed or have their role changed. Transfer ownership first.',
    );
  }
}

export class NotApplicableToIndividualsException extends BusinessException {
  readonly errorCode = 'NOT_APPLICABLE_TO_INDIVIDUALS';
  readonly httpStatus = 422;

  constructor(field: string) {
    super('Individual sellers don’t provide CAC registration');
    this.details = { field };
  }
}

export class MerchantNotApprovedException extends AuthorizationException {
  readonly errorCode = 'MERCHANT_NOT_APPROVED';
  readonly httpStatus = 403;

  constructor() {
    super(
      'Live mode needs an approved merchant account. Use test mode until then.',
    );
  }
}

export class MerchantSuspendedException extends AuthorizationException {
  readonly errorCode = 'MERCHANT_SUSPENDED';
  readonly httpStatus = 403;

  constructor() {
    super(
      'This merchant account is suspended. Reads still work and parcels in flight continue.',
    );
  }
}

export class MfaRequiredForLiveKeysException extends AuthorizationException {
  readonly errorCode = 'MFA_REQUIRED_FOR_LIVE_KEYS';
  readonly httpStatus = 403;

  constructor(who: 'you' | 'owner') {
    super(
      who === 'you'
        ? 'Turn on two-factor authentication on your account to manage live keys'
        : 'The account owner must turn on two-factor authentication before live keys can be created',
    );
    this.details = { who };
  }
}

export class ApiKeyLimitReachedException extends BusinessException {
  readonly errorCode = 'API_KEY_LIMIT_REACHED';
  readonly httpStatus = 409;

  constructor(limit: number) {
    super(
      `You can have up to ${limit} active keys per mode. Revoke one first.`,
    );
    this.details = { limit };
  }
}

export class ApiKeyRevokedException extends BusinessException {
  readonly errorCode = 'API_KEY_REVOKED';
  readonly httpStatus = 409;

  constructor() {
    super('This key is revoked or expired');
  }
}

export class OriginRequiredException extends BusinessException {
  readonly errorCode = 'ORIGIN_REQUIRED';
  readonly httpStatus = 422;

  constructor() {
    super(
      'Pass originNodeId (where you will drop the parcel). It becomes optional once a hub is assigned to your account.',
    );
  }
}

export class InvalidModeException extends BusinessException {
  readonly errorCode = 'INVALID_MODE';
  readonly httpStatus = 400;

  constructor() {
    super('The Locoomo-Mode header must be "test" or "live"');
  }
}

export class LiveShipmentsNotAvailableException extends AuthorizationException {
  readonly errorCode = 'LIVE_SHIPMENTS_NOT_AVAILABLE';
  readonly httpStatus = 403;

  constructor() {
    super(
      'Live shipments open with the wallet release. Use test mode until then.',
    );
  }
}

export class DuplicateReferenceException extends BusinessException {
  readonly errorCode = 'DUPLICATE_REFERENCE';
  readonly httpStatus = 409;

  constructor(existingShipmentId: string | null, existingPickLinkId?: string) {
    super(
      existingShipmentId === null
        ? 'An open pick link with this reference already exists in this mode'
        : 'A shipment with this reference already exists in this mode',
    );
    this.details = existingPickLinkId
      ? { existingShipmentId, existingPickLinkId }
      : { existingShipmentId };
  }
}

export class DestinationNodeUnavailableException extends BusinessException {
  readonly errorCode = 'DESTINATION_NODE_UNAVAILABLE';
  readonly httpStatus = 422;

  constructor() {
    super('That Node isn’t accepting parcels. Pick another from GET /nodes.');
  }
}

export class OriginNodeUnavailableException extends BusinessException {
  readonly errorCode = 'ORIGIN_NODE_UNAVAILABLE';
  readonly httpStatus = 422;

  constructor() {
    super('The origin Node isn’t available for drop-off. Pick another.');
  }
}

export class ReceiverUnreachableException extends BusinessException {
  readonly errorCode = 'RECEIVER_UNREACHABLE';
  readonly httpStatus = 422;

  constructor() {
    super(
      'We can’t reach this receiver: add receiver.email, or relay the collection code yourself (notifyReceiver).',
    );
  }
}

export class ReceiverRelayNotEnabledException extends BusinessException {
  readonly errorCode = 'RECEIVER_RELAY_NOT_ENABLED';
  readonly httpStatus = 422;

  constructor(
    message = 'Relaying collection codes (notifyReceiver: merchant or both) must be enabled on your account first. Ask your account manager.',
  ) {
    super(message);
  }
}

export class InsufficientWalletBalanceException extends BusinessException {
  readonly errorCode = 'INSUFFICIENT_WALLET_BALANCE';
  readonly httpStatus = 402;

  constructor(requiredKobo: number, availableKobo: number) {
    super('Your wallet balance is too low for this shipment');
    this.details = { requiredKobo, availableKobo };
  }
}

export class ShipmentNotCancellableException extends BusinessException {
  readonly errorCode = 'SHIPMENT_NOT_CANCELLABLE';
  readonly httpStatus = 409;

  constructor(status: string) {
    super(
      'Only shipments not yet dropped off can be cancelled. Use return-to-sender instead.',
    );
    this.details = { status };
  }
}

export class ShipmentNotEditableException extends BusinessException {
  readonly errorCode = 'SHIPMENT_NOT_EDITABLE';
  readonly httpStatus = 409;

  constructor(field: string, status: string) {
    super(`${field} can’t be changed while the shipment is ${status}`);
    this.details = { field, status };
  }
}

export class ShipmentNotReturnableException extends BusinessException {
  readonly errorCode = 'SHIPMENT_NOT_RETURNABLE';
  readonly httpStatus = 409;

  constructor(status: string) {
    super(
      'Return to sender is possible from received until ready_for_collection',
    );
    this.details = { status };
  }
}

export class TestModeOnlyException extends BusinessException {
  readonly errorCode = 'TEST_MODE_ONLY';
  readonly httpStatus = 403;

  constructor(
    message = 'The simulator only works on test shipments (use a test key or Locoomo-Mode: test)',
  ) {
    super(message);
  }
}

export class InvalidSimulationException extends BusinessException {
  readonly errorCode = 'INVALID_SIMULATION';
  readonly httpStatus = 409;

  constructor(from: string, to: string) {
    super(`A ${from} shipment can’t be simulated to ${to}`);
    this.details = { from, to };
  }
}

export class InvalidWebhookUrlException extends BusinessException {
  readonly errorCode = 'INVALID_WEBHOOK_URL';
  readonly httpStatus = 422;

  constructor(problem: string) {
    super(`Webhook ${problem}`);
  }
}

export class WebhookEndpointLimitReachedException extends BusinessException {
  readonly errorCode = 'WEBHOOK_ENDPOINT_LIMIT_REACHED';
  readonly httpStatus = 409;

  constructor(limit: number) {
    super(`You can have up to ${limit} webhook endpoints per mode`);
    this.details = { limit };
  }
}

export class ReplayWindowExceededException extends BusinessException {
  readonly errorCode = 'REPLAY_WINDOW_EXCEEDED';
  readonly httpStatus = 422;

  constructor(days: number) {
    super(`Events are kept for ${days} days; replay from within that window`);
    this.details = { days };
  }
}

export class TopUpsUnavailableException extends BusinessException {
  readonly errorCode = 'TOP_UPS_UNAVAILABLE';
  readonly httpStatus = 422;

  constructor() {
    super(
      'Card top-ups are not available in test mode here. Reset your test wallet instead.',
    );
  }
}

export class WalletBalanceLimitException extends BusinessException {
  readonly errorCode = 'WALLET_BALANCE_LIMIT_EXCEEDED';
  readonly httpStatus = 422;

  constructor(maxWalletBalanceKobo: number, balanceKobo: number) {
    super('This top-up would take your wallet over its balance limit');
    this.details = { maxWalletBalanceKobo, balanceKobo };
  }
}

export class LiveModeOnlyException extends BusinessException {
  readonly errorCode = 'LIVE_MODE_ONLY';
  readonly httpStatus = 403;

  constructor(message: string) {
    super(message);
  }
}

export class ContactDetailsRequiredException extends BusinessException {
  readonly errorCode = 'CONTACT_DETAILS_REQUIRED';
  readonly httpStatus = 422;

  constructor(missing: string[]) {
    super(
      'Add a contact email and phone to your business profile to get an account number',
    );
    this.details = { missing };
  }
}

export class FundingAccountConflictException extends BusinessException {
  readonly errorCode = 'FUNDING_ACCOUNT_CONFLICT';
  readonly httpStatus = 409;

  constructor() {
    super(
      'Your contact email is already linked to another business’s account number. Use a different contact email.',
    );
  }
}

export class DailyLimitReachedException extends BusinessException {
  readonly errorCode = 'DAILY_LIMIT_REACHED';
  readonly httpStatus = 429;

  constructor(limit: number) {
    super(
      `You've reached today's limit of ${limit} live shipments. It resets at midnight (Lagos time); ask your account manager to raise it.`,
    );
    this.details = { limit };
  }
}

export class ShipmentCreationPausedException extends BusinessException {
  readonly errorCode = 'SHIPMENT_CREATION_PAUSED';
  readonly httpStatus = 403;

  constructor() {
    super(
      'New live shipments are paused on your account. Contact your account manager.',
    );
  }
}

export class InvalidImportFileException extends BusinessException {
  readonly errorCode = 'INVALID_IMPORT_FILE';
  readonly httpStatus = 422;

  constructor(problem: string) {
    super(`The import couldn't be read: ${problem}`);
    this.details = { problem };
  }
}

export class ImportSizeException extends BusinessException {
  readonly errorCode = 'IMPORT_SIZE';
  readonly httpStatus = 422;

  constructor(rows: number, max: number) {
    super(
      rows === 0
        ? 'The import has no shipments in it'
        : `An import can hold up to ${max} shipments; this one has ${rows}`,
    );
    this.details = { rows, max };
  }
}

export class ImportsInProgressException extends BusinessException {
  readonly errorCode = 'IMPORTS_IN_PROGRESS';
  readonly httpStatus = 409;

  constructor(max: number) {
    super(
      `You already have ${max} imports waiting or running in this mode. Wait for one to finish.`,
    );
    this.details = { max };
  }
}

export class InvalidDiscountTiersException extends BusinessException {
  readonly errorCode = 'INVALID_DISCOUNT_TIERS';
  readonly httpStatus = 422;

  constructor() {
    super(
      'Tiers must start at 0 shipments, have distinct thresholds and discounts between 0 and 50%',
    );
  }
}

export class InvalidStatementMonthException extends BusinessException {
  readonly errorCode = 'INVALID_STATEMENT_MONTH';
  readonly httpStatus = 422;

  constructor(month: string) {
    super(
      `"${month}" isn't a month we can produce: use YYYY-MM, not in the future`,
    );
  }
}

export class InvoiceNotAvailableException extends BusinessException {
  readonly errorCode = 'INVOICE_NOT_AVAILABLE';
  readonly httpStatus = 409;

  constructor(message: string) {
    super(message);
  }
}

export class ClaimNotAllowedException extends BusinessException {
  readonly errorCode = 'CLAIM_NOT_ALLOWED';
  readonly httpStatus = 409;

  constructor(type: string, status: string) {
    super(
      type === 'lost'
        ? `A shipment can be claimed as lost only while it's in our care (it is ${status})`
        : `This shipment was never in our care (it is ${status}), so there's nothing to claim`,
    );
    this.details = { type, status };
  }
}

export class ClaimWindowClosedException extends BusinessException {
  readonly errorCode = 'CLAIM_WINDOW_CLOSED';
  readonly httpStatus = 422;

  constructor(windowDays: number) {
    super(
      `Claims must be filed within ${windowDays} days of the shipment's last status change`,
    );
  }
}

export class ClaimAlreadyOpenException extends BusinessException {
  readonly errorCode = 'CLAIM_ALREADY_OPEN';
  readonly httpStatus = 409;

  constructor(claimId: string) {
    super('This shipment already has an open or approved claim');
    this.details = { claimId };
  }
}

export class ClaimAlreadyDecidedException extends BusinessException {
  readonly errorCode = 'CLAIM_ALREADY_DECIDED';
  readonly httpStatus = 409;

  constructor(status: string) {
    super(`This claim was already ${status}`);
  }
}

export class ClaimPayoutPendingException extends BusinessException {
  readonly errorCode = 'CLAIM_PAYOUT_PENDING';
  readonly httpStatus = 409;

  constructor(approvalId: string) {
    super(
      'A payout for this claim is waiting for approval. Reject that approval first.',
    );
    this.details = { approvalId };
  }
}

export class ClaimPayoutTooHighException extends BusinessException {
  readonly errorCode = 'CLAIM_PAYOUT_TOO_HIGH';
  readonly httpStatus = 422;

  constructor(maxPayoutKobo: number) {
    super('The payout is more than this claim can pay');
    this.details = { maxPayoutKobo };
  }
}

export class ReturnBatchInvalidException extends BusinessException {
  readonly errorCode = 'RETURN_BATCH_INVALID';
  readonly httpStatus = 422;

  constructor(
    problems: {
      shipmentId: string;
      problem: 'not_found' | 'not_ready' | 'other_node' | 'in_batch';
    }[],
  ) {
    super(
      'Some shipments can’t go in this batch: each must be waiting (return_ready) at that Node and not in another open batch',
    );
    this.details = { problems };
  }
}

export class ReturnBatchNotOpenException extends BusinessException {
  readonly errorCode = 'RETURN_BATCH_NOT_OPEN';
  readonly httpStatus = 409;

  constructor(status: string) {
    super(`This return batch is ${status}`);
    this.details = { status };
  }
}

// Same code and status as a single parcel's wrong code, so the Node app
// handles both alike.
export class InvalidReturnBatchCodeException extends BusinessException {
  readonly errorCode = 'INVALID_HANDOFF_CODE';
  readonly httpStatus = 401;

  constructor() {
    super('Invalid or expired handoff code');
  }
}

export class NotAHubException extends BusinessException {
  readonly errorCode = 'NOT_A_HUB';
  readonly httpStatus = 422;

  constructor() {
    super('That Node isn’t an active hub');
  }
}

export class ManifestInvalidException extends BusinessException {
  readonly errorCode = 'MANIFEST_INVALID';
  readonly httpStatus = 422;

  constructor(
    problems: {
      shipmentId: string;
      problem: 'not_found' | 'not_awaiting_drop_off' | 'in_another_manifest';
    }[],
  ) {
    super(
      'Some shipments can’t go on this manifest: each must be yours, not yet dropped off, and not on another manifest',
    );
    this.details = { problems };
  }
}

export class ManifestNotEditableException extends BusinessException {
  readonly errorCode = 'MANIFEST_NOT_EDITABLE';
  readonly httpStatus = 409;

  constructor(status: string) {
    super(`This manifest is ${status}`);
    this.details = { status };
  }
}

export class ParcelNotFoundException extends BusinessException {
  readonly errorCode = 'PARCEL_NOT_FOUND';
  readonly httpStatus = 404;

  constructor() {
    super(
      'No parcel waiting for drop-off matches that code. Set it aside as unidentified for ops.',
    );
  }
}

export class AmbiguousParcelCodeException extends BusinessException {
  readonly errorCode = 'AMBIGUOUS_PARCEL_CODE';
  readonly httpStatus = 409;

  constructor() {
    super(
      'More than one parcel matches that code. Scan the Locoomo label, or scan the manifest first.',
    );
  }
}

export class ReportRangeInvalidException extends BusinessException {
  readonly errorCode = 'REPORT_RANGE_INVALID';
  readonly httpStatus = 422;

  constructor(maxDays: number) {
    super(`Pick a date range (from before to) of at most ${maxDays} days`);
    this.details = { maxDays };
  }
}

export class ExportLinkInvalidException extends BusinessException {
  readonly errorCode = 'EXPORT_LINK_INVALID';
  readonly httpStatus = 403;

  constructor() {
    super(
      'This download link is invalid or has expired. Create the export again.',
    );
  }
}

// The buyer's page: no ids in the message (the token is the credential).
export class PickLinkNotFoundException extends BusinessException {
  readonly errorCode = 'NOT_FOUND';
  readonly httpStatus = 404;

  constructor() {
    super('This link isn’t valid. Check you opened the whole link.');
  }
}

export class PickLinkUnavailableException extends BusinessException {
  readonly errorCode = 'PICK_LINK_UNAVAILABLE';
  readonly httpStatus = 410;

  constructor(status: string) {
    super(
      status === 'used'
        ? 'A pickup point has already been chosen for this parcel'
        : 'This link has expired or was cancelled. Ask the seller for a new one.',
    );
    this.details = { status };
  }
}

export class PickLinkFailedException extends BusinessException {
  readonly errorCode = 'PICK_LINK_FAILED';
  readonly httpStatus = 422;

  constructor(reason: { code: string; message: string; details?: unknown }) {
    super(
      reason.code === 'DESTINATION_NODE_UNAVAILABLE'
        ? 'That pickup point can’t take this parcel. Please choose another.'
        : 'We couldn’t set up this parcel right now. Please contact the seller.',
    );
    this.details = { reason: reason.code };
  }
}

export class NotAPlatformException extends AuthorizationException {
  readonly errorCode = 'NOT_A_PLATFORM';
  readonly httpStatus = 403;

  constructor() {
    super(
      'Only approved platform partners can register sellers. Contact your account manager.',
    );
  }
}

export class SellerAlreadyRegisteredException extends BusinessException {
  readonly errorCode = 'SELLER_ALREADY_REGISTERED';
  readonly httpStatus = 409;

  constructor(sellerId: string) {
    super('You already registered a seller with this externalId');
    this.details = { sellerId };
  }
}

export class SellerEmailUnavailableException extends BusinessException {
  readonly errorCode = 'SELLER_EMAIL_UNAVAILABLE';
  readonly httpStatus = 409;

  constructor() {
    super(
      'This email already belongs to another Locoomo merchant team. Use a different email for this seller.',
    );
  }
}

export class SellerAlreadySignedInException extends BusinessException {
  readonly errorCode = 'SELLER_ALREADY_SIGNED_IN';
  readonly httpStatus = 409;

  constructor() {
    super(
      'This seller already chose their own password. They can use "Forgot password" on the sign-in page.',
    );
  }
}

export class PlatformSellerCannotBePlatformException extends BusinessException {
  readonly errorCode = 'SELLER_CANNOT_BE_PLATFORM';
  readonly httpStatus = 409;

  constructor() {
    super('A seller registered by a platform can’t be a platform itself');
  }
}

export class SellerContextNotSupportedException extends BusinessException {
  readonly errorCode = 'SELLER_CONTEXT_NOT_SUPPORTED';
  readonly httpStatus = 400;

  constructor() {
    super(
      'Locoomo-Seller can’t be used on this endpoint. Leave it out to act as your own account.',
    );
  }
}

export class ShipsThroughPlatformException extends AuthorizationException {
  readonly errorCode = 'SHIPS_THROUGH_PLATFORM';
  readonly httpStatus = 403;

  constructor() {
    super(
      'Your live parcels are created through the platform that set up your account. Ask them, or contact Locoomo support.',
    );
  }
}

export class NotAtSellerNodeException extends BusinessException {
  readonly errorCode = 'NOT_AT_SELLER_NODE';
  readonly httpStatus = 409;

  constructor(status?: string) {
    super(
      status
        ? `Only a parcel waiting at the seller's shop can be made ready for pickup (this one is ${status.replace(/_/g, ' ')})`
        : "Only parcels that start at the seller's own shop Node are collected from there",
    );
    if (status) {
      this.details = { status };
    }
  }
}
