# Relatório de Benchmark: Subsistema do Scheduler (Cenário A)
---

## 1. Detalhes do Sistema (Ambiente de Execução)
- **Modelo do Hardware:**                              Positivo Informatica SA S14BW01
- **Memória RAM:**                                      8.0 GiB (Disponível: ~7.1 GiB)
- **Processador:**                                      Intel® Pentium® N3710 × 4
- **Gráficos:**                                         Intel® HD Graphics 405 (BSW)
- **Capacidade do Disco (SSD):**                        240.1 GB
- **Sistema Operacional:**                              Ubuntu 26.04 LTS
- **Versão do Kernel:**                                 Linux 7.0.0-22-generic
- **Gerenciador de Janelas:**                           Wayland (GNOME 50)

---

## 2. Especificação do Teste (Cenário A)
- **Escopo do Repositório:**                            Diretório do Scheduler (`./linux/kernel/sched`)
- **Total de Arquivos:**                                `46`
- **Comando de Indexação:**                             `target/debug/uneven index`
- **Comando de Consulta (Q&A):**                        `target/debug/uneven ask "How does the scheduler balance tasks across CPU cores?"`
- **Provedor de IA:**                                   Gemini (`gemini-2.5-flash`)
- **Configuração de Tokens (QA):**                       `maxTokens: 50000`
- **Script de Monitoramento:**                         `run_with_monitor.sh`

---

## 3. Métricas de Performance

### A. Indexação (46 arquivos)
| Métrica | Valor Medido | Observação / Análise |
|---|---|---|
| **Arquivos Escaneados** | `46` | Escopo limitado para testar pipelines RAG. |
| **Arquivos Indexados** | `46` | Mapeamento incremental gerado com hash de conteúdo. |
| **Tempo de Execução** | `20.72s` (Monitorado: 21s) | Indexação local rápida de metadados e hashes. |
| **Consumo de Memória (RSS)** | `49 MB` (Pico) | **Extremamente Eficiente**. Uso de memória ultrabaixo via Rust core. |
| **Carga de CPU (Pico)** | `300%` | Distribuição correta de threads entre os 4 núcleos do Pentium. |
| **Latência de Rede (RTT)** | `14.245 ms` | Latência de rede para 8.8.8.8 medida antes da execução. |
| **Log de Monitoramento** | [benchmark_monitoring_20260614_202555.log](../benchmark_monitoring_20260614_202555.log) | Arquivo com logs a cada 0.5s. |
| **Log de Saída do CLI** | [benchmark_output_20260614_202555.log](../benchmark_output_20260614_202555.log) | Resposta do comando `uneven index`. |

### B. Consulta (Q&A) e Limitação do Gemini
Durante a execução do comando `uneven ask`, deparamo-nos com uma falha de contexto vazio (o assistente respondia que não havia arquivos indexados relevantes). A análise detalhada revelou o seguinte comportamento técnico:

1. **Tokens de Pensamento (Thinking Tokens):**
   O modelo `gemini-2.5-flash` gera internamente tokens de raciocínio (*thinking tokens*), que em média consumiram mais de **600 tokens** nas consultas.
2. **Corte na Resposta do Classificador (Truncation):**
   O `ContextAssembler` possuía um limite rígido de `max_tokens: 300` para a chamada do classificador (que escolhe quais arquivos ler). Devido aos mais de 600 tokens gastos no pensamento, o Gemini esgotou o limite de 300 tokens de saída antes de terminar a resposta textual.
   - **Resultado truncado:** O classificador retornava apenas `["linux/kernel/sched/core.c` (sem fechar aspas ou colchetes).
   - **Consequência:** Falha na desserialização do JSON, resultando em uma lista vazia de arquivos relevantes (`paths_to_load = []`) e prompt final sem contexto.
3. **Resolução:**
   Alteramos o limite de `max_tokens` de **300** para **2000** em [context_assembler.rs](../crates/uneven-cli/src/commands/context_assembler.rs) e no binário de testes [test_classify.rs](../crates/uneven-cli/src/bin/test_classify.rs).
   - **Verificação:** O classificador passou a retornar a lista completa de arquivos em formato JSON válido:
     `["linux/kernel/sched/topology.c", "linux/kernel/sched/fair.c", "linux/kernel/sched/core.c", ...]`
4. **Limitação de Cota Diária (Rate Limits):**
   O ambiente do projeto possui um limite rígido de **20 requisições diárias** para o Gemini na camada gratuita (`GenerateRequestsPerDayPerProjectPerModel-FreeTier` limit: 20). Esse limite diário foi atingido durante os testes, impedindo a geração final da resposta com o contexto correto carregado. O erro apresentado foi:
   `Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20`

---

## 4. Análise Técnica e Conclusões
- **Arquitetura Leve (Rust):** O uso de apenas `49 MB` de RAM na indexação prova a alta eficiência da implementação local, ideal para rodar em hardwares de baixo custo (como o Pentium N3710 com 8GB RAM).
- **Adequação do Modelo de Contexto:** A descoberta de que os *thinking tokens* consomem a cota de `max_tokens` de saída é crucial para integrações futuras com o Gemini 2.5 Flash, exigindo limites de saída maiores (mínimo de 1000-2000 tokens) para evitar truncamento em respostas estruturadas (JSON/YAML).
- **Necessidade de Gestão de Rate Limits:** Em ambientes de homologação/produção, a cota diária de 20 chamadas é insuficiente para pipelines de desenvolvimento ativo, sendo altamente recomendável o uso de chaves com cota expandida ou alternar para provedores locais/OpenAI quando os testes exigirem alta frequência de requisições.
