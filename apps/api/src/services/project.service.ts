/**
 * project.service.ts
 *
 * Business logic for project CRUD operations.
 * All Prisma interactions are explicit, no open transactions.
 * Ownership is enforced at the service layer — controllers never pass raw IDs.
 */
import { AppError } from '../errors/app-error';
import { prisma } from '../lib/prisma';
import type { ProjectType } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { publicName, stripPrivateMedia } from '../utils/public-privacy';

/** boardTarget prefix of Python projects that run on a board, e.g. 'python-esp32'. */
export const PYTHON_BOARD_PREFIX = 'python-';

// ─── DTOs ─────────────────────────────────────────────────────────────────────

export interface CreateProjectDto {
  title: string;
  type: ProjectType;
  boardTarget: string;
  code?: string;
  blockState?: string; // JSON-serialized Blockly workspace XML
}

export interface UpdateProjectDto {
  title?: string;
  code?: string;
  blockState?: string;
  boardTarget?: string;
  isPublic?: boolean;
  /** Blocks or text. Python projects can switch between the two. */
  type?: 'BLOCK' | 'CODE';
}

export interface ListProjectsFilterDto {
  search?: string | undefined;
  type?: 'BLOCK' | 'CODE' | undefined;
  category?: 'HARDWARE' | 'SOFTWARE' | 'AI' | 'PYTHON' | undefined;
  boardTarget?: string | undefined;
}

// ─────────────────────────────────────────────────────────────────────────────

