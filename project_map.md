# Mapa do Projeto — Estrutura de Arquivos `src` e `crates`

Este documento apresenta o mapa completo da arquitetura do projeto Uneven AI, detalhando a estrutura do código em TypeScript (`src`) e do motor nativo em Rust (`crates`).

---

## 1. Mapa Completo de `src/` (TypeScript / CLI & Orchestrator)

O diretório `src/` contém a interface CLI baseada em Node/TypeScript e a lógica de orquestração que interage com o usuário e faz a ponte (via N-API) para o motor em Rust.

```
src/
├── index.ts                           # Ponto de entrada da biblioteca
├── cli/                               # Interface de Linha de Comando (CLI)
│   ├── index.ts                       # Entrada e roteador de argumentos do CLI
│   ├── help.ts                        # Comandos de ajuda e documentação de uso
│   ├── errors.ts                      # Tratamento uniforme de exceções e códigos de erro do CLI
│   ├── theme.ts                       # Cores do tema (ANSI / RGB) e utilitários visuais
│   ├── commands/                      # Definições individuais dos comandos CLI
│   │   ├── index.ts                   # Export de comandos
│   │   ├── ask.ts                     # Comando 'ask' (perguntas simples)
│   │   ├── askf.ts                    # Comando 'askf' (criar arquivos interativamente)
│   │   ├── autofix.ts                 # Comando 'autofix' (correção em segundo plano)
│   │   ├── chat.ts                    # Comando 'chat' (sessão iterativa com IA)
│   │   ├── ci.ts                      # Comando 'ci' (execução em esteiras de integração contínua)
│   │   ├── diff.ts                    # Comando 'diff' (visualização de patches)
│   │   ├── docs.ts                    # Comando 'docs' (perguntar sobre documentação)
│   │   ├── explain.ts                 # Comando 'explain' (explicar trecho de código ou arquivo)
│   │   ├── info.ts                    # Comando 'info' (informações de hardware e status)
│   │   ├── license.ts                 # Comando 'license' (ativação/status de licença Pro/Team)
│   │   ├── log.ts                     # Comando 'log' (ver logs do agente)
│   │   ├── pentest.ts                 # Comando 'pentest' (execução de auditoria ativa e de rede)
│   │   ├── remote-shell.ts            # Comando 'remote-shell' (acesso remoto seguro)
│   │   ├── reset.ts                   # Comando 'reset' (limpeza de cache e índices)
│   │   ├── restore.ts                 # Comando 'restore' (restaurar snapshots de código)
│   │   ├── review.ts                  # Comando 'review' (revisão geral de segurança de código)
│   │   ├── scan.ts                    # Comando 'scan' (varredura estática de vulnerabilidades)
│   │   ├── shell.ts                   # Comando 'shell' (geração e execução assistida de comandos bash)
│   │   ├── start.ts                   # Comando 'start' (início de monitoramento)
│   │   ├── test-cmd.ts                # Comando 'test-cmd' (execução de suites de testes)
│   │   ├── undo.ts                    # Comando 'undo' (reverter última correção aplicada)
│   │   ├── update.ts                  # Comando 'update' (atualização da CLI)
│   │   ├── watch.ts                   # Comando 'watch' (monitor de escrita de arquivos)
│   │   ├── analyze/                   # Subcomandos de análise detalhada
│   │   │   ├── index.ts
│   │   │   ├── batch.ts
│   │   │   ├── command.ts
│   │   │   ├── prompts.ts
│   │   │   ├── types.ts
│   │   │   └── ui.ts
│   │   └── init/                      # Assistente de configuração inicial
│   │       ├── index.ts
│   │       ├── command.ts
│   │       ├── config-builder.ts
│   │       ├── constants.ts
│   │       ├── downloader.ts
│   │       ├── model-selector.ts
│   │       └── types.ts
│   ├── registry/                      # Registro de ferramentas acessíveis à IA
│   │   ├── index.ts
│   │   ├── setup.ts
│   │   └── tools.ts
│   ├── shell/                         # Classificadores de comandos bash
│   │   ├── brain-classifier.ts
│   │   └── intent-classifier.ts
│   └── utils/
│       └── stream-renderer.ts         # Digitação suave de tokens no terminal
├── application/                       # Casos de uso do Engine Orchestrator
│   ├── index.ts
│   ├── notifications/                 # Integrações de Webhooks
│   │   ├── webhook-notifier.ts
│   │   ├── formatter-registry.ts
│   │   └── formatters/                # Formatadores (Discord, Slack, genérico)
│   │       ├── discord.ts
│   │       ├── generic.ts
│   │       └── slack.ts
│   ├── remote-shell/
│   │   └── server.ts                  # Servidor WebSocket do Remote Shell
│   ├── development/                   # Módulos de aplicação prática de correções
│   │   ├── analyst-job-manager.ts
│   │   ├── test-runner.ts             # Executor de suítes de teste de verificação
│   │   ├── fix/                       # Mecanismo do AutoFix
│   │   │   ├── index.ts
│   │   │   ├── apply.ts
│   │   │   ├── context.ts
│   │   │   ├── helpers.ts             # Extração de campos estruturados do LLM (extractField)
│   │   │   ├── suggest.ts             # Rotas de sugestão do AutoFix
│   │   │   ├── strategy-registry.ts   # Registro central de heurísticas prioritárias
│   │   │   └── strategies/            # Regras estáticas legadas do TS
│   │   │       ├── go.ts, java.ts, php.ts, python.ts, ruby.ts, rust.ts, etc.
│   │   └── testing/
│   │       ├── detector.ts
│   │       ├── executor.ts
│   │       └── parser.ts
│   ├── orchestration/                 # Motor central e orquestração do LLM
│   │   ├── knowledge-retriever.ts
│   │   ├── retriever-utils.ts
│   │   ├── incremental-index.ts       # Banco de índice incremental (sincronização de arquivos)
│   │   └── engine/                    # Ciclo de vida e roteadores de tarefas
│   │       ├── index.ts
│   │       ├── ask.ts                 # Handler do doAsk
│   │       ├── explain.ts             # Handler do doExplain
│   │       ├── indexer.ts             # Handler de indexação inicial
│   │       ├── lifecycle.ts           # Inicialização e parada do processo
│   │       ├── pentest.ts             # Handler de auditoria ativa
│   │       ├── watcher.ts             # Handler do monitor de compilação
│   │       ├── context.ts
│   │       ├── error-handler.ts
│   │       ├── file-reader.ts
│   │       ├── format-readers.ts
│   │       ├── ask/                   # Conector do cérebro e montador de arquivos
│   │       │   ├── brain.ts
│   │       │   ├── chat-template.ts
│   │       │   ├── context-assembler.ts
│   │       │   └── prompts.ts
│   │       ├── file/
│   │       │   ├── content-extractor.ts
│   │       │   ├── file-scanner.ts
│   │       │   └── readers/           # Leitores binários (PDF, Word, CSV, Excel)
│   │       │       ├── csv-reader.ts, pdf-reader.ts, word-reader.ts, etc.
│   │       ├── fix/
│   │       │   ├── fix-dispatcher.ts
│   │       │   ├── integrity-guard.ts
│   │       │   └── user-prompter.ts
│   │       └── index/
│   │           ├── utils.ts
│   │           └── processors/        # Processadores de fontes (Database, File, Web)
│   │               ├── database-processor.ts, file-processor.ts, web-processor.ts
│   └── analysis/                      # Análise especializada de segurança e dados
│       ├── dep-auditor.ts
│       ├── excel-exporter.ts
│       ├── llm-security-reviewer.ts
│       ├── sbom-generator.ts
│       ├── security-reporter.ts
│       ├── supply-chain-auditor.ts
│       ├── report-packager.ts
│       ├── active/
│       │   ├── helpers.ts, http.ts, index.ts, network.ts
│       ├── dashboard/                 # Dashboard visual local em HTML
│       │   ├── dashboard-generator.ts
│       │   ├── generator.ts
│       │   ├── types.ts
│       │   └── components/
│       │       ├── apex-chart.ts, data-table.ts, explanation.ts, header.ts, etc.
│       ├── data-analyst/
│       │   ├── index.ts, analyzer.ts, constants.ts, introspection.ts, query-gen.ts, etc.
│       ├── data-security/
│       │   ├── index.ts, context.ts
│       ├── malware/                   # Escaneamento e assinaturas de malware
│       │   ├── index.ts, analyzer.ts, dep-scanner.ts, file-scanner.ts, rules.ts, semantic.ts
│       ├── pentest-security-context.ts
│       └── security/                  # OWASP, segredos e cabeçalhos HTTP
│           ├── index.ts, analyzer.ts, config-scanner.ts, dependency-scanner.ts, secrets-scanner.ts, etc.
├── core/
│   └── index.ts                       # Mapeamentos fundamentais de contratos
├── domain/                            # Modelagem do domínio Uneven
│   ├── index.ts
│   ├── entities/
│   │   ├── snapshot.ts                # Snapshots de código para rollback
│   │   └── session/
│   │       ├── index.ts, manager.ts, lock-manager.ts, types.ts, utils.ts
│   └── services/
│       ├── chunker.ts                 # Fatiador de textos para embeddings
│       ├── index-planner.ts
│       ├── hardware-detector.ts       # Detecção de suporte a GPU/Aceleração
│       ├── resource-guardian.ts       # Monitor de recursos de hardware
│       └── safety-guard.ts            # Filtros de política ética e segurança
├── infrastructure/                    # Adaptadores de Entrada/Saída e Terceiros
│   ├── index.ts
│   ├── io/
│   │   ├── db-loader.ts
│   │   ├── file-watcher.ts            # Watcher de arquivos (Chokidar)
│   │   ├── git-manager.ts             # Execução de comandos git/diff
│   │   ├── logger/
│   │   ├── process-watcher.ts         # Watcher de terminal
│   │   └── web-scraper.ts             # Web Scraping para enriquecer contexto
│   ├── license/                       # Licenciamento da CLI
│   │   ├── index.ts, fingerprint.ts, gate.ts, storage.ts, verifier.ts
│   ├── utils/
│   │   ├── config-loader.ts, llm-error.ts, migration.ts, timeout.ts, etc.
│   │   └── error-parser/              # Parser de erros de compilação
│   │       ├── index.ts, helpers.ts, parsers-compiled.ts, parsers-dynamic.ts, types.ts
│   └── adapters/
│       ├── bridge.ts                  # Ponte binária N-API para o motor Rust
│       └── providers/                 # Adaptadores de provedores de Nuvem/Local
│           ├── index.ts, claude.ts, gemini.ts, openai.ts, ollama.ts, types.ts, etc.
├── interfaces/                        # Assinaturas gerais de tipos
└── utils/                             # Utilitários compartilhados gerais
    ├── dashboard-helpers.ts, dependency-helpers.ts, fix-helpers.ts, security-helpers.ts, etc.
```

