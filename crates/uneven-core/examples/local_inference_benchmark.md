# Local Inference Benchmark (`infercraft` / GGUF)

**Host Hardware:** Intel(R) Pentium(R) CPU N3710 @ 1.60GHz (4 cores, no AVX2), 7.11 GB RAM, Intel Integrated Graphics.  
**Prompt:** `<|im_start|>user\nquanto é 1 + 1 ? Responda direto e brevemente.<|im_end|>\n<|im_start|>assistant\n`

| Model | Threads | Load Time | 1st Token (Prefill) | Tokens Generated | Total Time | Speed | Output Quality |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `smollm2-135m-q4` | 2 | `2.19s` | `9.54s` | 64 | `44.65s` | `1.43 tok/s` | Incoherent |
| `smollm2-135m-q4` | 4 | `2.16s` | `8.86s` | 64 | `42.79s` | `1.50 tok/s` | Incoherent |
| `qwen-2.5-0.5b-q4` | 2 | `7.92s` | `13.81s` | 7 | `19.82s` | `0.35 tok/s` | Correct (`1 + 1 = 2`) |
| `qwen-2.5-0.5b-q4` | 4 | `8.03s` | `19.40s` | 7 | `25.49s` | `0.27 tok/s` | Correct (`1 + 1 = 2`) |
| `llama-3.2-1b-q4` | 2 | `10.77s` | `19.10s` | 1 | `20.97s` | `0.05 tok/s` | Correct (`2`) |
| `gemma-3-1b-q8` | 2 | `107.49s` | `37.50s` | 9 | `51.19s` | `0.18 tok/s` | Correct (`1 + 1 = 2.`) |
| `deepseek-r1-1.5b-q8` | 2 | `19.61s` | — | ~60 (killed) | — | `~2.0–3.5s/tok` | Hallucinated `</|im_end|>` loop (ChatML default prompt instead of native template) |

---

## Clean Prompt (No Manual Tags) + RAM Usage

**Prompt:** `quanto é 1 + 1 ? Responda direto e brevemente.`

| Model | Threads | Load Time | RAM (Load) | 1st Token (Prefill) | Tokens Generated | Total Time | Speed | RAM (Peak) | Output Quality |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `smollm2-135m-q4` | 2 | `2.01s` | `206.70 MB` | `4.54s` | 64 | `32.35s` | `1.98 tok/s` | `277.83 MB` | Repetitive loop (`- O que o seu produto é?`) |
| `qwen-2.5-0.5b-q4` | 2 | `9.57s` | `966.55 MB` | `12.32s` | 64 | `59.74s` | `1.07 tok/s` | `1074.08 MB` | Answered `2.`, then continued raw completion (no chat stop) |
| `llama-3.2-1b-q4` | 2 | `12.25s` | `1613.09 MB` | `17.45s` | 11 | `37.50s` | `0.29 tok/s` | `2005.57 MB` | Correct (`2 / A resposta final é: 2.`) |
| `gemma-3-1b-q8` | 2 | `72.89s` | `4941.08 MB` | `18.20s` | 64 | `110.33s` | `0.58 tok/s` | `5392.60 MB` | Repetitive loop (`Responda e brevemente.`) |

---

## `infercraft v0.1.2` (`*_with_config` + Auto Chat Template + RAM Usage)

**Prompt:** `quanto é 1 + 1 ? Responda direto e brevemente.`  
**System Prompt:** `Responda de forma direta e objetiva.`

| Model | Threads | Load Time | RAM (Load) | 1st Token (Prefill) | Tokens Generated | Total Time | Speed | RAM (Peak) | Output Quality |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `smollm2-135m-q4` | 2 | `2.41s` | `206.36 MB` | `5.93s` | 18 (EOS) | `11.73s` | `1.53 tok/s` | `285.80 MB` | Stopped cleanly at EOS; echoed prompt (135M limit) |
| `qwen-2.5-0.5b-q4` | 2 | `6.61s` | `877.09 MB` | `16.12s` | 7 (EOS) | `22.54s` | `0.31 tok/s` | `1110.61 MB` | Correct (`1 + 1 = 2`), stopped cleanly at EOS |
| `llama-3.2-1b-q4` | 2 | `10.87s` | `1613.40 MB` | `20.66s` | 2 (EOS) | `23.54s` | `0.08 tok/s` | `2170.15 MB` | Correct (`2.`), stopped cleanly at EOS |
| `gemma-3-1b-q8` | 2 | `14.25s` | `2012.42 MB` | `25.59s` | 64 | `154.99s` | `0.41 tok/s` | `2530.78 MB` | Hallucinated (`e / e. / #respo...`) |
| `deepseek-r1-1.5b-q8` | 2 | `10.54s` | `1531.89 MB` | `47.40s` | 64 (cap) | `433.07s` | `0.15 tok/s` | `2735.52 MB` | Coherent `<think>` in PT (`...resulta em 2.`), cut at 64-token cap |

