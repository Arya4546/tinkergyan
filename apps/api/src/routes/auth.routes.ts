import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  getMe,
  login,
  loginSchema,
  logout,
  refresh,
  register,
  registerSchema,
  changePassword,
  changePasswordSchema,
  deleteAccount,
  deleteAccountSchema,
} from '../controllers/auth.controller';
import { requireAuth } from '../middleware/auth.middleware';
import { validate } from '../middleware/validate.middleware';

const router = Router();

router.post('/register', validate(registerSchema), register);
router.post('/login', validate(loginSchema), login);
router.post('/logout', requireAuth, logout);
router.post('/refresh', refresh);
router.get('/me', requireAuth, getMe);
router.patch('/password', requireAuth, validate(changePasswordSchema), changePassword);

/**
 * Account deletion asks for the password again; 5 tries per 15 minutes per
 * user stops a stolen session from guessing it.
 */
const deleteAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? req.ip ?? 'anonymous',
  handler: (_req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many attempts — please wait 15 minutes and try again',
      },
    });
  },
});
router.delete(
  '/account',
  requireAuth,
  deleteAccountLimiter,
  validate(deleteAccountSchema),
  deleteAccount,
);

export { router as authRouter };
