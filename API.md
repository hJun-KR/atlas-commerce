# Atlas Commerce - API 엔드포인트 문서

## 개요

Atlas Commerce는 다음과 같은 구조로 API를 제공합니다:
- **Gateway (포트 8080):** 모든 외부 API 요청의 진입점
- **각 서비스:** 도메인별로 독립적인 API 제공
- **내부 통신:** 서비스 간 직접 HTTP 호출

**공통 요청 헤더:**
```
x-api-key: {your-api-key}
Content-Type: application/json
```

**공통 응답 형식:**
```json
{
  "data": {...},
  "error": {
    "code": "ERROR_CODE",
    "message": "Error message"
  }
}
```

---

## 1. GATEWAY SERVICE (포트 8080)

Gateway는 API 게이트웨이이며, 다른 서비스로의 요청을 라우팅합니다.

### 헬스 체크

| 메서드 | 경로 | 설명 |
|--------|------|------|
| GET | `/health` | 서비스 상태 확인 (Liveness probe) |
| GET | `/ready` | 의존성 준비 상태 확인 (Readiness probe) |

**요청 예시:**
```bash
curl http://localhost:8080/health
curl http://localhost:8080/ready
```

### 라우팅 규칙

Gateway는 다음 패턴으로 요청을 라우팅합니다:

| 패턴 | 대상 서비스 | 포트 |
|------|-----------|------|
| `/api/catalog/*` | Catalog Service | 7002 |
| `/api/inventory/*` | Inventory Service | 7003 |
| `/api/orders/*` | Orders Service | 7004 |
| `/api/payments/*` | Payments Service | 7005 |
| `/api/settlement/*` | Settlement Service | 7006 |
| `/api/returns/*` | Returns Service | 7007 |
| `/api/notifications/*` | Notifications Service | 7008 |

**모든 라우팅된 요청은 자동으로 `x-api-key` 헤더를 포함해야 합니다.**

---

## 2. CATALOG SERVICE (포트 7002)

상품, 카테고리, 가격 규칙을 관리합니다.

### 상품 (Products)

#### 상품 목록 조회
| 메서드 | 경로 |
|--------|------|
| GET | `/api/catalog/products` |

**쿼리 파라미터:**
- `page` (number): 페이지 번호 (기본값: 1)
- `limit` (number): 페이지당 항목 수 (기본값: 20)
- `search` (string): 검색어

**응답 예시:**
```json
{
  "data": [
    {
      "id": "prod-123",
      "sku": "ABC-001",
      "name": "Product Name",
      "description": "Description",
      "priceCents": 10000,
      "currency": "USD",
      "categoryId": "cat-1",
      "createdAt": "2026-01-01T00:00:00Z",
      "updatedAt": "2026-01-01T00:00:00Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 100
  }
}
```

#### 상품 생성
| 메서드 | 경로 |
|--------|------|
| POST | `/api/catalog/products` |

**요청 본문:**
```json
{
  "sku": "ABC-001",
  "name": "Product Name",
  "description": "Description",
  "priceCents": 10000,
  "currency": "USD",
  "categoryId": "cat-1"
}
```

#### 상품 상세 조회
| 메서드 | 경로 |
|--------|------|
| GET | `/api/catalog/products/:id` |

**경로 파라미터:**
- `id` (string): 상품 ID

#### 상품 수정
| 메서드 | 경로 |
|--------|------|
| PATCH | `/api/catalog/products/:id` |

**요청 본문 (부분 업데이트):**
```json
{
  "name": "Updated Name",
  "priceCents": 12000
}
```

#### 상품 가격 조회 (가격 규칙 포함)
| 메서드 | 경로 |
|--------|------|
| GET | `/api/catalog/products/:id/price` |

**쿼리 파라미터:**
- `quantity` (number): 구매 수량
- `customerId` (string): 고객 ID (계층 가격 적용용)
- `currency` (string): 통화 코드

**응답 예시:**
```json
{
  "data": {
    "productId": "prod-123",
    "basePriceCents": 10000,
    "appliedRuleIds": ["rule-1", "rule-2"],
    "finalPriceCents": 9000,
    "currency": "USD",
    "discount": 1000,
    "quantity": 100
  }
}
```

