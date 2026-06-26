# 🔍 Atlas Commerce 프로젝트 종합 보안 & 위험도 분석 보고서

## 📊 Executive Summary

**프로젝트 규모:** ~340개 TypeScript 파일, 9개 마이크로서비스, PostgreSQL + Redis 스택
**평가일:** 2026-06-26  
**전체 위험도:** **중상 (Medium-High)** - 프로덕션 준비 상태이나 여러 크리티컬 이슈 존재

---

## 🚨 **CRITICAL 레벨 문제 (즉시 해결 필요)**

### 1. **분산 트랜잭션 일관성 문제 - Race Condition**
**심각도:** 🔴 CRITICAL | **영향도:** 데이터 무결성 손상

**문제:**
- Orders 서비스의 `placeOrder` 워크플로우가 여러 마이크로서비스 간 분산 트랜잭션 수행
- 각 서비스 호출 사이에 실패 지점이 있으나, 롤백이 완벽하지 않음
- **결제 완료 후 재고 커밋 실패 시나리오**: 결제는 차감되었으나 재고는 그대로 → 이중 판매 가능

**코드 위치:** `services/orders/src/domain/placeOrder.ts:79-80`
```typescript
await deps.payments.captureIntent(intent.id, ...);  // ✅ 성공
await deps.inventory.commitReservation(reservation.id, ...);  // ❌ 실패 가능
```

**근본 원인:**
- 메시지 브로커 부재 (point-to-point HTTP 호출만 사용)
- 보상 트랜잭션(compensation)도 재시도 로직 부재
- 서비스 간 최종 일관성(eventual consistency) 보장 불가

**권장 조치:**
- Saga 패턴 + 이벤트 소싱 구현 또는 메시지 큐(RabbitMQ, Kafka) 도입
- 또는 결제 캡처와 재고 커밋을 원자적으로 처리하는 분산 트랜잭션 매니저 사용

**해결 시간:** 3-5일
**우선순위:** 1순위

---

### 2. **멱등성 키 충돌 및 부정확한 구현**
**심각도:** 🔴 CRITICAL | **영향도:** 중복 결제, 중복 주문

**문제:**
- Orders 서비스: `paymentIdempotencyKey = orderId` 고정 사용
- 같은 주문을 여러 번 결제 시도하면 항상 같은 키 → 첫 결과만 재사용
- 결제 실패 후 재시도 시 새로운 결제가 아닌 캐시된 결과 반환

**코드 위치:** `services/orders/src/domain/idempotencyKeys.ts`
```typescript
// 현재 구현
paymentKey = orderId  // ❌ 너무 고정적
```

**실제 시나리오:**
1. Order #123 created
2. First payment attempt → fails → cached
3. Second payment attempt with same key → returns cached failure
4. 사용자는 성공했다고 착각 가능

**권장 조치:**
```typescript
// ✅ 멱등성 키를 더 세밀하게 구성
const paymentIdempotencyKey = (orderId: string, attemptNumber: number) =>
  `order:${orderId}:capture:${attemptNumber}`;
```

**해결 시간:** 1-2일
**우선순위:** 1순위

---

### 3. **API 키 저장 및 검증 취약점**
**심각도:** 🔴 CRITICAL | **영향도:** 인증 우회, 무단 접근

**문제:**
- API 키가 평문으로 Redis에 저장 (`gateway:apikeys` 세트)
- 해싱/암호화 없음
- 초기 세팅 시 환경변수에서 읽어 그대로 저장

**코드 위치:** `services/gateway/src/repositories/apiKeyRepository.ts`
```typescript
redis.call('SADD', KEYS[1], ARGV[i])  // ❌ 평문 저장
```

**시드 키:**
```
demo-key-1, demo-key-2 (공개 사항, 프로덕션 환경에서도 사용 가능)
```

