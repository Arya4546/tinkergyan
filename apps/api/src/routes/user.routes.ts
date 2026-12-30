import { Router } from 'express';
import {
  getProfile,
  updateProfile,
  updateProfileSchema,
  getPreferences,
  upsertPreferences,
  upsertPreferencesSchema,
  getLeaderboard,
  getBadges,
} from '../controllers/user.controller';
import { myFeatures } from '../controllers/feature.controller';
import { requireAuth } from '../middleware/auth.middleware';
import { validate } from '../middleware/validate.middleware';

const router = Router();

// All signed-in only. The leaderboard lists students (many are children), so it
// is not public; names are shortened to first name + last initial as well.
router.use(requireAuth);
router.get('/leaderboard', getLeaderboard);
router.get('/features', myFeatures);
router.get('/profile', getProfile);
router.patch('/profile', validate(updateProfileSchema), updateProfile);
router.get('/preferences', getPreferences);
router.put('/preferences', validate(upsertPreferencesSchema), upsertPreferences);
router.get('/badges', getBadges);

export { router as userRouter };