#### 상품 가격 이력
| 메서드 | 경로 |
|--------|------|
| GET | `/api/catalog/products/:id/price-history` |

**쿼리 파라미터:**
- `startDate` (ISO-8601): 시작일
- `endDate` (ISO-8601): 종료일
- `limit` (number): 최대 항목 수

### 카테고리 (Categories)

#### 카테고리 목록
| 메서드 | 경로 |
|--------|------|
| GET | `/api/catalog/categories` |

**응답 예시:**
```json
{
  "data": [
    {
      "id": "cat-1",
      "name": "Electronics",
      "description": "Electronic products",
      "parentId": null,
      "createdAt": "2026-01-01T00:00:00Z"
    }
  ]
}
```

#### 카테고리 트리 구조
| 메서드 | 경로 |
|--------|------|
| GET | `/api/catalog/categories/tree` |

**응답 예시:**
```json
{
  "data": [
    {
      "id": "cat-1",
      "name": "Electronics",
      "children": [
        {
          "id": "cat-2",
          "name": "Computers",
          "children": []
        }
      ]
    }
  ]
}
```

### 가격 규칙 (Price Rules)

#### 가격 규칙 생성
| 메서드 | 경로 |
|--------|------|
| POST | `/api/catalog/price-rules` |

**요청 본문:**
```json
{
  "productId": "prod-123",
  "type": "quantity_tier|customer_tier|seasonal",
  "condition": {
    "minQuantity": 100,
    "maxQuantity": 999
  },
  "discount": {
    "type": "percentage|fixed",
    "value": 10
  },
  "validFrom": "2026-01-01T00:00:00Z",
  "validUntil": "2026-12-31T23:59:59Z"
}
```

#### 가격 규칙 삭제
| 메서드 | 경로 |
|--------|------|
| DELETE | `/api/catalog/price-rules/:id` |

#### 상품 검색
| 메서드 | 경로 |
|--------|------|
| GET | `/api/catalog/products/search` |

**쿼리 파라미터:**
- `q` (string): 검색어 (이름, SKU)
- `categoryId` (string): 카테고리 ID
- `priceMin` (number): 최소 가격 (센트)
- `priceMax` (number): 최대 가격 (센트)

---

## 3. INVENTORY SERVICE (포트 7003)

창고, 재고, 예약을 관리합니다.

### 재고 예약 (Reservations)

#### 재고 예약 생성
| 메서드 | 경로 |
|--------|------|
| POST | `/api/inventory/reservations` |

**요청 본문:**
```json
{
  "orderId": "order-123",
  "customerId": "cust-456",
  "items": [
    {
      "productId": "prod-789",
      "quantity": 10,
      "warehouseId": "wh-1"
    }
  ]
}
```

**응답 예시:**
```json
{
  "data": {
    "reservationId": "res-123",
    "orderId": "order-123",
    "status": "pending",
    "items": [
      {
        "productId": "prod-789",
        "quantity": 10,
        "warehouseId": "wh-1",
        "reservedAt": "2026-01-01T00:00:00Z"
      }
    ],
    "expiresAt": "2026-01-02T00:00:00Z"
  }
}
```

#### 재고 예약 커밋 (확정)
| 메서드 | 경로 |
|--------|------|
| POST | `/api/inventory/reservations/:id/commit` |

**요청 본문:**
```json
{
  "reason": "payment_confirmed"
}
```

**설명:** 예약된 재고를 확정하고 실제 재고에서 차감합니다.

#### 재고 예약 해제
| 메서드 | 경로 |
|--------|------|
| POST | `/api/inventory/reservations/:id/release` |

**요청 본문:**
```json
{
  "reason": "order_cancelled"
}
```

**설명:** 예약을 취소하고 재고를 복원합니다.

### 창고 (Warehouses)

#### 창고 목록
| 메서드 | 경로 |
|--------|------|
| GET | `/api/inventory/warehouses` |