**권장 조치:**
```typescript
// ✅ API 키 해싱 처리
const sha256Hex = (key: string) => 
  crypto.createHash('sha256').update(key).digest('hex');
  
// 저장: 해시만 저장
await redis.sadd(API_KEY_SET, sha256Hex(apiKey));

// 검증: 수신한 키를 해시하고 비교
const receivedHash = sha256Hex(receivedKey);
const isValid = await redis.sismember(API_KEY_SET, receivedHash);
```

**해결 시간:** 1-2일
**우선순위:** 1순위

---

### 4. **보상 트랜잭션 무결성 - 예외 무시**
**심각도:** 🔴 CRITICAL | **영향도:** 재고/결제 정합성 손상

**문제:**

**코드 위치:** `services/orders/src/domain/compensation.ts:31-39`
```typescript
try {
  await deps.payments.voidIntent(state.paymentIntentId, state.ctx);
} catch (err) {
  deps.logger.warn("payment intent void did not apply during compensation");
  // ❌ 에러만 로깅하고 계속 진행
}
```

**시나리오:**
1. 결제 캡처 성공
2. 재고 커밋 실패
3. 보상 트랜잭션 실행: 결제 무효화 시도
4. 무효화 실패 (네트워크 오류 등) → **로그만 남고 계속 진행**
5. 결과: 결제는 차감되었으나 주문 상태는 failed → 고객 불만

**권장 조치:**
```typescript
// ✅ 보상 실패를 추적하고 재시도
const maxRetries = 3;
let lastError;
for (let i = 0; i < maxRetries; i++) {
  try {
    await deps.payments.voidIntent(state.paymentIntentId, state.ctx);
    return;
  } catch (err) {
    lastError = err;
    if (i < maxRetries - 1) await sleep(1000 * (i + 1));
  }
}
throw new Error(`Failed to void payment after ${maxRetries} attempts`, { cause: lastError });
```

**해결 시간:** 2-3일
**우선순위:** 1순위

---

## ⚠️ **HIGH 레벨 문제 (우선순위 높음)**

### 5. **다중 창고 재고 예약의 우선순위 결여**
**심각도:** 🟠 HIGH | **영향도:** 배송 효율성 저하, 고비용

**문제:**

**코드 위치:** `services/inventory/src/domain/allocation.ts`
```typescript
export const planAllocations = (
  productId: string,
  qty: number,
  candidates: StockLevel[]
) => {
  // 여러 창고에서 선택하지만, 거리/비용 고려 없음
  // 단순히 첫 번째부터 차례로 할당
};
```

**예시:**
- 주문 물품: 뉴욕 고객이 100개 상품 주문
- 재고: 로스앤젤레스 창고(최근 40개), 뉴욕 창고(60개)
- 현재 동작: LA에서 40개 + NY에서 60개 (높은 배송비)
- 최적: NY에서 100개 (로컬 배송, 저비용)

**권장 조치:**
```typescript
// ✅ 창고 선택 최적화
interface WarehouseScore {
  warehouseId: string;
  distance: number;
  cost: number;
  availableQty: number;
}

planAllocations = (
  productId: string,
  qty: number,
  candidates: StockLevel[],
  customerLocation?: string
) => {
  // 거리/비용을 고려하여 가장 적합한 창고 선택
};
```

**해결 시간:** 2-3일
**우선순위:** 2순위

---

### 6. **가격 규칙 동시성 문제 - Race Condition**
**심각도:** 🟠 HIGH | **영향도:** 부정확한 가격 계산

**문제:**

**코드 위치:** `services/catalog/src/domain/priceService.ts`
```typescript
// 가격 규칙 적용 시점에 새로운 규칙이 활성화되면?
const applicableRules = await db.query(`
  SELECT * FROM catalog.price_rules
  WHERE product_id = $1 
    AND starts_at <= now()
    AND (ends_at IS NULL OR ends_at > now())
  ORDER BY priority DESC
`);
```

