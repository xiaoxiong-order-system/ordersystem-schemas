/**
 * POST eats-feedback. Eats Worker only, independent Bearer, no browser origin.
 * A v4 receipt identifies one submission. Store is self-reported, never proof.
 * Returns {saved:true,key} (201, replay 200); 409 conflicting payload.
 * Platform admin uses Supabase user JWT for report/photo/verify/revoke.
 * No order/consumption confirmation is accepted.
 */
import { z } from "zod";
const key = z.string().regex(
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
);
const shared = {
  key,
  consent: z.literal("feedback-v1"),
  lang: z.enum(["zh", "pt", "en"]),
  dish: z.enum([
    "sushi",
    "dal",
    "ramen",
    "chinese",
    "pizza",
    "tacos",
    "burger",
    "frango",
    "kebab",
    "poke",
  ]),
  store: z.enum([
    "sc-1600-056",
    "sc-2750-421",
    "sc-2800-648",
    "sc-1990-083",
    "sc-1900-254",
    "sc-1350-066",
    "sc-2700-003",
    "sc-3030-329",
    "sc-2900-285",
    "sc-2780-210",
    "sc-2675-690",
  ]).optional(),
  note: z.string().max(500).refine((v) => v.trim().length > 0).optional(),
};
const intent = z.enum(["yes", "maybe", "no"]);
export const EatsSubmission = z.discriminatedUnion("role", [
  z.object({
    ...shared,
    role: z.literal("diner"),
    experience: z.enum(["menu", "tasted"]),
    buy: intent,
    appeal: intent.optional(),
    price: z.enum(["low", "fair", "high"]).optional(),
    portion: z.enum(["small", "right", "large"]).optional(),
    ingredients: z.enum(["add", "keep", "remove"]).optional(),
    photo: z.string().max(160000).regex(/^\/9j\/[a-zA-Z0-9+/]+=*$/).optional(),
  }).strict(),
  z.object({
    ...shared,
    role: z.literal("chef"),
    accept: intent,
    difficulty: z.enum(["easy", "medium", "hard"]).optional(),
    prep: z.enum(["ready", "some", "missing"]).optional(),
    day: z.enum(["profit", "thin", "loss"]).optional(),
    night: z.enum(["yes", "adjust", "no"]).optional(),
    minutes: z.number().int().min(1).max(1440).optional(),
    cents: z.number().int().min(0).max(99999).optional(),
  }).strict(),
]);
export const EatsAdmin = z.discriminatedUnion("op", [
  z.object({ op: z.literal("report") }).strict(),
  z.object({ op: z.literal("photo"), key }).strict(),
  z.object({
    op: z.literal("verify"),
    key,
    employee: z.string().uuid(),
    proof: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/),
  }).strict(),
  z.object({ op: z.literal("revoke"), key }).strict(),
]);
