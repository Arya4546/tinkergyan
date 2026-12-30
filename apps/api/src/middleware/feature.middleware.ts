import type { NextFunction, Request, Response } from 'express';
import { FeatureService, type FeatureKey } from '../services/feature.service';

/** Blocks anyone the super admin has not given this feature. Runs after requireAuth. */
export const requireFeature =
  (key: FeatureKey) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    FeatureService.assertAccess(req.user!, key).then(() => next(), next);
  };
