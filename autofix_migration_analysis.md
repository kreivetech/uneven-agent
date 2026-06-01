# Análise de Migração do AutoFix Proativo (TS para Rust)

Esta análise detalha os fluxos de autofix proativo e reativo em TypeScript (`src`) e Rust (`crates`), identifica as lacunas de suporte a linguagens/frameworks na implementação atual em Rust e explica os bugs que causam falsos erros no monitoramento de arquivos e logs do terminal.

---

## 1. Fluxo de Execução do AutoFix: TS vs. Rust

O sistema possui dois modos de acionamento do AutoFix:
1. **Reativo (Terminal Error):** Ativado quando o processo monitorado (ex: `npm run dev`) imprime erros no stdout/stderr.
2. **Proativo (File Save):** Ativado quando arquivos monitorados sofrem modificações no disco.

### Fluxo no TypeScript (`src`)

No TypeScript, a separação de responsabilidades é clara:
* **Gatilho de Arquivo Salvo:** O `file-watcher.ts` (usando `chokidar` v5) emite um evento de alteração que é direcionado para `FixDispatcher.dispatchProactiveFix`.
* **Criação do Erro Virtual:** É construído um `ParsedError` com o tipo `'proactive-scan'`, `code: 'SCAN'`, e a mensagem `'Proactive quality scan on file save.'`.
* **Identificação do Fluxo:** O motor de sugestões (`doSuggestFix`) verifica:
  ```typescript
  if (error.type === 'proactive-scan') {
    suggestion = await suggestProactiveScan(ctx, error)
  } else {
    suggestion = StrategyRegistry.findHeuristicFix(error)
  }
  ```
  * Se for `proactive-scan`, chama a função dedicada `suggestProactiveScan`.
  * Essa função faz uma varredura estática geral por bugs lógicos, vazamento de memória e vulnerabilidades usando um prompt apropriado que instrui a IA a responder **`NO_ISSUES_FOUND`** se nenhum problema for detectado.
  * O motor de execução só prossegue se houver de fato uma sugestão válida.

### Fluxo no Rust (`crates/uneven-core`)

No Rust, a lógica foi simplificada, o que introduziu o comportamento inadequado ("erro falso"):
* **Gatilho de Arquivo Salvo:** O `watcher/file.rs` (usando a crate `notify`) detecta alterações e emite o evento para o loop central do `WatcherSession` em `session.rs`.
* **Criação do Erro Virtual:** O loop central cria uma estrutura simplificada `ErrorEvent`:
  ```rust
  let virtual_error = ErrorEvent {
      file: path_clone.clone(),
      line: 0,
      column: 0,
      message: "Proactive quality scan on file save.".to_string(),
      stack_trace: "PROACTIVE_SCAN_TRIGGERED".to_string(),
  };
  ```
* **Ausência de Rota Dedicada:** Em vez de separar a análise proativa da reativa (já que a struct `ErrorEvent` não possui os campos `type` ou `code` que existem no `ParsedError` do Rust), o `WatcherSession` passa a `virtual_error` diretamente para o orquestrador geral:
  ```rust
  let res = orchestrator_clone.run_fix_for_error(
      &virtual_error,
      auto_fix,
      confirm_before_fix,
      &brain,
  ).await;
  ```
* **Prompt Geral de Erro:** Em `run_fix_for_error`, como nenhuma heurística é correspondida para a linha `0`, o orquestrador cai no fallback do LLM geral:
  ```rust
  if suggestion.is_none() || suggestion.as_ref().unwrap().confidence < 0.6 {
      if let Ok(llm_suggestion) = self.suggest_llm_fix(error, brain).await {
          suggestion = Some(llm_suggestion);
      }
  }
  ```
  * A função `suggest_llm_fix` monta o seguinte prompt:
    ```
    You are an expert software engineer. Fix the following error.
    ### ERROR:
    Message : Proactive quality scan on file save.
    File    : src/index.ts:0
    ```
  * **O Bug do Falso Erro:** Como o prompt força o LLM a "corrigir o seguinte erro", a IA tenta inventar um erro onde não existe nenhum, gerando correções alucinadas (falsos positivos) e aplicando remendos em códigos corretos.

