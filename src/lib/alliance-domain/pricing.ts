import { AllianceDomainError, assertNonNegativeInteger, assertPositiveInteger, roundRatio, safeMultiply, type RoundingMode } from "./shared";
import { silverToPoints, type PointConversion } from "./points-ledger";

export const DEFAULT_SERVICE_FEE_BPS = 300;

export interface MaterialPriceConfig {
  itemKey: string;
  name: string;
  unitSilver: number;
  updatedAt?: string;
}

export interface ServiceFeeConfig {
  feeBps?: number;
  feeRounding?: RoundingMode;
  pointRounding?: RoundingMode;
}

export interface MaterialExchangeQuote {
  type: "material_exchange";
  itemKey: string;
  name: string;
  quantity: number;
  unitSilver: number;
  silverValue: number;
  points: number;
  remainderSilver: number;
  conversion: PointConversion;
}

export interface EquipmentQuote {
  type: "equipment";
  itemKey: string;
  name: string;
  quantity: number;
  unitSilver: number;
  silverValue: number;
  qualityConstraint: "none";
  qualityIgnored: true;
}

export interface ServiceQuote {
  type: "service";
  baseSilver: number;
  feeBps: number;
  feePercent: number;
  serviceFeeSilver: number;
  totalSilverEquivalent: number;
  serviceFeePoints: number;
  serviceFeeConversion: PointConversion;
}

export function calculateServiceFee(baseSilver: number, config: ServiceFeeConfig = {}): { feeSilver: number; feeBps: number; feePercent: number } {
  assertNonNegativeInteger(baseSilver, "baseSilver");
  const feeBps = config.feeBps ?? DEFAULT_SERVICE_FEE_BPS;
  assertNonNegativeInteger(feeBps, "feeBps");
  if (feeBps > 10_000) throw new AllianceDomainError("INVALID_FEE", "feeBps cannot exceed 10000");
  const feeSilver = roundRatio(safeMultiply(baseSilver, feeBps, "service fee numerator"), 10_000, config.feeRounding ?? "ceil");
  return { feeSilver, feeBps, feePercent: feeBps / 100 };
}

export function quoteMaterialExchange(price: MaterialPriceConfig, quantity: number, rounding: RoundingMode = "floor"): MaterialExchangeQuote {
  assertPositiveInteger(quantity, "quantity");
  assertPositiveInteger(price.unitSilver, "unitSilver");
  const silverValue = safeMultiply(price.unitSilver, quantity, "material silver value");
  const conversion = silverToPoints(silverValue, rounding);
  return { type: "material_exchange", itemKey: price.itemKey, name: price.name, quantity, unitSilver: price.unitSilver, silverValue, points: conversion.points, remainderSilver: conversion.remainderSilver, conversion };
}

export function quoteEquipment(input: { itemKey: string; name: string; quantity: number; unitSilver: number; quality?: string | null }): EquipmentQuote {
  assertPositiveInteger(input.quantity, "quantity");
  assertNonNegativeInteger(input.unitSilver, "unitSilver");
  return { type: "equipment", itemKey: input.itemKey, name: input.name, quantity: input.quantity, unitSilver: input.unitSilver, silverValue: safeMultiply(input.quantity, input.unitSilver, "equipment silver value"), qualityConstraint: "none", qualityIgnored: true };
}

export function quoteService(baseSilver: number, config: ServiceFeeConfig = {}): ServiceQuote {
  const fee = calculateServiceFee(baseSilver, config);
  const pointRounding = config.pointRounding ?? "ceil";
  const conversion = silverToPoints(fee.feeSilver, pointRounding);
  return {
    type: "service",
    baseSilver,
    feeBps: fee.feeBps,
    feePercent: fee.feePercent,
    serviceFeeSilver: fee.feeSilver,
    totalSilverEquivalent: baseSilver + fee.feeSilver,
    serviceFeePoints: conversion.points,
    serviceFeeConversion: conversion,
  };
}
