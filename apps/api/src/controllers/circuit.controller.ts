import type { Request, Response } from 'express';
import { z } from 'zod';
import { CIRCUIT_BOARDS, CircuitService } from '../services/circuit.service';
import { catchAsync } from '../utils/catchAsync';

export const compileCircuitSchema = z.object({
  body: z.object({
    code: z.string().min(1, 'Code cannot be empty').max(50_000, 'Code exceeds the 50KB limit'),
    board: z.enum(CIRCUIT_BOARDS),
  }),
});

export const compileCircuit = catchAsync(async (req: Request, res: Response) => {
  const { body } = compileCircuitSchema.parse({ body: req.body });
  const result = await CircuitService.compile(req.user!.id, body.code, body.board);
  res.json({ success: true, data: { result } });
});
