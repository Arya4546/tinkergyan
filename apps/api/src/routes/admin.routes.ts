import { Router } from 'express';
import {
  getProject,
  getStats,
  getUser,
  idParamSchema,
  listProjects,
  listProjectsSchema,
  listUsers,
  listUsersSchema,
  listReports,
  resolveReports,
  resolveReportsSchema,
} from '../controllers/admin.controller';
import {
  featureUsersSchema,
  listFeatures,
  listFeatureUsers,
  setFeatureMode,
  setFeatureUsers,
  setFeatureUsersSchema,
  setModeSchema,
} from '../controllers/feature.controller';
import { requireAuth, requireSuperAdmin } from '../middleware/auth.middleware';
import { validate } from '../middleware/validate.middleware';

const router = Router();

// Everything below is super-admin only. All read-only except
// handling reports and turning features on or off.
router.use(requireAuth, requireSuperAdmin);

router.get('/stats', getStats);
router.get('/users', validate(listUsersSchema), listUsers);
router.get('/users/:id', validate(idParamSchema), getUser);
router.get('/projects', validate(listProjectsSchema), listProjects);
router.get('/projects/:id', validate(idParamSchema), getProject);
router.get('/reports', listReports);
router.post('/reports/:id', validate(resolveReportsSchema), resolveReports);

router.get('/features', listFeatures);
router.put('/features/:key', validate(setModeSchema), setFeatureMode);
router.get('/features/:key/users', validate(featureUsersSchema), listFeatureUsers);
router.post('/features/:key/users', validate(setFeatureUsersSchema), setFeatureUsers);

export { router as adminRouter };
