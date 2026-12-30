/**
 * project.controller.ts
 *
 * Thin HTTP handlers for project CRUD.
 * Follows the exact same pattern as auth.controller.ts:
 *   validate(schema) middleware → catchAsync → service → JSON response.
 *
 * No business logic lives here — all decisions are in ProjectService.
 */
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ProjectService } from '../services/project.service';

// Blockly XML plus a trained AI dataset (~5.5 KB per training sample).
const BLOCK_STATE_MAX_LENGTH = 5_000_000;
import type { CreateProjectDto, UpdateProjectDto } from '../services/project.service';
import { BadgeService } from '../services/badge.service';
import { catchAsync } from '../utils/catchAsync';

// ─── Validation Schemas ───────────────────────────────────────────────────────

export const createProjectSchema = z.object({
  body: z.object({
    title: z
      .string()
      .min(1, 'Title is required')
      .max(100, 'Title must be 100 characters or fewer')
      .trim(),
    type: z.enum(['BLOCK', 'CODE'], {
      errorMap: () => ({ message: 'type must be BLOCK or CODE' }),
    }),
    boardTarget: z.string().default('arduino:avr:uno'),
    code: z.string().max(100_000).optional(),
    blockState: z.string().max(BLOCK_STATE_MAX_LENGTH).optional(), // Blockly XML, plus optional AI dataset
  }),
});

export const updateProjectSchema = z.object({
  params: z.object({
    id: z.string().min(1),
  }),
  body: z.object({
    title: z.string().min(1).max(100).trim().optional(),
    code: z.string().max(100_000).optional(),
    blockState: z.string().max(BLOCK_STATE_MAX_LENGTH).optional(),
    boardTarget: z.string().optional(),
    isPublic: z.boolean().optional(),
    type: z.enum(['BLOCK', 'CODE']).optional(),
  }),
});

export const projectIdSchema = z.object({
  params: z.object({
    id: z.string().min(1),
  }),
});

// ─── Handlers ─────────────────────────────────────────────────────────────────

export const listProjects = catchAsync(async (req: Request, res: Response) => {
  const { search, type, category, boardTarget } = req.query;
  const projects = await ProjectService.findAll(req.user!, {
    search: typeof search === 'string' ? search : undefined,
    type: type === 'BLOCK' || type === 'CODE' ? type : undefined,
    category:
      category === 'HARDWARE' ||
      category === 'SOFTWARE' ||
      category === 'AI' ||
      category === 'PYTHON' ||
      category === 'CIRCUIT'
        ? category
        : undefined,
    boardTarget: typeof boardTarget === 'string' ? boardTarget : undefined,
  });
  res.status(200).json({ success: true, data: { projects } });
});

export const getProject = catchAsync(async (req: Request, res: Response) => {
  const project = await ProjectService.findOne(req.params.id!, req.user!);
  res.status(200).json({ success: true, data: { project } });
});

export const createProject = catchAsync(async (req: Request, res: Response) => {
  const project = await ProjectService.create(req.user!, req.body as CreateProjectDto);
  void BadgeService.tryAward(req.user!.id, 'FIRST_PROJECT'); // fire-and-forget
  res.status(201).json({ success: true, data: { project } });
});

export const updateProject = catchAsync(async (req: Request, res: Response) => {
  const project = await ProjectService.update(
    req.params.id!,
    req.user!,
    req.body as UpdateProjectDto,
  );
  res.status(200).json({ success: true, data: { project } });
});

export const deleteProject = catchAsync(async (req: Request, res: Response) => {
  await ProjectService.delete(req.params.id!, req.user!.id);
  res.status(200).json({ success: true, data: null });
});

export const getPublicProjects = catchAsync(async (req: Request, res: Response) => {
  const projects = await ProjectService.findPublic(req.user!);
  res.status(200).json({ success: true, data: { projects } });
});

export const forkProject = catchAsync(async (req: Request, res: Response) => {
  const project = await ProjectService.fork(req.params.id!, req.user!);
  res.status(201).json({ success: true, data: { project } });
});

export const reportProjectSchema = z.object({
  params: z.object({ id: z.string().min(1) }),
  body: z.object({ reason: z.string().trim().min(3).max(500) }),
});

/** POST /projects/:id/report — flag someone else's public project for staff review. */
export const reportProject = catchAsync(async (req: Request, res: Response) => {
  const { reason } = reportProjectSchema.parse({ params: req.params, body: req.body }).body;
  await ProjectService.report(req.params.id!, req.user!.id, reason);
  res.status(201).json({ success: true, data: null });
});
