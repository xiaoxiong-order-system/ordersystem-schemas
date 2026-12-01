import { z } from "zod";

// import-dishes — 批量导入（新建）普通菜品
//
// Method: POST /functions/v1/import-dishes
// 调用方: 通用（管理端批量导入 / 外部系统用 API key）
// 认证: API key（请求头 api-key，须授权本函数 + 该餐厅）或登录态（平台 admin / 本餐厅 dish.create /
//       跨餐厅家族 dish.create + dish.cross_restaurant），见 _shared/apiKeyOrPermission.ts
//
// 规则：
//   - 只新建：任一 SKU 在该餐厅已存在 → 整批 409，不覆盖
//   - 整批一个事务：任何一道失败全部不写
//   - 分类 / 标签可按 id 或名称（text）引用已有记录；找不到 → 422，不自动创建
//   - 例外：顶层 categories / view_tags 显式声明的分类、菜单分区（view 标签）会在同一事务里创建
//     （同名已存在则复用，不改其名称），菜品可按 text 引用它们。新建分区的排序按声明 weight，
//     不给则排到现有分区最后
//   - image 只收本项目 dish-images 桶的公开地址（先用 upload-image 上传）
//   - 单次最多 300 道
//   - 不支持：分时段覆盖价、定制菜（custom_dish）、菜品组（dish_group）

export const IMPORT_DISHES_MAX = 300;

const text = (max: number) => z.string().trim().min(1).max(max);

// 按 id 或名称引用已有记录（二选一）
const RefSchema = z.union([
  z.object({ id: z.number().int().positive() }).strict(),
  z.object({ text: text(100) }).strict(),
]);

const ViewTagRefSchema = z.union([
  z.object({ id: z.number().int().positive(), weight: z.number().int().optional() }).strict(),
  z.object({ text: text(100), weight: z.number().int().optional() }).strict(),
]);

const MultilinguaSchema = z.object({
  language_code: z.string().trim().min(2).max(10),
  text:          text(1000),
}).strict();

const uniqueBy = <T>(key: (v: T) => string, message: string) =>
  (arr: T[], ctx: z.RefinementCtx) => {
    const seen = new Set<string>();
    arr.forEach((v, i) => {
      const k = key(v);
      if (seen.has(k)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [i], message: `${message}: ${k}` });
      seen.add(k);
    });
  };

const PriceRowSchema = z.object({
  sale_channel: text(40),
  price:        z.number().finite().min(0),                    // 0 = 明确 0 元
  discount:     z.number().finite().min(0).max(100).nullable().optional(),   // 百分比
}).strict();

const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const SaleTimeSchema = z.object({
  weekday:    z.enum(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "holiday"]),
  start_time: z.string().regex(TIME, "Expected HH:MM or HH:MM:SS"),
  end_time:   z.string().regex(TIME, "Expected HH:MM or HH:MM:SS"),
  enable:     z.boolean().optional(),
}).strict();

const limit = z.number().int().min(0).nullable().optional();   // null / 不传 = 不限购；0 = 不能点

