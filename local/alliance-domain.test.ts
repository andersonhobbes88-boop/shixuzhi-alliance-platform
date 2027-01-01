import assert from "node:assert/strict";
import {
  AllianceDomainError,
  InMemoryPointsLedger,
  RATING_TEMPLATES,
  SILVER_PER_POINT,
  claimProcurementQuantity,
  completeProcurementOrder,
  createProcurementOrder,
  createRating,
  quoteEquipment,
  quoteMaterialExchange,
  quoteService,
  recordProcurementDelivery,
  silverToPoints,
  splitProcurementLine,
  buildAllianceWorkbenchSnapshot,
  cancelProcurementOrder,
} from "../src/lib/alliance-domain/index";

assert.equal(SILVER_PER_POINT, 10_000);
assert.deepEqual(silverToPoints(10_000), { silver: 10_000, points: 1, remainderSilver: 0, rounding: "floor", silverPerPoint: 10_000 });
assert.equal(silverToPoints(15_000).points, 1);
assert.equal(silverToPoints(15_000).remainderSilver, 5_000);
assert.equal(silverToPoints(15_000, "ceil").points, 2);

const ledger = new InMemoryPointsLedger();
ledger.createAccount("user-1");
const issued = ledger.issueFromSilver({ accountId: "user-1", silver: 25_000, sourceRef: "recharge:1", memo: "银币兑换", idempotencyKey: "recharge:1" });
assert.equal(issued.points, 2);
assert.equal(ledger.issueFromSilver({ accountId: "user-1", silver: 25_000, sourceRef: "recharge:1", memo: "重复请求", idempotencyKey: "recharge:1" }).id, issued.id);
assert.equal(ledger.snapshot("user-1").balance, 2);
ledger.redeem({ accountId: "user-1", points: 1, silverValue: 10_000, sourceRef: "redeem:1", memo: "兑换铁锭", idempotencyKey: "redeem:1", redemptionTarget: "material" });
assert.equal(ledger.snapshot("user-1").balance, 1);
assert.equal(ledger.entries("user-1").length, 2);
assert.throws(() => ledger.transfer(), (error: unknown) => error instanceof AllianceDomainError && error.code === "POINTS_NOT_TRANSFERABLE");
assert.throws(() => ledger.redeem({ accountId: "user-1", points: 1, silverValue: 10_000, sourceRef: "redeem:profit", memo: "收益", idempotencyKey: "redeem:profit", redemptionTarget: "profit" as never }), (error: unknown) => error instanceof AllianceDomainError && error.code === "POINTS_CANNOT_REDEEM_PROFIT");
assert.throws(() => ledger.redeem({ accountId: "user-1", points: 2, silverValue: 20_000, sourceRef: "redeem:2", memo: "超出余额", idempotencyKey: "redeem:2" }), /INSUFFICIENT_POINTS|has 1 points/);

const materialQuote = quoteMaterialExchange({ itemKey: "iron_t6_2", name: "T6.2 铁锭", unitSilver: 12_500 }, 4);
assert.equal(materialQuote.silverValue, 50_000);
assert.equal(materialQuote.points, 5);
const equipmentQuote = quoteEquipment({ itemKey: "sword_t5_3", name: "T5.3 斩春剑", quantity: 5, unitSilver: 20_000, quality: "良好" });
assert.equal(equipmentQuote.quantity, 5);
assert.equal(equipmentQuote.qualityConstraint, "none");
assert.equal(equipmentQuote.qualityIgnored, true);

const serviceQuote = quoteService(100_000);
assert.equal(serviceQuote.serviceFeeSilver, 3_000);
assert.equal(serviceQuote.serviceFeePoints, 1);
assert.equal(serviceQuote.totalSilverEquivalent, 103_000);

let order = createProcurementOrder({
  orderNo: "PROC-001",
  buyerId: "team-1",
  settlementMethod: "points",
  createdAt: "2027-01-01T00:00:00.000Z",
  lines: [{ id: "line-iron", itemKey: "iron_t6_2", name: "T6.2 铁锭", quantity: 10, unitSilver: 12_500 }],
});
assert.equal(order.status, "open");
assert.equal(order.serviceQuote.feeBps, 300);
assert.equal(order.settlement.silverDue, 0);
assert.ok(order.settlement.pointsDue > 0);
assert.match(order.settlement.warning, /请勿再次使用银币/);
const splits = splitProcurementLine(order, "line-iron", [2, 3, 5]);
assert.deepEqual(splits.map((row) => row.quantity), [2, 3, 5]);
order = claimProcurementQuantity(order, { lineId: "line-iron", providerId: "provider-a", quantity: 2 });
assert.equal(order.status, "partially_assigned");
order = claimProcurementQuantity(order, { lineId: "line-iron", providerId: "provider-b", quantity: 3 });
order = claimProcurementQuantity(order, { lineId: "line-iron", providerId: "provider-c", quantity: 5 });
assert.equal(order.status, "in_progress");
assert.throws(() => claimProcurementQuantity(order, { lineId: "line-iron", providerId: "provider-d", quantity: 1 }), /cannot claim|OVER_CLAIM/);
for (const assignment of order.assignments) order = recordProcurementDelivery(order, assignment.id, assignment.quantity);
assert.equal(order.status, "delivered");
order = completeProcurementOrder(order);
assert.equal(order.status, "completed");

