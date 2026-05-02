import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { EventEmitter } from 'events';

// In ESM, native modules must be mocked using unstable_mockModule before they are imported
jest.unstable_mockModule('https', () => ({
  request: jest.fn(),
}));

// We must use dynamic imports for the module under test and the mock
const https = await import('https');
const { getPublicIp, resetIpCache } = await import('../../src/infrastructure/utils/network.js');

describe('Network Utility', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetIpCache();
  });

  it('should fetch and return public IP', async () => {
    const mockRes = new EventEmitter() as any;
    const mockReq = new EventEmitter() as any;
    mockReq.end = jest.fn();

    (https.request as jest.Mock).mockImplementation((opts: any, callback: any) => {
      callback(mockRes);
      return mockReq;
    });

    const promise = getPublicIp();
    
    // Simulate data receiving
    mockRes.emit('data', JSON.stringify({ ip: '1.2.3.4' }));
    mockRes.emit('end');

    const ip = await promise;
    expect(ip).toBe('1.2.3.4');
  });

  it('should return null on request error', async () => {
    const mockReq = new EventEmitter() as any;
    mockReq.end = jest.fn();

    (https.request as jest.Mock).mockImplementation(() => mockReq);

    const promise = getPublicIp();
    mockReq.emit('error', new Error('Fail'));

    const ip = await promise;
    expect(ip).toBeNull();
  });

  it('should return null on timeout', async () => {
    const mockReq = new EventEmitter() as any;
    mockReq.end = jest.fn();
    mockReq.destroy = jest.fn();

    (https.request as jest.Mock).mockImplementation(() => mockReq);

    const promise = getPublicIp();
    mockReq.emit('timeout');

    const ip = await promise;
    expect(ip).toBeNull();
    expect(mockReq.destroy).toHaveBeenCalled();
  });

  it('should return null on invalid JSON response', async () => {
    const mockRes = new EventEmitter() as any;
    const mockReq = new EventEmitter() as any;
    mockReq.end = jest.fn();

    (https.request as jest.Mock).mockImplementation((opts: any, callback: any) => {
      callback(mockRes);
      return mockReq;
    });

    const promise = getPublicIp();
    mockRes.emit('data', 'not-json');
    mockRes.emit('end');

    const ip = await promise;
    expect(ip).toBeNull();
  });
});
