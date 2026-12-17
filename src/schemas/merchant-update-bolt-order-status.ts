import { z } from "zod";

// 商家处理 Bolt Food 订单：accept 接单 / reject 拒单 / ready 出餐（通知骑手或顾客可以取餐）
// 先调 Bolt，Bolt 成功才改本地：accept → accepted，reject → cancelled，ready → completed
export const MerchantUpdateBoltOrderStatusInputSchema = z.discriminatedUnion("action", [
  z.object({
    external_platform_order_id: z.number().int().positive(),
    action: z.literal("accept"),
    // 可选：总制作时长（秒，绝对值，不是追加），如 1200 = 20 分钟
    delay_time_in_seconds: z.number().int().positive().optional(),
    order_delay_reason:    z.string().trim().min(1).optional(),
  }),
  z.object({
    external_platform_order_id: z.number().int().positive(),
    action: z.literal("reject"),
    reject_reason:  z.enum(["do_not_wish_to_serve_this_client", "too_many_orders", "other"]),
    // 拒单说明，如 "Burger is out of stock."；本地写入 cancel_reason（未填时写 reject_reason）
    reject_comment: z.string().trim().min(1).optional(),
  }),
  z.object({
    external_platform_order_id: z.number().int().positive(),
    action: z.literal("ready"),
    // 可选：打包袋数量（只是骑手端提示，>0 才传）
    pickup_bag_count: z.number().int().positive().optional(),
  }),
]);
export type MerchantUpdateBoltOrderStatusInput = z.infer<typeof MerchantUpdateBoltOrderStatusInputSchema>;

export const MerchantUpdateBoltOrderStatusResponseSchema = z.object({
  ok: z.literal(true),
  id:            z.number().int(),
  status:        z.enum(["new", "accepted", "completed", "cancelled"]),
  // true = 订单本来就是目标状态（或 Bolt 返回 304），没有改动
  noop:          z.boolean(),
  completed_at:  z.string().nullable(),
  completed_by:  z.string().nullable(),
  cancel_reason: z.string().nullable(),
  cancelled_at:  z.string().nullable(),
  cancelled_by:  z.string().nullable(),
  // 接单时选择的总制作时长（秒）；null = 不指定 / 没有
  prep_time_seconds: z.number().int().positive().nullable(),
});
export type MerchantUpdateBoltOrderStatusResponse = z.infer<typeof MerchantUpdateBoltOrderStatusResponseSchema>;

export const MerchantUpdateBoltOrderStatusErrorCodes = [
  "ORDER_NOT_FOUND",        // 404：订单不存在或门店未映射到餐厅
  "FORBIDDEN",              // 403：无 platform_order.update
  "PLATFORM_NOT_SUPPORTED", // 409：不是 Bolt 订单
  "ORDER_CANCELLED",        // 409：订单已取消
  "INVALID_STATUS",         // 409：当前状态不允许该操作（如已接单再拒单、未接单就出餐）
  "BOLT_NOT_CONFIGURED",    // 503：未配置 BOLT_FOOD_API_URL / BOLT_FOOD_INTEGRATOR_ID / BOLT_FOOD_SECRET_KEY
  "BOLT_REJECTED",          // 409：Bolt 返回 400（如订单已过接单时限、已被接受后拒单）
  "BOLT_ORDER_NOT_FOUND",   // 409：Bolt 返回 404
  "BOLT_AUTH_FAILED",       // 502：Bolt 返回 401 / 403（integrator_id / 签名密钥配置错误）
  "BOLT_RATE_LIMITED",      // 429：Bolt 限流，稍后重试
  "BOLT_UNAVAILABLE",       // 503：Bolt 超时 / 5xx，结果未确认，可重试
  "BOLT_ERROR",             // 502：其它非预期响应
  "CONFLICT_AFTER_SYNC",    // 409：Bolt 已生效但本地期间被并发修改，需人工核对
  "LOCAL_UPDATE_FAILED_AFTER_SYNC", // 500：Bolt 已生效但本地写入失败，需人工核对
] as const;
