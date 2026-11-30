import type { Pool, PoolClient } from 'pg';
import { POS_PROVIDERS } from '@moonshot/domain';
import {
  getPosConnection,
  listConnectionsNeedingRefresh,
  markNeedsReauth,
  POS_TOKEN_REFRESH_WITHIN_MS,
  type PosConnectionSecrets,
  updateTokensAfterRefresh,
} from '../../pos-connections-repository.js';
import {
  createSquareAppClient,
  type SquareClientEnvironment,
} from './client.js';
import {
  resolveSquareApplicationId,
  resolveSquareApplicationSecret,
} from '../../square/oauth-urls.js';
import { isPermanentSquareAuthFailure } from './auth-errors.js';

type Db = Pool | PoolClient;

export type RefreshOneResult =
  | { kind: 'refreshed'; cafeId: string }
  | { kind: 'needs_reauth'; cafeId: string }
  | { kind: 'failed'; cafeId: string; message: string }
  | { kind: 'skipped'; cafeId: string; reason: string };

export type RefreshDueResult = {
  refreshed: number;
  needsReauth: number;
  failed: number;
  skipped: number;
  details: RefreshOneResult[];
};

/** Same-process coalescing — Square rotates refresh tokens, so overlapping ObtainToken races. */
const inflightByCafe = new Map<string, Promise<RefreshOneResult>>();

export function resetTokenRefreshInflightForTests(): void {
  inflightByCafe.clear();
}

function expiresAtFromTokenResponse(expiresAt: string | undefined): Date {
  if (expiresAt) {
    const d = new Date(expiresAt);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
}

/** True when stored tokens already moved past the snapshot this caller loaded. */
function tokensMovedSince(
  latest: PosConnectionSecrets,
  attempted: PosConnectionSecrets,
): boolean {
  return (
    latest.refreshToken !== attempted.refreshToken ||
    latest.accessToken !== attempted.accessToken ||
    latest.lastRefreshedAt.getTime() > attempted.lastRefreshedAt.getTime()
  );
}

/**
 * Call Square ObtainToken(grant_type=refresh_token) and persist the new tokens.
 * On permanent auth failure, marks the connection `needs_reauth` and stops retrying
 * — unless a peer refresh already rotated the stored tokens (invalid_grant on the
 * stale snapshot is then expected, not a seller-facing reconnect).
 */
export async function refreshSquareConnection(
  db: Db,
  conn: PosConnectionSecrets,
  environment?: SquareClientEnvironment,
): Promise<RefreshOneResult> {
  const cafeId = conn.cafeId;
  const existing = inflightByCafe.get(cafeId);
  if (existing) return existing;

  const pending = refreshSquareConnectionOnce(db, conn, environment).finally(() => {
    if (inflightByCafe.get(cafeId) === pending) {
      inflightByCafe.delete(cafeId);
    }
  });
  inflightByCafe.set(cafeId, pending);
  return pending;
}

async function refreshSquareConnectionOnce(
  db: Db,
  conn: PosConnectionSecrets,
  environment?: SquareClientEnvironment,
): Promise<RefreshOneResult> {
  const cafeId = conn.cafeId;
  const latest = await getPosConnection(db, cafeId, POS_PROVIDERS.square);
  if (!latest || latest.status !== 'active') {
    return {
      kind: 'skipped',
      cafeId,
      reason: latest ? `status_${latest.status}` : 'missing',
    };
  }
  if (tokensMovedSince(latest, conn)) {
    return { kind: 'refreshed', cafeId };
  }

  try {
    const appClient = createSquareAppClient(environment);
    const tokenRes = await appClient.oAuth.obtainToken({
      clientId: resolveSquareApplicationId(),
      clientSecret: resolveSquareApplicationSecret(),
      grantType: 'refresh_token',
      refreshToken: latest.refreshToken,
    });

    const accessToken = tokenRes.accessToken;
    if (!accessToken) {
      return { kind: 'failed', cafeId, message: 'obtainToken returned no accessToken' };
    }

    await updateTokensAfterRefresh(db, {
      cafeId,
      provider: POS_PROVIDERS.square,
      accessToken,
      refreshToken: tokenRes.refreshToken ?? undefined,
      accessTokenExpiresAt: expiresAtFromTokenResponse(tokenRes.expiresAt),
    });

    return { kind: 'refreshed', cafeId };
  } catch (err) {
    if (isPermanentSquareAuthFailure(err)) {
      const after = await getPosConnection(db, cafeId, POS_PROVIDERS.square);
      if (after?.status === 'active' && tokensMovedSince(after, latest)) {
        return { kind: 'refreshed', cafeId };
      }
      await markNeedsReauth(db, cafeId, POS_PROVIDERS.square);
      console.error('[pos] square_refresh_needs_reauth', {
        cafeId,
        merchantId: conn.merchantId,
        message: err instanceof Error ? err.message : String(err),
      });
      return { kind: 'needs_reauth', cafeId };
    }
    console.error('[pos] square_refresh_failed', {
      cafeId,
      merchantId: conn.merchantId,
      message: err instanceof Error ? err.message : String(err),
    });
    return {
      kind: 'failed',
      cafeId,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Cron entry: refresh every active Square connection that is due. */
export async function refreshDueSquareTokens(
  db: Db,
  environment?: SquareClientEnvironment,
): Promise<RefreshDueResult> {
  const due = await listConnectionsNeedingRefresh(db, POS_PROVIDERS.square);
  const details: RefreshOneResult[] = [];
  let refreshed = 0;
  let needsReauth = 0;
  let failed = 0;
  let skipped = 0;

  for (const conn of due) {
    const result = await refreshSquareConnection(db, conn, environment);
    details.push(result);
    if (result.kind === 'refreshed') refreshed += 1;
    else if (result.kind === 'needs_reauth') needsReauth += 1;
    else if (result.kind === 'failed') failed += 1;
    else skipped += 1;
  }

  return { refreshed, needsReauth, failed, skipped, details };
}

/**
 * Ensure the café's Square access token is usable for an immediate API call.
 * Refreshes when expiry is within the 7-day window.
 */
export async function ensureFreshSquareAccessToken(
  db: Db,
  cafeId: string,
  environment?: SquareClientEnvironment,
): Promise<PosConnectionSecrets | null> {
  const conn = await getPosConnection(db, cafeId, POS_PROVIDERS.square);
  if (!conn || conn.status !== 'active') return conn;

  const msUntilExpiry = conn.accessTokenExpiresAt.getTime() - Date.now();
  const msSinceRefresh = Date.now() - conn.lastRefreshedAt.getTime();
  const needsRefresh =
    msUntilExpiry < POS_TOKEN_REFRESH_WITHIN_MS ||
    msSinceRefresh > POS_TOKEN_REFRESH_WITHIN_MS;

  if (!needsRefresh) return conn;

  const result = await refreshSquareConnection(db, conn, environment);
  if (result.kind !== 'refreshed') return null;
  return getPosConnection(db, cafeId, POS_PROVIDERS.square);
}
