import { describe, expect, it } from 'vitest';
import { isIpAddress } from '../src/components/YouTubeEmbed';

// YouTube won't play under a bare IP address, so these go through the website's player page.
describe('isIpAddress', () => {
  it('is true for the addresses phones, tablets and the TV use', () => {
    expect(isIpAddress('192.168.1.20')).toBe(true);
    expect(isIpAddress('10.0.0.5')).toBe(true);
    expect(isIpAddress('127.0.0.1')).toBe(true);
    expect(isIpAddress('[::1]')).toBe(true);
    expect(isIpAddress('fe80::1')).toBe(true);
  });

  it('is false for names, where YouTube plays as it is', () => {
    expect(isIpAddress('localhost')).toBe(false);
    expect(isIpAddress('klaudias-macbook-pro.local')).toBe(false);
    expect(isIpAddress('homeworkouthero.com')).toBe(false);
    expect(isIpAddress('1.2.3.example.com')).toBe(false);
  });
});
