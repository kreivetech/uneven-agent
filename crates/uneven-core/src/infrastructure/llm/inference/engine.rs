use candle_core::Tensor;
use candle_transformers::generation::LogitsProcessor;
use candle_transformers::utils::apply_repeat_penalty;
use std::sync::atomic::Ordering;
use super::loader::LlamaState;
use super::types::GenerateParams;
use super::INTERRUPT;

pub fn generate(
    state: &mut LlamaState,
    prompt: &str,
    p: &GenerateParams,
) -> anyhow::Result<(String, usize)> {
    let encoding = state.tokenizer
        .encode(prompt, true)
        .map_err(|e| anyhow::anyhow!("Tokenize: {e}"))?;

    let mut tokens: Vec<u32> = encoding.get_ids().to_vec();

    let max_prompt_tokens = p.max_context.saturating_sub(p.max_tokens);
    if tokens.len() > max_prompt_tokens {
        let excess = tokens.len() - max_prompt_tokens;
        tokens.drain(..excess);
        tracing::warn!("Inference: prompt truncated by {} tokens", excess);
    }

    tokens.reserve(p.max_tokens);
    let mut generated: Vec<u32> = Vec::with_capacity(p.max_tokens);

    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos() as u64;
    let temp_opt = if p.temperature < 1e-7 { None } else { Some(p.temperature) };
    let mut logits_processor = LogitsProcessor::new(seed, temp_opt, p.top_p);

    for step in 0..p.max_tokens {
        if INTERRUPT.load(Ordering::SeqCst) { break; }

        let context_start = if step == 0 { 0 } else { tokens.len() - 1 };
        let input_slice = &tokens[context_start..];
        let pos = context_start;

        let input = Tensor::new(input_slice, &state.device)?.unsqueeze(0)?;
        let logits = state.model.forward(&input, pos)?;

        let last_logits = {
            let l = logits.squeeze(0)?;
            if l.dims().len() == 2 { l.get(l.dim(0)? - 1)? } else { l }
        };

        let last_logits = if p.repeat_penalty != 1.0 && !generated.is_empty() {
            let start = generated.len().saturating_sub(32);
            apply_repeat_penalty(&last_logits, p.repeat_penalty, &generated[start..])?
        } else {
            last_logits
        };

        let next = logits_processor.sample(&last_logits)?;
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
    let encoding = state.tokenizer
        .encode(prompt, true)
        .map_err(|e| anyhow::anyhow!("Tokenize: {e}"))?;

    let mut tokens: Vec<u32> = encoding.get_ids().to_vec();

    let max_prompt_tokens = p.max_context.saturating_sub(p.max_tokens);
    if tokens.len() > max_prompt_tokens {
        let excess = tokens.len() - max_prompt_tokens;
        tokens.drain(..excess);
    }

    tokens.reserve(p.max_tokens);
    let mut generated: Vec<u32> = Vec::with_capacity(p.max_tokens);

    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos() as u64;
    let temp_opt = if p.temperature < 1e-7 { None } else { Some(p.temperature) };
    let mut logits_processor = LogitsProcessor::new(seed, temp_opt, p.top_p);

    let mut prev_text_len: usize = 0;

    for step in 0..p.max_tokens {
        if INTERRUPT.load(Ordering::SeqCst) { break; }

        let context_start = if step == 0 { 0 } else { tokens.len() - 1 };
        let input_slice = &tokens[context_start..];
        let pos = context_start;

        let input = Tensor::new(input_slice, &state.device)?.unsqueeze(0)?;
        let logits = state.model.forward(&input, pos)?;

        let last_logits = {
            let l = logits.squeeze(0)?;
            if l.dims().len() == 2 { l.get(l.dim(0)? - 1)? } else { l }
        };

        let last_logits = if p.repeat_penalty != 1.0 && !generated.is_empty() {
            let start = generated.len().saturating_sub(32);
            apply_repeat_penalty(&last_logits, p.repeat_penalty, &generated[start..])?
        } else {
            last_logits
        };

        let next = logits_processor.sample(&last_logits)?;
        if next == state.eos_token { break; }

        tokens.push(next);
        generated.push(next);

        if let Ok(full) = state.tokenizer.decode(&generated, true) {
            if full.len() > prev_text_len && full.is_char_boundary(prev_text_len) {
                let piece = full[prev_text_len..].to_string();
                prev_text_len = full.len();
                if !piece.is_empty() && !cancelled.load(Ordering::Relaxed) {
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
