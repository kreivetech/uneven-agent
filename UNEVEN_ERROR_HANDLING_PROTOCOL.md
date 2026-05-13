# Protocolo de Tratamento de Erros e Opacidade — Uneven AI

Este documento estabelece as diretrizes estritas de engenharia para o tratamento de exceções, emissão de logs e exibição de erros em todo o motor central da **Uneven AI**, suas pontes nativas e interfaces de linha de comando (CLI).

## 1. Princípio Central: Zero Exposição Interna do Motor

A Uneven AI opera como uma plataforma de agentes autônoma, premium, coesa e de segurança máxima. **Sob nenhuma circunstância pilhas de execução brutas (*stack traces*), caminhos absolutos do sistema operacional ou exceções não tratadas da plataforma devem ser expostos ao usuário final.**

O usuário deve perceber a Uneven AI como um motor estável e infalível. Quando ocorrem anomalias, elas devem ser rigorosamente categorizadas:
- **Falhas no Projeto do Usuário (Visibilidade Externa)**: Erros causados por má configuração do projeto cliente, arquivos inválidos (`uneven.config.ts`), consultas SQL bloqueadas por políticas de segurança, tabelas ausentes no banco ou erros de sintaxe nos arquivos inspecionados. Estes são exibidos de forma limpa e instrutiva para guiar o desenvolvedor na correção de sua própria base.
- **Falhas Internas do Motor (Mascaramento Opaco)**: Quedas na camada N-API, erros de baixo nível em Rust, pânicos em *queries* internas, estouro de limite de memória ou *bugs* de framework. Estes devem ser inteiramente encapsulados, higienizados e registrados silenciosamente nos bastidores, sem poluir a tela do terminal.

## 2. A Camada `llm-error` e o `sanitizeEngineError`

Todos os blocos `catch`, *hooks* globais de processo e pontes de comunicação (IPC) no ambiente TypeScript **devem obrigatoriamente envolver os erros capturados utilizando o utilitário `sanitizeEngineError`** (localizado em `src/infrastructure/utils/llm-error.ts`) antes de acionar os relatórios de log ou encerrar o processo.

### Responsabilidades do `sanitizeEngineError`:
1. **Preservação de Códigos de Erro**: Extrai e mantém os códigos padronizados da família `[UE-XXXXXXXX]` para assegurar rastreabilidade absoluta no suporte.
2. **Remoção de Caminhos Absolutos**: Oculta a estrutura de diretórios da máquina hospedeira, caminhos internos de pacotes e contextos de execução dos módulos.
3. **Passthroughs de Orientação**: Permite a passagem direta de mensagens amigáveis e pré-formatadas (como o aviso `[UE-03000011]` sobre relacionamentos entre tabelas ou retornos contendo `insight`) concebidas especificamente para guiar o analista.
4. **Mascaramento Opaco**: Intercepta falhas genéricas de SQL, erros nos conectores SQLite e camadas de rede/WASM, traduzindo-as para strings padronizadas e limpas (ex: `"[UE-03000008] Database query failed"` ou `"[UE-XXXXXXXX] Internal engine error."`).

## 3. Saída no Terminal vs. Saída em Arquivo de Log

Para preservar uma experiência de uso minimalista e elegante:
- **Saída no Console (`stdout` / `stderr`)**: Reservada estritamente para etapas do ciclo de vida do agente, resumos de sucesso, erros claros de configuração do usuário e diálogos interativos. É terminantemente proibido despejar strings brutas via `console.error` durante operações intermediárias (como quedas temporárias de *stream* do Gemini ou liberações de *lock* por *timeout* no *background*).
- **Saída em Log (`logger.error`)**: Erros contextuais detalhados, *stack traces* e causas-raiz são roteados de maneira perfeitamente silenciosa para o arquivo de log do projeto do usuário (`.uneven/log.md`) ou para os *pipelines* de depuração interna. O usuário consulta esses logs unicamente para depurar os problemas dos seus próprios arquivos fonte, e não para investigar o funcionamento do executável Uneven.

## 4. Códigos de Erro Padronizados (`ERROR_CODES.md`)

Todas as exceções lançadas através do motor nativo e das camadas de orquestração devem mapear para domínios explícitos documentados no arquivo [ERROR_CODES.md](./ERROR_CODES.md).

Os desenvolvedores que contribuem para a base de código devem cruzar rigorosamente novas instanciações de `throw new Error` com os prefixos estabelecidos:
- `UE-0100XXXX`: Ganchos de Sistema e Ciclo de Vida
- `UE-0300XXXX`: Banco de Dados e Extração de Arquivos
- `UE-0400XXXX`: Armazenamento Vetorial e Busca Semântica
- `UE-0500XXXX`: Histórico Git e Contexto de Workspace
- `UE-0700XXXX`: Análise Estática DevSecOps e Auditorias

A estrita obediência a este protocolo garante estabilidade operacional insuperável, relatórios de log imaculados e uma percepção de produto de altíssimo nível.