**응답 예시:**
```json
{
  "data": [
    {
      "id": "wh-1",
      "name": "Main Warehouse",
      "location": "New York",
      "capacity": 10000,
      "currentStock": 7500
    }
  ]
}
```

### 재고 수준 (Stock Levels)

#### 제품별 재고 조회
| 메서드 | 경로 |
|--------|------|
| GET | `/api/inventory/stock/:productId` |

**응답 예시:**
```json
{
  "data": {
    "productId": "prod-123",
    "warehouses": [
      {
        "warehouseId": "wh-1",
        "onHand": 100,
        "reserved": 30,
        "available": 70
      }
    ],
    "total": {
      "onHand": 100,
      "reserved": 30,
      "available": 70
    }
  }
}
```

### 재고 조정 (Adjustments)

#### 재고 조정 (입고/출고/손실)
| 메서드 | 경로 |
|--------|------|
| POST | `/api/inventory/adjustments` |

**요청 본문:**
```json
{
  "warehouseId": "wh-1",
  "productId": "prod-123",
  "quantity": 50,
  "reason": "stock_count|damage|return|other",
  "notes": "Optional notes"
}
```

### 재고 이동 (Transfers)

#### 창고 간 재고 이동
| 메서드 | 경로 |
|--------|------|
| POST | `/api/inventory/transfers` |

**요청 본문:**
```json
{
  "fromWarehouseId": "wh-1",
  "toWarehouseId": "wh-2",
  "items": [
    {
      "productId": "prod-123",
      "quantity": 50
    }
  ]
}
```

### 저재고 & 순환 판매

#### 저재고 상품 조회
| 메서드 | 경로 |
|--------|------|
| GET | `/api/inventory/low-stock` |

**쿼리 파라미터:**
- `threshold` (number): 저재고 기준값 (기본값: 10)
- `warehouseId` (string): 창고 ID (선택)

#### 순환 판매 (Cycle Count) 생성
| 메서드 | 경로 |
|--------|------|
| POST | `/api/inventory/cycle-counts` |

**요청 본문:**
```json
{
  "warehouseId": "wh-1",
  "items": [
    {
      "productId": "prod-123",
      "expectedQuantity": 100,
      "countedQuantity": 95
    }
  ]
}
```

---

## 4. ORDERS SERVICE (포트 7004)

주문 생성, 관리, 배송을 처리합니다.

### 주문 (Orders)

#### 주문 생성
| 메서드 | 경로 |
|--------|------|
| POST | `/api/orders` |

**요청 본문:**
```json
{
  "customerId": "cust-123",
  "buyerEmail": "buyer@example.com",
  "buyerName": "John Doe",
  "items": [
    {
      "productId": "prod-123",
      "quantity": 10,
      "priceCents": 10000
    }
  ],
  "currency": "USD",
  "shippingAddress": {
    "street": "123 Main St",
    "city": "New York",
    "state": "NY",
    "postalCode": "10001",
    "country": "US"
  }
}
```

**응답 예시:**
```json
{
  "data": {
    "id": "order-123",
    "customerId": "cust-123",
    "status": "confirmed",
    "subtotalCents": 100000,
    "shippingCents": 1000,
    "taxCents": 10100,
    "totalCents": 111100,
    "currency": "USD",
    "items": [...],
    "createdAt": "2026-01-01T00:00:00Z"
  }
}
```

#### 주문 목록
| 메서드 | 경로 |
|--------|------|
| GET | `/api/orders` |

**쿼리 파라미터:**
- `status` (string): 주문 상태 (pending, confirmed, shipped, failed)
- `customerId` (string): 고객 ID
- `startDate` (ISO-8601): 시작일
- `endDate` (ISO-8601): 종료일
- `page` (number): 페이지 번호
- `limit` (number): 페이지당 항목 수

#### 주문 상세
| 메서드 | 경로 |
|--------|------|
| GET | `/api/orders/:id` |

**경로 파라미터:**
- `id` (string): 주문 ID

