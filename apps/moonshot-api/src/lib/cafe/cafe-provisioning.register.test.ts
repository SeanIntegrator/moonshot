import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  poolQuery,
  poolConnect,
  clientQuery,
  clientRelease,
  allocateCafeSlug,
  seedDefaultModifierLibrary,
  ensureSystemMenuSections,
  seedDefaultKitchenLogin,
  hashKdsPassword,
} = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  poolConnect: vi.fn(),
  clientQuery: vi.fn(),
  clientRelease: vi.fn(),
  allocateCafeSlug: vi.fn(),
  seedDefaultModifierLibrary: vi.fn(),
  ensureSystemMenuSections: vi.fn(),
  seedDefaultKitchenLogin: vi.fn(),
  hashKdsPassword: vi.fn(() => 'hashed'),
}));

vi.mock('../../db.js', () => ({
  pool: { query: poolQuery, connect: poolConnect },
}));

vi.mock('./cafe-slug-allocator.js', () => ({
  allocateCafeSlug,
  CafeSlugAllocationError: class CafeSlugAllocationError extends Error {
    constructor(
      message: string,
      readonly status: number,
      readonly code: 'VALIDATION' | 'INTERNAL',
    ) {
      super(message);
      this.name = 'CafeSlugAllocationError';
    }
  },
}));

vi.mock('../menu/menu-seed-library.js', () => ({
  seedDefaultModifierLibrary,
}));

vi.mock('../menu/menu-sections.js', () => ({
  ensureSystemMenuSections,
}));

vi.mock('./cafe-kitchen-login.js', () => ({
  seedDefaultKitchenLogin,
}));

vi.mock('../kds-password.js', () => ({
  hashKdsPassword,
}));

import {
  ADMIN_USERS_ACTIVE_EMAIL_UNIQUE,
  isActiveAdminEmailUniqueViolation,
  provisionCafe,
  ProvisionCafeError,
} from './cafe-provisioning.js';

const PARAMS = {
  cafeName: "Joe's Cafe",
  email: 'owner@example.com',
  password: 'password12',
};

function uniqueViolation(constraint: string): Error {
  return Object.assign(new Error(`duplicate key value violates unique constraint "${constraint}"`), {
    code: '23505',
    constraint,
  });
}

function mockClientThatProvisions(): void {
  clientQuery.mockImplementation(async (sql: string) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.includes('INSERT INTO cafes')) return { rows: [{ id: 'cafe-1' }] };
    if (sql.includes('SELECT id FROM admin_users')) return { rows: [] };
    if (sql.includes('INSERT INTO admin_users')) {
      return { rows: [{ id: 'admin-1', display_name: "Joe's Cafe" }] };
    }
    return { rows: [] };
  });
}

describe('isActiveAdminEmailUniqueViolation', () => {
  it('matches the active-email unique index by constraint name', () => {
    expect(isActiveAdminEmailUniqueViolation(uniqueViolation(ADMIN_USERS_ACTIVE_EMAIL_UNIQUE))).toBe(
      true,
    );
  });

  it('matches when node-postgres omits constraint but the message names the index', () => {
    expect(
      isActiveAdminEmailUniqueViolation(
        Object.assign(new Error(`duplicate key "${ADMIN_USERS_ACTIVE_EMAIL_UNIQUE}"`), {
          code: '23505',
        }),
      ),
    ).toBe(true);
  });

  it('does not treat a slug unique violation as an email collision', () => {
    expect(isActiveAdminEmailUniqueViolation(uniqueViolation('cafes_slug_key'))).toBe(false);
  });
});

describe('provisionCafe concurrent email race', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    poolConnect.mockResolvedValue({ query: clientQuery, release: clientRelease });
    poolQuery.mockResolvedValue({ rows: [] });
    allocateCafeSlug.mockResolvedValue('joes-cafe');
    seedDefaultModifierLibrary.mockResolvedValue(undefined);
    ensureSystemMenuSections.mockResolvedValue(undefined);
    seedDefaultKitchenLogin.mockResolvedValue(undefined);
    mockClientThatProvisions();
  });

  it('rejects when the inbox is already registered', async () => {
    poolQuery.mockResolvedValueOnce({ rows: [{ id: 'existing-admin' }] });

    await expect(provisionCafe(PARAMS)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
      message: 'An account with this email already exists',
    } satisfies Partial<ProvisionCafeError>);
    expect(allocateCafeSlug).not.toHaveBeenCalled();
    expect(poolConnect).not.toHaveBeenCalled();
  });

  it('does not retry with a new slug when the unique index catches a concurrent same-email signup', async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('INSERT INTO cafes')) return { rows: [{ id: 'cafe-1' }] };
      if (sql.includes('SELECT id FROM admin_users')) return { rows: [] };
      if (sql.includes('INSERT INTO admin_users')) {
        throw uniqueViolation(ADMIN_USERS_ACTIVE_EMAIL_UNIQUE);
      }
      return { rows: [] };
    });

    await expect(provisionCafe(PARAMS)).rejects.toMatchObject({
      status: 409,
      message: 'An account with this email already exists',
    });
    expect(allocateCafeSlug).toHaveBeenCalledTimes(1);
    expect(clientQuery).toHaveBeenCalledWith('ROLLBACK');
  });

  it('retries once on a café slug unique violation, then succeeds', async () => {
    let cafeInserts = 0;
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('INSERT INTO cafes')) {
        cafeInserts += 1;
        if (cafeInserts === 1) throw uniqueViolation('cafes_slug_key');
        return { rows: [{ id: 'cafe-2' }] };
      }
      if (sql.includes('SELECT id FROM admin_users')) return { rows: [] };
      if (sql.includes('INSERT INTO admin_users')) {
        return { rows: [{ id: 'admin-2', display_name: "Joe's Cafe" }] };
      }
      return { rows: [] };
    });
    allocateCafeSlug.mockResolvedValueOnce('joes-cafe').mockResolvedValueOnce('joes-cafe-2');

    const result = await provisionCafe(PARAMS);

    expect(result.cafeId).toBe('cafe-2');
    expect(result.adminUserId).toBe('admin-2');
    expect(allocateCafeSlug).toHaveBeenCalledTimes(2);
  });
});