export class ProjectService {
  /**
   * List all projects owned by the requesting user, newest first.
   */
  static async findAll(userId: string, filter?: ListProjectsFilterDto) {
    const where: Prisma.ProjectWhereInput = { userId };

    if (filter?.search?.trim()) {
      where.title = {
        contains: filter.search.trim(),
        mode: 'insensitive',
      };
    }

    if (filter?.type) {
      where.type = filter.type;
    }

    // Apply category and boardTarget filters without conflicts.
    // boardTarget is more specific, but must be consistent with category.
    if (filter?.boardTarget && filter.boardTarget !== 'ALL') {
      // Specific board selected — use it directly (it already implies the category)
      where.boardTarget = filter.boardTarget;
    } else if (filter?.category === 'HARDWARE') {
      where.boardTarget = { notIn: ['software', 'ai', 'python'] };
      // Python projects that run on a board ('python-esp32', ...) are Python, not hardware.
      where.NOT = { boardTarget: { startsWith: PYTHON_BOARD_PREFIX } };
    } else if (filter?.category === 'SOFTWARE') {
      where.boardTarget = 'software';
    } else if (filter?.category === 'AI') {
      // AI Studio projects are the ones targeting the 'ai' pseudo-board — the
      // same value HARDWARE excludes above.
      where.boardTarget = 'ai';
    } else if (filter?.category === 'PYTHON') {
      // 'python' runs in the browser; 'python-esp32' etc. run on a board.
      where.OR = [{ boardTarget: 'python' }, { boardTarget: { startsWith: PYTHON_BOARD_PREFIX } }];
    }

    return prisma.project.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        title: true,
        type: true,
        boardTarget: true,
        isPublic: true,
        forkCount: true,
        createdAt: true,
        updatedAt: true,
        // Omit code and blockState from list view for performance
      },
    });
  }

  /**
   * Fetch a single project by ID.
   * Throws FORBIDDEN if the project belongs to another user (and is not public).
   */
  static async findOne(id: string, userId: string) {
    const project = await prisma.project.findUnique({ where: { id } });

    if (!project) {
      throw new AppError('RESOURCE_NOT_FOUND', 'Project not found', 404);
    }

    if (project.userId !== userId && !project.isPublic) {
      throw new AppError('FORBIDDEN', 'You do not have access to this project', 403);
    }

    // Someone else's public project: hide the owner's webcam pictures.
    if (project.userId !== userId) {
      return { ...project, blockState: stripPrivateMedia(project.blockState) };
    }
    return project;
  }

  /**
   * Create a new project owned by the requesting user.
   */
  static async create(userId: string, dto: CreateProjectDto) {
    return prisma.project.create({
      data: {
        userId,
        title: dto.title,
        type: dto.type,
        boardTarget: dto.boardTarget,
        code: dto.code ?? null,
        blockState: dto.blockState ?? Prisma.DbNull,
      },
    });
  }

  /**
   * Partially update a project.
   * Ownership is verified before any write occurs.
   */
  static async update(id: string, userId: string, dto: UpdateProjectDto) {
    // Verify ownership first — avoids a wasted UPDATE if unauthorized
    const existing = await prisma.project.findUnique({
      where: { id },
      select: { userId: true },
    });

    if (!existing) {
      throw new AppError('RESOURCE_NOT_FOUND', 'Project not found', 404);
    }
    if (existing.userId !== userId) {
      throw new AppError('FORBIDDEN', 'You do not own this project', 403);
    }

    return prisma.project.update({
      where: { id },
      data: {
        ...(dto.title !== undefined && { title: dto.title }),
        ...(dto.code !== undefined && { code: dto.code }),
        ...(dto.blockState !== undefined && { blockState: dto.blockState }),
        ...(dto.boardTarget !== undefined && { boardTarget: dto.boardTarget }),
        ...(dto.isPublic !== undefined && { isPublic: dto.isPublic }),
        ...(dto.type !== undefined && { type: dto.type }),
      },
    });
  }

  /**
   * Permanently delete a project.
   * Ownership is verified before deletion.
   */
  static async delete(id: string, userId: string): Promise<void> {
    const existing = await prisma.project.findUnique({
      where: { id },
      select: { userId: true },
    });

    if (!existing) {
      throw new AppError('RESOURCE_NOT_FOUND', 'Project not found', 404);
    }
    if (existing.userId !== userId) {
      throw new AppError('FORBIDDEN', 'You do not own this project', 403);
    }

    await prisma.project.delete({ where: { id } });
  }

  /**
   * Public project gallery — published projects, newest first.
   */
  static async findPublic(viewerId: string) {
    const projects = await prisma.project.findMany({
      where: { isPublic: true },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        type: true,
        boardTarget: true,
        forkCount: true,
        createdAt: true,
        userId: true,
        user: { select: { name: true, avatar: true } },
      },
    });
    // Students see each other by first name and last initial only.
    return projects.map(({ userId, ...p }) => ({
      ...p,
      isOwn: userId === viewerId,
      user: { ...p.user, name: publicName(p.user.name) },
    }));
  }

  /**
   * Fork a public project into the current user's account.
   */
  static async fork(projectId: string, userId: string) {
    const src = await prisma.project.findUnique({ where: { id: projectId } });
    if (!src) throw new AppError('RESOURCE_NOT_FOUND', 'Project not found', 404);
    if (!src.isPublic && src.userId !== userId) {
      throw new AppError('FORBIDDEN', 'Cannot fork a private project', 403);
    }
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const copy = await tx.project.create({
        data: {
          userId,
          title: `Remix of ${src.title}`,
          type: src.type,
          boardTarget: src.boardTarget,
          code: src.code,
          // A copy of someone else's project never takes their webcam pictures.
          blockState:
            (src.userId === userId ? src.blockState : stripPrivateMedia(src.blockState)) ??
            Prisma.DbNull,
          forkedFrom: src.id,
        },
      });
      await tx.project.update({
        where: { id: src.id },
        data: { forkCount: { increment: 1 } },
      });
      return copy;
    });
  }

  /**
   * Report someone else's public project. One report per person per project;
   * reporting again updates the reason. Staff review reports in the admin panel.
   */
  static async report(projectId: string, userId: string, reason: string) {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { userId: true, isPublic: true },
    });
    if (!project || !project.isPublic) {
      throw new AppError('RESOURCE_NOT_FOUND', 'Project not found', 404);
    }
    if (project.userId === userId) {
      throw new AppError('VALIDATION_ERROR', 'You cannot report your own project', 400);
    }
    await prisma.projectReport.upsert({
      where: { projectId_reporterId: { projectId, reporterId: userId } },
      create: { projectId, reporterId: userId, reason },
      update: { reason, createdAt: new Date() },
    });
  }
}