**응답 예시:**
```json
{
  "data": {
    "id": "order-123",
    "customerId": "cust-123",
    "status": "confirmed",
    "items": [
      {
        "orderId": "order-123",
        "lineId": "line-1",
        "productId": "prod-123",
        "quantity": 10,
        "unitPriceCents": 10000,
        "totalCents": 100000
      }
    ],
    "shipments": [
      {
        "shipmentId": "ship-1",
        "warehouseId": "wh-1",
        "status": "pending",
        "items": [...]
      }
    ],
    "totalCents": 111100,
    "createdAt": "2026-01-01T00:00:00Z"
  }
}
```

#### 주문 취소
| 메서드 | 경로 |
|--------|------|
| POST | `/api/orders/:id/cancel` |

**요청 본문:**
```json
{
  "reason": "customer_requested",
  "notes": "Optional cancellation notes"
}
```

#### 주문 배송
| 메서드 | 경로 |
|--------|------|
| POST | `/api/orders/:id/ship` |

**요청 본문:**
```json
{
  "shipmentId": "ship-1",
  "trackingNumber": "TRACK123456",
  "carrier": "FedEx"
}
```

#### 주문 타임라인 (상태 변화 기록)
| 메서드 | 경로 |
|--------|------|
| GET | `/api/orders/:id/timeline` |

**응답 예시:**
```json
{
  "data": [
    {
      "timestamp": "2026-01-01T00:00:00Z",
      "event": "order.created",
      "status": "pending",
      "actor": "system",
      "details": {}
    },
    {
      "timestamp": "2026-01-01T00:05:00Z",
      "event": "payment.captured",
      "status": "confirmed",
      "details": {
        "paymentId": "pay-123"
      }
    }
  ]
}
```

#### 주문 메모 추가
| 메서드 | 경로 |
|--------|------|
| POST | `/api/orders/:id/notes` |

**요청 본문:**
```json
{
  "note": "Customer requested expedited shipping",
  "internal": true
}
```

### 주문 보고 & 분석

#### 주문 내보내기
| 메서드 | 경로 |
|--------|------|
| GET | `/api/orders/export` |

**쿼리 파라미터:**
- `format` (string): csv, json, excel
- `startDate` (ISO-8601): 시작일
- `endDate` (ISO-8601): 종료일
- `status` (string): 주문 상태

**응답:** CSV/JSON/Excel 파일

#### 배송 SLA 조회
| 메서드 | 경로 |
|--------|------|
| GET | `/api/orders/shipping-sla` |

**응답 예시:**
```json
{
  "data": [
    {
      "orderId": "order-123",
      "createdAt": "2026-01-01T00:00:00Z",
      "shippedAt": "2026-01-02T10:00:00Z",
      "estimatedDeliveryAt": "2026-01-05T00:00:00Z",
      "slaDays": 3,
      "actualDays": 1.42,
      "status": "on_time"
    }
  ]
}
```

---

## 5. PAYMENTS SERVICE (포트 7005)

결제 인텐트, 캡처, 환율을 관리합니다.

### 결제 인텐트 (Payment Intents)

#### 결제 인텐트 생성
| 메서드 | 경로 |
|--------|------|
| POST | `/api/payments/intents` |

**요청 본문:**
```json
{
  "orderId": "order-123",
  "amountCents": 111100,
  "currency": "USD",
  "customerId": "cust-123",
  "paymentMethod": "card|bank_transfer|wallet",
  "metadata": {
    "key": "value"
  }
}
```

**응답 예시:**
```json
{
  "data": {
    "id": "intent-123",
    "orderId": "order-123",
    "status": "pending",
    "amountCents": 111100,
    "currency": "USD",
    "createdAt": "2026-01-01T00:00:00Z",
    "expiresAt": "2026-01-01T01:00:00Z"
  }
}
```

#### 결제 인텐트 조회
| 메서드 | 경로 |
|--------|------|
| GET | `/api/payments/intents/:id` |

#### 결제 인텐트 목록
| 메서드 | 경로 |
|--------|------|
| GET | `/api/payments/intents` |

**쿼리 파라미터:**
- `status` (string): pending, authorized, captured, failed, voided
- `customerId` (string): 고객 ID
- `startDate` (ISO-8601): 시작일
- `endDate` (ISO-8601): 종료일

