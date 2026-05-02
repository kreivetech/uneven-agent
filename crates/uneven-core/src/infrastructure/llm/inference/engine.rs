use candle_core::Tensor;
use candle_transformers::generation::LogitsProcessor;
use candle_transformers::utils::apply_repeat_penalty;
use std::sync::atomic::Ordering;
use super::loader::LlamaState;
use super::types::GenerateParams;
use super::INTERRUPT;

struct GenerationSetup {
    tokens: Vec<u32>,
    generated: Vec<u32>,
    logits_processor: LogitsProcessor,
}

fn setup_generation(
    state: &LlamaState,
    prompt: &str,
    p: &GenerateParams,
) -> anyhow::Result<GenerationSetup> {
    // add_special_tokens=false: chat templates explicitly include all special tokens
    // (BOS, role markers, EOS anchors). Passing true would double-add BOS on Llama 3.
    let encoding = state.tokenizer
        .encode(prompt, false)
        .map_err(|e| anyhow::anyhow!("Tokenize: {e}"))?;

    let mut tokens: Vec<u32> = encoding.get_ids().to_vec();

    let max_prompt_tokens = p.max_context.saturating_sub(p.max_tokens);
    if max_prompt_tokens == 0 {
        tracing::error!(
            "Inference misconfiguration: max_context={} must exceed max_tokens={}",
            p.max_context, p.max_tokens
        );
        anyhow::bail!("Inference unavailable: context window is too small for the requested output length");
    }
    if tokens.len() > max_prompt_tokens {
        let excess = tokens.len() - max_prompt_tokens;
        tokens.drain(..excess);
        tracing::warn!("Inference: prompt truncated by {} tokens", excess);
    }
    if tokens.is_empty() {
        anyhow::bail!("Inference unavailable: prompt could not be processed");
    }

    tokens.reserve(p.max_tokens);
    let generated = Vec::with_capacity(p.max_tokens);

    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos() as u64;
    let temp_opt = if p.temperature < 1e-7 { None } else { Some(p.temperature) };
    let logits_processor = LogitsProcessor::new(seed, temp_opt, p.top_p);

    Ok(GenerationSetup { tokens, generated, logits_processor })
}

fn next_token(
    state: &mut LlamaState,
    tokens: &[u32],
    generated: &[u32],
    lp: &mut LogitsProcessor,
    p: &GenerateParams,
    step: usize,
) -> anyhow::Result<u32> {
    let context_start = if step == 0 { 0 } else { tokens.len() - 1 };
    let input = Tensor::new(&tokens[context_start..], &state.device)?.unsqueeze(0)?;
    let logits = state.model.forward(&input, context_start)?;

    let last = {
        let l = logits.squeeze(0)?;
        if l.dims().len() == 2 { l.get(l.dim(0)? - 1)? } else { l }
    };

    let last = if p.repeat_penalty != 1.0 && !generated.is_empty() {
        let start = generated.len().saturating_sub(32);
        apply_repeat_penalty(&last, p.repeat_penalty, &generated[start..])?
    } else {
        last
    };

    Ok(lp.sample(&last)?)
}

pub fn generate(
    state: &mut LlamaState,
    prompt: &str,
    p: &GenerateParams,
) -> anyhow::Result<(String, usize)> {
    let GenerationSetup { mut tokens, mut generated, mut logits_processor } =
        setup_generation(state, prompt, p)?;

    for step in 0..p.max_tokens {
        if INTERRUPT.load(Ordering::SeqCst) { break; }
        let next = next_token(state, &tokens, &generated, &mut logits_processor, p, step)?;
        if next == state.eos_token { break; }
        tokens.push(next);
        generated.push(next);
    }

    let text = state.tokenizer
        .decode(&generated, true)
        .map_err(|e| anyhow::anyhow!("Decode: {e}"))?;

    Ok((text, generated.len()))
}

pub fn generate_streaming(
    state: &mut LlamaState,
    prompt: &str,
    p: &GenerateParams,
    on_token: &impl Fn(String),
    cancelled: &std::sync::atomic::AtomicBool,
) -> anyhow::Result<(String, usize)> {
    let GenerationSetup { mut tokens, mut generated, mut logits_processor } =
        setup_generation(state, prompt, p)?;

    let mut prev_text_len: usize = 0;

    for step in 0..p.max_tokens {
        if INTERRUPT.load(Ordering::SeqCst) { break; }
        let next = next_token(state, &tokens, &generated, &mut logits_processor, p, step)?;
        if next == state.eos_token { break; }
        tokens.push(next);
        generated.push(next);

        if let Ok(full) = state.tokenizer.decode(&generated, true) {
            if full.len() > prev_text_len && full.is_char_boundary(prev_text_len) {
                let piece = full[prev_text_len..].to_string();
                prev_text_len = full.len();
                if !piece.is_empty() && !cancelled.load(Ordering::Acquire) {
                    on_token(piece);
                }
            }
        }
    }

    let full_text = state.tokenizer
        .decode(&generated, true)
        .map_err(|e| anyhow::anyhow!("Decode: {e}"))?;

    Ok((full_text, generated.len()))
}
