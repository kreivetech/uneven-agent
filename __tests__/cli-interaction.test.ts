import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals'
import { terminal } from './__helpers__/terminal.js'

/**
 * cli-interaction.test.ts
 * 
 * ESM-compatible E2E logical test for the analyze command.
 * Refactored to use TerminalTester for robust UI/UX verification.
 */

// 1. Mock infrastructure modules
const mockInfra = {
  loadConfig: jest.fn(),
  findProjectRoot: jest.fn(),
  acquireLock: jest.fn(() => jest.fn()),
  initNativeEngine: jest.fn(),
  isNativeAvailable: jest.fn(() => true),
  license: {
    requirePro: jest.fn(),
  },
  Logger: jest.fn().mockImplementation(() => ({
    debug: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
    error: jest.fn(),
  })),
  FileWatcher: jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    on: jest.fn(),
  })),
  ExternalProviders: jest.fn().mockImplementation(() => ({
    infer: (jest.fn() as any).mockResolvedValue({ content: 'Mock response', tokensUsed: 50 })
  })),
  llmInfer: (jest.fn() as any).mockResolvedValue({ content: 'Mock response', tokens_used: 50 }),
};

const mockApp = {
  DataAnalyst: jest.fn(),
  ExcelExporter: jest.fn().mockImplementation(() => ({
    exportSingle: (jest.fn() as any).mockResolvedValue({ filePath: 'export.xlsx' }),
    exportMultiple: (jest.fn() as any).mockResolvedValue({ filePath: 'workbook.xlsx' }),
  })),
  DashboardGenerator: jest.fn().mockImplementation(() => ({
    generate: (jest.fn() as any).mockResolvedValue({ filePath: 'report.html' }),
  })),
  ReportPackager: jest.fn().mockImplementation(() => ({
    package: (jest.fn() as any).mockResolvedValue({ exePath: 'report.exe', sizeMb: 10 }),
  })),
  AnalystJobManager: jest.fn().mockImplementation(() => ({
    clearCache: (jest.fn() as any).mockResolvedValue(0),
  })),
  isSafeQuery: (jest.fn() as any).mockReturnValue(true),
};

// 2. Integration with TerminalTester
const mockReadline = {
  createInterface: jest.fn(() => terminal.createMockReadline()),
};

// Use unstable_mockModule for ESM mocking
(jest as any).unstable_mockModule('../src/infrastructure/index.js', () => mockInfra);
(jest as any).unstable_mockModule('../src/application/index.js', () => mockApp);
(jest as any).unstable_mockModule('readline/promises', () => mockReadline);

describe('analyzeCommand Interaction', () => {
  let analyzeCommand: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    terminal.reset();
    
    // Dynamic import of the command after mocks are set
    const mod = await import('../src/cli/commands/analyze/command.js');
    analyzeCommand = mod.analyzeCommand;

    (mockInfra.loadConfig as any).mockResolvedValue({
      knowledge: { db: { url: 'sqlite://test.db' } },
      security: { mask: [], block: [] },
    });
    (mockInfra.findProjectRoot as any).mockResolvedValue('/root');
  });

  afterAll(() => {
    terminal.restore();
  });

  it('runs automated analysis correctly with --prompt flag', async () => {
    const mockAnalystInstance = {
      connect: (jest.fn() as any).mockResolvedValue('sqlite'),
      introspectSchema: (jest.fn() as any).mockResolvedValue([]),
      generateSQL: (jest.fn() as any).mockResolvedValue({
        sql: 'SELECT 1',
        explanation: 'Test query',
        visualSuggestions: [],
        cannotGenerate: false,
      }),
      executeQuery: (jest.fn() as any).mockResolvedValue({
        rowCount: 1,
        rows: [{ '1': 1 }],
        columns: ['1'],
        durationMs: 10,
      }),
      disconnect: jest.fn(),
    };
    
    (mockApp.DataAnalyst as any).mockReturnValue(mockAnalystInstance);

    await analyzeCommand({ prompt: 'show me 1', db: 'sqlite://test.db' });

    expect(mockAnalystInstance.connect).toHaveBeenCalledWith('sqlite://test.db');
    
    // Check UI output
    const output = terminal.getCleanOutput();
    expect(output).toContain('Automated Analysis: "show me 1"');
    expect(output).toContain('Dashboard generated: report.html');
  });

  it('runs interactive analysis with user approval', async () => {
    const mockAnalystInstance = {
      connect: (jest.fn() as any).mockResolvedValue('sqlite'),
      discoverTableNames: (jest.fn() as any).mockResolvedValue(['users']),
      introspectSchema: (jest.fn() as any).mockResolvedValue([{ name: 'users', columns: [] }]),
      suggestAnalyses: (jest.fn() as any).mockResolvedValue(['Analyze users']),
      generateSQL: (jest.fn() as any).mockResolvedValue({
        sql: 'SELECT * FROM users',
        explanation: 'User dump',
        visualSuggestions: [],
        cannotGenerate: false,
      }),
      executeQuery: (jest.fn() as any).mockResolvedValue({
        rowCount: 5,
        rows: [],
        columns: ['id'],
        durationMs: 5,
      }),
      disconnect: jest.fn(),
    };
    
    (mockApp.DataAnalyst as any).mockReturnValue(mockAnalystInstance);

    terminal.responses = [
      'y',      // netConfirm
      '1',      // table selection
      'n',      // auto-dash
      '1',      // userRequest (suggestion)
      'A',      // approval
      'Q',      // final choice
      'n'       // export all
    ];

    await analyzeCommand({ db: 'sqlite://test.db' });

    expect(mockAnalystInstance.connect).toHaveBeenCalled();
    
    // UI Verification
    const output = terminal.getCleanOutput();
    expect(output).toContain('1 tables found');
    expect(output).toContain('Analyze users');
    expect(output).toContain('SELECT * FROM users');
    expect(output).toContain('Session ended.');
  });
});