### 결제 캡처 (Capture)

#### 결제 캡처
| 메서드 | 경로 |
|--------|------|
| POST | `/api/payments/intents/:id/capture` |

**요청 본문:**
```json
{
  "amountCents": 111100,
  "idempotencyKey": "unique-key-for-retry-safety"
}
```

**응답 예시:**
```json
{
  "data": {
    "intentId": "intent-123",
    "captureId": "capture-456",
    "status": "captured",
    "amountCents": 111100,
    "capturedAt": "2026-01-01T00:05:00Z"
  }
}
```

#### 결제 무효화 (Void)
| 메서드 | 경로 |
|--------|------|
| POST | `/api/payments/intents/:id/void` |

**요청 본문:**
```json
{
  "reason": "order_cancelled"
}
```

#### 결제 시도 기록
| 메서드 | 경로 |
|--------|------|
| GET | `/api/payments/intents/:id/attempts` |

**응답 예시:**
```json
{
  "data": [
    {
      "attemptId": "attempt-1",
      "intentId": "intent-123",
      "status": "failed",
      "errorCode": "INSUFFICIENT_FUNDS",
      "errorMessage": "Card declined",
      "attemptedAt": "2026-01-01T00:00:00Z"
    },
    {
      "attemptId": "attempt-2",
      "intentId": "intent-123",
      "status": "succeeded",
      "attemptedAt": "2026-01-01T00:05:00Z"
    }
  ]
}
```

#### 결제 캡처 요약
| 메서드 | 경로 |
|--------|------|
| GET | `/api/payments/intents/:id/capture-summary` |

### 결제 제공자 (Payment Provider)

#### 제공자 메타데이터
| 메서드 | 경로 |
|--------|------|
| GET | `/api/payments/provider` |

**응답 예시:**
```json
{
  "data": {
    "name": "stripe",
    "version": "2023-10-16",
    "capabilities": [
      "card",
      "bank_transfer",
      "wallet"
    ]
  }
}
```

### 외환 환율 (FX Rates)

#### 환율 조회
| 메서드 | 경로 |
|--------|------|
| GET | `/api/payments/fx/:base/:quote` |

**경로 파라미터:**
- `base` (string): 기본 통화 (예: USD)
- `quote` (string): 대상 통화 (예: EUR)

**응답 예시:**
```json
{
  "data": {
    "base": "USD",
    "quote": "EUR",
    "rate": 0.92,
    "timestamp": "2026-01-01T00:00:00Z",
    "expiresAt": "2026-01-01T01:00:00Z"
  }
}
```

#### 모든 환율 조회
| 메서드 | 경로 |
|--------|------|
| GET | `/api/payments/fx` |

**쿼리 파라미터:**
- `base` (string): 기본 통화 (선택)

**응답 예시:**
```json
{
  "data": [
    {
      "base": "USD",
      "quote": "EUR",
      "rate": 0.92
    },
    {
      "base": "USD",
      "quote": "GBP",
      "rate": 0.79
    }
  ]
}
```

---

## 6. SETTLEMENT SERVICE (포트 7006)

재정 원장, 보고서, 정산을 관리합니다.

### 원장 (Ledger)

#### 원장 항목 생성
| 메서드 | 경로 |
|--------|------|
| POST | `/api/settlement/ledger/entries` |

**요청 본문:**
```json
{
  "account": "revenue|expense|refund|payout",
  "amount": {
    "cents": 111100,
    "currency": "USD"
  },
  "reference": {
    "type": "order|payment|return",
    "id": "order-123"
  },
  "description": "Order payment captured",
  "timestamp": "2026-01-01T00:00:00Z"
}
```

**응답 예시:**
```json
{
  "data": {
    "entryId": "entry-123",
    "account": "revenue",
    "amountCents": 111100,
    "currency": "USD",
    "reference": {
      "type": "order",
      "id": "order-123"
    },
    "createdAt": "2026-01-01T00:00:00Z"
  }
}
```

#### 계정 잔액 조회
| 메서드 | 경로 |
|--------|------|
| GET | `/api/settlement/ledger/accounts/:account/balance` |