const policyOrder = createProcurementOrder({
  orderNo: "PROC-POLICY",
  buyerId: "team-policy",
  settlementMethod: "silver",
  claimPolicy: { allowMultipleProviders: true, maxProviders: 3, minClaimQuantity: 30 },
  lines: [{ id: "line-policy", itemKey: "wood", name: "木头", quantity: 150, unitSilver: 100 }],
});
let policyProgress = claimProcurementQuantity(policyOrder, { lineId: "line-policy", providerId: "provider-a", quantity: 30 });
policyProgress = claimProcurementQuantity(policyProgress, { lineId: "line-policy", providerId: "provider-b", quantity: 50 });
assert.throws(() => claimProcurementQuantity(policyProgress, { lineId: "line-policy", providerId: "provider-c", quantity: 10 }), /BELOW_MIN_CLAIM|minimum/);
policyProgress = claimProcurementQuantity(policyProgress, { lineId: "line-policy", providerId: "provider-c", quantity: 30 });
assert.throws(() => claimProcurementQuantity(policyProgress, { lineId: "line-policy", providerId: "provider-d", quantity: 30 }), /PROVIDER_LIMIT_REACHED|maximum/);

const singleProviderOrder = createProcurementOrder({
  orderNo: "PROC-SINGLE",
  buyerId: "team-single",
  settlementMethod: "silver",
  claimPolicy: { allowMultipleProviders: false, minClaimQuantity: 1 },
  lines: [{ id: "line-single", itemKey: "ore", name: "矿石", quantity: 100, unitSilver: 100 }],
});
assert.throws(() => claimProcurementQuantity(singleProviderOrder, { lineId: "line-single", providerId: "provider-a", quantity: 30 }), /FULL_LINE_REQUIRED|remaining quantity/);
assert.equal(claimProcurementQuantity(singleProviderOrder, { lineId: "line-single", providerId: "provider-a", quantity: 100 }).assignments.length, 1);
assert.throws(() => createProcurementOrder({ orderNo: "PROC-INVALID-MIN", buyerId: "team-invalid", settlementMethod: "silver", claimPolicy: { allowMultipleProviders: true, minClaimQuantity: 101 }, lines: [{ id: "line-invalid", itemKey: "ore", name: "矿石", quantity: 100, unitSilver: 100 }] }), /INVALID_CLAIM_POLICY|minClaimQuantity/);
assert.throws(() => createProcurementOrder({ orderNo: "PROC-DUP-LINE", buyerId: "team-bad", settlementMethod: "silver", lines: [{ id: "same", itemKey: "ore", name: "矿石", quantity: 1, unitSilver: 100 }, { id: "same", itemKey: "木材", name: "木材", quantity: 1, unitSilver: 100 }] }), /DUPLICATE_LINE_ID|duplicate line id/);
assert.throws(() => createProcurementOrder({ orderNo: "PROC-OVERFLOW", buyerId: "team-bad", settlementMethod: "silver", lines: [{ id: "overflow-a", itemKey: "ore", name: "矿石", quantity: Number.MAX_SAFE_INTEGER, unitSilver: 1 }, { id: "overflow-b", itemKey: "木材", name: "木材", quantity: 1, unitSilver: 1 }] }), /AMOUNT_OVERFLOW|safe integer/);
assert.throws(() => completeProcurementOrder(order), (error: unknown) => error instanceof AllianceDomainError && error.code === "ORDER_NOT_DELIVERED");
const cancelledWithAssignment = cancelProcurementOrder(claimProcurementQuantity(createProcurementOrder({
  orderNo: "PROC-CANCELLED-DELIVERY",
  buyerId: "team-cancelled",
  settlementMethod: "silver",
  lines: [{ id: "line-cancelled", itemKey: "ore", name: "矿石", quantity: 5, unitSilver: 100 }],
}), { lineId: "line-cancelled", providerId: "provider-cancelled", quantity: 5 }));
assert.throws(() => recordProcurementDelivery(cancelledWithAssignment, cancelledWithAssignment.assignments[0].id, 1), (error: unknown) => error instanceof AllianceDomainError && error.code === "ORDER_NOT_IN_PROGRESS");

const providerRating = createRating({
  orderId: order.id,
  raterId: "team-1",
  raterDisplayName: "晨星采购组",
  targetId: "provider-a",
  targetRole: "provider",
  stars: 5,
  selectedTemplateIds: ["efficiency_on_time", "accuracy_quantity", "communication_clear"],
  createdAt: "2027-01-01T00:00:00.000Z",
});
assert.equal(providerRating.selectedTemplates.length, 3);
assert.equal(providerRating.raterDisplayName, "晨星采购组");
assert.throws(() => createRating({ ...providerRating, selectedTemplateIds: ["requester_clear"] }), /cannot rate provider/);
assert.ok(RATING_TEMPLATES.some((template) => template.id === "accuracy_quantity"));

const snapshot = buildAllianceWorkbenchSnapshot();
assert.equal(snapshot.pointsPerTenThousandSilver, 1);
assert.equal(snapshot.material.points, 22);
assert.equal(snapshot.service.feePercent, 3);
assert.equal(snapshot.procurement.status, "open");
assert.equal(snapshot.rules.equipmentQuality, "quantity_only");

console.log("PASS alliance domain points, pricing, quantity-only equipment, split orders, settlement and fixed ratings");
