import type { Request, Response } from 'express';
import { z } from 'zod';
import { FEATURE_KEYS, FeatureService } from '../services/feature.service';
import { catchAsync } from '../utils/catchAsync';

const params = z.object({ key: z.enum(FEATURE_KEYS) });
const search = z
  .string()
  .trim()
  .max(100)
  .optional()
  .transform((v) => v || undefined);

export const setModeSchema = z.object({
  params,
  body: z.object({ mode: z.enum(['OFF', 'SELECTED', 'ALL']) }),
});

export const featureUsersSchema = z.object({
  params,
  query: z.object({
    search,
    only: z.enum(['selected']).optional(),
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

export const setFeatureUsersSchema = z.object({
  params,
  body: z.union([
    z
      .object({ selected: z.boolean(), userIds: z.array(z.string().min(1)).min(1).max(500) })
      .strict(),
    // `matching` must be spelled out, so a request that forgot its ids can
    // never be read as "everyone".
    z.object({ selected: z.boolean(), matching: z.literal(true), search }).strict(),
  ]),
});

/** GET /user/features — what the signed-in person can use. */
export const myFeatures = catchAsync(async (req: Request, res: Response) => {
  res.json({ success: true, data: { features: await FeatureService.listFor(req.user!) } });
});

export const listFeatures = catchAsync(async (_req: Request, res: Response) => {
  res.json({ success: true, data: { features: await FeatureService.adminList() } });
});

export const setFeatureMode = catchAsync(async (req: Request, res: Response) => {
  const { params: p, body } = setModeSchema.parse({ params: req.params, body: req.body });
  await FeatureService.setMode(p.key, body.mode, req.user!);
  res.json({ success: true, data: null });
});

export const listFeatureUsers = catchAsync(async (req: Request, res: Response) => {
  const { params: p, query } = featureUsersSchema.parse({ params: req.params, query: req.query });
  res.json({ success: true, data: await FeatureService.adminUsers(p.key, query) });
});

export const setFeatureUsers = catchAsync(async (req: Request, res: Response) => {
  const { params: p, body } = setFeatureUsersSchema.parse({ params: req.params, body: req.body });
  const changed = await FeatureService.setUsers(p.key, body, req.user!);
  res.json({ success: true, data: { changed } });
});
