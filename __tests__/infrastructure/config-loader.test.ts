import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { 
  findProjectRoot, 
  loadConfig, 
  saveConfig, 
  validateConfig 
} from '../../src/infrastructure/utils/config-loader.js';

describe('Config Loader (I/O)', () => {
  let tmpRoot: string;

  beforeAll(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uneven-config-test-'));
  });

  afterAll(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  describe('findProjectRoot', () => {
    it('should find root by .uneven directory', async () => {
      const projectPath = path.join(tmpRoot, 'project-a');
      const subDir = path.join(projectPath, 'src/deep/module');
      await fs.mkdir(path.join(projectPath, '.uneven'), { recursive: true });
      await fs.mkdir(subDir, { recursive: true });

      const found = await findProjectRoot(subDir);
      expect(found).toBe(projectPath);
    });

    it('should find root by uneven.config.ts', async () => {
      const projectPath = path.join(tmpRoot, 'project-b');
      const subDir = path.join(projectPath, 'src');
      await fs.mkdir(subDir, { recursive: true });
      await fs.writeFile(path.join(projectPath, 'uneven.config.ts'), 'export default {}');

      const found = await findProjectRoot(subDir);
      expect(found).toBe(projectPath);
    });

    it('should fallback to process.cwd() if no indicator found', async () => {
      // tmpRoot itself has no indicators
      const found = await findProjectRoot(tmpRoot);
      expect(found).toBe(process.cwd());
    });
  });

  describe('saveConfig and loadConfig', () => {
    it('should persist and reload config', async () => {
      const projectPath = path.join(tmpRoot, 'project-c');
      await fs.mkdir(projectPath, { recursive: true });

      const myConfig = validateConfig({
        brain: { model: 'custom-model', provider: 'local' },
        knowledge: { dirs: ['./custom-src'] }
      });

      await saveConfig(myConfig, projectPath);

      // Verify file exists
      const configJsonPath = path.join(projectPath, '.uneven/config.json');
      const stat = await fs.stat(configJsonPath);
      expect(stat.isFile()).toBe(true);

      // Load back
      const loaded = await loadConfig({}, projectPath);
      expect(loaded.brain.model).toBe('custom-model');
      expect(loaded.knowledge!.dirs).toContain('./custom-src');
    });

    it('should sync from uneven.config.ts automatically', async () => {
      const projectPath = path.join(tmpRoot, 'project-d');
      await fs.mkdir(projectPath, { recursive: true });

      const tsContent = `
        export default {
          brain: {
            model: 'model-from-ts',
            temperature: 0.9
          },
          watch: {
            autoFix: false
          }
        }
      `;
      await fs.writeFile(path.join(projectPath, 'uneven.config.ts'), tsContent);

      const loaded = await loadConfig({}, projectPath);
      expect(loaded.brain.model).toBe('model-from-ts');
      expect(loaded.brain.temperature).toBe(0.9);
      expect(loaded.watch!.autoFix).toBe(false);

      // Verify it synced to config.json
      const configJson = JSON.parse(await fs.readFile(path.join(projectPath, '.uneven/config.json'), 'utf-8'));
      expect(configJson.brain.model).toBe('model-from-ts');
    });

    it('should apply overrides to loaded config', async () => {
      const projectPath = path.join(tmpRoot, 'project-e');
      await fs.mkdir(path.join(projectPath, '.uneven'), { recursive: true });
      await fs.writeFile(path.join(projectPath, '.uneven/config.json'), JSON.stringify({
        brain: { model: 'base-model' }
      }));

      const overrides = {
        brain: { model: 'override-model', provider: 'local' as const }
      };

      const loaded = await loadConfig(overrides, projectPath);
      expect(loaded.brain.model).toBe('override-model');
    });
  });
});
