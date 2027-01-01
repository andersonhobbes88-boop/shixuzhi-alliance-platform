import { createProcurementOrder } from "./orders";
import { quoteMaterialExchange, quoteService } from "./pricing";
import { silverToPoints } from "./points-ledger";

/**
 * 给首页/本地预览使用的领域快照。
 * 它调用真实领域计算函数，数据仍是演示数据，不会写入数据库或积分账本。
 */
export function buildAllianceWorkbenchSnapshot() {
  const material = quoteMaterialExchange({ itemKey: "iron_t6_2", name: "T6.2 铁锭", unitSilver: 12_500 }, 18);
  const service = quoteService(100_000);
  const procurement = createProcurementOrder({
    id: "demo-order-t6-2",
    orderNo: "DEMO-T6-2",
    buyerId: "demo-team",
    settlementMethod: "points",
    lines: [{ id: "demo-line-iron", itemKey: material.itemKey, name: material.name, quantity: 10, unitSilver: material.unitSilver }],
    createdAt: "2027-01-01T00:00:00.000Z",
  });
  return {
    pointsPerTenThousandSilver: silverToPoints(10_000).points,
    material,
    service,
    procurement,
    rules: {
      serviceFeePercent: service.feePercent,
      equipmentQuality: "quantity_only" as const,
      settlementWarning: procurement.settlement.warning,
    },
  };
}