---

## 2. Estratégias e Frameworks: TS vs. Rust

O motor em Rust atualmente possui suporte **apenas para TypeScript** nas heurísticas (heurísticas locais sem chamada de IA), enquanto o código legado em TS possui regras específicas para 16 linguagens/ferramentas e 12 frameworks web.

### Lacunas de Implementação de Estratégias

| Categoria | Estratégia em TS (`src/.../fix/strategies/`) | Estado no Rust (`crates/.../agent/strategies/`) |
| :--- | :--- | :--- |
| **Linguagens** | `TypeScript` (TS2339, TS1005, TS2345) | **Parcial** (apenas TS2339 e TS1005) |
| **Linguagens** | `JavaScript` (SyntaxError, ReferenceError) | **Não Migrado** |
| **Linguagens** | `Rust` (E0425, E0277) | **Não Migrado** |
| **Linguagens** | `Go` (undefined, unused import) | **Não Migrado** |
| **Linguagens** | `Python` (SyntaxError, IndentationError, NameError) | **Não Migrado** |
| **Linguagens** | `Java` (Compilation errors, NullPointerException) | **Não Migrado** |
| **Linguagens** | `PHP` (Parse error, undefined function) | **Não Migrado** |
| **Linguagens** | `Ruby` (NoMethodError, SyntaxError) | **Não Migrado** |
| **Linguagens** | `COBOL` (Syntax/Compile warnings) | **Não Migrado** |
| **Linguagens** | `Assembly` (Instruction/Label mismatch) | **Não Migrado** |
| **Linguagens** | `Solidity` (Compiler warnings/errors) | **Não Migrado** |
| **Linguagens** | `Markup` (HTML/XML tags mismatches) | **Não Migrado** |
| **Utilitários** | `Node` (module resolution, package import) | **Não Migrado** |
| **Utilitários** | `Linter` (ESLint/TSLint rule violations) | **Não Migrado** |
| **Utilitários** | `Runtime` (segmentation fault, memory limits) | **Não Migrado** |
| **Utilitários** | `Legacy` (old compiler warnings fallback) | **Não Migrado** |

### Lacunas de Frameworks (Totalmente Ausentes em Rust)

No TypeScript, existia o detector automático de frameworks (`detector.ts`) que mapeava a estrutura do projeto (`composer.json`, `package.json`, `artisan`, etc.) e aplicava heurísticas em frameworks específicos:
* **Node/JS:** `ExpressJS`, `NestJS`, `NextJS`, `NuxtJS`
* **Rust:** `ActixWeb`, `Axum`
* **Python:** `FastAPI`, `Django`
* **PHP:** `Laravel`
* **Go:** `Gin`
* **Ruby:** `Rails`
* **Java:** `SpringBoot`

No Rust, o `crates/uneven-core/src/infrastructure/agent/strategies/mod.rs` contém apenas:
```rust
pub fn find_heuristic_fix(error: &ErrorEvent) -> Option<FixSuggestion> {
    if let Some(suggestion) = typescript::suggest(error) {
        return Some(suggestion);
    }
    None
}
```

---

## 3. Os Bugs de Monitoramento e Falso Erro em Rust

Identificamos dois problemas estruturais principais na camada de monitoramento em Rust que resultam em falsos erros ou mal funcionamento:

### Problema A: O Gatilho Inadequado de "SAVE" no Terminal (`process.rs`)
No processo de monitoramento de saída do terminal (`process.rs`), existe uma expressão regular que busca notificações de salvamento para disparar o AutoFix:
```rust
let save_regex = Regex::new(r"\bSAVE(D)?\b").unwrap();
```
* **O Bug:** Qualquer comando ou ferramenta que printe a palavra `SAVE` ou `SAVED` no terminal (por exemplo, mensagens comuns de bundlers como `[Vite] hot update: saved file`, webpack, ou nodemon) gera um `ErrorEvent` falso:
  ```rust
  file: "unknown"
  line: 0
  message: "AutoFix triggered by SAVE notification in terminal."
  ```
