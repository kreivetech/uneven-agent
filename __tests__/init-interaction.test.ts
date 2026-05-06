import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals'
import { terminal } from './__helpers__/terminal.js'
import * as path from 'path'

// 1. Mock infrastructure
const mockFs = {
  existsSync: jest.fn().mockReturnValue(false),
  mkdirSync: jest.fn(),
  writeFileSync: jest.fn(),
  readFileSync: (jest.fn() as any).mockReturnValue(JSON.stringify({ version: '1.8.0' })),
  mkdir: (jest.fn() as any).mockResolvedValue(undefined),
  writeFile: (jest.fn() as any).mockResolvedValue(undefined),
  appendFile: (jest.fn() as any).mockResolvedValue(undefined),
  readFile: (jest.fn() as any).mockResolvedValue(JSON.stringify({ version: '1.8.0' })),
  access: (jest.fn() as any).mockResolvedValue(undefined),
};

const mockInfra = {
  loadConfig: jest.fn(),
  findProjectRoot: (jest.fn() as any).mockResolvedValue('/root'),
  license: {
    verifyRemote: (jest.fn() as any).mockResolvedValue({ valid: true, plan: 'Pro' }),
  }
};

(jest as any).unstable_mockModule('fs/promises', () => mockFs);
(jest as any).unstable_mockModule('fs', () => ({ 
  ...mockFs, 
  createWriteStream: jest.fn(() => ({ 
    write: jest.fn(), 
    end: jest.fn(), 
    on: jest.fn(), 
    destroy: jest.fn() 
  }))
}));

(jest as any).unstable_mockModule('../src/infrastructure/utils/config-loader.js', () => ({ 
  findProjectRoot: mockInfra.findProjectRoot 
}));

(jest as any).unstable_mockModule('../src/cli/commands/init/downloader.js', () => ({
  downloadFile: (jest.fn() as any).mockResolvedValue(undefined),
  swapToCudaBinary: (jest.fn() as any).mockResolvedValue(undefined),
  fileExists: (jest.fn() as any).mockResolvedValue(false),
}));

(jest as any).unstable_mockModule('../src/infrastructure/index.js', () => ({
  license: mockInfra.license,
  interruptLocalInference: jest.fn(),
  Logger: jest.fn().mockImplementation(() => ({
    debug: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
    error: jest.fn(),
  })),
  saveConfig: (jest.fn() as any).mockResolvedValue(undefined),
}));
(jest as any).unstable_mockModule('ora', () => ({
  default: jest.fn().mockImplementation(() => ({
    start: jest.fn().mockReturnThis(),
    stop: jest.fn().mockReturnThis(),
    succeed: jest.fn().mockReturnThis(),
    fail: jest.fn().mockReturnThis(),
    text: '',
  })),
}));

(jest as any).unstable_mockModule('readline/promises', () => ({
  createInterface: jest.fn(() => terminal.createMockReadline()),
}));

describe('init Command Interaction', () => {
  let initCommand: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    terminal.reset();
    
    const mod = await import('../src/cli/commands/init/command.js');
    initCommand = mod.initCommand;
  });

  afterAll(() => {
    terminal.restore();
  });

  it('completes the full onboarding flow with local model', async () => {
    terminal.responses = [
      '1',              // Selection [1-2]: Snatchy
      '2',              // Model [1-7]: Qwen 2.5
    ];

    await initCommand();

    const output = terminal.getCleanOutput();
    expect(output).toContain('Brain set to Snatchy');
    expect(output).toContain('Model set to Qwen 2.5');
    expect(output).toContain('Runtime config saved');
    
    // Verify file creation (config.json)
    expect(mockFs.writeFile).toHaveBeenCalled();
  });

  it('handles cloud provider selection', async () => {
    terminal.responses = [
      '2',              // Selection [1-2]: Cloud
      '2',              // Selection [1-7]: OpenAI (GPT)
    ];

    await initCommand();

    const output = terminal.getCleanOutput();
    expect(output).toContain('Brain set to GPT');
    expect(output).toContain('Runtime config saved');
  });
});