**시나리오:**
1. 15:59:59 - 쿼리 시작, 규칙 A(10% 할인) 적용
2. 15:59:59.5 - DB에서 결과 읽는 중
3. 16:00:00 - 새로운 규칙 B(20% 할인) 활성화됨
4. 15:59:59.6 - 결과 반환: 규칙 A만 적용
5. 결과: 고객은 10% 할인만 받음 (20% 받아야 할 때)

**현재 캐시 TTL:** 30초 → 최대 30초 차이 가능

**권장 조치:**
```typescript
// ✅ 트랜잭션 수준의 일관성 보장
const applicableRules = await db.withTx(async (tx) => {
  await tx.query(`BEGIN ISOLATION LEVEL SERIALIZABLE`);
  return tx.query(`...`);
});

// 또는 규칙 변경 시 캐시 즉시 무효화
await cache.del(`price:rules:${productId}`);
```

**해결 시간:** 1-2일
**우선순위:** 2순위

---

### 7. **결제 PSP 제공자 모의 구현 - 프로덕션 사용 가능성**
**심각도:** 🟠 HIGH | **영향도:** 실제 결제 없이 주문 확정 가능

**문제:**

**코드 위치:** `services/payments/src/provider/pspProvider.ts`
```typescript
export function pspProvider(opts: { failRate: number }): PspProvider {
  return {
    async capture(intentId, amountCents, currency) {
      const h = stableHash(`${intentId}:${amountCents}:${currency}`);
      const latencyMs = 30 + (h % 51);  // 모의 지연
      await new Promise((resolve) => setTimeout(resolve, latencyMs));
      const providerRef = `psp_${createHash(...).digest("hex").slice(0, 24)}`;
      if (opts.failRate > 0 && (h % 1000) / 1000 < opts.failRate) {
        return { ok: false, ... };
      }
      return { ok: true, providerRef };  // ❌ 실제 결제 아님
    }
  };
}
```

**위험:**
- 실제 결제 API 호출 안 함
- 환경 변수 `PSP_FAIL_RATE=0`이면 항상 성공
- 프로덕션에서 실수로 이 코드를 사용하면 **무료 주문 발급 가능**

**권장 조치:**
```typescript
// ✅ 프로덕션 확인 가드
if (process.env.NODE_ENV === 'production') {
  if (!process.env.REAL_PSP_PROVIDER_URL) {
    throw new Error('Mock PSP provider cannot be used in production');
  }
  // 실제 PSP 제공자 로드
}
```

**해결 시간:** 1일
**우선순위:** 2순위

---

### 8. **재고 예약 만료 처리 - 수동 작업**
**심각도:** 🟠 HIGH | **영향도:** 재고 좀비 방지 미흡

**문제:**

**코드 위치:** `services/inventory/src/domain/reservationService.ts:167-177`
```typescript
async expirePendingReservations(limit = MAX_EXPIRED_RESERVATIONS_PER_TICK): Promise<number> {
  const expired = await this.reservations.listExpiredPending(this.db, limit);
  let releasedCount = 0;
  
  for (const reservation of expired) {
    await this.releaseReservation(reservation.id);  // ❌ 루프에서 순차 실행
    releasedCount += 1;
  }
  
  return releasedCount;
}
```

**문제점:**
1. 누가 주기적으로 이 함수를 호출하는가?
2. 크론 작업 또는 배경 스케줄러 코드를 찾을 수 없음
3. 예약 만료 시간이 지났으나 자동 해제 안 됨
4. 결과: 재고가 "예약됨" 상태로 묶여있음

**권장 조치:**
```typescript
// ✅ 자동 만료 처리
// 1. 배경 크론 작업 추가 (매분 실행)
setInterval(async () => {
  try {
    const count = await reservationService.expirePendingReservations(100);
    logger.info(`Expired ${count} reservations`);
  } catch (err) {
    logger.error(`Reservation expiry failed`, err);
  }
}, 60_000);

// 2. 또는 확인 시점에 즉시 만료 처리
const listReservations = async (...) => {
  await reservationService.expirePendingReservations(50);  // 먼저 정리
  return db.query(...);
};
```

