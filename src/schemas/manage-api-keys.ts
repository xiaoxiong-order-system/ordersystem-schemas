// manage-api-keys — 平台管理员管理外部平台及其 API key（函数目录 / 平台 / key / 可调用函数 / 可操作餐厅）
//
// Method: POST /functions/v1/manage-api-keys
// 调用方: 管理端（商家后台的平台管理员）
// 认证: 需要登录且是平台管理员（public.user_role 关联 role.name='admin'），否则 403；所有 action 都要求 admin
//
// 非显而易见的行为：
// 1. key 分两种（`key_type`，创建后不能改）：
//    - secret（`osk_`，默认）：只能放服务端。明文只在 `create_key` 的响应里返回一次（`api_key` 字段），
//      数据库只存 SHA-256 哈希，之后无法再取回。
//    - publishable（`opk_`）：可以放进网页。明文存库，`list` 等响应的 `public_key` 随时可查看；
//      受网址白名单（`origins`）和限流（`rate_limit_per_minute`，按 key + IP）约束。
// 2. api_key 故意不挂 tr_set_updated_at（verify_api_key 每分钟会写 last_used_at），
//    所以对 key 的任何配置修改（update_key / set_key_functions / set_key_restaurants / set_key_origins / revoke_key）
//    都由本函数手动写 updated_at；api_client 的 updated_at 由触发器维护。
// 3. `set_key_functions` / `set_key_restaurants` / `set_key_origins` 是整体替换（PUT 语义）：先删掉不在新列表里的，
//    再补上新增的，中间态只会是新旧列表的交集，不会出现权限超出新旧任一列表的窗口。
// 4. 已吊销（revoked_at 非空）的 key 不可再修改，返回 409；吊销不可恢复，需要时重新生成。
// 5. key 只能授权函数目录（api_function）里登记过的函数：`create_key` / `set_key_functions`
//    里有未登记的函数名返回 400。目录里 enable=false 的函数可以授权，但校验时不生效，重新开放后自动恢复。
//    目录不删行，停止开放用 `update_function` 把 enable 设为 false。
// 6. publishable key 只能授权 allow_publishable=true 的函数，否则 400。之后把函数的 allow_publishable 关掉，
//    已有授权保留但立即不生效。
// 7. `origins` / `rate_limit_per_minute` / `allow_client_url` 只用于 publishable key，对 secret key 传了返回 400。
//    餐厅范围（all / listed）两种 key 都可选，由管理员判断，接口不限制。
// 8. 按函数管理网址白名单（与上面 key 的 `origins` 无关，前端不需要带 key）：网址清单（*_origin）每个网址只存一份，
//    与函数多对多绑定。`set_function_origins` 整体替换一个函数的绑定，`update_function_origin` 只启用 / 停用一个绑定。
//    改网址后所有绑定的函数同时生效；还有绑定（含已停用）的网址不能删除，返回 409。
//    `origin_mode = enforce` 且没有启用的绑定、`allow_client_url` 也没开时，所有网址都被拒绝。
//    只有代码接入了 check_function_origin 的函数才会真正检查。
//
// 成功响应（200）：
// - `list`                → `{ clients: ApiClientWithKeys[] }`
// - `list_functions`      → `{ functions: ApiFunction[] }`（按 name 升序，含各函数绑定的网址）
// - `create_function` / `update_function` / `set_function_origins` / `update_function_origin` → `{ function: ApiFunction }`
// - `list_origins`        → `{ origins: ApiOrigin[] }`（按 id 升序，含各网址绑定的函数）
// - `create_origin` / `update_origin` → `{ origin: ApiOrigin }`
// - `delete_origin`       → `{ success: true }`
// - `create_client` / `update_client` → `{ client: ApiClient }`
// - `create_key`          → `{ key: ApiKeySummary, api_key: string }`（明文仅此一次）
// - `update_key` / `set_key_functions` / `set_key_restaurants` / `set_key_origins` / `revoke_key` → `{ key: ApiKeySummary }`
// 错误码：400（校验失败 / 餐厅不存在 / 绑定的网址不存在 / 函数未登记 / 函数不允许 publishable key / secret key 传了 publishable 专用字段）/ 401（未登录）/ 403（非管理员）/
// 404（function / client / key / origin 或绑定不存在）/ 409（函数名、调用方名或网址重复 / key 已吊销 / 网址还有函数在用）/ 500（数据库错误）

