import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { compileCircuit, compileCircuitSchema } from '../controllers/circuit.controller';
import { requireAuth } from '../middleware/auth.middleware';
import { requireFeature } from '../middleware/feature.middleware';
import { validate } from '../middleware/validate.middleware';

const router = Router();

// Separate from the upload limit (10 a minute): pressing Start in the
// simulator must never use up a student's USB uploads, or the other way round.
const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? req.ip ?? 'anonymous',
  handler: (_req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'You have started the simulation many times — please wait a minute',
      },
    });
  },
});

router.use(requireAuth, requireFeature('circuit_simulator'));
router.post('/compile', limiter, validate(compileCircuitSchema), compileCircuit);

export { router as circuitRouter };
