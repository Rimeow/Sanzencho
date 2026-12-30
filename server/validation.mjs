/**
 * 参禅町 Sanzencho · 请求体 zod 校验规则（认证与账号中心共用）。
 */
import { z } from 'zod';
import { AVATARS } from './config.mjs';

export const emailSchema = z
  .string({ error: '请输入邮箱' })
  .trim()
  .min(1, '请输入邮箱')
  .max(254, '邮箱不能超过 254 个字符')
  .email('邮箱格式不正确');

// 密码：8–72 字符，必须同时包含字母和数字
export const newPasswordSchema = z
  .string({ error: '请输入密码' })
  .min(8, '密码长度需为 8–72 个字符')
  .max(72, '密码长度需为 8–72 个字符')
  .regex(/[A-Za-z]/, '密码需同时包含字母和数字')
  .regex(/[0-9]/, '密码需同时包含字母和数字');

export const displayNameSchema = z
  .string({ error: '请输入显示名称' })
  .trim()
  .min(1, '显示名称不能为空')
  .max(32, '显示名称不能超过 32 个字符');

export const avatarSchema = z
  .string({ error: '头像选项无效' })
  .refine((value) => AVATARS.includes(value), '头像选项无效');

// 自定义头像由前端裁切压缩后以 data URL 上传；这里只做长度与类型入口校验，图像魔数在路由层验证。
export const avatarUploadSchema = z
  .object({
    dataUrl: z.string({ error: '缺少头像图片' }).min(32, '头像图片无效').max(2_800_000, '头像图片过大'),
  })
  .strict();

export const tokenSchema = z
  .string({ error: '令牌不能为空' })
  .min(1, '令牌不能为空')
  .max(512, '令牌格式不正确');

export const registerSchema = z
  .object({
    email: emailSchema,
    password: newPasswordSchema,
    displayName: displayNameSchema,
  })
  .strict();

export const verifyEmailSchema = z.object({ token: tokenSchema }).strict();

export const emailOnlySchema = z.object({ email: emailSchema }).strict();

export const resetPasswordSchema = z
  .object({ token: tokenSchema, newPassword: newPasswordSchema })
  .strict();

export const profileSchema = z
  .object({
    displayName: displayNameSchema.optional(),
    avatar: avatarSchema.optional(),
  })
  .strict()
  .refine((value) => value.displayName !== undefined || value.avatar !== undefined, {
    error: '没有可更新的内容',
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ error: '请输入当前密码' })
      .min(1, '请输入当前密码')
      .max(1024, '密码过长'),
    newPassword: newPasswordSchema,
  })
  .strict();

export const deleteAccountSchema = z
  .object({
    password: z.string({ error: '请输入密码' }).min(1, '请输入密码').max(1024, '密码过长'),
  })
  .strict();

// 注意：不使用 strict()，未知字段（包括客户端试图传入的 version）会被 zod 直接剥离，
// 版本号始终只由服务端根据 baseVersion 与当前数据库版本计算。
export const putDataSchema = z.object({
  data: z.unknown(),
  baseVersion: z
    .number({ error: 'baseVersion 必须是非负整数' })
    .int('baseVersion 必须是非负整数')
    .min(0, 'baseVersion 必须是非负整数')
    .max(Number.MAX_SAFE_INTEGER, 'baseVersion 超出范围'),
});
