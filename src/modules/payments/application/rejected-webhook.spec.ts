import { describeRejectedWebhook } from './rejected-webhook';

const body = (payload: unknown): Buffer =>
  Buffer.from(JSON.stringify(payload), 'utf8');

describe('describeRejectedWebhook', () => {
  it('points out a test event sent to a live server', () => {
    const line = describeRejectedWebhook(
      body({
        event: 'charge.success',
        data: { domain: 'test', reference: 'ref_123' },
      }),
      'sk_live_abcdef',
    );
    expect(line).toContain(
      'event=charge.success eventMode=test serverKeyMode=live reference=ref_123',
    );
    expect(line).toContain("point Paystack's test-mode webhook URL");
    expect(line).not.toContain('abcdef');
  });

  it('says the key is wrong when the modes match', () => {
    expect(
      describeRejectedWebhook(
        body({ event: 'charge.success', data: { domain: 'live' } }),
        'sk_live_x',
      ),
    ).toContain("this server's live key isn't the one");
  });

  it('copes with junk and strips unsafe characters', () => {
    expect(describeRejectedWebhook(Buffer.from('not json'), 'k')).toBe(
      'Rejected Paystack webhook: event=unparseable eventMode=unknown serverKeyMode=unknown reference=unknown',
    );
    expect(
      describeRejectedWebhook(
        body({ event: 'x\nFAKE LOG LINE', data: { reference: 'a b<c>' } }),
        'sk_test_1',
      ),
    ).toContain(
      'event=xFAKELOGLINE eventMode=unknown serverKeyMode=test reference=abc',
    );
  });
});
