import { z } from "zod";

// Bolt Food 推给我方的 webhook（bolt-food-new-order / bolt-food-cancel-order / bolt-food-update-order）
// 字段按 Bolt GenericClient 文档（developer.bolt.eu，Delivery v98）；只校验落库要用的字段，其余原样透传（passthrough）

// GenericPosApiPrice：discount_percent / original_value 只在有折扣时出现
export const BoltPriceSchema = z.object({
  value:            z.number(),
  currency:         z.string().optional(),
  discount_percent: z.number().nullish(),
  original_value:   z.number().nullish(),
}).passthrough();

export const BoltOptionSchema = z.object({
  name:             z.string().nullish(),
  sku:              z.string().nullish(),
  qty:              z.number().nullish(),
  unit_item_price:  z.unknown().optional(),
  total_item_price: z.unknown().optional(),
}).passthrough();

export const BoltItemSchema = z.object({
  name:             z.string(),
  sku:              z.string().nullish(),
  qty:              z.number().positive(),
  unit_item_price:  BoltPriceSchema,
  total_item_price: BoltPriceSchema.optional(),
  options:          z.array(BoltOptionSchema).nullish(),
  user_note:        z.string().nullish(),
  measure:          z.unknown().optional(),
}).passthrough();

export const BoltCustomerSchema = z.object({
  user_id:       z.string().nullish(),
  partial_name:  z.string().nullish(),
  partial_phone: z.string().nullish(),
  phone:         z.string().nullish(),
  first_name:    z.string().nullish(),
  last_name:     z.string().nullish(),
  email:         z.string().nullish(),
  vat_code:      z.string().nullish(),
  address_info:  z.object({
    address:          z.string().nullish(),
    apartment:        z.string().nullish(),
    city:             z.string().nullish(),
    country:          z.string().nullish(),
    note_for_courier: z.string().nullish(),
    postal_code:      z.string().nullish(),
  }).passthrough().nullish(),
}).passthrough();

// Receive Send New Order
export const BoltNewOrderInputSchema = z.object({
  provider_id:         z.string().min(1),
  order_id:            z.number().int(),
  order_reference_id:  z.string(),
  // delivery = Bolt 配送；pickup = 顾客自取；own_delivery = 餐厅自配送
  order_type:          z.string(),
  // regular / scheduled（预约单需联系 Bolt 开通）
  order_dispatch_type: z.string().nullish(),
  // cash / card_online
  payment_type:        z.string(),
  created_ts:          z.number(),
  created_datetime:    z.string().optional(),
  due_ts:              z.number(),
  due_datetime:        z.string().optional(),
  pick_up_ts:          z.number().nullish(),
  max_acceptance_ts:   z.number().nullish(),
  customer:            BoltCustomerSchema,
  items:               z.array(BoltItemSchema).min(1),
  total_order_price:   BoltPriceSchema,
  delivery_fee:        BoltPriceSchema.nullish(),
  small_order_fee:     BoltPriceSchema.nullish(),
  service_fee:         BoltPriceSchema.nullish(),
  user_note:           z.string().nullish(),
  order_source:        z.string().nullish(),
}).passthrough();
export type BoltNewOrderInput = z.infer<typeof BoltNewOrderInputSchema>;
export type BoltItem = z.infer<typeof BoltItemSchema>;

// Receive Cancel Order
export const BoltCancelOrderInputSchema = z.object({
  provider_id:        z.string().min(1),
  order_id:           z.number().int(),
  order_reference_id: z.string().nullish(),
  // 目前只有 payment_not_processed_by_bolt
  reject_reason:      z.string().nullish(),
}).passthrough();
export type BoltCancelOrderInput = z.infer<typeof BoltCancelOrderInputSchema>;

// Receive Order Update（只有开通预约单 / 堂食时 Bolt 才会推）
export const BoltOrderUpdateInputSchema = z.object({
  provider_id:       z.string().min(1),
  // order_paid / order_paid_partially / order_preparing
  request_type:      z.string(),
  main_order_id:     z.number().int(),
  external_order_id: z.string().nullish(),
}).passthrough();
export type BoltOrderUpdateInput = z.infer<typeof BoltOrderUpdateInputSchema>;

// 三个 webhook 的响应：成功 200 { ok: true }，Bolt 只看 HTTP 状态
export const BoltWebhookResponseSchema = z.object({
  ok:       z.literal(true),
  // 新订单：本地 external_platform_order.id；Bolt 重复推送同一订单时返回已有的 id
  order_id: z.number().int().nullable().optional(),
});
export type BoltWebhookResponse = z.infer<typeof BoltWebhookResponseSchema>;