import { z } from "zod";

const FunctionNameSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be an edge function directory name");
const RestaurantScopeSchema = z.enum(["all", "listed"]);
const KeyTypeSchema = z.enum(["secret", "publishable"]);
// off = 不检查；log = 只记录不拦截；enforce = 不在名单里就拒绝
const OriginModeSchema = z.enum(["off", "log", "enforce"]);

// 网址白名单的一项：协议://域名[:端口]，或子域名通配 https://*.example.com（不含 example.com 本身）。
// 自动去首尾空格、转小写、去结尾斜杠和默认端口（浏览器的 Origin 不带默认端口）；带路径的拒绝。
// 正则与数据库约束 api_key_origin_origin_check、api_origin_origin_check 一致
const OriginSchema = z.string()
  .transform((v) =>
    v.trim().toLowerCase().replace(/\/$/, "").replace(/^(https:\/\/.*):443$/, "$1").replace(/^(http:\/\/.*):80$/, "$1")
  )
  .pipe(z.string().regex(
    /^https?:\/\/([a-z0-9]([a-z0-9.-]*[a-z0-9])?|\*(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?){2,})(:[0-9]{1,5})?$/,
    "must be an origin like https://example.com or https://*.example.com, without a path",
  ));
// 上限与数据库约束 api_key_rate_limit_check 一致
const RateLimitSchema = z.number().int().min(1).max(1000);
export const DEFAULT_RATE_LIMIT_PER_MINUTE = 300;

export const ManageApiKeysInputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({ action: z.literal("list_functions") }),
  z.object({
    action: z.literal("create_function"),
    name: FunctionNameSchema,
    description: z.string().nullable().optional(),
    enable: z.boolean().optional(),
    // 默认 false；true = publishable key 也可以调用
    allow_publishable: z.boolean().optional(),
    // 默认 true；false = 不需要 key 的公开函数（只用网址白名单管理的函数传 false）
    require_key: z.boolean().optional(),
    // 默认 off
    origin_mode: OriginModeSchema.optional(),
    // 默认 false；true = 所有餐厅的 client_url 自动算进本函数的网址白名单，只给顾客端函数打开
    allow_client_url: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("update_function"),
    function_id: z.number().int().positive(),
    description: z.string().nullable().optional(),
    enable: z.boolean().optional(),
    allow_publishable: z.boolean().optional(),
    require_key: z.boolean().optional(),
    origin_mode: OriginModeSchema.optional(),
    allow_client_url: z.boolean().optional(),
  }),
  // 整体替换：不在列表里的绑定会解除；[] = 解除全部
  z.object({
    action: z.literal("set_function_origins"),
    function_id: z.number().int().positive(),
    origins: z.array(z.object({
      origin_id: z.number().int().positive(),
      // 必填，避免漏传时把已停用的绑定重新打开
      enable: z.boolean(),
    })).refine(
      (list) => new Set(list.map((o) => o.origin_id)).size === list.length,
      "origin_id must be unique",
    ),
  }),
  z.object({
    action: z.literal("update_function_origin"),
    function_id: z.number().int().positive(),
    origin_id: z.number().int().positive(),
    enable: z.boolean(),
  }),
  z.object({ action: z.literal("list_origins") }),
  z.object({
    action: z.literal("create_origin"),
    name: z.string().trim().min(1),
    origin: OriginSchema,
  }),
  z.object({
    action: z.literal("update_origin"),
    origin_id: z.number().int().positive(),
    name: z.string().trim().min(1).optional(),
    origin: OriginSchema.optional(),
  }),
  z.object({
    action: z.literal("delete_origin"),
    origin_id: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("create_client"),
    name: z.string().trim().min(1),
    description: z.string().nullable().optional(),
    enable: z.boolean().optional(),
    // external_platform.code；不传或 null = 调用方不属于任何第三方平台（公司 / 个人）
    platform: z.string().min(1).nullable().optional(),
  }),
  z.object({
    action: z.literal("update_client"),
    client_id: z.number().int().positive(),
    name: z.string().trim().min(1).optional(),
    description: z.string().nullable().optional(),
    enable: z.boolean().optional(),
    platform: z.string().min(1).nullable().optional(),
  }),
  z.object({
    action: z.literal("create_key"),
    client_id: z.number().int().positive(),
    key_type: KeyTypeSchema.default("secret"),
    name: z.string().nullable().optional(),
    restaurant_scope: RestaurantScopeSchema.default("listed"),
    expires_at: z.string().datetime({ offset: true }).nullable().optional(),
    function_names: z.array(FunctionNameSchema).default([]),
    restaurant_ids: z.array(z.number().int().positive()).default([]),
    // 以下三项只用于 publishable key；不传时 origins = []（所有网址都拒绝）、限流 300、allow_client_url = false
    origins: z.array(OriginSchema).optional(),
    rate_limit_per_minute: RateLimitSchema.optional(),
    allow_client_url: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("update_key"),
    key_id: z.number().int().positive(),
    name: z.string().nullable().optional(),
    enable: z.boolean().optional(),
    restaurant_scope: RestaurantScopeSchema.optional(),
    expires_at: z.string().datetime({ offset: true }).nullable().optional(),
    // 只用于 publishable key
    rate_limit_per_minute: RateLimitSchema.optional(),
    allow_client_url: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("set_key_functions"),
    key_id: z.number().int().positive(),
    function_names: z.array(FunctionNameSchema),
  }),
  z.object({
    action: z.literal("set_key_restaurants"),
    key_id: z.number().int().positive(),
    restaurant_ids: z.array(z.number().int().positive()),
  }),
  z.object({
    action: z.literal("set_key_origins"),
    key_id: z.number().int().positive(),
    origins: z.array(OriginSchema),
  }),
  z.object({
    action: z.literal("revoke_key"),
    key_id: z.number().int().positive(),
  }),
]);
export type ManageApiKeysInput = z.infer<typeof ManageApiKeysInputSchema>;

