import { z } from "zod";

// ai-recognize-dishes — 上传菜单 / 菜品图片，AI 识别后返回菜品数据（只识别，不写库）
//
// Method: POST /functions/v1/ai-recognize-dishes（multipart/form-data）
//   restaurant_id  必填，整数
//   files          必填，1–5 张图片（同名字段重复传），JPEG / PNG / WebP，单张 ≤ 5 MB
// 调用方: 管理端
// 认证: 登录态 + dish.create（平台 admin 直通）
//
// 返回结构尽量对齐 import-dishes；人工核对后再导入。导入前必须：
//   - 补上 sku（null 时）和 language_code（null 时）
//   - 去掉 needs_review（import-dishes 是严格模式，多余字段会 400）

export const AI_RECOGNIZE_DISHES_MAX_FILES = 5;
export const AI_RECOGNIZE_DISHES_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const AI_RECOGNIZE_DISHES_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export const RecognizedTextSchema = z.object({
  language_code: z.string().nullable(),   // null = 图上的语言没在该餐厅启用，需人工选择
  text:          z.string(),
});

export const RecognizedDishSchema = z.object({
  sku:           z.string().nullable(),   // 图上印的菜号；没有则为 null
  names:         z.array(RecognizedTextSchema),
  descriptions:  z.array(RecognizedTextSchema),
  category_text: z.string().optional(),   // 对应 categories[].text；图上没有分类时不返回
  prices: z.array(z.object({              // 图上没有价格或看不清时为空数组
    sale_channel: z.string(),             // 固定 dinein
    price:        z.number(),
  })),
  needs_review:  z.boolean(),             // true = 有看不清 / 缺价格 / 菜号重复等情况，需重点核对
});

export const AiRecognizeDishesResponseSchema = z.object({
  categories: z.array(z.object({
    text:  z.string(),
    names: z.array(RecognizedTextSchema),
  })),
  dishes: z.array(RecognizedDishSchema),  // 图上没有菜品时为空数组
});

export type RecognizedText = z.infer<typeof RecognizedTextSchema>;
export type RecognizedDish = z.infer<typeof RecognizedDishSchema>;
export type AiRecognizeDishesResponse = z.infer<typeof AiRecognizeDishesResponseSchema>;
