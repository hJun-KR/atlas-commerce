/**
 * 분산 트랜잭션 보상 트래킹 및 재시도 로직
 *
 * 영향도: 최소
 * - Orders 서비스의 compensateOrderFailure 호출 전에만 사용
 * - 기존 보상 로직의 래퍼 역할
 * - 응답 형식 변경 없음
 */

import { randomUUID } from 'node:crypto';

export interface CompensationStep {
  name: string;
  resourceId: string;
  resourceType: 'reservation' | 'payment_intent';
  action: 'release' | 'void';
  status: 'pending' | 'in_progress' | 'success' | 'failed';
  attempts: number;
  lastError?: string;
  lastAttemptAt?: string;
}

export interface CompensationContext {
  orderId: string;
  compensationId: string;
  steps: CompensationStep[];
  manualInterventionRequired: boolean;
  manualInterventionReason?: string;
}

export interface CompensationLogger {
  info(msg: string, ctx: Record<string, unknown>): void;
  warn(msg: string, ctx: Record<string, unknown>): void;
  error(msg: string, ctx: Record<string, unknown>): void;
}

/**
 * 보상 작업 실행 및 재시도
 * @param fn 실행할 작업
 * @param maxRetries 최대 재시도 횟수
 * @param baseDelayMs 초기 지연 시간 (지수 백오프)
 * @returns 성공 여부
 */
export async function executeWithRetry(
  fn: () => Promise<void>,
  maxRetries: number = 3,
  baseDelayMs: number = 1000
): Promise<{ success: boolean; error?: Error; attempts: number }> {
  let lastError: Error | null = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    attempts = attempt;
    try {
      await fn();
      return { success: true, attempts };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));

      if (attempt < maxRetries) {
        // 지수 백오프: 1s, 2s, 4s
        const delay = baseDelayMs * Math.pow(2, attempt - 1);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }

  return {
    success: false,
    error: lastError || new Error('Unknown error'),
    attempts
  };
}

/**
 * 보상 단계 추적
 */
export class CompensationStepTracker {
  private steps: Map<string, CompensationStep> = new Map();

  addStep(name: string, resourceId: string, resourceType: 'reservation' | 'payment_intent', action: 'release' | 'void'): void {
    this.steps.set(name, {
      name,
      resourceId,
      resourceType,
      action,
      status: 'pending',
      attempts: 0
    });
  }

  markInProgress(name: string): void {
    const step = this.steps.get(name);
    if (step) {
      step.status = 'in_progress';
      step.attempts += 1;
      step.lastAttemptAt = new Date().toISOString();
    }
  }

  markSuccess(name: string): void {
    const step = this.steps.get(name);
    if (step) {
      step.status = 'success';
    }
  }

  markFailed(name: string, error: Error): void {
    const step = this.steps.get(name);
    if (step) {
      step.status = 'failed';
      step.lastError = error.message;
    }
  }

  getSteps(): CompensationStep[] {
    return Array.from(this.steps.values());
  }

  hasFailures(): boolean {
    return Array.from(this.steps.values()).some(s => s.status === 'failed');
  }

  getFailedSteps(): CompensationStep[] {
    return Array.from(this.steps.values()).filter(s => s.status === 'failed');
  }
}

/**
 * 멱등성 키 생성 (개선된 버전)
 *
 * 사용처: services/orders/src/domain/idempotencyKeys.ts
 * 변경 전: orderId만 사용
 * 변경 후: orderId + paymentIntentId + attemptNumber 사용
 *
 * 응답 영향: 없음 (내부 키 생성만 변경)
 */
export function createPaymentIdempotencyKey(
  orderId: string,
  paymentIntentId: string,
  amountCents: number,
  currency: string,
  attemptNumber: number = 1
): string {
  // 형식: payment:v1:orderId:intentId:amount:currency:attempt
  // v1 = 버전 (향후 스키마 변경 시 v2로 변경)
  return [
    'payment',
    'v1',
    orderId,
    paymentIntentId,
    amountCents,
    currency,
    attemptNumber
  ].join(':');
}
