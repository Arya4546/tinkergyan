import { Router } from 'express';
import {
  createProject,
  createProjectSchema,
  deleteProject,
  getProject,
  listProjects,
  projectIdSchema,
  updateProject,
  updateProjectSchema,
  getPublicProjects,
  forkProject,
  reportProject,
  reportProjectSchema,
} from '../controllers/project.controller';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/auth.middleware';
import { validate } from '../middleware/validate.middleware';

const router = Router();

// Reports: 20 per hour per person is plenty for real use and stops spamming.
const reportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? req.ip ?? 'anonymous',
  handler: (_req, res) => {
    res.status(429).json({
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Too many reports — please try again later' },
    });
  },
});

// Everything here needs a signed-in student, the gallery included: the app is
// used by children, so their projects are not shown to the open internet.
router.use(requireAuth);
router.get('/gallery', getPublicProjects);
router.get('/', listProjects);
router.post('/', validate(createProjectSchema), createProject);
router.get('/:id', validate(projectIdSchema), getProject);
router.patch('/:id', validate(updateProjectSchema), updateProject);
router.delete('/:id', validate(projectIdSchema), deleteProject);
router.post('/:id/fork', validate(projectIdSchema), forkProject);
router.post('/:id/report', reportLimiter, validate(reportProjectSchema), reportProject);

export { router as projectRouter };
