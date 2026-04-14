# Dev Log — Uneven AI

Registro de sessões de análise, correções aplicadas e ciclos de release.
Cada sessão lista os commits gerados, o que foi corrigido, e o que está pendente.

---

## Fluxo de trabalho

1. Análise (Rust → TypeScript, dois passes por camada)
2. Commits granulares por categoria — aprovação individual antes de cada `git commit`
3. Ao final do ciclo: bump de versão → commit de release → `git tag -a vX.Y.Z`
4. Push ao GitHub quando pronto: `git push origin main && git push origin vX.Y.Z`

**Arquivos de versão** (todos precisam ser atualizados juntos):
| Arquivo | Campo |
|---|---|
| `package.json` | `"version"` |
| `Cargo.toml` | `[workspace.package] version` |
| `crates/uneven-core/src/api/napi_api.rs` | `const UNEVEN_VERSION: &str` |
| `src/domain/entities/session.ts` | `const UNEVEN_VERSION` |
| `src/application/analysis/sbom-generator.ts` | fallback `let unevenVersion` |
| `CHANGELOG.md` | nova entrada `## [X.Y.Z] - YYYY-MM-DD` |

---

## Sessão — 2026-04-13 · v0.12.6 → v0.13.0

### Contexto
Análise completa de engenheiro sênior + QA: dois passes (Rust e TypeScript).
Primeiro passo: bugs funcionais, anti-patterns, performance.
Segundo passo: bugs invisíveis/sutis.

### Commits gerados

| Hash | Escopo | Descrição |
|---|---|---|
| `b968b6e` | `fix(core)` | Três bugs críticos: versão hardcoded em `napi_api.rs`, `spawn_blocking+block_on` anti-pattern, `index_count` dessincronizado em `retrieval` |
| `4e2e23d` | `fix(core)` | Quatro bugs funcionais: `std::fs` bloqueante em contexto async, condição morta em `file_loader`, `AsRef<str>` descartando mensagem de erro, `max_tokens` ignorado em streaming |
| `8aacb4f` | `refactor(core)` | Três anti-patterns: `Arc` desnecessário em statics LLM, mutação de `RAYON_NUM_THREADS` sem efeito |
| `43239cb` | `perf(core)` | Performance: busca O(n log k) com min-heap, port scanner concorrente, regex compilado via `Lazy`, HashSet O(1) em `file_loader` |
| `0fe1718` | `fix(ts)` | Camada de infraestrutura: `undo`/`log` quebrados, condição duplicada em `bridge.ts` e `logger`, tokenizador de argumentos com aspas, `process.once`, `Promise.allSettled`, FNV-1a |
| `d8dd0d5` | `fix(ts)` | Camada de aplicação: contagem incorreta em `data-analyst`, condição interna morta e `break→continue` em `supply-chain-auditor`, escrita atômica segura em `incremental-index` |
| `65bfa4c` | `refactor(cli)` | Condição sempre-verdadeira removida no guard de exibição de help |
| `6d98df1` | `fix(second-pass)` | Segundo passo: pânico em runtime no `batch_embed` (rayon+block_in_place), `Arc` residual em `VECTOR_STORE`, variável morta `prompt_len`, `break→continue` em typosquatting, `threads` re-declarado em `engine.ts` |
| `234210d` | `chore(release)` | Bump para v0.13.0 em todos os arquivos de versão + entrada no CHANGELOG |

### Tag
```
v0.13.0  (local — ainda não pushed)
```

### Para publicar
```bash
git push origin main
git push origin v0.13.0
```

### Pendente / próximas sessões
- Nada em aberto desta sessão.
- Próxima análise: verificar se o CI do GitHub Actions ainda está alinhado com as mudanças
  de estrutura aplicadas desde v0.12.0 (clean architecture migration).

---

## Próxima sessão

Ao iniciar uma nova sessão de análise/correção:
1. Verificar o último commit: `git log --oneline -5`
2. Verificar se há tag pendente de push: `git tag -l | tail -3`
3. Confirmar versão atual: `cat package.json | grep version`
4. Rodar `cargo check` e `npx tsc --noEmit` antes de qualquer mudança
