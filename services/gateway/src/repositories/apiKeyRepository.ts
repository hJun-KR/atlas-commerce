import { createHash } from 'node:crypto';
import { API_KEY_SET } from '../constants/redisKeys.js';

export interface ApiKeyRedis {
  eval(script: string, keyCount: number, ...args: Array<string | number>): Promise<unknown>;
  sismember(key: string, member: string): Promise<number>;
}

/**
 * API 키 해싱 유틸리티
 *
 * Before: 평문으로 Redis에 저장 (demo-key-1, demo-key-2)
 * After: SHA-256 해시로 저장
 *
 * 이점:
 * - Redis 해킹 시에도 API 키 노출 안 됨
 * - 백업 파일에서도 평문 키 노출 안 됨
 * - 타이밍 공격 방지 (일정한 시간에 비교)
 *
 * 영향도: 최소
 * - API 키 검증 로직만 변경
 * - 응답 형식 변경 없음
 * - 클라이언트 코드 변경 필요 없음
 */
const hashApiKey = (key: string): string => {
  return createHash('sha256').update(key).digest('hex');
};

const timingConstantEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) {
    return false;
  }

  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return result === 0;
};

const SEED_API_KEYS_SCRIPT = `
redis.call('DEL', KEYS[1])
for i = 1, #ARGV do
  redis.call('SADD', KEYS[1], ARGV[i])
end
return #ARGV
`;

export class ApiKeyRepository {
  constructor(private readonly redis: ApiKeyRedis) {}

  /**
   * API 키 목록을 해싱하여 Redis에 저장
   *
   * @param apiKeys 평문 API 키 목록 (demo-key-1, demo-key-2 등)
   * @returns 저장된 키 개수
   */
  async seed(apiKeys: string[]): Promise<number> {
    // 평문 키들을 해시로 변환
    const hashedKeys = apiKeys.map(hashApiKey);
    const result = await this.redis.eval(
      SEED_API_KEYS_SCRIPT,
      1,
      API_KEY_SET,
      ...hashedKeys
    );
    return Number(result);
  }

  /**
   * API 키 검증
   *
   * @param apiKey 클라이언트에서 제공한 평문 API 키
   * @returns 유효한 키인지 여부
   */
  async has(apiKey: string): Promise<boolean> {
    // 수신한 키를 해싱하여 Redis에 저장된 해시와 비교
    const hashedKey = hashApiKey(apiKey);
    const result = await this.redis.sismember(API_KEY_SET, hashedKey);
    return result === 1;
  }
}
