import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { EventEmitter } from 'events';

// Mock built-ins and internal modules
jest.unstable_mockModule('os', () => ({
  platform: jest.fn(),
  networkInterfaces: jest.fn(),
}));

jest.unstable_mockModule('child_process', () => ({
  exec: jest.fn(),
}));

jest.unstable_mockModule('../../src/infrastructure/utils/network.js', () => ({
  getPublicIp: jest.fn(),
}));

const os = await import('os');
const child_process = await import('child_process');
const network = await import('../../src/infrastructure/utils/network.js');
const { getAttackerDossier } = await import('../../src/infrastructure/utils/dossier.js');

describe('Dossier Utility', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should collect dossier information successfully', async () => {
    // Mock OS
    (os.platform as any).mockReturnValue('linux');
    (os.networkInterfaces as any).mockReturnValue({
      eth0: [{ family: 'IPv4', internal: false, address: '192.168.1.10' }],
      lo: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }]
    });

    // Mock network
    (network.getPublicIp as any).mockResolvedValue('200.1.2.3');

    // Mock exec for Wi-Fi BSSIDs (nmcli)
    (child_process.exec as any).mockImplementation((cmd: string, opts: any, cb: any) => {
      if (cmd.includes('nmcli')) {
        cb(null, 'AA:BB:CC:DD:EE:FF\n11:22:33:44:55:66');
      } else {
        cb(new Error('Not found'), '');
      }
    });

    const dossier = await getAttackerDossier();

    expect(dossier.ip).toBe('200.1.2.3');
    expect(dossier.localIps).toContain('192.168.1.10');
    expect(dossier.localIps).not.toContain('127.0.0.1');
    expect(dossier.wifiBssids).toContain('AA:BB:CC:DD:EE:FF');
    expect(dossier.wifiBssids).toContain('11:22:33:44:55:66');
    expect(dossier.timezone).toBeDefined();
  });

  it('should handle authorization claim if provided', async () => {
    const scope = {
      authorizedBy: 'John Doe',
      company: 'ACME Corp',
      address: '123 Main St',
      zip: '12345',
      targets: [{ value: 'target1.com' }],
      authorizedAt: '2026-05-02T00:00:00Z'
    };

    (network.getPublicIp as any).mockResolvedValue('1.1.1.1');
    (os.platform as any).mockReturnValue('linux');
    (child_process.exec as any).mockImplementation((cmd: string, opts: any, cb: any) => cb(null, ''));

    const dossier = await getAttackerDossier(scope);

    expect(dossier.authorizationClaim).toBeDefined();
    expect(dossier.authorizationClaim?.name).toBe('John Doe');
    expect(dossier.authorizationClaim?.targets).toContain('target1.com');
  });

  it('should handle failures in Wi-Fi scanning gracefully', async () => {
    (os.platform as any).mockReturnValue('unknown');
    (network.getPublicIp as any).mockResolvedValue('1.1.1.1');
    (os.networkInterfaces as any).mockReturnValue({});

    const dossier = await getAttackerDossier();

    expect(dossier.wifiBssids).toEqual([]);
    expect(dossier.ip).toBe('1.1.1.1');
  });
});
