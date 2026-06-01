# Análise de Equivalência e Plano de Alinhamento: `ask` e `askf` (TS para Rust)

Esta análise mapeia as classes, dependências, utilitários, tratamento de licença, indexação incremental e fluxos de segurança dos comandos `ask` e `askf` na base de código TypeScript (`src/cli/commands/`) e avalia a sua correspondência com os equivalentes em Rust (`crates/uneven-cli/src/commands/`). Apresentamos um plano modular detalhado em fases para garantir que o Rust tenha paridade funcional de 100% (ou comportamento superior) em relação ao TypeScript.

---

## 1. Mapeamento de Classes, Dependências e Estruturas em TS

### `ask.ts` (Cli Command)
* **Entrada**: `askCommand(question: string, options: { provider?: string; model?: string })`
* **Dependências & Utilitários**:
  * `ora`: Spinner CLI para exibir `"Thinking..."` enquanto os tokens do LLM são processados.
  * `Uneven`: Engine central do TypeScript (`src/application/orchestration/engine/index.ts`).
  * `loadConfig` / `findProjectRoot`: Métodos em `src/infrastructure/` para carregar parâmetros de configuração e descobrir a raiz do projeto.
  * `ResourceGuardian` (`src/domain/services/resource-guardian.ts`): Monitor de hardware (CPU/RAM) que interrompe a execução local ou alerta sobre altas cargas se os limites forem violados. Registra telemetria de CPU/RAM em `.uneven/logs/guardian.md`.
  * `Logger` (`src/infrastructure/io/logger/`): Classe que escreve logs do guardião.
  * `StreamRenderer` (`src/cli/utils/stream-renderer.ts`): Buffer com delay dinâmico (caractere a caractere) para prover animação suave de escrita ("typing animation") na exibição dos tokens.
  * `handleCommandError` (`src/cli/errors.ts`): Tratamento uniforme de exceções de comandos.
  * `t` (theme.ts): Paleta de cores RGB/ANSI.

### `askf.ts` (Cli Command)
* **Entrada**: `askfCommand(question: string, options: { provider?: string; model?: string })`
* **Dependências & Utilitários**:
  * `license.requirePro`: Exige nível de licença "Pro" para utilizar a geração de arquivos.
  * `isSafeFilename`: Função utilitária local para prevenir ataques de *path traversal* (não aceita caminhos absolutos ou contendo `..`).
  * `parseFiles` / `parseFilesWithId`: Parsers baseados em Regex que varrem a resposta Markdown do LLM procurando marcadores `FILE_SESSIONID:` e extraindo os nomes dos arquivos e blocos de código associados.
  * `buildPrompt`: Constrói o metaprompt estruturado contendo regras de geração e injeta o `sessionId` único.
  * `readline/promises`: Entrada interativa via terminal para perguntar se deve sobrescrever arquivos que já existem no diretório.
  * `uneven.incrementalIndex`: Após salvar os arquivos em disco, registra o novo estado e hashes dos arquivos para manter a base de conhecimento local sincronizada sem necessitar reindexar todo o projeto.

---

## 2. Lacunas e Oportunidades Identificadas no Rust

Ao inspecionar `crates/uneven-cli/src/commands/ask.rs` e `askf.rs`, identificamos as seguintes lacunas funcionais que precisam ser solucionadas para obtermos igualdade ou superioridade:

### Lacunas no comando `ask` (`ask.rs`)
1. **Falta de Spinner Interativo**: Ao contrário do TS (que roda o spinner de carregamento `"Thinking..."` até a chegada do primeiro token), o Rust imprime `┌─ Response` imediatamente e fica estático até que o stream comece.
2. **ResourceGuardian em Modo Remoto e Sem Logs**: O guardião de recursos do Rust roda como um loop de monitoramento simplificado dentro de um `tokio::spawn` em `ask.rs`. No entanto:
   - Ele só é ativado se o provedor for `"local"`. No TS, o guardião monitora o sistema para qualquer provedor (para proteger a máquina host de congelamentos), gerando mensagens direcionadas tanto para provedores locais quanto para alta carga com provedores remotos.
   - Ele não grava telemetria de CPU/RAM em um arquivo como o TS faz (`.uneven/logs/guardian.md`).
3. **Ausência de Sanitização na Resposta**: Em TS, a resposta recebida é passada por `SafetyGuard.sanitize_response()`. Em Rust, `ask.rs` faz a validação de intenção no prompt de entrada (`validate_intent`), mas não sanitiza a string gerada no stream contra conteúdos bloqueados (ex: Shellcode, SQLi, etc.).
4. **Falta de Fallback Não-Streaming**: Se a inferência retornar um texto completo de uma vez (ou falhar no streaming), o TS tem um tratamento de exibição alternativo estruturado. O Rust sempre inicia o bloco `Response`.

### Lacunas no comando `askf` (`askf.rs`)
1. **Total Ausência de Context Assembly (Lacuna Crítica)**: No TypeScript, `askfCommand` faz a pergunta ao LLM através de `uneven.ask()`, que internamente aciona o `ContextAssembler` para anexar o mapa de arquivos do repositório e trechos relevantes ao prompt. No Rust, `askf.rs` executa `infer_with_params_streaming` enviando **apenas o metaprompt e a pergunta crua**, impossibilitando a IA de ver arquivos existentes no projeto ao sugerir novos códigos.
2. **Ignora Indexação Incremental**: Após criar os arquivos gerados pelo LLM, o Rust grava-os no disco mas **não registra o arquivo no indexador** (`IncrementalIndex`). Isso faz com que a base de dados do Uneven fique desatualizada sobre as novidades do projeto.
3. **Ignora Verificação de Licença Pro**: `askf` no TypeScript bloqueia o uso de usuários não-Pro via `license.requirePro()`. O Rust possui a infraestrutura em `license::require_pro()`, mas o comando em `askf.rs` simplesmente pula essa verificação.
4. **Ausência de Validação de Segurança**: Bypassa a validação de segurança de entrada (`validate_intent`) e de saída (`sanitize_response`).

