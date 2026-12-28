import { describe, expect, it } from 'vitest';
import { isTestDevice, testCode } from './testMode';

describe('test mode', () => {
  it('reads the code from a #test= link only', () => {
    expect(testCode('#test=long-secret%201')).toBe('long-secret 1');
    expect(testCode('#test=100%')).toBe('100%');
    expect(testCode('#test=')).toBeNull();
    expect(testCode('#history')).toBeNull();
    expect(testCode('#/t/test=x')).toBeNull();
  });

  it('is a test device only with the cookie', () => {
    expect(isTestDevice('')).toBe(false);
    expect(isTestDevice('a=1; shb_test=abc')).toBe(true);
    expect(isTestDevice('shb_test=')).toBe(false);
    expect(isTestDevice('not_shb_test=abc')).toBe(false);
  });
});