export const ImportDishSchema = z.object({
  sku:          text(64),
  status:       text(32).optional(),                            // 不传 = draft
  names:        z.array(MultilinguaSchema).min(1).max(20)
                  .superRefine(uniqueBy((v) => v.language_code, "Duplicate language_code")),
  descriptions: z.array(MultilinguaSchema).max(20)
                  .superRefine(uniqueBy((v) => v.language_code, "Duplicate language_code")).optional(),
  // 分类：category_id 与 category_text 二选一（都不传 = 无分类）；category_text 可引用库里已有的或顶层 categories 声明的
  category_id:   z.number().int().positive().optional(),
  category_text: text(100).optional(),
  // 基准价；某渠道不传 = 该渠道未定价
  prices:        z.array(PriceRowSchema).max(20)
                   .superRefine(uniqueBy((v) => v.sale_channel, "Duplicate sale_channel")).optional(),
  // 可售渠道；不传 = 取 prices 里出现过的渠道
  sale_channels: z.array(text(40)).max(20)
                   .superRefine(uniqueBy((v) => v, "Duplicate sale_channel")).optional(),
  order_limit:   limit,
  table_limit:   limit,
  tax_rate:      text(32).optional(),                           // 不传 = intermediate
  print_text:    z.string().trim().max(200).optional(),
  image:         z.string().trim().url().max(1000).optional(),
  tags: z.object({
    print:    z.array(RefSchema).max(50).optional(),
    allergen: z.array(RefSchema).max(50).optional(),
    property: z.array(RefSchema).max(50).optional(),
  }).strict().optional(),
  // view 标签（菜单分区）：每个可售渠道各写一行 view_sort；text 可引用库里已有的或顶层 view_tags 声明的；
  // weight 是菜在该分区里的排序
  view_tags:  z.array(ViewTagRefSchema).max(50).optional(),
  // 售卖时间窗口；不传 = 全天可售
  sale_times: z.array(SaleTimeSchema).max(100).optional(),
}).strict().refine((v) => !(v.category_id !== undefined && v.category_text !== undefined), {
  message: "category_id and category_text are mutually exclusive",
  path: ["category_id"],
});

export type ImportDish = z.infer<typeof ImportDishSchema>;

const NamesSchema = z.array(MultilinguaSchema).max(20)
  .superRefine(uniqueBy((v) => v.language_code, "Duplicate language_code"));

// 显式声明要建的分类（同名已存在则复用）
export const ImportCategorySchema = z.object({
  text:   text(100),
  enable: z.boolean().optional(),          // 新建时生效，默认 true
  names:  NamesSchema.optional(),          // 新建时生效
}).strict();

// 显式声明要建的菜单分区（view 标签，同名已存在则复用）
export const ImportViewTagSchema = z.object({
  text:   text(100),
  weight: z.number().int().optional(),     // 新建时生效：分区在菜单里的排序；不给 = 排到最后
  names:  NamesSchema.optional(),          // 新建时生效
}).strict();

export const ImportDishesInputSchema = z.object({
  restaurant_id: z.number().int().positive(),
  categories: z.array(ImportCategorySchema).max(100)
    .superRefine(uniqueBy((v) => v.text, "Duplicate category text")).optional(),
  view_tags: z.array(ImportViewTagSchema).max(100)
    .superRefine(uniqueBy((v) => v.text, "Duplicate view tag text")).optional(),
  dishes: z.array(ImportDishSchema).min(1).max(IMPORT_DISHES_MAX)
    .superRefine(uniqueBy((v) => v.sku, "Duplicate sku in request")),
}).strict();

export type ImportDishesInput = z.infer<typeof ImportDishesInputSchema>;

// 声明的分类 / 分区的处理结果
const DeclaredResultSchema = z.object({
  text:    z.string(),
  id:      z.number().int(),
  created: z.boolean(),          // true = 本次新建；false = 同名已存在，复用
});

// 201
export const ImportDishesResponseSchema = z.object({
  created: z.number().int(),
  dishes:  z.array(z.object({
    index:   z.number().int(),     // 在请求 dishes 数组里的下标
    sku:     z.string(),
    dish_id: z.number().int(),
  })),
  categories: z.array(DeclaredResultSchema),
  view_tags:  z.array(DeclaredResultSchema),
});

export type ImportDishesResponse = z.infer<typeof ImportDishesResponseSchema>;

// 400 / 409 / 422 的 details 每项
export const ImportDishesErrorDetailSchema = z.object({
  index:  z.number().int().nullable(),   // 对应 dishes 下标；无法定位到单道菜时为 null
  sku:    z.string().nullable(),
  field:  z.string().nullable(),          // 如 "tags.allergen[0]"、"category_text"
  reason: z.string(),
});

export type ImportDishesErrorDetail = z.infer<typeof ImportDishesErrorDetailSchema>;