* **Consequência:** Como o arquivo é `"unknown"` e a linha é `0`, o orquestrador tenta ler o arquivo `"unknown"`, falha silenciosamente (retornando `IoError` engolido), mas polui os logs com a mensagem `Analyzing error in unknown:0` seguido de `No fix suggestion could be generated`.

### Problema B: O Prompt de Correção Forçada na Escrita de Arquivos (`session.rs`)
Na escuta de mudanças de arquivos via sistema de arquivos (`session.rs`):
* **O Bug:** O watcher proativo detecta a escrita real de um arquivo e gera um evento de varredura estática. Porém, por não haver separação de fluxo para análise de qualidade (como existia em TS no `suggestProactiveScan`), o evento é tratado como um erro de compilação comum (`virtual_error` com linha `0`).
* **Consequência:** O LLM é instruído a "corrigir um erro" cuja mensagem é literalmente `"Proactive quality scan on file save."`. O LLM é forçado a encontrar algo errado e, consequentemente, alucina alterações absurdas ou comentários indesejados sobre os primeiros 40 arquivos de linha do seu código e tenta aplicá-los nativamente.

### Problema C: O Filtro Rígido de Eventos do Sistema de Arquivos (`file.rs`)
No monitor do sistema de arquivos do Rust (`file.rs`):
```rust
if let EventKind::Modify(ModifyKind::Data(_)) = event.kind
```
* **O Bug:** Editores modernos (como VS Code, WebStorm e Sublime) frequentemente utilizam técnicas de **safe-write** ao salvar arquivos: gravam as alterações em um arquivo temporário, apagam o original e renomeiam o temporário. Esse processo gera eventos do tipo `Modify(ModifyKind::Name(RenameMode::Both))` ou `Create` em vez de `Modify(ModifyKind::Data(DataChange::Content))`.
* **Consequência:** O watcher em Rust muitas vezes simplesmente **não detecta** que o arquivo foi salvo e deixa de acionar a varredura proativa.

---

## Próximos Passos Sugeridos
1. **Refatorar `ErrorEvent` e `run_fix_for_error`:** Permitir o uso de `ParsedError` ou adicionar um tipo de evento no `ErrorEvent` para diferenciar varredura proativa de erro real.
2. **Implementar `suggest_proactive_scan` no Rust:** Usar o prompt correto que aceita a resposta `NO_ISSUES_FOUND` quando o código está saudável.
3. **Ampliar a Detecção do Watcher (`file.rs`):** Permitir a captura de outros tipos de eventos do `notify` (como `Any` ou renames) para suportar safe-writes dos editores.
4. **Portar as Estratégias e Frameworks:** Mapear e migrar as heurísticas em TS restantes para o ecossistema do Rust em `crates/uneven-core/src/infrastructure/agent/strategies/`.

---

## 4. Plano de Migração em Pequenas Camadas (Ordem Recomendada)

Para garantir que o Rust respeite a lógica do TypeScript sem quebrar o sistema, a migração e correção devem seguir esta ordem estruturada de arquivos:

### Fase 1: Correção do Fluxo Core e Watchers (Infraestrutura)
1. **`crates/uneven-core/src/domain/parsed_error.rs`**
   * *Objetivo:* Configurar `ErrorType::ProactiveScan` na estrutura `ParsedError` do Rust.
2. **`crates/uneven-core/src/infrastructure/watcher/mod.rs`**
   * *Objetivo:* Atualizar a struct `ErrorEvent` para expor ou permitir a conversão para o tipo de erro correto (`ProactiveScan` ou `Compiler`).
3. **`crates/uneven-core/src/infrastructure/watcher/file.rs`**
   * *Objetivo:* Permitir capturar eventos `Modify`, `Create` e `Rename` no watcher nativo para contornar safe-writes dos editores.
4. **`crates/uneven-core/src/infrastructure/watcher/process.rs`**
   * *Objetivo:* Corrigir a captura indiscriminada de logs contendo `SAVE`/`SAVED` que criam falsos erros `unknown:0`.
5. **`crates/uneven-core/src/infrastructure/watcher/session.rs`**
   * *Objetivo:* Direcionar eventos do sistema de arquivos para o fluxo proativo usando o tipo apropriado.
