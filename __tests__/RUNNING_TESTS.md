# Running Tests in Uneven AI

Este guia documenta como executar e validar todas as camadas de teste do Uneven AI, desde o núcleo nativo em Rust até a interface interativa em TypeScript.

## 🚀 Sumário de Comandos

| Camada | Comando | Descrição |
|--------|---------|-----------|
| **Core (Rust)** | `cargo test` | Testes unitários e de integração do motor nativo. |
| **Logic (TS)** | `npm run test` | Testes de unidade para a lógica de negócio e utilitários. |
| **UI/UX (E2E)** | `npm run test:ui` | Nova suíte de testes de interação de terminal (E2E). |
| **Full Suite** | `npm run test:all` | Executa todos os testes (TS + Rust). |

---

## 🖥️ Testes de Interface (UI/UX Interaction)

Estes testes utilizam o `TerminalTester` para simular entradas do usuário e validar saídas formatadas (boxes, ícones, cores).

**Comando Individual:**
```bash
node --experimental-vm-modules node_modules/jest/bin/jest.js __tests__/*interaction.test.ts __tests__/ui-styling.test.ts
```

### Arquivos de Teste de UI:
- `cli-interaction.test.ts`: Comandos CLI (`analyze`, etc).
- `shell-interaction.test.ts`: Shell interativo e despacho de intenções.
- `init-interaction.test.ts`: Fluxo de onboarding e inicialização.
- `ui-styling.test.ts`: Verificação visual de temas e caixas.

---

## 🛡️ Testes do Núcleo (Rust Core)

Localizados em `crates/uneven-core`, estes testes garantem a segurança e performance do motor.

```bash
cargo test
```

---

## 🧪 Testes de Lógica (TypeScript)

Testes padrão do Jest para os módulos em `src/`.

```bash
npm run test
```

---

## 💡 Dicas de Desenvolvimento

Para rodar os testes de UI com logs de depuração do motor (exibindo erros sanitizados):
```bash
UNEVEN_INTERNAL_DEV=true node --experimental-vm-modules node_modules/jest/bin/jest.js __tests__/shell-interaction.test.ts
```
