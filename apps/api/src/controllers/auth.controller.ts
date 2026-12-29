import type { Request, Response } from 'express';
import { z } from 'zod';
import { AuthService } from '../services/auth.service';
import type { RegisterDto, LoginDto, ChangePasswordDto } from '../services/auth.service';
import { catchAsync } from '../utils/catchAsync';

export const registerSchema = z.object({
  body: z.object({
    name: z.string().min(2).max(50),
    email: z.string().email(),
    password: z
      .string()
      .min(8)
      .regex(/[A-Z]/, 'Must contain uppercase')
      .regex(/[0-9]/, 'Must contain number'),
  }),
});

export const loginSchema = z.object({
  body: z.object({
    email: z.string().email(),
    password: z.string(),
  }),
});

export const changePasswordSchema = z.object({
  body: z.object({
    oldPassword: z.string(),
    newPassword: z
      .string()
      .min(8)
      .regex(/[A-Z]/, 'Must contain uppercase')
      .regex(/[0-9]/, 'Must contain number'),
  }),
});

const setCookie = (res: Response, token: string) => {
  const isProd = process.env.NODE_ENV === 'production';
  res.cookie('refreshToken', token, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  });
};

/**
 * The Android app can't rely on the refresh-token cookie: its pages are served
 * from https://localhost, so to the WebView the API's cookie is a third-party
 * cookie, which Android may drop. Students were signed out every time the
 * 15-minute access token ran out (e.g. after a phone call) and on every app
 * restart. The app sends this header, gets the refresh token in the JSON body,
 * keeps it in app storage and sends it back to /auth/refresh — the same thing
 * the LMS app does. Browsers keep using the httpOnly cookie only.
 */
const APP_HEADER = 'x-tinkergyan-app';
const isApp = (req: Request) => req.get(APP_HEADER) === '1';
const appToken = (req: Request, token: string) => (isApp(req) ? { refreshToken: token } : {});

export const register = catchAsync(async (req: Request, res: Response) => {
  const result = await AuthService.register(req.body as RegisterDto);
  setCookie(res, result.refreshToken);

  res.status(201).json({
    success: true,
    data: {
      user: result.user,
      accessToken: result.accessToken,
      ...appToken(req, result.refreshToken),
    },
  });
});

export const login = catchAsync(async (req: Request, res: Response) => {
  const result = await AuthService.login(req.body as LoginDto);
  setCookie(res, result.refreshToken);

  res.status(200).json({
    success: true,
    data: {
      user: result.user,
      accessToken: result.accessToken,
      ...appToken(req, result.refreshToken),
    },
  });
});

export const logout = catchAsync(async (req: Request, res: Response) => {
  if (req.user) {
    await AuthService.logout(req.user.id);
  }
  res.clearCookie('refreshToken');
  res.status(200).json({ success: true, data: null });
});

export const refresh = catchAsync(async (req: Request, res: Response) => {
  // The app sends its stored token in the body; browsers send the cookie.
  const bodyToken = (req.body as { refreshToken?: unknown } | undefined)?.refreshToken;
  const token =
    isApp(req) && typeof bodyToken === 'string' && bodyToken
      ? bodyToken
      : String(req.cookies.refreshToken || '');
  const result = await AuthService.refresh(token);

  setCookie(res, result.refreshToken);

  res.status(200).json({
    success: true,
    data: {
      user: result.user,
      accessToken: result.accessToken,
      ...appToken(req, result.refreshToken),
    },
  });
});

export const getMe = catchAsync(async (req: Request, res: Response) => {
  await Promise.resolve();
  const user = req.user!;
  res.status(200).json({
    success: true,
    data: {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        xp: user.xp,
        level: user.level,
        streak: user.streak,
        avatar: user.avatar,
        role: user.role,
      },
    },
  });
});

export const changePassword = catchAsync(async (req: Request, res: Response) => {
  await AuthService.changePassword(req.user!.id, req.body as ChangePasswordDto);
  res.cookie('refreshToken', '', { maxAge: 0 }); // clear cookie since session revoked
  res.status(200).json({ success: true, data: null });
});

export const deleteAccountSchema = z.object({
  body: z.object({
    password: z.string().min(1).max(200),
  }),
});

export const deleteAccount = catchAsync(async (req: Request, res: Response) => {
  const { password } = req.body as { password: string };
  await AuthService.deleteAccount(req.user!.id, password);
  res.clearCookie('refreshToken');
  res.status(200).json({ success: true, data: null });
});