**경로 파라미터:**
- `account` (string): revenue, expense, refund, payout

**쿼리 파라미터:**
- `currency` (string): 통화 코드 (선택)
- `date` (ISO-8601): 특정 날짜 기준 (선택)

**응답 예시:**
```json
{
  "data": {
    "account": "revenue",
    "balanceCents": 5000000,
    "currency": "USD",
    "asOfDate": "2026-01-01T00:00:00Z"
  }
}
```

### 보고서 (Reports)

#### 일일 보고서
| 메서드 | 경로 |
|--------|------|
| GET | `/api/settlement/reports/daily` |

**쿼리 파라미터:**
- `date` (ISO-8601): 보고 날짜
- `currency` (string): 통화 코드 (선택)

**응답 예시:**
```json
{
  "data": {
    "date": "2026-01-01",
    "revenue": {
      "cents": 50000000,
      "currency": "USD"
    },
    "expenses": {
      "cents": 5000000,
      "currency": "USD"
    },
    "refunds": {
      "cents": 1000000,
      "currency": "USD"
    },
    "payouts": {
      "cents": 44000000,
      "currency": "USD"
    },
    "netProfit": {
      "cents": 1000000,
      "currency": "USD"
    },
    "summary": {
      "ordersCount": 500,
      "refundsCount": 5
    }
  }
}
```

#### 기간 보고서
| 메서드 | 경로 |
|--------|------|
| GET | `/api/settlement/reports/period` |

**쿼리 파라미터:**
- `startDate` (ISO-8601): 시작일
- `endDate` (ISO-8601): 종료일
- `currency` (string): 통화 코드 (선택)

**응답 예시:**
```json
{
  "data": {
    "period": {
      "startDate": "2026-01-01",
      "endDate": "2026-01-31"
    },
    "revenue": {
      "cents": 1500000000,
      "currency": "USD"
    },
    "expenses": {
      "cents": 150000000,
      "currency": "USD"
    },
    "totalRefunds": {
      "cents": 30000000,
      "currency": "USD"
    },
    "netProfit": {
      "cents": 1320000000,
      "currency": "USD"
    },
    "dailyBreakdown": [...]
  }
}
```

### 정산 실행 (Settlement Runs)

#### 정산 실행 생성
| 메서드 | 경로 |
|--------|------|
| POST | `/api/settlement/settlements/run` |

**요청 본문:**
```json
{
  "runDate": "2026-01-31",
  "currency": "USD",
  "description": "Monthly settlement for January"
}
```

**응답 예시:**
```json
{
  "data": {
    "settlementId": "settle-123",
    "runDate": "2026-01-31",
    "status": "pending",
    "totalCents": 1320000000,
    "currency": "USD",
    "createdAt": "2026-01-31T00:00:00Z"
  }
}
```

#### 정산 상세
| 메서드 | 경로 |
|--------|------|
| GET | `/api/settlement/settlements/:id` |

**응답 예시:**
```json
{
  "data": {
    "settlementId": "settle-123",
    "runDate": "2026-01-31",
    "status": "completed",
    "totalCents": 1320000000,
    "breakdown": {
      "revenue": 1500000000,
      "expenses": 150000000,
      "refunds": 30000000
    },
    "lines": [...]
  }
}
```

#### 정산 라인 항목
| 메서드 | 경로 |
|--------|------|
| GET | `/api/settlement/settlements/:id/lines` |

**응답 예시:**
```json
{
  "data": [
    {
      "lineId": "line-1",
      "settlementId": "settle-123",
      "account": "revenue",
      "amountCents": 1500000000,
      "entryCount": 5000
    }
  ]
}
```

#### 정산 라인 상세
| 메서드 | 경로 |
|--------|------|
| GET | `/api/settlement/settlements/:id/lines/:lineId` |

---

## 7. RETURNS SERVICE (포트 7007)

반품 및 환불을 관리합니다.

### 반품 (Returns)

#### 반품 요청 생성
| 메서드 | 경로 |
|--------|------|
| POST | `/api/returns` |

