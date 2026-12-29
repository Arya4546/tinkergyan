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
import { requireAuth, requireSuperAdmin } from '../middleware/auth.middleware';
import { validate } from '../middleware/validate.middleware';

const router = Router();

// Everything below is super-admin only. All read-only except handling reports.
router.use(requireAuth, requireSuperAdmin);

router.get('/stats', getStats);
router.get('/users', validate(listUsersSchema), listUsers);
router.get('/users/:id', validate(idParamSchema), getUser);
router.get('/projects', validate(listProjectsSchema), listProjects);
router.get('/projects/:id', validate(idParamSchema), getProject);
router.get('/reports', listReports);
router.post('/reports/:id', validate(resolveReportsSchema), resolveReports);

export { router as adminRouter };
