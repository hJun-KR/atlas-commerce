/**
 * 멱등성 키 생성 (개선)
 *
 * Before: orderId만 사용 (같은 주문 = 같은 키 → 재시도 실패 시 캐시된 실패 반환)
 * After: orderId + intentId + amount + currency + attemptNumber 포함
 *        (재시도 시 attemptNumber 변경 → 새로운 키 → 새로운 실행)
 *
 * 이점:
 * - 첫 시도 실패 → attempt 1, key A, 캐시에 실패 저장
 * - 두 번째 시도 → attempt 2, key B (다른 키!) → 새로운 실행 시도
 * - 같은 요청 재전송 → 같은 key → 캐시 히트
 */
export const paymentIdempotencyKey = (
  orderId: string,
  paymentIntentId: string,
  amountCents: number,
  currency: string,
  attemptNumber: number = 1
): string => `order:${orderId}:intent:${paymentIntentId}:${amountCents}:${currency}:v1:a${attemptNumber}`;

export const requestIdempotencyKey = (
  operation: "create" | "cancel" | "ship",
  rawKey: string
): string => `orders:${operation}:${rawKey}`;
