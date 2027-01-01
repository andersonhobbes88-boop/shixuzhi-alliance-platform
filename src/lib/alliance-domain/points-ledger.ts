import { AllianceDomainError, assertNonNegativeInteger, assertPositiveInteger, cloneJson, roundRatio, safeMultiply, type RoundingMode } from "./shared";

/** 发行锚定规则。1 积分对应 10,000 银币。 */
export const SILVER_PER_POINT = 10_000;

export type PointLedgerKind = "silver_exchange" | "material_exchange" | "service_fee" | "redemption" | "adjustment";
export type PointDirection = "credit" | "debit";
export type PointRedemptionTarget = "material" | "equipment" | "service_fee";

export interface PointConversion {
  silver: number;
  points: number;
  remainderSilver: number;
  rounding: RoundingMode;
  silverPerPoint: number;
}

export interface PointLedgerEntry {
  id: string;
  accountId: string;
  kind: PointLedgerKind;
  direction: PointDirection;
  points: number;
  silverValue: number;
  sourceRef: string;
  memo: string;
  createdAt: string;
  metadata?: Record<string, unknown>;
}

export interface PointAccountSnapshot {
  accountId: string;
  balance: number;
  credited: number;
  debited: number;
  entryCount: number;
}

export interface CreditInput {
  accountId: string;
  kind: Exclude<PointLedgerKind, "redemption">;
  points: number;
  silverValue: number;
  sourceRef: string;
  memo: string;
  idempotencyKey: string;
  createdAt?: string;
  metadata?: Record<string, unknown>;
}

export interface DebitInput {
  accountId: string;
  kind: Exclude<PointLedgerKind, "silver_exchange" | "material_exchange">;
  points: number;
  silverValue: number;
  sourceRef: string;
  memo: string;
  idempotencyKey: string;
  createdAt?: string;
  metadata?: Record<string, unknown>;
}

export interface MaterialContribution {
  accountId: string;
  itemKey: string;
  quantity: number;
  unitSilver: number;
  sourceRef: string;
  idempotencyKey: string;
  memo?: string;
  createdAt?: string;
}

export function silverToPoints(silver: number, rounding: RoundingMode = "floor"): PointConversion {
  assertNonNegativeInteger(silver, "silver");
  const points = roundRatio(silver, SILVER_PER_POINT, rounding);
  return {
    silver,
    points,
    remainderSilver: silver - points * SILVER_PER_POINT,
    rounding,
    silverPerPoint: SILVER_PER_POINT,
  };
}