**요청 본문:**
```json
{
  "orderId": "order-123",
  "customerId": "cust-123",
  "reason": "defective|wrong_item|damaged|changed_mind",
  "items": [
    {
      "orderLineId": "line-1",
      "productId": "prod-123",
      "quantity": 5,
      "condition": "unopened|opened|damaged"
    }
  ],
  "notes": "Optional return notes"
}
```

**응답 예시:**
```json
{
  "data": {
    "returnId": "return-123",
    "orderId": "order-123",
    "customerId": "cust-123",
    "status": "created",
    "items": [...],
    "createdAt": "2026-01-01T00:00:00Z"
  }
}
```

#### 반품 목록
| 메서드 | 경로 |
|--------|------|
| GET | `/api/returns` |

**쿼리 파라미터:**
- `status` (string): created, approved, rejected, completed
- `customerId` (string): 고객 ID
- `startDate` (ISO-8601): 시작일
- `endDate` (ISO-8601): 종료일

#### 반품 상세
| 메서드 | 경로 |
|--------|------|
| GET | `/api/returns/:id` |

**응답 예시:**
```json
{
  "data": {
    "returnId": "return-123",
    "orderId": "order-123",
    "customerId": "cust-123",
    "status": "approved",
    "items": [
      {
        "returnLineId": "rline-1",
        "orderLineId": "line-1",
        "productId": "prod-123",
        "quantity": 5,
        "refundAmountCents": 50000
      }
    ],
    "totalRefundCents": 50000,
    "approvedAt": "2026-01-02T00:00:00Z"
  }
}
```

#### 반품 승인
| 메서드 | 경로 |
|--------|------|
| POST | `/api/returns/:id/approve` |

**요청 본문:**
```json
{
  "notes": "Return approved",
  "refundMethod": "original_payment|store_credit|check"
}
```

#### 반품 거절
| 메서드 | 경로 |
|--------|------|
| POST | `/api/returns/:id/reject` |

**요청 본문:**
```json
{
  "reason": "outside_return_window|condition_check_failed",
  "notes": "Return rejected due to damage"
}
```

---

## 8. NOTIFICATIONS SERVICE (포트 7008)

웹훅 구독 및 이벤트 알림을 관리합니다.

### 웹훅 구독 (Webhooks)

#### 웹훅 등록
| 메서드 | 경로 |
|--------|------|
| POST | `/api/notifications/webhooks` |

**요청 본문:**
```json
{
  "url": "https://example.com/webhook",
  "events": [
    "order.created",
    "order.confirmed",
    "payment.captured",
    "return.created"
  ],
  "active": true,
  "secret": "webhook-secret-key"
}
```

**응답 예시:**
```json
{
  "data": {
    "webhookId": "hook-123",
    "url": "https://example.com/webhook",
    "events": [...],
    "active": true,
    "createdAt": "2026-01-01T00:00:00Z"
  }
}
```

#### 웹훅 목록
| 메서드 | 경로 |
|--------|------|
| GET | `/api/notifications/webhooks` |

**쿼리 파라미터:**
- `active` (boolean): 활성 웹훅만
- `event` (string): 특정 이벤트 구독자만

#### 웹훅 상세
| 메서드 | 경로 |
|--------|------|
| GET | `/api/notifications/webhooks/:id` |

#### 웹훅 삭제
| 메서드 | 경로 |
|--------|------|
| DELETE | `/api/notifications/webhooks/:id` |

### 이벤트 (Events)

#### 이벤트 발행
| 메서드 | 경로 |
|--------|------|
| POST | `/api/notifications/events` |

**요청 본문:**
```json
{
  "eventType": "order.created",
  "data": {
    "orderId": "order-123",
    "customerId": "cust-123",
    "totalCents": 111100
  },
  "timestamp": "2026-01-01T00:00:00Z"
}
```

**응답 예시:**
```json
{
  "data": {
    "eventId": "event-456",
    "eventType": "order.created",
    "sentAt": "2026-01-01T00:00:00Z",
    "deliveries": 3
  }
}
```

### 전달 로그 (Deliveries)

#### 전달 목록
| 메서드 | 경로 |
|--------|------|
| GET | `/api/notifications/deliveries` |

