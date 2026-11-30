// One log line for a Paystack webhook whose signature didn't match, saying
// enough to fix the setup without exposing anything secret: which mode the
// event came from (Paystack puts `data.domain` = live | test on every
// event), which mode of secret key this server holds (from the key's
// prefix only), and the reference. The body is unverified, so every value
// taken from it is reduced to a short, safe token.
export function describeRejectedWebhook(
  rawBody: Buffer,
  serverKey: string,
): string {
  const keyMode = serverKey.startsWith('sk_live_')
    ? 'live'
    : serverKey.startsWith('sk_test_')
      ? 'test'
      : 'unknown';
  let event = 'unparseable';
  let eventMode = 'unknown';
  let reference = 'unknown';
  try {
    const payload = JSON.parse(rawBody.toString('utf8')) as {
      event?: unknown;
      data?: { domain?: unknown; reference?: unknown };
    };
    event = safeToken(payload.event);
    eventMode =
      payload.data?.domain === 'live' || payload.data?.domain === 'test'
        ? payload.data.domain
        : 'unknown';
    reference = safeToken(payload.data?.reference);
  } catch {
    // Not JSON: keep the defaults.
  }
  let hint = '';
  if (eventMode !== 'unknown' && keyMode !== 'unknown') {
    hint =
      eventMode !== keyMode
        ? `. A ${eventMode}-mode event reached a server holding a ${keyMode} key: point Paystack's ${eventMode}-mode webhook URL at the ${eventMode} environment`
        : `. Same mode, so this server's ${keyMode} key isn't the one this Paystack business signs with: copy the ${keyMode} secret key from that Paystack dashboard`;
  }
  return `Rejected Paystack webhook: event=${event} eventMode=${eventMode} serverKeyMode=${keyMode} reference=${reference}${hint}`;
}

function safeToken(value: unknown): string {
  if (typeof value !== 'string') {
    return 'unknown';
  }
  const token = value.replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 64);
  return token === '' ? 'unknown' : token;
}
