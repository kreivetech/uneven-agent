use candle_core::Device;
use candle_core::quantized::gguf_file;
use candle_transformers::models::quantized_llama::ModelWeights;
use tokenizers::Tokenizer;
use super::device::{select_device, device_label};

pub struct LlamaState {
    pub model:       ModelWeights,
    pub tokenizer:   Tokenizer,
    pub device:      Device,
    pub device_name: String,
    pub eos_token:   u32,
}

pub fn try_load_on_device(model_name: &str, device: Device) -> anyhow::Result<LlamaState> {
    let device_name = device_label(&device);
    let model_path = format!("./.uneven/models/{model_name}.gguf");
    tracing::info!("Inference: loading GGUF from {model_path} on {device_name}");

    let mut file = std::fs::File::open(&model_path)
        .map_err(|e| anyhow::anyhow!("Cannot open {model_path}: {e}"))?;

    let content = gguf_file::Content::read(&mut file)
        .map_err(|e| anyhow::anyhow!("GGUF read failed: {e}"))?;

    let eos_from_gguf = content.metadata.get("tokenizer.ggml.eos_token_id")
        .and_then(|v| match v {
            gguf_file::Value::U32(n) => Some(*n),
            gguf_file::Value::I32(n) => Some(*n as u32),
            _ => None,
        });

    let model = ModelWeights::from_gguf(content, &mut file, &device)
        .map_err(|e| anyhow::anyhow!("ModelWeights::from_gguf failed: {e}"))?;

    let tokenizer_path = format!("./.uneven/models/{model_name}-tokenizer.json");
    let tokenizer = Tokenizer::from_file(&tokenizer_path)
        .map_err(|e| anyhow::anyhow!(
            "Tokenizer not found at {tokenizer_path}: {e}\n\
             Run `uneven init` to download it."
        ))?;

    let eos_token = eos_from_gguf
        .or_else(|| tokenizer.token_to_id("<|eot_id|>"))
        .or_else(|| tokenizer.token_to_id("<|end_of_text|>"))
        .or_else(|| tokenizer.token_to_id("</s>"))
        .unwrap_or(128009);

    Ok(LlamaState { model, tokenizer, device, device_name, eos_token })
}

pub fn try_load(model_name: &str) -> anyhow::Result<LlamaState> {
    let device = select_device();
    let is_cpu = matches!(device, Device::Cpu);

    match try_load_on_device(model_name, device) {
        Ok(state) => Ok(state),
        Err(e) if !is_cpu => {
            tracing::warn!("Inference: failed to load on GPU ({e}), falling back to CPU");
            try_load_on_device(model_name, Device::Cpu)
        }
        Err(e) => Err(e),
    }
}
