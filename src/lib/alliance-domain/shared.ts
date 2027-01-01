export type RoundingMode = "floor" | "ceil" | "nearest";

export class AllianceDomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "AllianceDomainError";
    this.code = code;
  }
}

export function assertPositiveInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new AllianceDomainError("INVALID_AMOUNT", `${field} must be a positive integer`);
  }
}

export function assertNonNegativeInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AllianceDomainError("INVALID_AMOUNT", `${field} must be a non-negative integer`);
  }
}

export function roundRatio(numerator: number, denominator: number, mode: RoundingMode): number {
  assertNonNegativeInteger(numerator, "numerator");
  assertPositiveInteger(denominator, "denominator");
  if (mode === "floor") return Math.floor(numerator / denominator);
  if (mode === "ceil") return Math.ceil(numerator / denominator);
  return Math.round(numerator / denominator);
}

export function safeMultiply(left: number, right: number, field: string): number {
  const result = left * right;
  if (!Number.isSafeInteger(result) || result < 0) {
    throw new AllianceDomainError("AMOUNT_OVERFLOW", `${field} exceeds the safe integer range`);
  }
  return result;
}

export function safeAdd(left: number, right: number, field: string): number {
  const result = left + right;
  if (!Number.isSafeInteger(result) || result < 0) {
    throw new AllianceDomainError("AMOUNT_OVERFLOW", `${field} exceeds the safe integer range`);
  }
  return result;
}

export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
