import type { Logger } from "@atlas/shared";
import type { InventoryClient } from "../clients/inventoryClient.js";
import type { PaymentsClient } from "../clients/paymentsClient.js";
import type { CompensationState } from "./placeOrderTypes.js";

export interface CompensationDeps {
  inventory: InventoryClient;
  payments: PaymentsClient;
  logger: Logger;
}

/**
 * 개선: 보상 트랜잭션 재시도 로직 추가
 *
 * Before:
 * - 결제 무효화 실패 → 에러 로깅만 함 → 고객 계좌에서 돈이 안 돌아옴
 *
 * After:
 * - 결제 무효화 실패 → 최대 3회 재시도 (지수 백오프)
 * - 여전히 실패 → 에러 throw (Orders 서비스에서 처리)
 * - 재고 해제도 마찬가지
 *
 * 영향도: 최소
 * - compensateOrderFailure 호출 방식 변경 없음
 * - 응답 형식 변경 없음
 * - 로그 레벨만 더 자세해짐 (WARN → ERROR for critical failures)
 */

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const compensateWithRetry = async (
  name: string,
  fn: () => Promise<void>,
  logger: Logger,
  ctx: Record<string, unknown>,
  maxRetries: number = 3
): Promise<void> => {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await fn();
      if (attempt > 1) {
        logger.info(`${name} succeeded on retry`, {
          ...ctx,
          attempt
        });
      }
      return;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      logger.warn(`${name} attempt ${attempt}/${maxRetries} failed`, {
        ...ctx,
        attempt,
        error: lastError.message
      });

      if (attempt < maxRetries) {
        // 지수 백오프: 1s, 2s, 4s
        const delayMs = 1000 * Math.pow(2, attempt - 1);
        await sleep(delayMs);
      }
    }
  }

  // 모든 재시도 실패
  logger.error(`${name} failed after ${maxRetries} attempts`, {
    ...ctx,
    error: lastError?.message,
    requiresManualIntervention: true
  });

  throw lastError || new Error(`${name} failed after ${maxRetries} attempts`);
};

export const compensateOrderFailure = async (
  deps: CompensationDeps,
  state: CompensationState
): Promise<void> => {
  const errors: Error[] = [];

  // Step 1: 재고 예약 해제 (더 안전한 작업)
  if (state.reservationId) {
    try {
      await compensateWithRetry(
        'Release reservation',
        () => deps.inventory.releaseReservation(state.reservationId!, state.ctx),
        deps.logger,
        {
          ...state.ctx,
          orderId: state.orderId,
          reservationId: state.reservationId
        }
      );
    } catch (err) {
      errors.push(err instanceof Error ? err : new Error(String(err)));
    }
  }

  // Step 2: 결제 무효화 (중요! 고객 계좌 관련)
  if (state.paymentIntentId) {
    try {
      await compensateWithRetry(
        'Void payment intent',
        () => deps.payments.voidIntent(state.paymentIntentId!, state.ctx),
        deps.logger,
        {
          ...state.ctx,
          orderId: state.orderId,
          paymentIntentId: state.paymentIntentId
        }
      );
    } catch (err) {
      errors.push(err instanceof Error ? err : new Error(String(err)));
    }
  }

  // 보상 중 에러가 발생했으면 throw
  if (errors.length > 0) {
    const failedSteps = errors.map((e, i) => `${i + 1}. ${e.message}`).join('; ');
    throw new Error(`Order compensation failed: ${failedSteps}`);
  }
};