**쿼리 파라미터:**
- `webhookId` (string): 특정 웹훅
- `status` (string): pending, success, failed
- `startDate` (ISO-8601): 시작일
- `endDate` (ISO-8601): 종료일

**응답 예시:**
```json
{
  "data": [
    {
      "deliveryId": "dlv-1",
      "webhookId": "hook-123",
      "eventId": "event-456",
      "status": "failed",
      "statusCode": 500,
      "attemptCount": 3,
      "lastAttemptAt": "2026-01-01T00:10:00Z",
      "nextRetryAt": "2026-01-01T01:00:00Z"
    }
  ]
}
```

#### 전달 재시도
| 메서드 | 경로 |
|--------|------|
| POST | `/api/notifications/deliveries/:id/retry` |

**요청 본문:**
```json
{
  "force": false
}
```

---

## 9. SYNTHETIC MONITOR SERVICE (포트 해당 없음)

모니터링 및 자동화 서비스입니다. **API 엔드포인트를 노출하지 않습니다.**

---

## 공통 에러 응답

모든 서비스는 다음 형식으로 에러를 반환합니다:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable error message",
    "details": {
      "field": "fieldName",
      "reason": "Additional context"
    }
  }
}
```

### 공통 에러 코드

| HTTP 상태 | 에러 코드 | 설명 |
|----------|---------|------|
| 400 | VALIDATION_ERROR | 입력 값 검증 실패 |
| 400 | INVALID_REQUEST | 잘못된 요청 형식 |
| 401 | UNAUTHORIZED | API 키 누락 또는 유효하지 않음 |
| 403 | FORBIDDEN | 권한 부족 |
| 404 | NOT_FOUND | 리소스를 찾을 수 없음 |
| 409 | CONFLICT | 상태 충돌 (예: 이미 확정된 주문 재확정 시도) |
| 429 | RATE_LIMIT_EXCEEDED | 속도 제한 초과 |
| 500 | INTERNAL_ERROR | 내부 서버 오류 |
| 502 | BAD_GATEWAY | 하위 서비스 오류 |
| 503 | SERVICE_UNAVAILABLE | 서비스 일시적 불가 |

---

## API 호출 예제

### 전체 주문 생성 흐름

```bash
# 1. 상품 가격 조회
curl -X GET \
  'http://localhost:8080/api/catalog/products/prod-123/price?quantity=10' \
  -H 'x-api-key: demo-key-1'

# 2. 주문 생성
curl -X POST \
  'http://localhost:8080/api/orders' \
  -H 'x-api-key: demo-key-1' \
  -H 'Content-Type: application/json' \
  -d '{
    "customerId": "cust-123",
    "buyerEmail": "buyer@example.com",
    "buyerName": "John Doe",
    "items": [
      {
        "productId": "prod-123",
        "quantity": 10,
        "priceCents": 10000
      }
    ],
    "currency": "USD",
    "shippingAddress": {
      "street": "123 Main St",
      "city": "New York",
      "state": "NY",
      "postalCode": "10001",
      "country": "US"
    }
  }'

# 3. 주문 상세 확인
curl -X GET \
  'http://localhost:8080/api/orders/order-123' \
  -H 'x-api-key: demo-key-1'

# 4. 배송
curl -X POST \
  'http://localhost:8080/api/orders/order-123/ship' \
  -H 'x-api-key: demo-key-1' \
  -H 'Content-Type: application/json' \
  -d '{
    "shipmentId": "ship-1",
    "trackingNumber": "TRACK123456",
    "carrier": "FedEx"
  }'
```

---

## 통계

| 항목 | 수량 |
|-----|-----|
| **서비스 수** | 8개 (Gateway 제외) |
| **총 엔드포인트** | 56개 |
| **HTTP 메서드** | GET, POST, PATCH, DELETE |
| **경로 파라미터** | ID, 제품ID, 계정, 라인ID, 통화쌍 등 |
| **쿼리 파라미터** | 페이지네이션, 필터, 날짜 범위 등 |

---

**마지막 업데이트:** 2026-06-26
