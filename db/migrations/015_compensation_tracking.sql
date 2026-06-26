-- 보상 트랜잭션 추적 테이블
--
-- 영향도: 최소
-- - Orders 서비스의 보상 실패 추적에만 사용
-- - 응답 형식 변경 없음
-- - 관리자 대시보드용 감사 테이블

CREATE SCHEMA IF NOT EXISTS orders;

CREATE TABLE IF NOT EXISTS orders.compensation_records (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'partial_failed', 'failed')),
  reason TEXT,
  manual_intervention_required BOOLEAN DEFAULT FALSE,
  manual_intervention_reason TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_compensation_records_order_id ON orders.compensation_records(order_id);
CREATE INDEX idx_compensation_records_status ON orders.compensation_records(status);
CREATE INDEX idx_compensation_records_manual_intervention
  ON orders.compensation_records(manual_intervention_required)
  WHERE manual_intervention_required = TRUE;

CREATE TABLE IF NOT EXISTS orders.compensation_steps (
  id BIGSERIAL PRIMARY KEY,
  compensation_id UUID NOT NULL REFERENCES orders.compensation_records(id),
  step_name TEXT NOT NULL,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('reservation', 'payment_intent')),
  resource_id UUID NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('release', 'void')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'in_progress', 'success', 'failed')),
  attempts INT DEFAULT 1,
  last_error TEXT,
  last_attempt_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_compensation_steps_compensation_id ON orders.compensation_steps(compensation_id);
CREATE INDEX idx_compensation_steps_status ON orders.compensation_steps(status);
CREATE INDEX idx_compensation_steps_resource_id ON orders.compensation_steps(resource_id);
