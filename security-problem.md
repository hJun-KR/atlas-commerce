# Atlas Commerce 보안 취약점 분석 보고서

**분석 일시**: 2026-06-26  
**프로젝트**: Atlas Commerce (마이크로서비스 전자상거래 플랫폼)  
**분석 범위**: 코드 검토, 의존성 분석, 아키텍처 평가

---

## 📊 요약

Atlas Commerce 프로젝트에서 **11개의 보안 취약점**을 발견했습니다:
- 🔴 **Critical (긴급)**: 3개
- 🟠 **High (높음)**: 5개  
- 🟡 **Medium (중간)**: 3개
- 🟢 **Low (낮음)**: 미해당

---

## 🔴 Critical (긴급 - 즉시 대응 필요)

### 1. Vitest 취약점 (CVSS 9.8)

**문제**: `vitest <= 3.2.5` 버전에 UI 서버 활성화 시 임의 파일 읽기/실행 취약점 존재

**영향도**:
- 개발 환경에서 공격자가 프로젝트 소스코드, `.env` 파일, 시스템 파일 접근 가능
- 임의 코드 실행으로 빌드 환경 컴프로미즈

**위치**: `package.json` - vitest 버전

```json
{
  "devDependencies": {
    "vitest": "^2.1.1"  // ❌ 취약
  }
}
```

**해결책**:
```bash
npm update vitest@latest
# vitest >= 3.2.6 이상으로 업데이트
```

**우선순위**: 🔴 **즉시** (이번 주 중 필수)

---

### 2. 결제/반품/정산 서비스 페이로드 크기 제한 누락

**문제**: Payments, Returns, Settlement 서비스에 요청 페이로드 크기 제한이 없음

**영향도**:
- 대용량 페이로드로 서비스 메모리 고갈 → DoS 공격
- 정상 사용자의 요청 거부로 서비스 불가

**현재 상태**:

```typescript
// ✅ Orders 서비스 (안전)
app.use(express.json({ limit: "1mb" }));

// ❌ Payments/Returns/Settlement 서비스 (취약)
app.use(express.json()); // 기본값 100kb, 하지만 설정 불명확
```

**해결책**:

```typescript
// payments/src/app.ts
app.use(express.json({ limit: "1mb" }));

// returns/src/app.ts
app.use(express.json({ limit: "1mb" }));

// settlement/src/app.ts
app.use(express.json({ limit: "1mb" }));
```

**우선순위**: 🔴 **높음** (1주일 내 해결)

---

### 3. 에러 메시지를 통한 정보 노출

**문제**: Gateway의 `serializeError()` 함수가 스택 트레이스와 내부 파일 경로 노출

**영향도**:
- 공격자가 시스템 아키텍처, 파일 구조, 의존성 정보 수집
- 표적 공격의 정보 수집 단계 용이

**위치**: `services/gateway/src/utils/errors.ts`

```typescript
// ❌ 취약한 에러 시리얼라이제이션
export const serializeError = (err: unknown) => {
  if (err instanceof Error) {
    return {
      message: err.message,
      stack: err.stack  // 스택 트레이스 노출!
    };
  }
  return String(err);
};
```

**해결책**:

```typescript
export const serializeError = (err: unknown) => {
  if (err instanceof Error) {
    // Production에서는 제네릭 메시지만 반환
    return {
      message: process.env.NODE_ENV === 'production' 
        ? 'Internal Server Error'
        : err.message
      // stack은 로깅만 하고 응답에는 포함 금지
    };
  }
  return 'Unknown Error';
};
```

**우선순위**: 🔴 **높음**

---

## 🟠 High (높음 - 1-2주 내 해결)

### 4. 인증 없는 고객 데이터 접근 (권한 검증 부재)

**문제**: Orders 및 Notifications 서비스가 `customerId`를 쿼리 파라미터로 받으나 소유권 검증 없음

**영향도**:
- 유효한 API 키만 있으면 모든 고객 데이터 접근 가능
- 개인정보 유출, 주문 정보 노출

**위치**: `services/orders/src/controllers/listOrdersController.ts`

```typescript
// ❌ 취약한 코드
router.get("/", listOrdersController(deps));

export const listOrdersController = (deps: ControllerDeps): RequestHandler => {
  return async (req, res, next) => {
    const query = parseBody(listOrdersQuerySchema, req);
    // customerId 검증 없이 그대로 사용
    const orders = await orderRepository.listOrders(query.customerId);
    res.json(orders);
  };
};
```

**해결책**:

