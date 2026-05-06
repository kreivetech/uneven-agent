import { jest, describe, it, expect, beforeEach } from '@jest/globals'

/**
 * cli-interaction.test.ts
 * 
 * ESM-compatible E2E logical test for the analyze command.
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

const mockRl = {
  question: jest.fn(),
  close: jest.fn(),
};

const mockReadline = {
  createInterface: jest.fn(() => mockRl),
};

// Use unstable_mockModule for ESM mocking
(jest as any).unstable_mockModule('../src/infrastructure/index.js', () => mockInfra);
(jest as any).unstable_mockModule('../src/application/index.js', () => mockApp);
(jest as any).unstable_mockModule('readline/promises', () => mockReadline);

describe('analyzeCommand Interaction', () => {
  let analyzeCommand: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    
    // Dynamic import of the command after mocks are set
    const mod = await import('../src/cli/commands/analyze/command.js');
    analyzeCommand = mod.analyzeCommand;

    (mockInfra.loadConfig as any).mockResolvedValue({
      knowledge: { db: { url: 'sqlite://test.db' } },
      security: { mask: [], block: [] },
    });
    (mockInfra.findProjectRoot as any).mockResolvedValue('/root');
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
    expect(mockAnalystInstance.generateSQL).toHaveBeenCalledWith('show me 1');
    expect(mockAnalystInstance.executeQuery).toHaveBeenCalledWith('SELECT 1');
    expect(mockAnalystInstance.generateSQL).toHaveBeenCalledTimes(1);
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

    (mockRl.question as any)
      .mockResolvedValueOnce('y')      // netConfirm
      .mockResolvedValueOnce('1')      // table selection
      .mockResolvedValueOnce('n')      // auto-dash
      .mockResolvedValueOnce('1')      // userRequest (suggestion)
      .mockResolvedValueOnce('A')      // approval
      .mockResolvedValueOnce('Q')      // final choice
      .mockResolvedValueOnce('n');     // export all

    await analyzeCommand({ db: 'sqlite://test.db' });

    expect(mockAnalystInstance.connect).toHaveBeenCalled();
    expect(mockAnalystInstance.generateSQL).toHaveBeenCalledWith('Analyze users');
    expect(mockAnalystInstance.executeQuery).toHaveBeenCalledWith('SELECT * FROM users');
    expect(mockRl.close).toHaveBeenCalled();
  });
});
