import { describe, it, expect } from '@jest/globals';
import { PORTS } from '../src/utils/ports.js';

describe('Ports Definition', () => {
  it('should have a list of common dangerous ports', () => {
    expect(PORTS.length).toBeGreaterThan(0);
    const ssh = PORTS.find(p => p.port === 22);
    expect(ssh).toBeDefined();
    expect(ssh?.service).toBe('SSH');
  });

  it('should mark Telnet as dangerous and critical', () => {
    const telnet = PORTS.find(p => p.port === 23);
    expect(telnet?.dangerous).toBe(true);
    expect(telnet?.severity).toBe('critical');
  });

  it('should mark Redis as highly dangerous (CVSS 10)', () => {
    const redis = PORTS.find(p => p.port === 6379);
    expect(redis?.cvss).toBe(10.0);
    expect(redis?.severity).toBe('critical');
  });

  it('should contain basic web ports 80 and 443', () => {
    expect(PORTS.find(p => p.port === 80)).toBeDefined();
    expect(PORTS.find(p => p.port === 443)).toBeDefined();
  });

  it('should have unique port numbers in the list', () => {
    const portNumbers = PORTS.map(p => p.port);
    const uniquePorts = new Set(portNumbers);
    expect(uniquePorts.size).toBe(portNumbers.length);
  });
});