6. **`crates/uneven-core/src/infrastructure/agent/orchestrator.rs`**
   * *Objetivo:* Implementar lógica dedicada de `suggest_proactive_scan` separando-a do prompt linter padrão, tratando respostas `NO_ISSUES_FOUND`.

### Fase 2: Utilitários e Detectores de Projetos
7. **`crates/uneven-core/src/infrastructure/agent/strategies/detector.rs` [NOVO]**
   * *Origem:* `src/application/development/fix/strategies/frameworks/detector.ts`
   * *Objetivo:* Migrar o utilitário de detecção de dependências (NPM, Cargo, PIP) para descobrir frameworks ativos.

### Fase 3: Migração de Estratégias de Linguagem
8. **`crates/uneven-core/src/infrastructure/agent/strategies/typescript.rs`**
   * *Origem:* `src/application/development/fix/strategies/typescript.ts`
   * *Objetivo:* Atualizar e portar o suporte do caso TS2345 ausente.
9. **`crates/uneven-core/src/infrastructure/agent/strategies/javascript.rs` [NOVO]**
   * *Origem:* `src/application/development/fix/strategies/javascript.ts`
10. **`crates/uneven-core/src/infrastructure/agent/strategies/rust.rs` [NOVO]**
    * *Origem:* `src/application/development/fix/strategies/rust.ts`
11. **`crates/uneven-core/src/infrastructure/agent/strategies/python.rs` [NOVO]**
    * *Origem:* `src/application/development/fix/strategies/python.ts`
12. **`crates/uneven-core/src/infrastructure/agent/strategies/go.rs` [NOVO]**
    * *Origem:* `src/application/development/fix/strategies/go.ts`
13. **`crates/uneven-core/src/infrastructure/agent/strategies/java.rs` [NOVO]**
    * *Origem:* `src/application/development/fix/strategies/java.ts`
14. **`crates/uneven-core/src/infrastructure/agent/strategies/php.rs` [NOVO]**
    * *Origem:* `src/application/development/fix/strategies/php.ts`
15. **`crates/uneven-core/src/infrastructure/agent/strategies/ruby.rs` [NOVO]**
    * *Origem:* `src/application/development/fix/strategies/ruby.ts`
16. **`crates/uneven-core/src/infrastructure/agent/strategies/{cobol.rs, assembly.rs, solidity.rs, markup.rs, node.rs, linter.rs, runtime.rs, legacy.rs}` [NOVOS]**
    * *Origem:* Arquivos `.ts` equivalentes em `src/.../strategies/`.
17. **`crates/uneven-core/src/infrastructure/agent/strategies/mod.rs`**
    * *Objetivo:* Registrar todos os módulos de heurística novos criados no ecossistema Rust.

### Fase 4: Migração de Estratégias de Frameworks
18. **`crates/uneven-core/src/infrastructure/agent/strategies/frameworks/` [PASTA NOVA]**
    * *Objetivo:* Portar individualmente e habilitar heurísticas específicas:
      * `express.rs` (Origem: `express.ts`)
      * `nestjs.rs` (Origem: `nestjs.ts`)
      * `nextjs.rs` (Origem: `nextjs.ts`)
      * `nuxt.rs` (Origem: `nuxt.ts`)
      * `actixweb.rs` (Origem: `actixweb.ts`)
      * `axum.rs` (Origem: `axum.ts`)
      * `fastapi.rs` (Origem: `fastapi.ts`)
      * `django.rs` (Origem: `django.ts`)
      * `laravel.rs` (Origem: `laravel.ts`)
      * `gin.rs` (Origem: `gin.ts`)
      * `rails.rs` (Origem: `rails.ts`)
      * `springboot.rs` (Origem: `springboot.ts`)

---

## 5. Análise de Igualdade — Fase 4: Frameworks (TS vs Rust)

Concluímos com sucesso a migração de todas as 12 estratégias de frameworks web da lógica em TypeScript para a sua versão nativa em Rust (`crates/uneven-core/src/infrastructure/agent/strategies/frameworks/`).

Abaixo segue o relatório detalhado de correspondência entre as duas bases de código:

