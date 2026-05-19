import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals'
import { terminal } from './__helpers__/terminal.js'

// 1. Mock child_process and other infrastructure
const mockSpawn = jest.fn().mockImplementation(() => ({
  on: jest.fn((event, cb: any) => {
    if (event === 'close') setTimeout(() => cb(0), 10)
  }),
  kill: jest.fn(),
}))

const mockInfra = {
  loadConfig: (jest.fn() as any).mockResolvedValue({ brain: { provider: 'local', model: 'test' } }),
  findProjectRoot: (jest.fn() as any).mockResolvedValue('/root'),
  brainLabel: jest.fn(() => 'test-brain'),
};

// 2. Mock brain classifier
const mockBrain = {
  classify: (jest.fn() as any).mockImplementation(async (input: string) => {
    if (input === 'exit' || input === 'quit') {
      return { intent: { action: 'exit', params: [] }, message: 'Goodbye' };
    }
    return { 
      intent: { action: 'index', params: [] }, 
      message: 'Processing your request...'
    };
  }),
};

const mockFw = jest.fn().mockImplementation(() => ({
  start: (jest.fn() as any).mockResolvedValue(undefined),
  stop: (jest.fn() as any).mockResolvedValue(undefined),
  on: jest.fn(),
}));

const mockUnevenAsk = (jest.fn() as any).mockResolvedValue('Mocked response')
const mockUneven = jest.fn().mockImplementation(() => ({
  init: (jest.fn() as any).mockResolvedValue(undefined),
  stop: (jest.fn() as any).mockResolvedValue(undefined),
  ask: mockUnevenAsk,
}));

(jest as any).unstable_mockModule('fs', async () => {
  const actual = (jest as any).requireActual('fs')
  return {
    ...actual,
    readFileSync: jest.fn(() => JSON.stringify({ version: '1.8.0' })),
  }
});

(jest as any).unstable_mockModule('child_process', async () => {
  const actual = (jest as any).requireActual('child_process')
  return {
    ...actual,
    spawn: mockSpawn,
  }
});
(jest as any).unstable_mockModule('../src/index.js', () => ({ Uneven: mockUneven }));
(jest as any).unstable_mockModule('../src/infrastructure/utils/config-loader.js', () => mockInfra);
(jest as any).unstable_mockModule('../src/infrastructure/io/file-watcher.js', () => ({ FileWatcher: mockFw }));
(jest as any).unstable_mockModule('../src/cli/shell/brain-classifier.js', () => mockBrain);
(jest as any).unstable_mockModule('readline/promises', () => ({
  createInterface: jest.fn(() => terminal.createMockReadline()),
}));

describe('Shell Command Interaction', () => {
  let shellCommand: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    terminal.reset();
    
    const mod = await import('../src/cli/commands/shell.js');
    shellCommand = mod.shellCommand;
  });

  afterAll(() => {
    if (process.env.DEBUG_TEST) console.log(terminal.getRawOutput());
    terminal.restore();
  });

  it('dispatches the "index" command correctly from shell', async () => {
    terminal.responses = [
      'index my project',
      'exit'
    ];

    try {
      await shellCommand();
    } catch (e) {
      console.log('--- TERMINAL OUTPUT ON FAILURE ---');
      console.log(terminal.getRawOutput());
      throw e;
    }

    // Verify classifier was called
    expect(mockBrain.classify).toHaveBeenCalledWith('index my project', expect.anything(), expect.any(String));
    
    // Verify spawn was called with the 'index' subcommand
    expect(mockSpawn).toHaveBeenCalledWith(
      process.execPath,
      expect.arrayContaining(['index']),
      expect.anything()
    );

    const output = terminal.getCleanOutput();
    expect(output).toContain('Project indexed');
    expect(output).toContain('Goodbye');
  });

  it('handles the "exit" command', async () => {
    terminal.responses = ['exit'];
    await shellCommand();
    expect(terminal.getCleanOutput()).toContain('Goodbye');
  });

  it('handles unknown brain responses gracefully', async () => {
    mockBrain.classify.mockResolvedValueOnce({ 
      intent: { action: 'ask', args: { question: 'hello' } }, 
      message: 'Sure' 
    });
    terminal.responses = ['hello', 'exit'];

    await shellCommand();

    expect(mockUnevenAsk).toHaveBeenCalledWith(
      'hello',
      expect.any(Function),
      expect.any(Array),
      expect.any(String)
    );
  });
});