function makeEntryId(): string {
  return `pt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 内存账本适配器。
 * 所有写入都会追加新流水，余额从流水重新汇总，不提供 update/delete/transfer 方法。
 * 正式环境应由数据库事务实现同样的接口，并在数据库层阻止流水修改。
 */
export class InMemoryPointsLedger {
  private readonly entriesByAccount = new Map<string, PointLedgerEntry[]>();
  private readonly idempotency = new Map<string, PointLedgerEntry>();

  createAccount(accountId: string): PointAccountSnapshot {
    this.ensureAccount(accountId);
    return this.snapshot(accountId);
  }

  credit(input: CreditInput): PointLedgerEntry {
    assertPositiveInteger(input.points, "points");
    assertNonNegativeInteger(input.silverValue, "silverValue");
    return this.append(input, "credit");
  }

  debit(input: DebitInput): PointLedgerEntry {
    assertPositiveInteger(input.points, "points");
    assertNonNegativeInteger(input.silverValue, "silverValue");
    const current = this.snapshot(input.accountId).balance;
    if (current < input.points) {
      throw new AllianceDomainError("INSUFFICIENT_POINTS", `account ${input.accountId} has ${current} points, needs ${input.points}`);
    }
    return this.append(input, "debit");
  }

  issueFromSilver(input: Omit<CreditInput, "kind" | "points" | "silverValue"> & { silver: number; rounding?: RoundingMode }): PointLedgerEntry {
    const conversion = silverToPoints(input.silver, input.rounding ?? "floor");
    if (conversion.points <= 0) throw new AllianceDomainError("CONVERSION_TOO_SMALL", "silver value is below one point");
    return this.credit({
      accountId: input.accountId,
      kind: "silver_exchange",
      points: conversion.points,
      silverValue: input.silver,
      sourceRef: input.sourceRef,
      memo: input.memo,
      idempotencyKey: input.idempotencyKey,
      createdAt: input.createdAt,
      metadata: { ...(input.metadata ?? {}), conversion },
    });
  }

  issueFromMaterial(input: MaterialContribution & { rounding?: RoundingMode }): PointLedgerEntry {
    assertPositiveInteger(input.quantity, "quantity");
    assertPositiveInteger(input.unitSilver, "unitSilver");
    const silver = safeMultiply(input.quantity, input.unitSilver, "material silver value");
    const conversion = silverToPoints(silver, input.rounding ?? "floor");
    if (conversion.points <= 0) throw new AllianceDomainError("CONVERSION_TOO_SMALL", "material value is below one point");
    return this.credit({
      accountId: input.accountId,
      kind: "material_exchange",
      points: conversion.points,
      silverValue: silver,
      sourceRef: input.sourceRef,
      memo: input.memo ?? `material ${input.itemKey} x${input.quantity}`,
      idempotencyKey: input.idempotencyKey,
      createdAt: input.createdAt,
      metadata: { itemKey: input.itemKey, quantity: input.quantity, unitSilver: input.unitSilver, conversion },
    });
  }

  redeem(input: Omit<DebitInput, "kind"> & { kind?: "redemption"; redemptionTarget?: PointRedemptionTarget }): PointLedgerEntry {
    const redemptionTarget = input.redemptionTarget ?? "material";
    if (!["material", "equipment", "service_fee"].includes(redemptionTarget)) {
      throw new AllianceDomainError("POINTS_CANNOT_REDEEM_PROFIT", "points cannot be redeemed for profit or cash");
    }
    return this.debit({ ...input, kind: "redemption", metadata: { ...(input.metadata ?? {}), redemptionTarget } });
  }

  /** 平台积分不可转让。需要更正时追加 adjustment，而不是转账或修改旧流水。 */
  transfer(): never {
    throw new AllianceDomainError("POINTS_NOT_TRANSFERABLE", "platform points cannot be transferred");
  }

  snapshot(accountId: string): PointAccountSnapshot {
    const entries = this.entriesByAccount.get(accountId) ?? [];
    let credited = 0;
    let debited = 0;
    for (const entry of entries) {
      if (entry.direction === "credit") credited += entry.points;
      else debited += entry.points;
    }
    return { accountId, balance: credited - debited, credited, debited, entryCount: entries.length };
  }

  entries(accountId: string): readonly PointLedgerEntry[] {
    return this.entriesByAccount.get(accountId)?.map((entry) => cloneJson(entry)) ?? [];
  }

  private ensureAccount(accountId: string): void {
    if (!accountId.trim()) throw new AllianceDomainError("INVALID_ACCOUNT", "accountId is required");
    if (!this.entriesByAccount.has(accountId)) this.entriesByAccount.set(accountId, []);
  }

  private append(input: CreditInput | DebitInput, direction: PointDirection): PointLedgerEntry {
    this.ensureAccount(input.accountId);
    const old = this.idempotency.get(input.idempotencyKey);
    if (old) {
      const same = old.accountId === input.accountId && old.points === input.points && old.direction === direction && old.kind === input.kind && old.sourceRef === input.sourceRef;
      if (!same) throw new AllianceDomainError("IDEMPOTENCY_CONFLICT", `idempotency key ${input.idempotencyKey} was used with another entry`);
      return cloneJson(old);
    }
    const entry: PointLedgerEntry = Object.freeze({
      id: makeEntryId(),
      accountId: input.accountId,
      kind: input.kind,
      direction,
      points: input.points,
      silverValue: input.silverValue,
      sourceRef: input.sourceRef,
      memo: input.memo,
      createdAt: input.createdAt ?? new Date().toISOString(),
      metadata: input.metadata ? cloneJson(input.metadata) : undefined,
    });
    this.entriesByAccount.get(input.accountId)!.push(entry);
    this.idempotency.set(input.idempotencyKey, entry);
    return cloneJson(entry);
  }
}
