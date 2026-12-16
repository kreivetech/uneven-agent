use std::fs;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[cfg(any(feature = "wgpu", feature = "igpu"))]
use candle_core::{
    quantized::{GgmlDType, QTensor},
    Device, Tensor,
};
#[cfg(any(feature = "wgpu", feature = "igpu"))]
use infercraft::wgpu_backend::{QuantFormat, WgpuContext};

use uneven_core::infrastructure::llm::inference::{generate, load_model, InferConfig};

fn read_igpu_freq_mhz() -> Option<(u64, u64)> {
    for entry in fs::read_dir("/sys/class/drm").ok()? {
        let path = entry.ok()?.path();
        let act_path = path.join("gt_act_freq_mhz");
        let max_path = path.join("gt_max_freq_mhz");
        if act_path.exists() {
            let act = fs::read_to_string(&act_path).ok()?.trim().parse::<u64>().ok()?;
            let max = fs::read_to_string(&max_path)
                .ok()
                .and_then(|s| s.trim().parse::<u64>().ok())
                .unwrap_or(act);
            return Some((act, max));
        }
    }
    None
}

/// Sums `drm-engine-render` (ns) across `/proc/self/fdinfo/*` for the Intel i915 DRM client.
fn read_drm_render_ns() -> Option<u64> {
    let mut total_ns = 0u64;
    let mut found = false;
    for entry in fs::read_dir("/proc/self/fdinfo").ok()? {
        let path = entry.ok()?.path();
        let Ok(text) = fs::read_to_string(&path) else {
            continue;
        };
        for line in text.lines() {
            if let Some(rest) = line.strip_prefix("drm-engine-render:") {
                let num_str = rest.trim().trim_end_matches("ns").trim();
                if let Ok(ns) = num_str.parse::<u64>() {
                    total_ns = total_ns.saturating_add(ns);
                    found = true;
                }
            }
        }
    }
    if found { Some(total_ns) } else { None }
}

fn format_freq(freq: Option<(u64, u64)>) -> String {
    match freq {
        Some((act, max)) => format!("{act}/{max} MHz"),
        None => "N/A".to_string(),
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("=== Live iGPU (wgpu) Telemetry & Load Test ===");
    println!("Baseline iGPU clock: {}", format_freq(read_igpu_freq_mhz()));

    #[cfg(any(feature = "wgpu", feature = "igpu"))]
    {
        if let Some(ctx) = WgpuContext::global() {
            println!("Active wgpu adapter: {}", ctx.adapter_name());

            // Phase 1: Synthetic Qwen2.5-0.5B FFN-sized Q4_K matmul load directly on iGPU
            let m = 252usize;
            let n = 4864usize;
            let k = 896usize;
            // Align k to 256 for Q4_K block size
            let k_aligned = 1024usize;
            let a_data: Vec<f32> = (0..(m * k_aligned))
                .map(|i| ((i % 19) as f32 - 9.0) * 0.05)
                .collect();
            let b_data: Vec<f32> = (0..(n * k_aligned))
                .map(|i| ((i % 23) as f32 - 11.0) * 0.03)
                .collect();
            let b_tensor = Tensor::from_slice(&b_data, (n, k_aligned), &Device::Cpu)?;
            let qt = QTensor::quantize(&b_tensor, GgmlDType::Q4K)?;
            let raw = qt.data()?;
            let b_buf = ctx.upload_quantized_weights(&raw);

            println!(
                "\n[Phase 1] Direct wgpu Q4_K load (M={m}, N={n}, K={k_aligned}, orig_k={k}, buf={} KB)...",
                raw.len() / 1024
            );
            let mut prev_ns = read_drm_render_ns();
            let mut prev_t = Instant::now();

            for iter in 1..=8 {
                let iter_start = Instant::now();
                let _out = ctx.matmul_quant_cached(&a_data, &b_buf, QuantFormat::Q4K, m, n, k_aligned)?;
                let iter_ms = iter_start.elapsed().as_secs_f64() * 1000.0;

                let now_ns = read_drm_render_ns();
                let wall_ns = prev_t.elapsed().as_nanos() as f64;
                let gpu_pct = match (prev_ns, now_ns) {
                    (Some(p), Some(c)) if wall_ns > 0.0 => {
                        format!("{:.1}%", ((c.saturating_sub(p)) as f64 / wall_ns) * 100.0)
                    }
                    _ => "N/A".to_string(),
                };
                prev_ns = now_ns;
                prev_t = Instant::now();

                println!(
                    "  iter {iter}/8 | matmul: {iter_ms:.1} ms | iGPU clock: {} | iGPU engine: {gpu_pct}",
                    format_freq(read_igpu_freq_mhz())
                );
            }
        } else {
            println!("WARN: WgpuContext::global() returned None (no wgpu adapter).");
        }
    }

    #[cfg(not(any(feature = "wgpu", feature = "igpu")))]
    {
        println!("WARN: built without `wgpu`/`igpu` feature!");
    }

    // Phase 2: Real model inference (qwen-2.5-0.5b-q4) with live 1s iGPU sampler
    println!("\n[Phase 2] Loading qwen-2.5-0.5b-q4...");
    let load_start = Instant::now();
    load_model("qwen-2.5-0.5b-q4", 3).await?;
    println!("Model loaded in {:.2?}", load_start.elapsed());

    let running = Arc::new(AtomicBool::new(true));
    let running_bg = Arc::clone(&running);
    let sampler = std::thread::spawn(move || {
        let mut prev_ns = read_drm_render_ns();
        let mut prev_t = Instant::now();
        let start = Instant::now();
        while running_bg.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_secs(1));
            if !running_bg.load(Ordering::Relaxed) {
                break;
            }
            let now_ns = read_drm_render_ns();
            let wall_ns = prev_t.elapsed().as_nanos() as f64;
            let gpu_pct = match (prev_ns, now_ns) {
                (Some(p), Some(c)) if wall_ns > 0.0 => {
                    format!("{:.1}%", ((c.saturating_sub(p)) as f64 / wall_ns) * 100.0)
                }
                _ => "N/A".to_string(),
            };
            prev_ns = now_ns;
            prev_t = Instant::now();
            println!(
                "  [live t+{:.0}s] iGPU clock: {} | iGPU engine: {gpu_pct}",
                start.elapsed().as_secs_f32(),
                format_freq(read_igpu_freq_mhz())
            );
        }
    });

    let cfg = InferConfig {
        max_tokens: Some(16),
        temperature: 0.1,
        top_p: None,
        repeat_penalty: 1.1,
        max_context: None,
        grammar: None,
        strip_thinking: false,
    };

    let inf_start = Instant::now();
    let (res, tokens) = generate("Olá, boa noite! Responda em uma frase curta.", None, None, &cfg).await?;
    running.store(false, Ordering::Relaxed);
    let _ = sampler.join();

    println!(
        "\nInference finished in {:.2?} | generated_tokens={} | response={:?}",
        inf_start.elapsed(),
        tokens,
        res
    );

    Ok(())
}