export const ApiFunctionSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  enable: z.boolean(),
  allow_publishable: z.boolean(),
  require_key: z.boolean(),
  origin_mode: OriginModeSchema,
  allow_client_url: z.boolean(),
  created_by: z.string().nullable(),
  created_at: z.string(),
  // 只改绑定（set_function_origins / update_function_origin）时不变
  updated_at: z.string(),
  // 绑定的网址，按 origin_id 升序；enable = false 表示该绑定已停用
  origins: z.array(z.object({
    origin_id: z.number().int(),
    name: z.string(),
    origin: z.string(),
    enable: z.boolean(),
  })),
});
export type ApiFunction = z.infer<typeof ApiFunctionSchema>;

export const ApiOriginSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  origin: z.string(),
  created_at: z.string(),
  // 绑定的函数，按函数名升序
  functions: z.array(z.object({
    function_id: z.number().int(),
    name: z.string(),
    enable: z.boolean(),
  })),
});
export type ApiOrigin = z.infer<typeof ApiOriginSchema>;

export const ApiClientSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  enable: z.boolean(),
  platform: z.string().nullable(),
  created_by: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type ApiClient = z.infer<typeof ApiClientSchema>;

// 不含 key_hash：哈希不下发到前端
export const ApiKeySummarySchema = z.object({
  id: z.number().int(),
  client_id: z.number().int(),
  name: z.string().nullable(),
  key_type: KeyTypeSchema,
  key_prefix: z.string(),
  // publishable key 的明文，可随时查看；secret 恒为 null
  public_key: z.string().nullable(),
  // secret 恒为 null
  rate_limit_per_minute: z.number().int().nullable(),
  // true = 餐厅范围内各餐厅的 restaurant_information.client_url 自动算进网址白名单；secret 恒为 false
  allow_client_url: z.boolean(),
  restaurant_scope: RestaurantScopeSchema,
  enable: z.boolean(),
  expires_at: z.string().nullable(),
  revoked_at: z.string().nullable(),
  last_used_at: z.string().nullable(),
  created_by: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  function_names: z.array(z.string()),
  restaurant_ids: z.array(z.number().int()),
  // secret 恒为 []
  origins: z.array(z.string()),
});
export type ApiKeySummary = z.infer<typeof ApiKeySummarySchema>;

export const ApiClientWithKeysSchema = ApiClientSchema.extend({
  keys: z.array(ApiKeySummarySchema),
});
export type ApiClientWithKeys = z.infer<typeof ApiClientWithKeysSchema>;