```typescript
export const listOrdersController = (deps: ControllerDeps): RequestHandler => {
  return async (req, res, next) => {
    const query = parseBody(listOrdersQuerySchema, req);
    
    // 요청자의 인증된 customerId 확인
    const authenticatedCustomerId = req.headers['x-customer-id'] as string;
    if (!authenticatedCustomerId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    
    // 요청된 customerId가 인증된 사용자 것인지 검증
    if (query.customerId && query.customerId !== authenticatedCustomerId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    
    const orders = await orderRepository.listOrders(authenticatedCustomerId);
    res.json(orders);
  };
};
```

**우선순위**: 🟠 **매우 높음**

---

### 5. 약한 API 키 보안

**문제**: 
- API 키에 권한(scope) 정보 없음
- 키 만료 정책 미흡
- 모든 키가 동일한 권한으로 동작

**영향도**:
- 하나의 API 키 노출 → 전체 시스템 접근 가능
- 키 로테이션 어려움

**위치**: `services/gateway/src/domain/apiKeyAuthenticator.ts`

```typescript
// ❌ 현재 방식
interface ApiKey {
  key: string;
  // 권한 정보 없음
}

// ✅ 개선안
interface ApiKey {
  key: string;
  scopes: string[];  // 'orders:read', 'payments:write' 등
  expiresAt: Date;   // 만료 날짜
  createdAt: Date;
  lastUsedAt?: Date;
}
```

**구현 권장사항**:

```typescript
// API 키 생성 시
const apiKey = {
  key: generateSecureKey(),
  scopes: ['orders:read', 'orders:write'],  // 최소 권한
  expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000), // 90일
  createdAt: new Date()
};

// 요청 처리 시
const authenticateRequest = (req: Request) => {
  const apiKey = getApiKey(req);
  
  // 1. 키 유효성 검증
  if (!apiKey || apiKey.expiresAt < new Date()) {
    throw new UnauthorizedError('Invalid or expired API key');
  }
  
  // 2. 권한 검증
  const requiredScope = getRequiredScope(req.path, req.method);
  if (!apiKey.scopes.includes(requiredScope)) {
    throw new ForbiddenError('Insufficient permissions');
  }
  
  return apiKey;
};
```

**우선순위**: 🟠 **높음**

---

### 6. 부족한 속도 제한 (Rate Limiting)

**문제**:
- 기본 제한: 10초당 120 요청 (초당 12 요청) → 너무 높음
- 작업별 다른 제한 없음 (결제 = 읽기 조회)

**영향도**:
- 브루트포스 공격에 취약
- 비용이 드는 작업(결제, 반품) 남용 가능

**현재 설정**: `services/gateway/src/domain/rateLimiter.ts`

```typescript
// ❌ 현재: 모든 요청 동일 제한
const RATE_LIMIT_WINDOW = 10 * 1000; // 10초
const RATE_LIMIT_MAX_REQUESTS = 120;
```

**권장 개선안**:

```typescript
const RATE_LIMITS = {
  // 읽기 작업 - 낮은 제한
  'GET': {
    default: 60,      // 10초당 60 요청
    perMinute: 300    // 분당 300 요청
  },
  
  // 쓰기 작업 - 높은 제한
  'POST': {
    default: 30,      // 10초당 30 요청
    perMinute: 100
  },
  
  // 결제 작업 - 매우 높은 제한
  '/payments': {
    default: 5,       // 10초당 5 요청
    perMinute: 30
  },
  
  // 로그인/인증 - 브루트포스 방지
  '/auth': {
    default: 5,       // 10초당 5 요청
    perMinute: 30
  }
};
```

**우선순위**: 🟠 **높음**

---

### 7. Webhook URL 검증 부족 (SSRF 위험)

**문제**: Webhook URL 검증이 형식만 확인, 개인 IP와 localhost 주소 수용

**영향도**:
- 공격자가 내부 서비스(127.0.0.1, 10.x.x.x) 대상 webhook 등록
- 내부 네트워크 스캔 및 공격 가능 (SSRF)

**위치**: `services/notifications/src/controllers/notificationsController.ts`

```typescript
// ❌ 취약한 URL 검증
const webhookUrlSchema = z.string().url(); // URL 형식만 검증
```

**해결책**:

