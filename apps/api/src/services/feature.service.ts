/**
 * feature.service.ts — optional features the super admin turns on and off.
 *
 * Access is worked out on every request from the feature's mode, never copied
 * onto accounts. That is what makes "Everyone" include people who sign up next
 * month, and makes switching a feature off take effect straight away.
 */
import type { FeatureMode, Prisma, User } from '@prisma/client';
import { AppError } from '../errors/app-error';
import { prisma } from '../lib/prisma';

export const FEATURES = {
  circuit_simulator: {
    name: 'Circuit Simulator',
    description:
      'Build circuits with an Arduino, breadboard and parts, then run real code on them in the browser.',
    /** Used until the super admin chooses something. */
    defaultMode: 'ALL',
  },
} as const;

export type FeatureKey = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as [FeatureKey, ...FeatureKey[]];

type Viewer = Pick<User, 'id' | 'role'>;

const searchWhere = (search?: string): Prisma.UserWhereInput =>
  search
    ? {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
        ],
      }
    : {};

// The super admin always has access, so ticking that account means nothing.
const PICKABLE: Prisma.UserWhereInput = { role: { not: 'SUPER_ADMIN' } };

export class FeatureService {
  static async getMode(key: FeatureKey): Promise<FeatureMode> {
    const flag = await prisma.featureFlag.findUnique({ where: { key } });
    return flag?.mode ?? FEATURES[key].defaultMode;
  }

  static async hasAccess(user: Viewer, key: FeatureKey): Promise<boolean> {
    if (user.role === 'SUPER_ADMIN') return true;
    const mode = await this.getMode(key);
    if (mode === 'ALL') return true;
    if (mode === 'OFF') return false;
    const grant = await prisma.featureGrant.findUnique({
      where: { featureKey_userId: { featureKey: key, userId: user.id } },
    });
    return grant !== null;
  }

  static async assertAccess(user: Viewer, key: FeatureKey): Promise<void> {
    if (!(await this.hasAccess(user, key))) {
      throw new AppError(
        'FEATURE_DISABLED',
        `${FEATURES[key].name} is not turned on for your account. Please ask your teacher.`,
        403,
      );
    }
  }

  /** Keys of every feature this person can use right now. */
  static async listFor(user: Viewer): Promise<FeatureKey[]> {
    const allowed = await Promise.all(FEATURE_KEYS.map((key) => this.hasAccess(user, key)));
    return FEATURE_KEYS.filter((_, i) => allowed[i]);
  }

  // ── Super admin ────────────────────────────────────────────────────────────

  static async adminList() {
    const totalUsers = await prisma.user.count({ where: PICKABLE });
    return Promise.all(
      FEATURE_KEYS.map(async (key) => {
        const [mode, selectedCount, history] = await Promise.all([
          this.getMode(key),
          prisma.featureGrant.count({ where: { featureKey: key, user: PICKABLE } }),
          prisma.featureAudit.findMany({
            where: { featureKey: key },
            orderBy: { createdAt: 'desc' },
            take: 10,
            select: { id: true, actorName: true, action: true, createdAt: true },
          }),
        ]);
        return {
          key,
          name: FEATURES[key].name,
          description: FEATURES[key].description,
          mode,
          selectedCount,
          totalUsers,
          history,
        };
      }),
    );
  }

  static async setMode(key: FeatureKey, mode: FeatureMode, actor: Pick<User, 'name'>) {
    const label = { OFF: 'Off', SELECTED: 'Selected users', ALL: 'Everyone' }[mode];
    if ((await this.getMode(key)) === mode) return;
    await prisma.$transaction([
      prisma.featureFlag.upsert({ where: { key }, create: { key, mode }, update: { mode } }),
      prisma.featureAudit.create({
        data: { featureKey: key, actorName: actor.name, action: `Changed access to "${label}"` },
      }),
    ]);
  }

  static async adminUsers(
    key: FeatureKey,
    q: {
      search?: string | undefined;
      only?: 'selected' | undefined;
      page: number;
      pageSize: number;
    },
  ) {
    const where: Prisma.UserWhereInput = {
      ...PICKABLE,
      ...searchWhere(q.search),
      ...(q.only === 'selected' && { featureGrants: { some: { featureKey: key } } }),
    };
    const [total, rows] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        // id breaks ties, so people with the same name never swap pages.
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: {
          id: true,
          name: true,
          email: true,
          featureGrants: { where: { featureKey: key }, select: { userId: true } },
        },
      }),
    ]);
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      users: rows.map(({ featureGrants, ...u }) => ({ ...u, selected: featureGrants.length > 0 })),
    };
  }

  /**
   * Tick or untick people: either the given ids, or everyone matching a search
   * (an empty search means every account that exists now).
   */
  static async setUsers(
    key: FeatureKey,
    input: { selected: boolean; userIds?: string[] | undefined; search?: string | undefined },
    actor: Pick<User, 'name'>,
  ): Promise<number> {
    const where: Prisma.UserWhereInput = {
      ...PICKABLE,
      ...(input.userIds ? { id: { in: input.userIds } } : searchWhere(input.search)),
    };

    return prisma.$transaction(async (tx) => {
      let count: number;
      if (input.selected) {
        const users = await tx.user.findMany({ where, select: { id: true } });
        const created = await tx.featureGrant.createMany({
          data: users.map((u) => ({ featureKey: key, userId: u.id })),
          skipDuplicates: true,
        });
        count = created.count;
      } else {
        const removed = await tx.featureGrant.deleteMany({
          where: { featureKey: key, user: where },
        });
        count = removed.count;
      }
      if (count > 0) {
        await tx.featureAudit.create({
          data: {
            featureKey: key,
            actorName: actor.name,
            action: `${input.selected ? 'Added' : 'Removed'} ${count} ${count === 1 ? 'user' : 'users'}`,
          },
        });
      }
      return count;
    });
  }
}