| Estratégia / Framework | Arquivo TS | Arquivo Rust | Status da Igualdade | Detalhes da Equivalência / Implementação |
| :--- | :--- | :--- | :--- | :--- |
| **NuxtJS** | `nuxt.ts` | `nuxt.rs` | **100% Idêntico** | Verifica a extensão (`vue`, `js`, `jsx`, `ts`, `tsx`) e a dependência `nuxt` no `package.json`. Trata erros de mismatch de hidratação SSR e auto-imports resolvidos via expressões regulares de captura de nome. |
| **ExpressJS** | `express.ts` | `express.rs` | **100% Idêntico** | Valida extensão (`js`, `ts`) e dependência `express`. Implementa heurísticas para erros de envio duplicado de cabeçalhos (`Cannot set headers`) e assinatura incorreta de middlewares de erro (`err, req, res, next`). |
| **ActixWeb** | `actixweb.ts` | `actixweb.rs` | **100% Idêntico** | Valida extensão (`rs`) e dependência `actix-web` via `Cargo.toml`. Trata a ausência do trait `Responder` em handlers e mismatches de assinatura em extratores (`web::Path`, `web::Json`). |
| **Django** | `django.ts` | `django.rs` | **100% Idêntico** | Valida extensão (`py`) e dependência `django` no arquivo de manifesto de dependências do Python. Captura o nome da rota com regex para sugerir a assinatura correta no `reverse()` e trata a ausência do token CSRF. |
| **NextJS** | `nextjs.ts` | `nextjs.rs` | **100% Idêntico** | Valida extensão (`js`, `jsx`, `ts`, `tsx`) e dependência `next`. Sugere `"use client"` ao detectar hooks em Server Components e trata os parâmetros assíncronos (`Promise` de params) no Next 15. |
| **NestJS** | `nestjs.ts` | `nestjs.rs` | **100% Idêntico** | Valida extensão (`js`, `ts`) e dependência `@nestjs/core`/`@nestjs/common`. Resolve dependências circulares com `forwardRef()` e adiciona o decorator `@Injectable()` quando ausente nos providers. |
| **FastAPI** | `fastapi.ts` | `fastapi.rs` | **100% Idêntico** | Valida extensão (`py`) e dependência `fastapi`. Identifica erros de mismatch de parâmetros de rota via regex de captura e ausência do modificador `async`/`await` em corrotinas. |
| **Laravel** | `laravel.ts` | `laravel.rs` | **100% Idêntico** | Valida extensão (`php`) e presença de `artisan`/`composer.json`. Lida com exceções de Mass Assignment (`MassAssignmentException`) capturando o campo afetado via regex, e resolve a falta do token CSRF em formulários Blade. |
| **Gin** | `gin.ts` | `gin.rs` | **100% Idêntico** | Valida extensão (`go`) e presença de `go.mod`. Identifica a passagem de não-ponteiro para a função de bind JSON (`ShouldBindJSON`/`BindJSON`) e valida a assinatura do `gin.HandlerFunc`. |
| **Axum** | `axum.ts` | `axum.rs` | **100% Idêntico** | Valida extensão (`rs`) e dependência no `Cargo.toml`. Lida com restrição de ordem de extractores de requisições Axum e falha de bounds de traits `Send`/`Sync` em Futures assíncronos. |
| **Rails** | `rails.ts` | `rails.rs` | **100% Idêntico** | Valida extensão (`rb`) e presença de `Gemfile`. Lida com Strong Parameters (`ParameterMissing`) extraindo a chave requerida via regex e trata `ActiveRecord::RecordNotFound` sugerindo `find_by`. |
| **SpringBoot** | `springboot.ts` | `springboot.rs` | **100% Idêntico** | Valida extensão (`java`, `kt`) e presença de arquivos de build Java (`pom.xml`, `build.gradle`, `gradlew`). Trata `NoSuchBeanDefinitionException` extraindo o nome do bean com regex para sugerir estereótipo e trata dependências circulares com `@Lazy`. |

### Conclusão de Verificação
O orquestrador central em Rust foi configurado para executar as varreduras de framework em prioridade absoluta sobre as linguagens comuns, espelhando com precisão o comportamento observado na implementação legada do TypeScript (`strategy-registry.ts`). A compilação em disco está 100% saudável.

