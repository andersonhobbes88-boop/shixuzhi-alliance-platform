import { AllianceDomainError, assertPositiveInteger, cloneJson, safeAdd, safeMultiply, type RoundingMode } from "./shared";
import { quoteService, type ServiceFeeConfig, type ServiceQuote } from "./pricing";
import { silverToPoints } from "./points-ledger";

export type SettlementMethod = "silver" | "points";
export type ProcurementOrderStatus = "draft" | "open" | "partially_assigned" | "in_progress" | "delivered" | "completed" | "cancelled";

export interface ProcurementLineInput {
  id?: string;
  itemKey: string;
  name: string;
  quantity: number;
  unitSilver: number;
  quality?: string | null;
}

export interface ProcurementLine extends ProcurementLineInput {
  id: string;
  /** 装备验收按数量计算，quality 只保留为展示字段。 */
  qualityConstraint: "none";
}

export interface OrderAssignment {
  id: string;
  lineId: string;
  providerId: string;
  quantity: number;
  deliveredQuantity: number;
  status: "assigned" | "accepted" | "delivered" | "cancelled";
}

export interface OrderClaimPolicy {
  /** 是否允许多个服务者共同交付。关闭时，首个有效服务者必须一次接取整行。 */
  allowMultipleProviders: boolean;
  /** 允许的最多服务者数量，null 表示不设上限。 */
  maxProviders: number | null;
  /** 每次接单的最低数量。 */
  minClaimQuantity: number;
}

export interface SettlementQuote {
  method: SettlementMethod;
  goodsSilver: number;
  serviceFeeSilver: number;
  serviceFeePoints: number;
  silverDue: number;
  pointsDue: number;
  warning: string;
}

export interface ProcurementOrder {
  id: string;
  orderNo: string;
  buyerId: string;
  lines: readonly ProcurementLine[];
  goodsSilver: number;
  serviceQuote: ServiceQuote;
  settlement: SettlementQuote;
  status: ProcurementOrderStatus;
  assignments: readonly OrderAssignment[];
  claimPolicy: OrderClaimPolicy;
  createdAt: string;
}

export interface ProcurementSubOrder {
  id: string;
  parentOrderId: string;
  lineId: string;
  providerId: string | null;
  quantity: number;
  itemKey: string;
  name: string;
  unitSilver: number;
}

export interface CreateOrderInput {
  id?: string;
  orderNo: string;
  buyerId: string;
  lines: readonly ProcurementLineInput[];
  settlementMethod: SettlementMethod;
  serviceFee?: ServiceFeeConfig;
  pointRounding?: RoundingMode;
  claimPolicy?: Partial<OrderClaimPolicy>;
  createdAt?: string;
}

