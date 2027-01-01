import { AllianceDomainError, assertNonNegativeInteger, assertPositiveInteger } from "./shared";

export type RatingDimension = "efficiency" | "accuracy" | "communication" | "attitude" | "requester_cooperation";

export interface RatingTemplate {
  id: string;
  dimension: RatingDimension;
  label: string;
  appliesTo: "provider" | "requester" | "both";
}

export const RATING_TEMPLATES: readonly RatingTemplate[] = [
  { id: "efficiency_on_time", dimension: "efficiency", label: "按约定时间完成", appliesTo: "provider" },
  { id: "efficiency_fast", dimension: "efficiency", label: "响应和交付速度快", appliesTo: "provider" },
  { id: "efficiency_delay_notice", dimension: "efficiency", label: "发生延迟时提前说明", appliesTo: "provider" },
  { id: "accuracy_quantity", dimension: "accuracy", label: "交付数量准确", appliesTo: "provider" },
  { id: "accuracy_order_match", dimension: "accuracy", label: "物品与订单一致", appliesTo: "provider" },
  { id: "accuracy_condition", dimension: "accuracy", label: "按订单条件交付", appliesTo: "provider" },
  { id: "communication_clear", dimension: "communication", label: "交接信息清楚", appliesTo: "both" },
  { id: "communication_response", dimension: "communication", label: "消息响应及时", appliesTo: "both" },
  { id: "attitude_cooperative", dimension: "attitude", label: "配合过程顺畅", appliesTo: "both" },
  { id: "attitude_respectful", dimension: "attitude", label: "沟通态度友好", appliesTo: "both" },
  { id: "requester_clear", dimension: "requester_cooperation", label: "需求描述清楚", appliesTo: "requester" },
  { id: "requester_acceptance", dimension: "requester_cooperation", label: "按约定完成验收", appliesTo: "requester" },
  { id: "requester_settlement", dimension: "requester_cooperation", label: "按约定完成结算", appliesTo: "requester" },
] as const;

export interface RatingSubmission {
  orderId: string;
  raterId: string;
  raterDisplayName: string;
  targetId: string;
  targetRole: "provider" | "requester";
  stars: number;
  selectedTemplateIds: readonly string[];
  createdAt?: string;
}

export interface RatingRecord extends RatingSubmission {
  id: string;
  selectedTemplates: readonly RatingTemplate[];
}

export function createRating(input: RatingSubmission): RatingRecord {
  assertPositiveInteger(input.stars, "stars");
  if (input.stars > 5) throw new AllianceDomainError("INVALID_RATING", "stars must be between 1 and 5");
  if (!input.orderId || !input.raterId || !input.targetId || !input.raterDisplayName.trim()) throw new AllianceDomainError("INVALID_RATING", "orderId, raterId, targetId and raterDisplayName are required");
  const ids = [...new Set(input.selectedTemplateIds)];
  const selectedTemplates = ids.map((id) => {
    const template = RATING_TEMPLATES.find((item) => item.id === id);
    if (!template) throw new AllianceDomainError("INVALID_RATING_TEMPLATE", `unknown rating template ${id}`);
    if (template.appliesTo !== "both" && template.appliesTo !== input.targetRole) throw new AllianceDomainError("INVALID_RATING_TEMPLATE", `${id} cannot rate ${input.targetRole}`);
    return template;
  });
  return {
    ...input,
    id: `rating_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    selectedTemplates,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}
