use std::time::Instant;
use uneven_core::infrastructure::llm::inference::{InferConfig, generate, load_model};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("Loading smollm2-135m-q4 with 1 thread...");
    let start = Instant::now();
    load_model("smollm2-135m-q4", 1).await?;
    println!("Model loaded in {:.2?}", start.elapsed());

    let long_system =
        "You are a helpful and concise developer assistant. You always answer precisely. "
            .repeat(20);
    let cfg = InferConfig {
        max_tokens: Some(1),
        temperature: 0.3,
        top_p: None,
        repeat_penalty: 1.1,
        max_context: None,
        grammar: None,
        strip_thinking: false,
    };

    let chunk_sizes = vec![16, 32, 64, 128];
    for chunk_size in chunk_sizes {
        println!("\n--- Testing with chunk size = {} ---", chunk_size);
        unsafe { std::env::set_var("UNEVEN_TEST_CHUNK_SIZE", chunk_size.to_string()) };

        let start = Instant::now();
        // Generate only 1 token to isolate the prefill processing time
        let (res, tokens) = generate("ola", Some(&long_system), None, &cfg).await?;
        let elapsed = start.elapsed();
        println!(
            "Prefill completed in {:.2?}. Tokens generated: {}, Response: {:?}",
            elapsed, tokens, res
        );
    }

    Ok(())
}
