import { describe, it, expect, afterAll, beforeEach } from '@jest/globals'
import { terminal } from './__helpers__/terminal.js'
import { box, t, section, ok, fail } from '../src/cli/theme.js'

describe('CLI UI Styling (theme.ts)', () => {
  
  beforeEach(() => {
    terminal.reset()
  })

  afterAll(() => {
    terminal.restore()
  })

  it('prints the header box with version', () => {
    box.header('1.8.0')
    const output = terminal.getCleanOutput()
    
    expect(output).toContain('𝗨 𝗡 𝗘 𝗩 𝗘 𝗡   𝗔 𝗜   1.8.0')
    expect(output).toContain('autonomous development agent')
    expect(output).toContain('╭' + '─'.repeat(52) + '╮')
  })

  it('prints an info box correctly', () => {
    box.info('Test Title', ['Line 1', 'Line 2'])
    const output = terminal.getCleanOutput()
    
    expect(output).toContain('Test Title')
    expect(output).toContain('Line 1')
    expect(output).toContain('Line 2')
  })

  it('prints status lines with icons', () => {
    ok('Task successful')
    fail('Task failed')
    
    const output = terminal.getCleanOutput()
    expect(output).toContain('✓  Task successful')
    expect(output).toContain('✗  Task failed')
  })

  it('prints section labels', () => {
    section('Security Audit')
    const output = terminal.getCleanOutput()
    expect(output).toContain('◈  Security Audit')
  })

  it('properly formats status boxes with values', () => {
    box.status([
      { icon: '◉', label: 'Engine', value: 'Active' },
      { icon: '○', label: 'Database', value: 'Offline' }
    ])
    
    const output = terminal.getCleanOutput()
    expect(output).toContain('Engine')
    expect(output).toContain('Active')
    expect(output).toContain('Database')
    expect(output).toContain('Offline')
  })
})
