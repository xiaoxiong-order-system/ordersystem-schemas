// auth-request-email — 请求发送「设置密码」邮件（注册 / 忘记密码 / 已登录修改密码共用）
//
// Method: POST /functions/v1/auth-request-email
// 调用方: 通用（客户端 / 管理端）
// 认证: 无（公开接口，只需要 Supabase anon key）
//
// 非显而易见的行为：
// 1. 转发给小熊账号中心 auth-api 的 request_email_verification：未注册的邮箱由账号中心建号并发
//    「确认邮箱并设置密码」邮件，已注册的发「设置新密码」邮件。本项目不读写本地用户、不发邮件。
// 2. 两种情况都返回 { success: true }，不透露邮箱是否已注册；前端统一显示「请查收邮件」。
// 3. 邮件链接统一打开账号中心自己的设置密码页（所有产品共用），设置密码在那里完成，不经过本项目。
//    设置成功后页面只提示「密码已设置，请回到原页面登录」，用户回来用新密码正常登录即可
//    （user-login-create / merchant-login 会建本地副本、同步本地密码）。
//    链接有效期跟随账号中心 Supabase 默认的 1 小时；再次请求会让旧链接失效。
// 4. 限流：同一邮箱每小时 5 次、同一 IP 每小时 20 次（超过返回 429）。另外账号中心对同一邮箱有 60 秒冷却：
//    冷却期内不发信但照样返回成功，所以前端「重新发送」按钮要做 60 秒倒计时。
//
// 成功响应（200）：`AuthRequestEmailResult`
// 错误码：400 INVALID_EMAIL / INVALID_INPUT，405（非 POST），429 RATE_LIMITED，
// 503 AUTH_UNAVAILABLE（账号中心或限流服务不可用），500（未预期错误）

import { z } from "zod";

export const AuthRequestEmailInputSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).email(),
  // 邮件语言（如 zh / pt / en / zh-TW）；不传时由账号中心用默认语言
  language: z.string().trim().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/).optional(),
}).strict();

export type AuthRequestEmailInput = z.infer<typeof AuthRequestEmailInputSchema>;

export interface AuthRequestEmailResult {
  success: true;
}