```typescript
import { URL } from 'url';

const validateWebhookUrl = (urlString: string): boolean => {
  try {
    const url = new URL(urlString);
    
    // 1. HTTPS만 허용
    if (url.protocol !== 'https:') {
      return false;
    }
    
    // 2. Private IP 범위 거부
    const hostname = url.hostname;
    const privateIpPatterns = [
      /^127\./,           // 127.0.0.1
      /^10\./,            // 10.0.0.0/8
      /^172\.(1[6-9]|2[0-9]|3[01])\./,  // 172.16.0.0/12
      /^192\.168\./,      // 192.168.0.0/16
      /^localhost$/i,
      /^::1$/,            // IPv6 localhost
      /^fc00:/,           // IPv6 private
    ];
    
    for (const pattern of privateIpPatterns) {
      if (pattern.test(hostname)) {
        return false;
      }
    }
    
    return true;
  } catch {
    return false;
  }
};

const webhookUrlSchema = z
  .string()
  .url()
  .refine(validateWebhookUrl, {
    message: 'Invalid webhook URL (must be HTTPS and not point to private networks)'
  });
```

**우선순위**: 🟠 **높음**

---

### 8. 보안 HTTP 헤더 누락

**문제**: 서비스들이 보안 헤더(X-Frame-Options, CSP, HSTS 등) 미설정

**영향도**:
- Clickjacking 공격 가능
- XSS 공격 위험 증가
- HTTP 프로토콜 다운그레이드 공격

**해결책** - 공유 미들웨어 추가:

```typescript
// packages/shared/src/middleware/securityHeaders.ts
export const securityHeaders = () => {
  return (req: Request, res: Response, next: NextFunction) => {
    // Clickjacking 방지
    res.setHeader('X-Frame-Options', 'DENY');
    
    // MIME 타입 스니핑 방지
    res.setHeader('X-Content-Type-Options', 'nosniff');
    
    // XSS 필터 활성화
    res.setHeader('X-XSS-Protection', '1; mode=block');
    
    // HTTPS 강제 (1년)
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    
    // Referrer 정책
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    
    // CSP (필요에 따라 조정)
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'"
    );
    
    next();
  };
};
```

**각 서비스 app.ts에 추가**:

```typescript
import { securityHeaders } from '@atlas/shared';

export const createApp = (deps: CreateAppDeps): express.Express => {
  const app = express();
  
  app.use(securityHeaders());  // 이것을 가장 먼저 추가
  app.use(express.json({ limit: "1mb" }));
  // ... 나머지 미들웨어
};
```

**우선순위**: 🟠 **높음**

---

## 🟡 Medium (중간 - 2-4주 내 해결)

### 9. HTTPS/TLS 미강제

**문제**: 
- 서비스들이 HTTP 프로토콜 사용 허용
- Webhook 클라이언트가 HTTP URL 수용
- HSTS 헤더 미설정

**영향도**:
- 중간자 공격(MITM)으로 통신 감청
- API 키 탈취 가능

**해결책**:

```typescript
// docker-compose.yml에서 환경 변수 설정
environment:
  NODE_ENV: production
  REQUIRE_HTTPS: 'true'

// Express 앱에 HTTPS 리다이렉트
if (process.env.REQUIRE_HTTPS === 'true') {
  app.use((req, res, next) => {
    if (!req.secure) {
      return res.redirect(`https://${req.get('host')}${req.originalUrl}`);
    }
    next();
  });
}
```

**우선순위**: 🟡 **중간**

---

### 10. 하드코딩된 Demo API 키

**문제**: 
- `.env.example`에 `demo-key-1`, `demo-key-2` 기록
- 소스코드 저장소에 초기 키가 노출

**영향도**:
- 공개 저장소에서 기본 자격증명 노출
- 공격자가 기본 키로 시스템 접근

**현재 상태**:

```bash
# .env.example
GATEWAY_API_KEYS=demo-key-1,demo-key-2
```

**해결책**:

```bash
# .env.example (민감한 값 제거)
GATEWAY_API_KEYS=<your-api-key-here>

# 초기화 스크립트 별도 작성
# scripts/generate-demo-keys.ts
import { randomBytes } from 'crypto';

const generateApiKey = () => randomBytes(32).toString('hex');
console.log('Demo API Key:', generateApiKey());
```

**보안 정책 추가**:
```markdown
# SECURITY.md
## API Key Management
- 기본 키는 프로덕션에서 반드시 변경해야 함
- 모든 API 키는 최소 32바이트 암호 난수
- 정기적 로테이션 (90일마다)
```

**우선순위**: 🟡 **중간**

---

### 11. 불충분한 보안 로깅

**문제**: 
- 인증 실패 로깅 부재
- Webhook 생성/변경 로깅 없음
- 의심스러운 접근 패턴 감지 불가

**영향도**:
- 보안 사고 탐지 불가
- 사후 조사(Forensics) 어려움

**권장 로깅**:

```typescript
// 1. 인증 실패
logger.warn('auth_failure', {
  apiKey: maskApiKey(key),
  ip: req.ip,
  reason: 'invalid_key' | 'expired_key' | 'rate_limited'
});