---

## `infercraft v0.2.0` (`InferCraft` + `ChatTurn` + `strip_thinking`)

**Prompt:** `quanto é 1 + 1 ? Responda direto e brevemente.`  
**System Prompt:** `Responda de forma direta e objetiva.`

| Model | Threads | Load Time | RAM (Load) | 1st Token (Prefill) | Tokens Generated | Total Time | Speed | RAM (Peak) | Output Quality |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `gemma-3-1b-q8` | 2 | `14.11s` | `2017.89 MB` | `25.27s` | 64 | `158.54s` | `0.40 tok/s` | `2588.89 MB` | Corrupted multilingual gibberish (`StreamingArch::Gemma` bug) |
| `gemma-3-1b-q8` (`0.2.1` fix) | 2 | `14.65s` | `2017.85 MB` | `27.91s` | 2 (EOS) | `32.12s` | `0.06 tok/s` | `2599.95 MB` | Correct (`2.`), stopped cleanly at EOS |
| `glm-4-9b-q4` (`0.2.1`) | 2 | `33.69s` | `2406.44 MB` | `259.65s` | 1 (EOS) | `339.11s` | `0.00 tok/s` | `3486.23 MB` | Correct (`2`), stopped cleanly at EOS (9B in 3.49 GB peak RAM!) |
| `deepseek-v2-lite-q4` (`0.2.1`) | 2 | `7.72s` | `1266.24 MB` | `358.73s` | 3 (killed) | — | `~275s/tok` | — | Generated whitespace (`" \n\n"`), ~4.5 min/tok on N3710 |
| `qwen-2.5-0.5b-q4` (`0.3.1` `wgpu` iGPU) | 2 | `10.36s` | `1329.10 MB` | `32.92s` | 7 (EOS) | `148.84s` | `0.05 tok/s` | `1934.56 MB` | Correct (`1 + 1 = 2`), ran on `wgpu (Intel(R) HD Graphics 405 (BSW))` |
| `qwen-2.5-0.5b-q4` (`0.3.1` `wgpu` hybrid) | 2 | `6.88s` | `949.03 MB` | `29.47s` | 7 (EOS) | `35.55s` | `0.20 tok/s` | `1248.14 MB` | Correct (`1 + 1 = 2`), `wgpu` prefill + CPU decode (~19x faster decode) |
| `qwen-2.5-0.5b-q4` (`0.3.1` `wgpu` hybrid) | 3 | `8.06s` | `947.85 MB` | `30.63s` | 7 (EOS) | `36.88s` | `0.19 tok/s` | `1256.35 MB` | Correct (`1 + 1 = 2`), memory-bandwidth bound (2 threads = sweet spot) |

---

## Key Takeaways

1. **Layer-by-layer streaming solves the RAM bottleneck:** `glm-4-9b-q4` (9B, `5.8 GB` on disk) ran on a `7.11 GB` RAM host using `2.41 GB` after load and `3.49 GB` peak. On `gemma-3-1b-q8`, streaming cut peak RAM from `5.39 GB` down to `2.60 GB` and load time from `72–107s` to `14.65s`.
2. **Compute latency replaces RAM as the limit on weak CPUs (no AVX2):**
   - **Practical on N3710:** `qwen-2.5-0.5b-q4` (`~1.1 GB`, `22.5s`), `llama-3.2-1b-q4` (`~2.17 GB`, `23.5s`), and `gemma-3-1b-q8` (`~2.6 GB`, `32.1s`).
   - **Too slow for interactive use on N3710:** `glm-4-9b-q4` (`259.65s` prefill on a short prompt) and MoE `deepseek-v2-lite-q4` (`~4.5 min/token` dequantizing experts per layer).
3. **Auto chat templates + EOS stop eliminate continuation loops:** With `infercraft 0.2.1` applying native templates automatically, all supported dense models (`qwen-2.5-0.5b-q4`, `llama-3.2-1b-q4`, `gemma-3-1b-q8`, `glm-4-9b-q4`) answered accurately and stopped cleanly at EOS in 1–7 tokens.
4. **Reasoning models need larger token budgets:** `deepseek-r1-1.5b-q8` spends >64 tokens inside `<think>...</think>` even for `1 + 1`, so small `max_tokens` caps truncate output before `</think>`.
5. **Regression validation:** The ladder caught the duplicate `+1.0` `RmsNorm` bug in `StreamingArch::Gemma` (fixed in `infercraft 0.2.1`) and confirmed `Deepseek2` needs template/forward-pass review before shipping.