**해결 시간:** 1-2일
**우선순위:** 2순위

---

### 9. **웹훅 전달 실패 재시도 - 제한적**
**심각도:** 🟠 HIGH | **영향도:** 알림 손실, 고객 불만

**문제:**

**코드 위치:** `db/migrations/013_notifications_schema.sql`
```sql
CREATE TABLE notifications.webhook_subscriptions (
  id uuid PRIMARY KEY,
  customer_id uuid,
  event_type text,  -- 'order.confirmed', 'payment.captured' 등
  target_url text,
  created_at timestamptz
);

CREATE TABLE notifications.webhook_events (
  id uuid PRIMARY KEY,
  subscription_id uuid REFERENCES webhook_subscriptions(id),
  event_type text,
  payload jsonb,
  status text CHECK (status IN ('pending', 'sent', 'failed')),  -- ❌ 상태만 3가지
  created_at timestamptz,
  delivered_at timestamptz NULL
);
```

**현재 상황:**
- `status` = 'failed'가 되면 끝
- 재시도 횟수, 다음 재시도 시간 등 추적 없음
- 서드파티 웹훅 엔드포인트가 일시적으로 다운되면 영구 손실

**권장 조치:**
```sql
-- ✅ 웹훅 재시도 추적
ALTER TABLE notifications.webhook_events ADD COLUMN (
  retry_count INT DEFAULT 0,
  next_retry_at TIMESTAMPTZ NULL,
  last_error_message TEXT NULL
);

-- ✅ 재시도 로직
SELECT * FROM webhook_events
WHERE status = 'pending'
  AND next_retry_at IS NULL OR next_retry_at <= now()
  AND retry_count < 5
ORDER BY created_at ASC
LIMIT 10
FOR UPDATE SKIP LOCKED;
```

**해결 시간:** 1-2일
**우선순위:** 2순위

---

## 🔶 **MEDIUM 레벨 문제 (중요)**

### 10. **금액 계산 정밀도 - 부동소수점**
**심각도:** 🟡 MEDIUM | **영향도:** 금전 오류

**문제:**

**코드 위치:** `packages/shared/src/money.ts`
```typescript
export const convertCents = (amountCents: number, rate: number): number => {
  return Math.round(amountCents * rate);  // ❌ 부동소수점 연산
};

// 예: 100원 * 1.23456789 = 123.456789
// Math.round → 123 (손실)
// 환율에 따라 누적 오차 발생 가능
```