const allowedTransitions: Record<ProcurementOrderStatus, readonly ProcurementOrderStatus[]> = {
  draft: ["open", "cancelled"],
  open: ["partially_assigned", "in_progress", "cancelled"],
  partially_assigned: ["in_progress", "cancelled"],
  in_progress: ["delivered", "cancelled"],
  delivered: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

function id(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function calculateSettlement(goodsSilver: number, serviceQuote: ServiceQuote, method: SettlementMethod, pointRounding: RoundingMode = "ceil"): SettlementQuote {
  const totalSilver = goodsSilver + serviceQuote.serviceFeeSilver;
  const totalPoints = silverToPoints(totalSilver, pointRounding).points;
  if (method === "points") {
    return { method, goodsSilver, serviceFeeSilver: serviceQuote.serviceFeeSilver, serviceFeePoints: serviceQuote.serviceFeePoints, silverDue: 0, pointsDue: totalPoints, warning: "已选择积分结算，请勿再次使用银币支付同一笔订单。" };
  }
  return { method, goodsSilver, serviceFeeSilver: serviceQuote.serviceFeeSilver, serviceFeePoints: serviceQuote.serviceFeePoints, silverDue: goodsSilver, pointsDue: serviceQuote.serviceFeePoints, warning: "银币结算用于订单物资，平台服务费按积分结算。" };
}

export function createProcurementOrder(input: CreateOrderInput): ProcurementOrder {
  if (!input.orderNo.trim() || !input.buyerId.trim()) throw new AllianceDomainError("INVALID_ORDER", "orderNo and buyerId are required");
  if (!input.lines.length) throw new AllianceDomainError("INVALID_ORDER", "at least one procurement line is required");
  const claimPolicy: OrderClaimPolicy = {
    allowMultipleProviders: input.claimPolicy?.allowMultipleProviders ?? true,
    maxProviders: input.claimPolicy?.maxProviders ?? null,
    minClaimQuantity: input.claimPolicy?.minClaimQuantity ?? 1,
  };
  if (!Number.isSafeInteger(claimPolicy.minClaimQuantity) || claimPolicy.minClaimQuantity <= 0) throw new AllianceDomainError("INVALID_CLAIM_POLICY", "minClaimQuantity must be a positive integer");
  if (claimPolicy.maxProviders !== null && (!Number.isSafeInteger(claimPolicy.maxProviders) || claimPolicy.maxProviders <= 0)) throw new AllianceDomainError("INVALID_CLAIM_POLICY", "maxProviders must be a positive integer or null");
  if (!claimPolicy.allowMultipleProviders && claimPolicy.maxProviders !== null && claimPolicy.maxProviders !== 1) throw new AllianceDomainError("INVALID_CLAIM_POLICY", "single-provider orders cannot set maxProviders above 1");
  const seenLineIds = new Set<string>();
  const lines = input.lines.map((line, index) => {
    assertPositiveInteger(line.quantity, `lines[${index}].quantity`);
    if (!line.itemKey.trim() || !line.name.trim()) throw new AllianceDomainError("INVALID_ORDER", `lines[${index}] itemKey and name are required`);
    if (!Number.isSafeInteger(line.unitSilver) || line.unitSilver < 0) throw new AllianceDomainError("INVALID_ORDER", `lines[${index}].unitSilver must be non-negative`);
    const lineId = line.id?.trim() || id("line");
    if (seenLineIds.has(lineId)) throw new AllianceDomainError("DUPLICATE_LINE_ID", `duplicate line id ${lineId}`);
    seenLineIds.add(lineId);
    return { ...line, id: lineId, qualityConstraint: "none" as const };
  });
  if (lines.some((line) => line.quantity < claimPolicy.minClaimQuantity)) {
    throw new AllianceDomainError("INVALID_CLAIM_POLICY", "minClaimQuantity cannot exceed any procurement line quantity");
  }
  const goodsSilver = lines.reduce((sum, line) => safeAdd(sum, safeMultiply(line.quantity, line.unitSilver, "order line silver value"), "order total silver value"), 0);
  const serviceQuote = quoteService(goodsSilver, input.serviceFee);
  return {
    id: input.id ?? id("order"),
    orderNo: input.orderNo,
    buyerId: input.buyerId,
    lines,
    goodsSilver,
    serviceQuote,
    settlement: calculateSettlement(goodsSilver, serviceQuote, input.settlementMethod, input.pointRounding ?? "ceil"),
    status: "open",
    assignments: [],
    claimPolicy,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}

export function transitionOrder(order: ProcurementOrder, nextStatus: ProcurementOrderStatus): ProcurementOrder {
  if (!allowedTransitions[order.status].includes(nextStatus)) throw new AllianceDomainError("INVALID_ORDER_TRANSITION", `${order.status} cannot transition to ${nextStatus}`);
  return { ...order, status: nextStatus };
}

export function splitProcurementLine(order: ProcurementOrder, lineId: string, quantities: readonly number[]): readonly ProcurementSubOrder[] {
  const line = order.lines.find((item) => item.id === lineId);
  if (!line) throw new AllianceDomainError("LINE_NOT_FOUND", lineId);
  if (!quantities.length) throw new AllianceDomainError("INVALID_SPLIT", "at least one split quantity is required");
  const total = quantities.reduce((sum, quantity) => sum + quantity, 0);
  if (quantities.some((quantity) => !Number.isSafeInteger(quantity) || quantity <= 0) || total > line.quantity) throw new AllianceDomainError("INVALID_SPLIT", "split quantities must be positive and cannot exceed the requested quantity");
  return quantities.map((quantity) => ({ id: id("sub"), parentOrderId: order.id, lineId: line.id, providerId: null, quantity, itemKey: line.itemKey, name: line.name, unitSilver: line.unitSilver }));
}

export function claimProcurementQuantity(order: ProcurementOrder, input: { lineId: string; providerId: string; quantity: number }): ProcurementOrder {
  assertPositiveInteger(input.quantity, "quantity");
  const line = order.lines.find((item) => item.id === input.lineId);
  if (!line) throw new AllianceDomainError("LINE_NOT_FOUND", input.lineId);
  if (!input.providerId.trim()) throw new AllianceDomainError("INVALID_PROVIDER", "providerId is required");
  if (!["open", "partially_assigned"].includes(order.status)) throw new AllianceDomainError("ORDER_NOT_OPEN", `cannot claim in ${order.status}`);
  const claimed = order.assignments.filter((assignment) => assignment.lineId === input.lineId && assignment.status !== "cancelled").reduce((sum, assignment) => sum + assignment.quantity, 0);
  const remaining = line.quantity - claimed;
  if (input.quantity > remaining) throw new AllianceDomainError("OVER_CLAIM", `line ${line.id} has ${remaining} remaining`);
  if (input.quantity < order.claimPolicy.minClaimQuantity) throw new AllianceDomainError("BELOW_MIN_CLAIM", `minimum claim quantity is ${order.claimPolicy.minClaimQuantity}`);
  const activeAssignments = order.assignments.filter((assignment) => assignment.status !== "cancelled");
  const providerIds = new Set(activeAssignments.map((assignment) => assignment.providerId));
  if (!order.claimPolicy.allowMultipleProviders && providerIds.size > 0 && !providerIds.has(input.providerId)) throw new AllianceDomainError("MULTI_PROVIDER_DISABLED", "this order only allows one service provider");
  if (!order.claimPolicy.allowMultipleProviders && providerIds.size === 0 && input.quantity !== remaining) throw new AllianceDomainError("FULL_LINE_REQUIRED", "single-provider orders require taking the remaining quantity");
  if (order.claimPolicy.maxProviders !== null && !providerIds.has(input.providerId) && providerIds.size >= order.claimPolicy.maxProviders) throw new AllianceDomainError("PROVIDER_LIMIT_REACHED", `maximum providers is ${order.claimPolicy.maxProviders}`);
  const assignment: OrderAssignment = { id: id("assign"), lineId: line.id, providerId: input.providerId, quantity: input.quantity, deliveredQuantity: 0, status: "assigned" };
  const assignments = [...order.assignments, assignment];
  const assignedAll = order.lines.every((item) => assignments.filter((row) => row.lineId === item.id && row.status !== "cancelled").reduce((sum, row) => sum + row.quantity, 0) >= item.quantity);
  return { ...order, assignments, status: assignedAll ? "in_progress" : "partially_assigned" };
}

export function recordProcurementDelivery(order: ProcurementOrder, assignmentId: string, quantity: number): ProcurementOrder {
  assertPositiveInteger(quantity, "quantity");
  // 交付只能发生在已接单的订单上。取消、已交付、已完成和草稿订单都必须保持终态，
  // 否则一个旧的 assignmentId 可能把已取消订单重新推进到 in_progress/delivered。
  if (!(order.status === "partially_assigned" || order.status === "in_progress")) {
    throw new AllianceDomainError("ORDER_NOT_IN_PROGRESS", `cannot deliver in ${order.status}`);
  }
  const assignment = order.assignments.find((row) => row.id === assignmentId);
  if (!assignment || assignment.status === "cancelled") throw new AllianceDomainError("ASSIGNMENT_NOT_FOUND", assignmentId);
  if (assignment.deliveredQuantity + quantity > assignment.quantity) throw new AllianceDomainError("OVER_DELIVERY", "delivered quantity cannot exceed assignment quantity");
  const assignments = order.assignments.map((row) => row.id === assignmentId ? { ...row, deliveredQuantity: row.deliveredQuantity + quantity, status: row.deliveredQuantity + quantity === row.quantity ? "delivered" as const : "accepted" as const } : row);
  const allDelivered = order.lines.every((line) => {
    const requested = line.quantity;
    const delivered = assignments.filter((row) => row.lineId === line.id && row.status !== "cancelled").reduce((sum, row) => sum + row.deliveredQuantity, 0);
    return delivered >= requested;
  });
  return { ...order, assignments, status: allDelivered ? "delivered" : "in_progress" };
}

export function completeProcurementOrder(order: ProcurementOrder): ProcurementOrder {
  if (order.status !== "delivered") throw new AllianceDomainError("ORDER_NOT_DELIVERED", "all quantities must be delivered before completion");
  return transitionOrder(order, "completed");
}

export function cancelProcurementOrder(order: ProcurementOrder): ProcurementOrder {
  return transitionOrder(order, "cancelled");
}

export function cloneOrder(order: ProcurementOrder): ProcurementOrder {
  return cloneJson(order);
}