---

## 2. Mapa Completo de `crates/` (Motor Nativo em Rust)

O diretório `crates/` contém os pacotes em Rust. Ele é dividido em duas crates principais do workspace:
1. `uneven-cli`: O executável independente CLI escrito inteiramente em Rust (destinado a substituir a CLI em Node).
2. `uneven-core`: O motor principal (núcleo) da aplicação que compila em uma biblioteca estática/napi `.node` usada pelo TypeScript.

```
crates/
├── Cargo.toml                         # Manifesto do Workspace Rust
├── uneven-cli/                        # Executável CLI da aplicação
│   ├── Cargo.toml                     # Manifesto da Crate uneven-cli
│   └── src/
│       ├── main.rs                    # Arquivo de inicialização e roteador de argumentos do CLI em Rust
│       ├── errors/
│       │   └── mod.rs                 # Definição e tratamento de erros do terminal
│       ├── ui/
│       │   └── mod.rs                 # Design de terminal, cores, logotipos e StreamRenderer
│       └── commands/                  # Implementações nativas dos comandos
│           ├── mod.rs                 # Registro de comandos do CLI
│           ├── ask.rs                 # Comando ask nativo (com spinner, ResourceGuardian e StreamRenderer)
│           ├── askf.rs                # Comando askf nativo (com ContextAssembler, indexação e sanitização)
│           ├── autofix.rs             # Comando autofix nativo
│           ├── chat.rs                # Chat interativo
│           ├── ci.rs                  # Automação de CI
│           ├── context_assembler.rs   # Montador de contexto e busca vetorial
│           ├── diff.rs                # Exibição de diffs
│           ├── docs.rs                # Perguntas de documentação
│           ├── explain.rs             # Explicação de código com amostragem de CPU/RAM
│           ├── help.rs                # Menu de ajuda nativo
│           ├── index.rs               # Indexador de projeto
│           ├── info.rs                # Informações de hardware
│           ├── init.rs                # Assistente de setup
│           ├── interactive.rs         # Prompt interativo global
│           ├── license.rs             # Ativador e verificação offline/online de licença
│           ├── log.rs                 # Visualizador de logs
│           ├── pentest.rs             # Executável de pentest
│           ├── remote_shell.rs        # WebSocket Client do remote shell
│           ├── reset.rs               # Reset de cache
│           ├── resource_guardian.rs   # Guardião de CPU/RAM reutilizável do CLI
│           ├── restore.rs             # Rollback de snapshot
│           ├── review.rs              # Revisão de vulnerabilidades
│           ├── scan.rs                # Scanner de código
│           ├── start.rs               # Inicialização de monitor
│           ├── test.rs                # Execução de suítes de teste
│           ├── undo.rs                # Desfazer patch
│           ├── update.rs              # Autoupdater da CLI
│           └── watch.rs               # File watcher nativo
└── uneven-core/                       # Núcleo / Motor do Uneven AI
    ├── Cargo.toml                     # Manifesto da Crate uneven-core
    ├── index.node                     # Artefato binário final compilado
    ├── examples/                      # Exemplos simples em Rust
    │   ├── simple.rs
    │   └── test_inference.rs
    └── src/
        ├── lib.rs                     # Ponto de entrada da crate e exports da N-API
        ├── api/                       # API bindings da N-API para carregamento no Node
        │   ├── mod.rs
        │   └── napi/                  # Exportações individuais de módulos para a bridge
        │       ├── mod.rs, engine.rs, llm.rs, retrieval.rs, session.rs, scanner.rs, etc.
        ├── application/               # Casos de uso do motor nativo
        │   ├── mod.rs
        │   └── engine_service.rs
        ├── domain/                    # Entidades do Domínio Uneven (Rust)
        │   ├── mod.rs, error.rs, watcher.rs, event.rs, parsed_error.rs, sbom.rs, session.rs, etc.
        │   └── consts/                # Prompts de sistema e constantes de IA
        │       ├── mod.rs, models.rs, prompts.rs, templates.rs
        └── infrastructure/            # Implementação concreta de infraestrutura do Core
            ├── mod.rs
            ├── config/
            │   ├── mod.rs, loader.rs  # Carregador do uneven.json
            ├── git/
            │   └── mod.rs             # Wrapper nativo de comandos git/diff
            ├── snapshots/
            │   └── mod.rs             # Criador e gerenciador de snapshots zip
            ├── session/
            │   ├── mod.rs, manager.rs, cache.rs # Sessões ativas de correções
            ├── watcher/
            │   ├── mod.rs             # Watchers nativos de monitoramento
            │   ├── file.rs            # Monitoramento de escrita (notify) compatível com Safe-write
            │   ├── process.rs         # Monitoramento de log do terminal
            │   ├── terminal.rs        # Spawn de processos via tokio::process
            │   ├── session.rs         # Fluxo core do WatcherSession
            │   └── error_parser.rs    # Parser regex de exceções/erros de compiladores
            ├── security/
            │   ├── mod.rs
            │   ├── laws.rs            # Regras éticas de segurança
            │   ├── masking.rs         # Mascaramento de dados e chaves privadas
            │   ├── safety_guard.rs    # Filtro SafetyGuard (validate_intent / sanitize_response)
            │   └── agent_sync.rs
            ├── llm/                   # Motor local de inferência (Llama.cpp / Candle)
            │   ├── mod.rs
            │   ├── providers.rs       # Roteadores locais/remotos (OpenAI, Gemini, Ollama, etc.)
            │   ├── embeddings/        # Geração de embeddings vetoriais locais (Candle/BERT)
            │   │   ├── mod.rs, candle.rs, fallback.rs
            │   └── inference/         # Controle nativo de parâmetros de inferência
            │       ├── mod.rs, engine.rs, loader.rs, device.rs, types.rs, grammar.rs
            ├── retrieval/             # Banco de dados vetorial em memória (HNSW)
            │   ├── mod.rs, hnsw.rs, hashmap.rs, types.rs, utils.rs
            ├── knowledge/             # Indexador e extrator de conhecimento de projetos
            │   ├── mod.rs, indexer.rs, chunker.rs, parser.rs, document_loader.rs, etc.
            ├── pentester/             # Executores e scanners de pentest
            │   ├── mod.rs, static_analysis.rs, active_scanner.rs, port_scanner.rs, etc.
            │   └── supply_chain/      # Auditoria de dependências de terceiros e SBOM
            │       ├── mod.rs, sbom.rs, auditor.rs, parsers.rs
            ├── reporting/             # Geradores de relatórios de auditoria
            │   ├── mod.rs, logger.rs, html.rs, excel.rs, packager.rs
            ├── utils/
            │   ├── mod.rs, paths.rs, process_lock.rs, hardware_detector.rs, test_runner.rs
            └── agent/                 # Agente autônomo
                ├── mod.rs
                ├── diagnose.rs        # Diagnóstico e classificação de erros
                ├── fix.rs             # Aplicação cirúrgica de patches
                ├── router.rs
                ├── orchestrator.rs    # Orquestrador geral (suggest_proactive_scan / extract_field)
                └── strategies/        # Mecanismos heurísticos locais (Sem IA)
                    ├── mod.rs, detector.rs, javascript.rs, typescript.rs, rust.rs, python.rs, etc.
                    └── frameworks/    # Heurísticas específicas de frameworks web
                        ├── mod.rs, express.rs, nestjs.rs, nextjs.rs, nuxt.rs, actixweb.rs, axum.rs, fastapi.rs, django.rs, laravel.rs, gin.rs, rails.rs, springboot.rs
```

