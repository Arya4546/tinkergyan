import { Router } from 'express';

import { healthRouter } from './health.routes';
import { authRouter } from './auth.routes';
import { projectRouter } from './project.routes';
import { compileRouter } from './compile.routes';
import { userRouter } from './user.routes';
import { courseRouter } from './course.routes';
import { adminRouter } from './admin.routes';
import { circuitRouter } from './circuit.routes';

export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/projects', projectRouter);
apiRouter.use('/compile', compileRouter);
apiRouter.use('/user', userRouter);
apiRouter.use('/courses', courseRouter);
apiRouter.use('/admin', adminRouter);
apiRouter.use('/circuits', circuitRouter);