**금융 거래의 특성:**
- 환전 시 소수점 이하는 보통 거래소에서 정의한 라운딩 규칙 따름
- 은행 라운딩(banker's rounding)과 금융 라운딩 구분 필요

**권장 조치:**
```typescript
// ✅ Decimal 라이브러리 사용 또는 고정소수점 연산
import Decimal from 'decimal.js';

const convertCents = (amountCents: number, rate: number): number => {
  const result = new Decimal(amountCents).times(rate);
  // 은행 라운딩 적용
  return result.toNearest(1, Decimal.ROUND_HALF_EVEN).toNumber();
};
```

**해결 시간:** 1일
**우선순위:** 3순위

---

### 11. **로깅 민감 정보 노출**
**심각도:** 🟡 MEDIUM | **영향도:** 정보 유출

**문제:**

**코드 위치:** `services/orders/src/clients/catalogClient.ts:29-34`
```typescript
logger.warn("catalog product lookup failed", {
  ...ctx,
  productId,
  status: err.status,
  body: err.body  // ❌ 전체 응답 본문 로깅
});

// err.body에는 민감한 DB 쿼리 에러, 스택 트레이스 등 포함 가능
```

**권장 조치:**
```typescript
// ✅ 에러 정보 필터링
const sanitizeError = (err: unknown): Record<string, unknown> => {
  if (err instanceof Error) {
    return {
      message: err.message,
      code: (err as any).code,
      // stack, constructor 등 제외
    };
  }
  return { error: String(err) };
};

logger.warn("catalog product lookup failed", {
  ...ctx,
  productId,
  status: err.status,
  errorCode: (err as any).code,
  // body 전체 대신 필요한 부분만
});
```

**해결 시간:** 1일
**우선순위:** 3순위

---

### 12. **서비스 헬스 체크 - 부분적 검사**
**심각도:** 🟡 MEDIUM | **영향도:** 장애 전파

**문제:**

**코드 위치:** `services/inventory/src/app.ts:16-30`
```typescript
app.use(healthRouter([
  {
    name: "db",
    check: async () => {
      await deps.db.query<{ ok: number }>("SELECT 1 as ok");
    }
  },
  {
    name: "redis",
    check: async () => {
      await deps.cache.set("ready", { ok: true }, 1);
      await deps.cache.get<{ ok: boolean }>("ready");
    }
  }
]));
```

**문제점:**
- Inventory 서비스가 Orders, Settlement 등 다른 서비스 의존성 체크 없음
- `/ready` 응답: 200 (DB와 Redis만 확인됨)
- 실제로는 주문 생성 시 Catalog, Orders, Payments 서비스와 통신
- 결과: Inventory 서비스만 정상이고 실제 주문 생성은 실패 가능

**권장 조치:**
```typescript
// ✅ 각 서비스의 의존성 체크
const healthRouter = ([
  { name: "db", check: () => db.query("SELECT 1") },
  { name: "redis", check: () => cache.set("x", 1, 1) },
  { 
    name: "catalog",
    check: () => catalogClient.get("/ready"),
    required: true  // 주문 생성에 필수
  },
  {
    name: "orders",
    check: () => ordersClient.get("/ready"),
    required: true
  }
]);
```

**해결 시간:** 1일
**우선순위:** 3순위

---

### 13. **요청 타임아웃 기본값 미흡**
**심각도:** 🟡 MEDIUM | **영향도:** 장애 전파 지연

**문제:**

**코드 위치:** `packages/shared/src/httpClient.ts`
```typescript
const DEFAULT_TIMEOUT_MS = undefined;  // ❌ 무한 대기 가능

export const serviceClient = (cfg: { 
  baseUrl: string; 
  service: string; 
  timeoutMs?: number  // 기본값 없음
}) => {
  // ...
};
```

**시나리오:**
1. Orders 서비스가 Catalog 서비스 호출
2. Catalog 서비스가 다운됨 (네트워크 응답 없음)
3. Orders 서비스의 요청이 무한 대기
4. 연쇄 효과: Orders 요청도 기다리게 됨 → 스레드 풀 고갈

**권장 조치:**
```typescript
// ✅ 기본 타임아웃 설정
const DEFAULT_TIMEOUT_MS = 10_000;  // 10초

export const serviceClient = (cfg: {
  baseUrl: string;
  service: string;
  timeoutMs?: number;
}) => {
  const timeout = cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // ...
};
```

**해결 시간:** 1일
**우선순위:** 3순위

---

### 14. **데이터베이스 마이그레이션 버전 충돌**
**심각도:** 🟡 MEDIUM | **영향도:** 배포 실패

**문제:**
```
파일명 충돌:
006_catalog_indexes.sql
006_settlement_external_ref_unique.sql
↑ 번호가 같음!
```

**현재 마이그레이션 시퀀스:**
```
000_schema_migrations.sql
001_catalog_schema.sql
...
006_catalog_indexes.sql          ← 어느 것이 먼저 실행?
006_settlement_external_ref_unique.sql
007_inventory_indexes.sql
...
```

**결과:**
- 파일 시스템 정렬 순서에 따라 실행 순서 결정됨
- 개발 환경과 프로덕션 환경에서 다를 수 있음
- Settlement 스키마 생성 전에 `006_settlement_*`가 실행되면 에러

**권장 조치:**
```bash
# ✅ 파일 이름 정규화
006_catalog_indexes.sql               (keep as is)
007_settlement_external_ref_unique.sql (rename from 006_...)
008_inventory_indexes.sql              (rename from 007_...)
009_orders_indexes.sql                 (rename from 008_...)
010_payments_indexes.sql               (rename from 009_...)
011_settlement_indexes.sql             (rename from 010_...)
012_returns_schema.sql                 (rename from 011_...)
013_returns_indexes.sql                (rename from 012_...)
014_notifications_schema.sql           (rename from 013_...)
015_notifications_indexes.sql          (rename from 014_...)
```

**해결 시간:** 2시간
**우선순위:** 3순위

---

### 15. **주문 상태 전이 검증 미흡**
**심각도:** 🟡 MEDIUM | **영향도:** 비즈니스 로직 위반

**문제:**

**코드 위치:** `services/orders/src/repositories/orderRepository.ts:95-128`
```typescript
const updateStatus = async (
  db: Db,
  orderId: string,
  nextStatus: OrderStatus,
  allowedStatuses: OrderStatus[],  // ← 전이 가능한 상태 목록
  extraSet: string,
  extraParams: unknown[]
): Promise<Order> => {
  const statusParams = allowedStatuses.map(...);
  const rows = await db.query<OrderRow>(`
    UPDATE orders
    SET status = $2, updated_at = now() ${extraSet}
    WHERE id = $1
      AND status IN (${statusParams.join(", ")})
    RETURNING ...
  `, [orderId, nextStatus, ...extraParams, ...allowedStatuses]);
  
  if (!row) {
    throw orderConflictError("ORDER_STATUS_CONFLICT", ...);
  }
};
```

**현재 상태 다이어그램:**
```
pending → reserved → confirmed → shipped
                  ↘ failed
          ↘ cancelled
```

**문제 사례:**
```typescript
// 가능한 호출 순서
markFailed(orderId);       // confirmed → failed
markCancelled(orderId);    // failed → cancelled ❌ 불가능?
```

**allowedStatuses 목록 위치를 찾을 수 없음:**
- 함수 시그니처만 있고, 실제 호출 위치에서 어떤 상태를 전이 가능하게 하는지 불명확

**권향 조치:**
```typescript
// ✅ 상태 전이 규칙을 명시적으로 정의
const VALID_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  'pending': ['reserved', 'cancelled', 'failed'],
  'reserved': ['confirmed', 'cancelled', 'failed'],
  'confirmed': ['shipped', 'cancelled'],
  'shipped': [],  // 최종 상태
  'cancelled': [],
  'failed': ['reserved']  // 재시도 가능
};

const updateStatus = async (
  db: Db,
  orderId: string,
  nextStatus: OrderStatus
): Promise<Order> => {
  const order = await findByIdForUpdate(orderId, db);
  const allowed = VALID_TRANSITIONS[order.status];
  
  if (!allowed.includes(nextStatus)) {
    throw new ConflictError(
      `Cannot transition from ${order.status} to ${nextStatus}`
    );
  }
  
  // 데이터베이스에서도 강제
  const rows = await db.query(`
    UPDATE orders
    SET status = $2, updated_at = now()
    WHERE id = $1 AND status = $3  -- ← 현재 상태도 확인
    RETURNING ...
  `, [orderId, nextStatus, order.status]);
};
```

**해결 시간:** 1-2일
**우선순위:** 3순위

---

## 🟢 **LOW 레벨 문제 (개선 권장)**

### 16. **TypeScript 타입 검사 - 부분적 실행**
**심각도:** 🟢 LOW | **영향도:** 타입 안전성 저하

- `typecheck:shared`, `typecheck:synthetic-monitor` 만 자동 체크
- 다른 서비스의 TypeScript 타입 검사는 `npm test`에만 포함
- 누락된 서비스: catalog, inventory, orders, payments, settlement, returns, notifications

**권장 조치:** 모든 서비스에 `typecheck` 스크립트 추가

---

### 17. **에러 핸들링 - Generic Catch-All**
**심각도:** 🟢 LOW | **영향도:** 디버깅 어려움

- `catch (err) { next(err) }` 패턴이 모든 컨트롤러에서 반복됨
- 비동기 에러를 캐치하지 못할 가능성 있음 (Express 4.x에서는 async 컨트롤러의 에러가 자동 처리되지만, 명시적이 아님)

**권장 조치:** 비동기 에러 핸들링 미들웨어 추상화

---

### 18. **테스트 커버리지 - 문서화 부재**
**심각도:** 🟢 LOW | **영향도:** 품질 검증 부재

- 테스트 파일은 많지만 (예: `pricingEngine.test.ts`)
- 전체 커버리지율이 명시되지 않음
- 통합 테스트와 단위 테스트의 비율 불명확

**권장 조치:** 커버리지 리포트 추가, CI/CD에서 최소 커버리지율 강제

---

### 19. **로깅 레벨 설정**
**심각도:** 🟢 LOW | **영향도:** 성능/보안 미흡

- `LOG_LEVEL=info` 기본값
- 프로덕션에서 너무 상세할 수 있음 (매 요청마다 `http_request` 로그)

**권장 조치:** 프로덕션 환경에서 `warn` 또는 `error`로 기본값 변경

---

## 📋 **종합 위험도 매트릭스**

| # | 문제 | 심각도 | 영향도 | 해결 시간 | 우선순위 |
|---|---|---|---|---|---|
| 1 | 분산 트랜잭션 일관성 | 🔴 CRITICAL | 데이터 무결성 | 3-5일 | 1순위 |
| 2 | 멱등성 키 충돌 | 🔴 CRITICAL | 중복 결제 | 1-2일 | 1순위 |
| 3 | API 키 평문 저장 | 🔴 CRITICAL | 인증 우회 | 1-2일 | 1순위 |
| 4 | 보상 트랜잭션 미흡 | 🔴 CRITICAL | 결제/재고 손상 | 2-3일 | 1순위 |
| 5 | 재고 할당 최적화 부재 | 🟠 HIGH | 비즈니스 효율 | 2-3일 | 2순위 |
| 6 | 가격 규칙 동시성 | 🟠 HIGH | 가격 오류 | 1-2일 | 2순위 |
| 7 | PSP 모의 제공자 | 🟠 HIGH | 무료 주문 | 1일 | 2순위 |
| 8 | 재고 예약 만료 | 🟠 HIGH | 재고 좀비 | 1-2일 | 2순위 |
| 9 | 웹훅 재시도 부재 | 🟠 HIGH | 알림 손실 | 1-2일 | 2순위 |
| 10 | 금액 계산 정밀도 | 🟡 MEDIUM | 금전 오류 | 1일 | 3순위 |
| 11 | 로깅 민감 정보 | 🟡 MEDIUM | 정보 유출 | 1일 | 3순위 |
| 12 | 헬스 체크 부분적 | 🟡 MEDIUM | 장애 전파 | 1일 | 3순위 |
| 13 | 요청 타임아웃 | 🟡 MEDIUM | 장애 연쇄 | 1일 | 3순위 |
| 14 | 마이그레이션 충돌 | 🟡 MEDIUM | 배포 실패 | 2시간 | 3순위 |
| 15 | 상태 전이 검증 | 🟡 MEDIUM | 비즈니스 규칙 위반 | 1-2일 | 3순위 |
| 16 | TypeScript 타입 검사 | 🟢 LOW | 타입 안전성 | 1일 | 4순위 |
| 17 | 에러 핸들링 | 🟢 LOW | 디버깅 어려움 | 1-2일 | 4순위 |
| 18 | 테스트 커버리지 | 🟢 LOW | 품질 검증 | 2-3일 | 4순위 |
| 19 | 로깅 레벨 | 🟢 LOW | 성능/보안 | 1일 | 4순위 |

---

## ✅ **긍정적 평가 (강점)**

1. ✅ **구조화된 로깅** - JSON 기반 구조화된 로깅으로 추적 용이
2. ✅ **명확한 API 계약** - `docs/contracts.md`에 잘 정의됨
3. ✅ **SQL 매개변수화** - 모든 쿼리가 prepared statement 사용 (SQL 주입 방어)
4. ✅ **트랜잭션 사용** - 단일 서비스 내 `withTx` 활용
5. ✅ **재시도 로직** - `withRetry` 유틸리티로 장애 회복력 제공
6. ✅ **도커 컨테이너화** - 일관된 개발/프로덕션 환경
7. ✅ **테스트 인프라** - Vitest 기반 테스트 체계 구축됨

---

## 📌 **개선 로드맵 (추천 순서)**

### Phase 1: 크리티컬 (1주일)
1. **API 키 해싱 구현** (문제 3)
   - Redis에 저장된 API 키를 SHA-256 해시로 변경
   - 검증 시 수신 키를 해시하여 비교
   
2. **멱등성 키 재설계** (문제 2)
   - 결제 시도별 고유 키 생성 로직 구현
   - 캐시 구조 개선
   
3. **분산 트랜잭션 재아키텍처** (문제 1)
   - 메시지 큐 (RabbitMQ/Kafka) 도입 검토
   - Saga 패턴 구현 또는 이벤트 소싱 도입
   
4. **보상 트랜잭션 강화** (문제 4)
   - 재시도 로직 추가
   - 실패 추적 개선

### Phase 2: High (2주일)
5. **PSP 프로덕션 검증 가드** (문제 7)
   - NODE_ENV 확인 로직 추가
   - 실제 PSP 제공자와의 통합 테스트
   
6. **마이그레이션 파일명 정규화** (문제 14)
   - 모든 마이그레이션 파일명 재정렬
   - 체크섬 생성 도구 추가
   
7. **재고 예약 자동 만료** (문제 8)
   - 배경 크론 작업 추가
   - Inventory 서비스에 통합
   
8. **웹훅 재시도 로직** (문제 9)
   - 테이블 스키마 수정
   - 재시도 로직 구현
   - 데이터베이스 마이그레이션 추가

### Phase 3: Medium (1주일)
9. **금액 계산 정밀도 개선** (문제 10)
   - Decimal.js 라이브러리 추가
   - 기존 코드 마이그레이션
   
10. **타입 검사 전체 서비스 확대** (문제 16)
    - 모든 서비스에 `typecheck` 스크립트 추가
    
11. **요청 타임아웃 기본값** (문제 13)
    - HTTP 클라이언트에 기본 타임아웃 설정
    
12. **헬스 체크 종속성** (문제 12)
    - 각 서비스의 의존성 확인 로직 추가

---

## 🎯 **결론**

**Atlas Commerce**는 **기능적으로는 완성도 높은 프로젝트**이나, **프로덕션 배포 전에 반드시 해결해야 할 4개의 CRITICAL 문제**가 있습니다.

특히:
- **분산 트랜잭션 일관성 보장 부재** → 데이터 손상 가능
- **API 키 보안 취약** → 무단 접근 가능
- **멱등성 구현 미흡** → 중복 결제 가능
- **보상 로직 불완전** → 결제/재고 정합성 깨질 수 있음

### 권고
이러한 문제들을 수정한 후 프로덕션 환경에 배포하시기 바랍니다.

**총 해결 시간:** 약 4주
**총 문제 수:** 19개 (CRITICAL 4, HIGH 5, MEDIUM 6, LOW 4)

---

**분석 완료일:** 2026-06-26  
**다음 검토:** 문제 해결 후 재평가 권장