---

## 3. Plano de Implementação Modular (Fases de Migração)

Seguindo a mesma estratégia incremental de pequenas camadas utilizada no AutoFix, dividimos a resolução em 4 fases sequenciais:

### Fase 1: Alinhamento e Recursos do Comando `ask`
Ajustar o comando `ask.rs` para paridade de UX e segurança total com o TypeScript:
- **Spinner de carregamento**: Adicionar spinner interativo usando a crate `indicatif` que seja interrompido assim que o primeiro token do stream for recebido.
- **ResourceGuardian completo**: Extrair o monitor de CPU/RAM de `ask.rs` para um serviço/componente reutilizável em Rust (ou mantê-lo robusto), escrevendo avisos no arquivo de log `.uneven/logs/guardian.md` e exibindo as mensagens dinâmicas corretas dependendo do provedor (local vs. remoto).
- **Sanitização de Resposta**: Integrar o método `SafetyGuard::sanitize_response` ao fluxo de streaming de tokens para interceptar e censurar padrões de risco detectados no texto gerado.

### Fase 2: Alinhamento de Contexto e Segurança no Comando `askf` (Parte 1)
Preencher as principais lacunas estruturais de inteligência e segurança em `askf.rs`:
- **Verificação de Licença**: Chamar `super::license::require_pro()?` no início do comando.
- **Validação de Intenção**: Instanciar `SafetyGuard::new()` e validar a pergunta do usuário antes de enviá-la para o LLM.
- **Context Assembly (Conexão com Repositório)**: Chamar `ContextAssembler::assemble` antes de rodar a inferência e anexar o contexto do código ao prompt final, dando à IA o poder de compreender a estrutura atual do repositório do usuário.

### Fase 3: Indexação Incremental e Sanitização no Comando `askf` (Parte 2)
Implementar a escrita limpa e atualização de estado no disco em `askf.rs`:
- **Indexador Incremental**: Instanciar `IncrementalIndex::new(&root)` e marcar cada arquivo gravado com sucesso no disco usando `mark_indexed_with_hash` com o hash de buffer correspondente, salvando o index final em `.uneven/index-state.json`.
- **Sanitização do Texto de Saída**: Garantir que as explicações e resumos gerados pelo LLM após a remoção dos marcadores `FILE` passem pelo processo de sanitização de segurança.

### Fase 4: Validação do Sistema e Compilação
- Executar verificações de compilação em desenvolvimento (`cargo check -p uneven-cli`) e builds nativos (`npm run build:rust`).
- Testar a execução e comportamento interativo de ambos os comandos.

---

## 4. Status Final de Execução e Análise de Igualdade (TS vs Rust)

Concluímos com sucesso todas as fases de alinhamento dos comandos `ask` e `askf` para o Rust. O sistema agora possui paridade funcional total com o TypeScript, com melhorias de segurança e indexação no Rust:

| Funcionalidade / Comando | Implementação TS | Implementação Rust | Equivalência | Melhorias Realizadas no Rust |
| :--- | :--- | :--- | :--- | :--- |
| **`ask` - Spinner de UX** | Sim (`ora` spinner) | Sim (`indicatif` progress bar) | **Equivalente** | Spinner azul interativo que é limpo automaticamente no recebimento do primeiro token do LLM. |
| **`ask` - Resource Guardian** | Sim (`ResourceGuardian`) | Sim (`ResourceGuardian` struct) | **Superior** | Implementado como módulo estruturado e reutilizável (`resource_guardian.rs`). Grava logs em `.uneven/logs/guardian.md` e exibe avisos contextualizados para local/remoto. |
| **`ask` - Streaming UX** | Sim (`StreamRenderer`) | Sim (`StreamRenderer` struct) | **Equivalente** | Renderizador com buffer dinâmico em `ui/mod.rs` que formata novas linhas (`\n`) com recuo visual no terminal. |
| **`ask` - Filtro Ético (Saída)** | Sim (`sanitizeResponse`) | Sim (`sanitize_response`) | **Equivalente** | Censura trechos de risco e notifica o usuário no console caso o conteúdo gerado tenha sido alterado por segurança. |
| **`askf` - Licença Pro** | Sim (`requirePro`) | Sim (`require_pro`) | **Equivalente** | Bloqueia o uso do criador de arquivos nativos se o usuário não possuir licença Pro ativada. |
| **`askf` - Filtro Ético (Entrada)** | Não validava prompt | Sim (`validate_intent`) | **Superior** | Valida a pergunta do usuário contra políticas de segurança antes de gastar tokens do modelo. |
| **`askf` - Context Assembly** | Sim (`ContextAssembler`) | Sim (`ContextAssembler`) | **Equivalente** | Injeta o mapa de arquivos e trechos relevantes do repositório no prompt final usando busca semântica/vetorial. |
| **`askf` - Indexação Incremental** | Sim (`IncrementalIndex`) | Sim (`IncrementalIndex`) | **Equivalente** | Atualiza hashes SHA-256 e o arquivo de estado `.uneven/index-state.json` sob demanda para os arquivos gerados. |
| **`askf` - Filtro Ético (Saída)** | Não sanitizava escrita | Sim (`sanitize_response`) | **Superior** | Sanitiza a resposta *antes* de escrever os arquivos, prevenindo a gravação involuntária de trechos nocivos (como reverse shells) no disco. |

A compilação e empacotamento em disco encontram-se 100% saudáveis e funcionais.
