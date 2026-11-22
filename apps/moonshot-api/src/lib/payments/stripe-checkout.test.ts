import { beforeEach, describe, expect, it, vi } from 'vitest';

const expire = vi.hoisted(() => vi.fn());
const getStripeOrNull = vi.hoisted(() => vi.fn());

vi.mock('./stripe-client.js', () => ({
  getStripeOrNull,
  requireStripe: vi.fn(),
}));

import { expireStripeCheckoutSessionBestEffort } from './stripe-checkout.js';

describe('expireStripeCheckoutSessionBestEffort', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getStripeOrNull.mockReturnValue({
      checkout: { sessions: { expire } },
    });
  });

  it('expires the session on the connected account', async () => {
    expire.mockResolvedValue({});

    await expireStripeCheckoutSessionBestEffort({
      sessionId: 'cs_test',
      connectedAccountId: 'acct_1',
    });

    expect(expire).toHaveBeenCalledWith('cs_test', undefined, { stripeAccount: 'acct_1' });
  });

  it('swallows Stripe errors so cancel/cleanup still succeeds', async () => {
    expire.mockRejectedValue(new Error('already expired'));

    await expect(
      expireStripeCheckoutSessionBestEffort({
        sessionId: 'cs_test',
        connectedAccountId: 'acct_1',
      }),
    ).resolves.toBeUndefined();
  });
});
