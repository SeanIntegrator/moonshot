import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PosConnectionSecrets } from '../../pos-connections-repository.js';

const {
  obtainToken,
  markNeedsReauth,
  updateTokensAfterRefresh,
  listConnectionsNeedingRefresh,
  getPosConnection,
} = vi.hoisted(() => ({
  obtainToken: vi.fn(),
  markNeedsReauth: vi.fn(),
  updateTokensAfterRefresh: vi.fn(),
  listConnectionsNeedingRefresh: vi.fn(),
  getPosConnection: vi.fn(),
}));

vi.mock('./client.js', () => ({
  createSquareAppClient: () => ({
    oAuth: { obtainToken },
  }),
}));

vi.mock('../../square/oauth-urls.js', () => ({
  resolveSquareApplicationId: () => 'app-id',
  resolveSquareApplicationSecret: () => 'app-secret',
}));

vi.mock('../../pos-connections-repository.js', async () => {
  const actual = await vi.importActual<typeof import('../../pos-connections-repository.js')>(
    '../../pos-connections-repository.js',
  );
  return {
    ...actual,
    markNeedsReauth,
    updateTokensAfterRefresh,
    listConnectionsNeedingRefresh,
    getPosConnection,
  };
});

import {
  refreshDueSquareTokens,
  refreshSquareConnection,
  resetTokenRefreshInflightForTests,
} from './token-refresh.js';

function conn(overrides: Partial<PosConnectionSecrets> = {}): PosConnectionSecrets {
  return {
    id: 'row-1',
    cafeId: 'cafe-1',
    provider: 'square',
    merchantId: 'MERCH',
    locationId: 'LOC',
    accessToken: 'old-access',
    refreshToken: 'refresh-token',
    accessTokenExpiresAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
    scopes: [],
    status: 'active',
    lastRefreshedAt: new Date('2026-11-01T00:00:00.000Z'),
    connectedAt: new Date('2026-10-01T00:00:00.000Z'),
    catalogSyncCursor: null,
    catalogLastSyncedAt: null,
    catalogSyncStatus: 'idle',
    catalogSyncError: null,
    ...overrides,
  };
}

beforeEach(() => {
  obtainToken.mockReset();
  markNeedsReauth.mockReset();
  updateTokensAfterRefresh.mockReset();
  listConnectionsNeedingRefresh.mockReset();
  getPosConnection.mockReset();
  resetTokenRefreshInflightForTests();
});

describe('refreshSquareConnection', () => {
  it('persists new tokens on success', async () => {
    const snapshot = conn();
    getPosConnection.mockResolvedValue(snapshot);
    obtainToken.mockResolvedValueOnce({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    });
    updateTokensAfterRefresh.mockResolvedValueOnce(conn({ accessToken: 'new-access' }));

    const result = await refreshSquareConnection({} as never, snapshot);
    expect(result).toEqual({ kind: 'refreshed', cafeId: 'cafe-1' });
    expect(updateTokensAfterRefresh).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        cafeId: 'cafe-1',
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
      }),
    );
  });

  it('marks needs_reauth on permanent auth failure when tokens are unchanged', async () => {
    const snapshot = conn();
    getPosConnection.mockResolvedValue(snapshot);
    const err = Object.assign(new Error('invalid_grant'), { statusCode: 401 });
    obtainToken.mockRejectedValueOnce(err);
    markNeedsReauth.mockResolvedValueOnce(undefined);

    const result = await refreshSquareConnection({} as never, snapshot);
    expect(result).toEqual({ kind: 'needs_reauth', cafeId: 'cafe-1' });
    expect(markNeedsReauth).toHaveBeenCalled();
  });

  it('does not mark needs_reauth when a peer already rotated the refresh token', async () => {
    const snapshot = conn();
    const peer = conn({
      accessToken: 'peer-access',
      refreshToken: 'peer-refresh',
      lastRefreshedAt: new Date('2026-11-20T00:00:00.000Z'),
    });
    getPosConnection.mockResolvedValue(peer);

    const result = await refreshSquareConnection({} as never, snapshot);
    expect(result).toEqual({ kind: 'refreshed', cafeId: 'cafe-1' });
    expect(obtainToken).not.toHaveBeenCalled();
    expect(markNeedsReauth).not.toHaveBeenCalled();
  });

  it('treats invalid_grant as success when a peer persisted new tokens during ObtainToken', async () => {
    const snapshot = conn();
    const peer = conn({
      accessToken: 'peer-access',
      refreshToken: 'peer-refresh',
      lastRefreshedAt: new Date('2026-11-20T00:00:00.000Z'),
    });
    getPosConnection.mockResolvedValueOnce(snapshot).mockResolvedValueOnce(peer);
    const err = Object.assign(new Error('invalid_grant'), { statusCode: 401 });
    obtainToken.mockRejectedValueOnce(err);

    const result = await refreshSquareConnection({} as never, snapshot);
    expect(result).toEqual({ kind: 'refreshed', cafeId: 'cafe-1' });
    expect(markNeedsReauth).not.toHaveBeenCalled();
  });

  it('coalesces concurrent refreshes for the same café', async () => {
    const snapshot = conn();
    getPosConnection.mockResolvedValue(snapshot);
    let release: (value: unknown) => void = () => {};
    obtainToken.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    updateTokensAfterRefresh.mockResolvedValueOnce(conn({ accessToken: 'new-access' }));

    const first = refreshSquareConnection({} as never, snapshot);
    const second = refreshSquareConnection({} as never, snapshot);
    await Promise.resolve();
    expect(obtainToken).toHaveBeenCalledTimes(1);

    release({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    });

    await expect(first).resolves.toEqual({ kind: 'refreshed', cafeId: 'cafe-1' });
    await expect(second).resolves.toEqual({ kind: 'refreshed', cafeId: 'cafe-1' });
    expect(updateTokensAfterRefresh).toHaveBeenCalledTimes(1);
  });

  it('skips when the connection is no longer active', async () => {
    getPosConnection.mockResolvedValue(conn({ status: 'needs_reauth' }));
    const result = await refreshSquareConnection({} as never, conn());
    expect(result).toEqual({
      kind: 'skipped',
      cafeId: 'cafe-1',
      reason: 'status_needs_reauth',
    });
    expect(obtainToken).not.toHaveBeenCalled();
    expect(markNeedsReauth).not.toHaveBeenCalled();
  });
});

describe('refreshDueSquareTokens', () => {
  it('skips when no rows are due', async () => {
    listConnectionsNeedingRefresh.mockResolvedValueOnce([]);
    const result = await refreshDueSquareTokens({} as never);
    expect(result).toEqual({
      refreshed: 0,
      needsReauth: 0,
      failed: 0,
      skipped: 0,
      details: [],
    });
    expect(obtainToken).not.toHaveBeenCalled();
  });

  it('refreshes due rows', async () => {
    const snapshot = conn();
    listConnectionsNeedingRefresh.mockResolvedValueOnce([snapshot]);
    getPosConnection.mockResolvedValue(snapshot);
    obtainToken.mockResolvedValueOnce({
      accessToken: 'new-access',
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    });
    updateTokensAfterRefresh.mockResolvedValueOnce(snapshot);

    const result = await refreshDueSquareTokens({} as never);
    expect(result.refreshed).toBe(1);
    expect(result.failed).toBe(0);
  });
});
