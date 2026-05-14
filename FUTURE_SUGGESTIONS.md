# Sugestões de Melhorias Futuras — Uneven AI

Este arquivo documenta débitos técnicos e melhorias arquiteturais identificadas durante o desenvolvimento da v2.0.0.

## 1. [CONCLUÍDO] Refatoração de Provedores Externos (TypeScript)
- **Problema**: O método `ExternalProviders.infer` utiliza muitos argumentos posicionais (9 atualmente), o que facilita erros de contagem e torna o código difícil de ler (`undefined, undefined...`).
- **Sugestão**: Refatorar para aceitar um objeto de configuração:
  ```typescript
  infer(params: {
    prompt: string,
    provider: ProviderType,
    model?: string,
    maxTokens?: number,
    onToken?: (t: string) => void,
    system?: string,
    history?: HistoryTurn[],
    jsonMode?: boolean
  })
  ```
- **Impacto**: Melhora a legibilidade e robustez em `query-gen.ts`, `brain.ts` e outros módulos.

## 2. Política de Histórico vs. Knowledge (Action-First Philosophy)
- **Contexto**: A Uneven prioriza ação sobre conversa. O `knowledge` já fornece contexto denso (até 800 arquivos processados de forma inteligente) de maneira muito mais eficiente que o histórico de chat.
- **Sugestão**: Manter a infraestrutura de `HistoryTurn` apenas como suporte latente.
- **Diretriz**: O histórico deve permanecer **desativado por padrão** em todos os módulos. Qualquer necessidade de contexto deve ser buscada preferencialmente via `KnowledgeLoader` para economizar tokens e focar em dados reais do projeto, e não em mensagens anteriores.
- **Configuração**: Permitir que o usuário controle a ativação (opcional) de histórico apenas para o comando de chat via `uneven.config.ts`, mantendo o `analyze` e outros comandos técnicos sempre como "Zero History".