---

## 3. Relação e Fluxo entre as Linguagens

```mermaid
graph TD
    subgraph TypeScript_CLI [Interface CLI em Node/TS]
        A[src/cli/index.ts] -->|Executa comandos| B[src/cli/commands/*]
        B -->|Chama orquestração| C[src/application/orchestration/engine/*]
    end

    subgraph TS_Rust_Bridge [Ponte de Ligação NAPI]
        C -->|Chamadas assíncronas| D[src/infrastructure/adapters/bridge.ts]
        D -->|N-API Bindings| E[crates/uneven-core/src/api/napi/*]
    end

    subgraph Rust_Engine [Motor Nativo em Rust]
        E -->|Aciona casos de uso| F[crates/uneven-core/src/application/*]
        F -->|Busca dados do domínio| G[crates/uneven-core/src/domain/*]
        G -->|Chama infraestrutura| H[crates/uneven-core/src/infrastructure/*]
        H -->|Banco vetorial HNSW| I[crates/uneven-core/src/infrastructure/retrieval/*]
        H -->|AutoFix & Heurísticas| J[crates/uneven-core/src/infrastructure/agent/*]
        H -->|Inferência Candle/Local| K[crates/uneven-core/src/infrastructure/llm/*]
    end

    subgraph Rust_CLI_Standalone [CLI Nativo Independente em Rust]
        L[crates/uneven-cli/src/main.rs] -->|Chama comandos| M[crates/uneven-cli/src/commands/*]
        M -->|Consome diretamente a biblioteca core| F
    end
```
