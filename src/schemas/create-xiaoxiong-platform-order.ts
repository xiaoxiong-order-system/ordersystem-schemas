import { z } from "zod";

// Xiaoxiong 平台下单落地到 external_platform_order（platform = 'xiaoxiong'）。
// 订单号由调用方（Xiaoxiong 平台）传 platform_order_id，必填；价格以平台传的为准，SaaS 不重新计价。

const XiaoxiongPlatformOrderItemSchema = z.object({
  // 本店菜品 SKU（dish.dish_sku）；打印时按它匹配菜品分配打印机，选填
  sku: z.string().nullable().optional(),
  name: z.string().min(1),
  quantity: z.number().int().positive(),
  // 原价（单价，打折前）
  original_price: z.number().nonnegative(),
  // 现价（单价，打折后实付）；total_price 不传时按 Σ price × quantity 计算
  price: z.number().nonnegative(),
  // 折扣百分比 0–100，如 20 表示减去原价 20%；不传 / null 表示无折扣
  discount: z.number().min(0).max(100).nullable().optional(),
  // 规格 / 可选配料 / 过敏原等原始属性，原样存 properties
  properties: z.unknown().optional(),
});

export const CreateXiaoxiongPlatformOrderInputSchema = z.object({
  // 平台自己的订单号，去掉首尾空格后 1–64 位；platform = 'xiaoxiong' 下所有餐厅唯一，重复提交不会重复建单
  platform_order_id: z.string().trim().min(1).max(64),
  // 门店取餐号（短号，给店员叫号 / 小票展示），由平台生成，原样保存（保留前导零）；去掉首尾空格后 1–64 位。
  // 选填，不传 / null 时沿用 platform_order_id
  platform_order_name: z.string().trim().min(1).max(64).nullable().optional(),
  restaurant_id: z.number().int().positive(),
  fulfillment_type: z.enum(["pickup", "delivery"]),
  payment_status: z.enum(["unpaid", "paid"]).optional(),
  // 支付渠道：in_store 到店付款 / online 线上支付；选填，不传存 NULL
  payment_channel: z.enum(["in_store", "online"]).nullable().optional(),
  // 支付方式：payment_type 表的 code（cash / card / mbway ...）；选填，不存在的 code 返回 400 INVALID_PAYMENT_TYPE
  payment_type: z.string().trim().min(1).max(32).nullable().optional(),
  contact_name: z.string().nullable().optional(),
  contact_phone: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  postal_code: z.string().nullable().optional(),
  // 取餐时间，ISO 8601 带时区；自取单必填
  pickup_time: z.string().datetime({ offset: true }).nullable().optional(),
  // 预计送达时间，ISO 8601 带时区；仅配送单
  delivery_time: z.string().datetime({ offset: true }).nullable().optional(),
  // 订单备注（过敏原等写在这里或 items[].properties）
  note: z.string().nullable().optional(),
  // 不传默认 EUR
  currency: z.string().length(3).optional(),
  // 不传时按 items 的 price * quantity 求和；传了以调用方为准（可含配送费 / 整单折扣）
  total_price: z.number().nonnegative().optional(),
  items: z.array(XiaoxiongPlatformOrderItemSchema).min(1),
}).superRefine((v, ctx) => {
  if (v.fulfillment_type === "pickup" && !v.pickup_time) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["pickup_time"], message: "pickup_time is required for pickup" });
  }
  if (v.fulfillment_type === "delivery" && !v.address) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["address"], message: "address is required for delivery" });
  }
});
export type CreateXiaoxiongPlatformOrderInput = z.infer<typeof CreateXiaoxiongPlatformOrderInputSchema>;

export const CreateXiaoxiongPlatformOrderResponseSchema = z.object({
  ok: z.literal(true),
  order_id: z.number().int(),
  // 调用方传入的订单号（去掉首尾空格后）
  platform_order_id: z.string(),
  // 调用方传入的取餐号；没传时与 platform_order_id 同值
  platform_order_name: z.string(),
  restaurant_id: z.number().int(),
  total_price: z.number(),
  status: z.string(),
});
export type CreateXiaoxiongPlatformOrderResponse = z.infer<typeof CreateXiaoxiongPlatformOrderResponseSchema>;