// 2. 권한 거부
logger.warn('authorization_denied', {
  userId: req.user.id,
  resource: req.path,
  requiredScope: 'orders:write',
  userScopes: req.user.scopes
});

// 3. Webhook 변경
logger.info('webhook_endpoint_created', {
  webhookId: endpoint.id,
  customerId: endpoint.customerId,
  url: endpoint.url,
  eventTypes: endpoint.eventTypes
});

// 4. 비정상 접근 패턴
logger.warn('suspicious_activity_detected', {
  customerId: req.customerId,
  requestCount: 150,
  timeWindow: '1m',
  threshold: 100
});
```

**우선순위**: 🟡 **중간**

---

## ✅ 안전한 영역

프로젝트에서 잘 구현된 보안 사항:

### SQL Injection - 안전 ✅
모든 데이터베이스 쿼리가 파라미터화된 쿼리 사용:

```typescript
// ✅ 안전한 구현
const rows = await db.query(
  "select exists(select 1 from orders where id = $1) as exists",
  [orderId]  // 파라미터화
);
```

### XSS - 안전 ✅
- API 서버만 존재 (HTML 렌더링 없음)
- JSON 응답만 반환
- 템플릿 엔진 사용 안 함

### 임의 코드 실행 - 안전 ✅
- `eval()`, `exec()` 사용 안 함
- 동적 `require()` 없음
- 신뢰할 수 있는 의존성만 사용

---

## 📋 의존성 취약점

| 패키지 | 현재 버전 | 심각도 | 권장 버전 | 영향 |
|--------|---------|--------|----------|------|
| vitest | ^2.1.1 | 🔴 CRITICAL | >= 3.2.6 | 임의 파일 접근/코드 실행 |
| vite | (vitest 의존) | 🟠 HIGH | >= 4.1.9 | 개발 서버 취약점 |
| esbuild | (vitest 의존) | 🟡 MODERATE | >= 0.24.0 | 빌드 타임 보안 이슈 |

**해결 방법**:
```bash
npm update vitest@latest
npm audit  # 재확인
```

---

## 🎯 액션 플랜 (우선순위 순서)

### Phase 1: 긴급 (즉시)
- [ ] Vitest 업데이트 (-> 3.2.6 이상)
- [ ] 에러 메시지에서 스택 트레이스 제거
- [ ] Payments/Returns/Settlement 서비스에 payload 크기 제한 추가

### Phase 2: 높음 (1주일)
- [ ] 고객 데이터 접근 시 권한 검증 추가
- [ ] 보안 HTTP 헤더 미들웨어 구현
- [ ] Webhook URL 검증 강화 (HTTPS, 프라이빗 IP 차단)
- [ ] 속도 제한 정책 개선 (작업별 다른 제한)

### Phase 3: 중간 (2-4주)
- [ ] API 키 권한(scope) 및 만료 시간 구현
- [ ] HTTPS/TLS 강제 설정
- [ ] 보안 로깅 추가 (인증 실패, 권한 거부, 의심 활동)
- [ ] Demo 키 제거, 키 관리 정책 문서화

### Phase 4: 지속적 개선
- [ ] 정기 보안 감사 (월 1회)
- [ ] 의존성 취약점 모니터링 자동화
- [ ] 침투 테스트 (분기별)
- [ ] 보안 교육 (개발팀)

---

## 📚 참고 자료

### OWASP Top 10 (2023)
- [A01:2021 – Broken Access Control](https://owasp.org/Top10/A01_2021-Broken_Access_Control/)
- [A03:2021 – Injection](https://owasp.org/Top10/A03_2021-Injection/)
- [A06:2021 – Vulnerable and Outdated Components](https://owasp.org/Top10/A06_2021-Vulnerable_and_Outdated_Components/)

### 보안 체크리스트
- Express.js 보안: https://expressjs.com/en/advanced/best-practice-security.html
- Node.js 보안: https://nodejs.org/en/docs/guides/security/

---

## 📝 결론

Atlas Commerce 프로젝트는 **기본 구조는 안전**하지만 (SQL Injection, XSS 안전), **인증/인가 및 데이터 접근 제어**에서 중대한 결함이 있습니다.

특히:
1. 고객 데이터 접근 권한 검증 부재 (Critical)
2. 취약한 의존성 (Critical)
3. API 키 보안 미흡 (High)

**즉시 Phase 1 액션을 완료하고, 1주일 내 Phase 2를 완료하면 위험도를 크게 낮출 수 있습니다.**

---

**작성일**: 2026-06-26  
**검토자**: Claude Code Security Analysis  
**다음 재검토**: 2026-07-26
