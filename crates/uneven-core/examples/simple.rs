/**
 * Simple example of uneven-core usage
 */

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("Uneven Core Example");
    println!("==================\n");

    // Create configuration
    let config = uneven_core::UnevenConfig {
        project_root: ".".to_string(),
        brain: uneven_core::BrainConfig {
            provider: "local".to_string(),
            model: "llama3.2".to_string(),
            api_key: None,
            temperature: 0.3,
            max_tokens: 2048,
        },
        knowledge: uneven_core::KnowledgeConfig {
            dirs: vec!["./src".to_string()],
            files: vec!["./README.md".to_string()],
            urls: vec![],
            external_project: None,
        },
        watch: uneven_core::WatchConfig {
            terminal: "npm run dev".to_string(),
            auto_fix: true,
            confirm_before_fix: false,
            dirs: vec!["./src".to_string()],
        },
        security: uneven_core::SecurityConfig::default(),
    };

    println!("Configuration created:");
    println!("  Provider: {}", config.brain.provider);
    println!("  Model: {}", config.brain.model);
    println!("  Knowledge dirs: {:?}", config.knowledge.dirs);
    println!("  Watch command: {}", config.watch.terminal);

    Ok(())
}
