# Agentic File Auto-Recovery Loop with Three-Cache Architecture

This design outlines the architecture and execution flow for enabling the interactive CLI mode to automatically fetch additional code files requested by the LLM during a conversation, optimizing performance and safety using a three-cache system.

## 1. Architectural Overview

To make the file recovery flow efficient, consistent, and safe from infinite loops, the interactive cycle manages three distinct cache systems:

```mermaid
graph TD
    subgraph Conversation Session
        C1[(Cache 1: History)] -->|Maintains dialog context| LLM[LLM Runner]
        C2[(Cache 2: Loaded Files)] -->|Tracks paths in session| LoopCheck{Is file cached?}
        C3[(Cache 3: Formatted Content)] -->|Stores parsed code| PromptBuilder[Prompt Builder]
    end

    User([User Prompt]) --> PromptBuilder
    PromptBuilder --> LLM
    LLM --> AnswerCheck{Has NEED_FILE tags?}
    
    AnswerCheck -->|No| Display[Display Answer to User]
    AnswerCheck -->|Yes| ParseTags[Parse all NEED_FILE tags]
    
    ParseTags --> LoopCheck
    
    LoopCheck -->|New Files found| Fetch[Fetch & Format from Disk]
    Fetch --> UpdateC3[Save to Cache 3]
    Fetch --> UpdateC2[Add to Cache 2]
    UpdateC3 --> PromptBuilder
    
    LoopCheck -->|Only Repetitive Files| Warning[Activate Warning Prompt]
    Warning --> ForceFinal[Force Final LLM Turn]
    ForceFinal --> Display
```

### Cache 1: Conversation History (`history`)
* **Role:** Stores the sequence of messages exchanged (user queries and assistant responses) in the current session.
* **Benefit:** Ensures the model understands the conversational context and doesn't forget prior topics.

### Cache 2: Requested Files Registry (`loaded_files: HashSet<String>`)
* **Role:** A set of all relative file paths that have been loaded and provided to the model during the current user turn.
* **Benefit:** Allows performing set operations (e.g., set difference) to distinguish between requests for new files vs. requests for already-loaded files.

### Cache 3: Formatted Content Cache (`file_content_cache: HashMap<String, String>`)
* **Role:** Maps relative file paths to their pre-processed, formatted contents (e.g., with line numbers and markdown wrapping).
* **Benefit:** Eliminates redundant disk reads and line-numbering processing. When the model requests a mix of new and old files, only the new ones are read/formatted from disk.

---

## 2. Detailed Execution Flow (Loop Logic)

When the user enters a query in interactive mode:

1. **Initial Context Assembly:**
   * The files selected by the classifier are registered in **Cache 2** and loaded/formatted into **Cache 3**.
2. **Context Compilation:**
   * All formatted contents stored in **Cache 3** are concatenated to form the context block of the prompt.
3. **LLM Inference:**
   * The prompt (context + query) is sent to the LLM.
4. **Tag Parsing:**
   * The output is scanned for tags matching `[NEED_FILE: path]`.
   * **If no tags are found:** The loop exits, and the output is streamed to the user.
5. **Set Difference Filtering:**
   * Let $R$ be the set of requested files, and $L$ be the set of loaded files (**Cache 2**).
   * We calculate $N = R \setminus L$ (the set of new files).
   * **If $N$ is not empty:**
     * For each path in $N$, we read the file, format it with line numbers, store it in **Cache 3**, and insert the path into **Cache 2**.
     * Decrement the remaining loop `attempts` by 1.
     * Continue to the next loop iteration.
   * **If $N$ is empty (meaning all requested files are already in the cache):**
     * A loop/hallucination is detected.
     * We set a `force_answer` flag to `true`.
     * Set `attempts` to `1` (ensuring this is the last iteration).
     * Inject a warning instruction: *"You already have access to the files you requested. Do NOT request any more files using [NEED_FILE]. Answer the user's question with the context you have."*
     * Continue to the final loop iteration.

---

## 3. Implementation Blueprint (Rust)

Below is the conceptual integration of the loop within the CLI commands modules (e.g., `interactive.rs` / `chat.rs`):

```rust
use std::collections::{HashSet, HashMap};

async fn run_interactive_turn(...) {
    // 1. Initial State
    let mut loaded_files: HashSet<String> = initial_paths.into_iter().collect(); // Cache 2
    let mut file_content_cache: HashMap<String, String> = HashMap::new();      // Cache 3
    let mut attempts = 3;
    let mut force_answer = false;

    // Load initial files
    for path in &loaded_files {
        if let Ok(formatted) = load_and_format_file(path).await {
            file_content_cache.insert(path.clone(), formatted);
        }
    }

    while attempts > 0 {
        // Build the prompt from Cache 3
        let mut context_block = String::new();
        for (path, content) in &file_content_cache {
            context_block.push_str(&format!("--- File: {} ---\n{}\n\n", path, content));
        }

        let system_instructions = if force_answer {
            format!(
                "{}\n\n[SYSTEM WARNING: You already have access to the files: {:?}. \
                Do NOT request any more files using [NEED_FILE]. Answer the question now.]",
                base_system_instructions,
                loaded_files
            )
        } else {
            base_system_instructions.clone()
        };

        // Run inference (uses Cache 1 - history)
        let answer = run_inference_streaming(&context_block, &system_instructions, &mut history).await?;

        // Parse tags
        let requested_files = parse_all_need_file_tags(&answer);
        if requested_files.is_empty() {
            break; // Finished successfully
        }

        // Set difference check
        let new_files: HashSet<String> = requested_files.difference(&loaded_files).cloned().collect();

        if new_files.is_empty() {
            // Loop detected: model only requested files it already had
            force_answer = true;
            attempts = 1;
            continue;
        }

        // Update caches for new files only
        for path in &new_files {
            if let Ok(formatted) = load_and_format_file(path).await {
                file_content_cache.insert(path.clone(), formatted);
                loaded_files.insert(path.clone());
            }
        }

        attempts -= 1;
    }
}
```

---

## 4. History Retention and Identity Policies

### 4.1 Dynamic Conversation History Limits (Cache 1)
To balance context retention and inference performance, the history manager prunes the dialogue history (`Vec<BrainTurn>`) dynamically based on the active provider:
* **Local Providers (`provider: "local"`):** History is limited to the last **8 turns** (4 user-assistant pairs). This prevents token bloat, keeps prompt evaluation fast, and prevents out-of-memory errors on local consumer hardware.
* **Cloud Providers (`provider: "gemini"`, etc.):** History is expanded to the last **14 turns** (7 user-assistant pairs). This leverages large cloud context windows and *prefix caching* (input caching) mechanisms to retain deep conversational state with minimal latency overhead.

### 4.2 Generic Branding Policy (White-Labeling)
To support private enterprise deployments (e.g., in-house corporate developer copilots), all internal system prompts and laws under `uneven-contexts/internal/` are strictly **generic and brand-neutral**:
* **Neutral Persona:** The assistant is described broadly as a senior software engineer or senior database/security specialist.
* **No Vendor Attribution:** Hardcoded references to proprietary product names, company names, or external pricing plans are removed from system instructions, ensuring the binary can be easily integrated into white-labeled corporate environments.

