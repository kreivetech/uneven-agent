use crate::routes::Route;
use dioxus::prelude::*;

#[component]
fn HelpSectionCard(title: &'static str, eyebrow: &'static str, children: Element) -> Element {
    rsx! {
        div { class: "bg-[#121212] border border-[#222222] rounded-xl p-5 flex flex-col gap-3",
            div { class: "flex flex-col gap-1 border-b border-[#1c1c1c] pb-2.5",
                span { class: "text-[10px] font-mono uppercase tracking-widest text-cyan-400",
                    "{eyebrow}"
                }
                h2 { class: "text-sm font-semibold text-neutral-100",
                    "{title}"
                }
            }
            {children}
        }
    }
}

#[component]
fn ShortcutRow(keys: &'static str, description: &'static str) -> Element {
    rsx! {
        div { class: "flex items-center justify-between gap-3 py-1.5 border-b border-[#1a1a1a] last:border-b-0 text-xs",
            span { class: "text-neutral-300", "{description}" }
            kbd { class: "px-2 py-0.5 rounded bg-[#181818] border border-[#2a2a2a] text-[11px] font-mono text-cyan-300 shrink-0",
                "{keys}"
            }
        }
    }
}

#[component]
pub fn HelpPage() -> Element {
    rsx! {
        div { class: "flex-1 flex flex-col bg-[#0a0a0a] p-6 overflow-y-auto select-none space-y-6 max-w-5xl mx-auto w-full",
            // Header Bar
            div { class: "border-b border-[#1c1c1c] pb-4 flex items-center justify-between flex-wrap gap-4",
                div {
                    span { class: "text-[10px] font-mono uppercase tracking-widest text-neutral-500",
                        "Documentation & Reference"
                    }
                    h1 { class: "text-lg font-bold tracking-tight text-neutral-100 mt-0.5",
                        "Uneven IDE Guide"
                    }
                    p { class: "text-xs text-neutral-400 mt-1",
                        "Architecture principles, workspace workflows, keyboard shortcuts, and support."
                    }
                }

                Link {
                    to: Route::CockpitPage {},
                    class: "w-8 h-8 rounded-lg bg-[#161616] hover:bg-[#242424] border border-[#2a2a2a] hover:border-neutral-600 text-neutral-400 hover:text-white flex items-center justify-center text-sm font-semibold transition-all cursor-pointer shadow-sm active:scale-95",
                    title: "Back to Cockpit",
                    "✕"
                }
            }

            // Core Principles
            HelpSectionCard { eyebrow: "Architecture", title: "What Makes Uneven IDE Different",
                div { class: "grid grid-cols-1 md:grid-cols-2 gap-3 text-xs",
                    div { class: "p-3.5 rounded-lg bg-[#0e0e0e] border border-[#1d1d1d] flex flex-col gap-1",
                        span { class: "font-semibold text-neutral-100", "Native Rust Runtime" }
                        span { class: "text-neutral-400 leading-relaxed",
                            "Built on Rust and the system WebView without a bundled browser engine, keeping startup fast and memory usage low."
                        }
                    }
                    div { class: "p-3.5 rounded-lg bg-[#0e0e0e] border border-[#1d1d1d] flex flex-col gap-1",
                        span { class: "font-semibold text-neutral-100", "Offline Local AI & Hybrid BYOK" }
                        span { class: "text-neutral-400 leading-relaxed",
                            "Run quantized GGUF models locally on GPU or CPU, or switch per session to cloud providers using your own API keys in Config."
                        }
                    }
                    div { class: "p-3.5 rounded-lg bg-[#0e0e0e] border border-[#1d1d1d] flex flex-col gap-1",
                        span { class: "font-semibold text-neutral-100", "Reversible Workspace Safety" }
                        span { class: "text-neutral-400 leading-relaxed",
                            "Every file save and Explorer deletion records compressed SHA256 snapshots in .uneven/snapshots/ and backups in .uneven/obsolete/, independent of Git commits."
                        }
                    }
                    div { class: "p-3.5 rounded-lg bg-[#0e0e0e] border border-[#1d1d1d] flex flex-col gap-1",
                        span { class: "font-semibold text-neutral-100", "Scoped Pods & Voice Loop" }
                        span { class: "text-neutral-400 leading-relaxed",
                            "Isolate tasks into Pods with dedicated target files and permissions, or switch to hands-free Voice Mode for continuous spoken Ask sessions."
                        }
                    }
                }
            }

            // Workflows
            HelpSectionCard { eyebrow: "Workflows", title: "How to Use the Workspace",
                div { class: "grid grid-cols-1 md:grid-cols-2 gap-3 text-xs",
                    div { class: "p-3.5 rounded-lg bg-[#0e0e0e] border border-[#1d1d1d] flex flex-col gap-1.5",
                        span { class: "font-semibold text-neutral-100", "1. Files Explorer" }
                        ul { class: "space-y-1 text-neutral-400 list-disc pl-4 leading-relaxed",
                            li { "Open a project from the top bar (+ Open Project) and switch between Chats and Files in the sidebar." }
                            li { "Use the file and folder icons in the Explorer header to create entries at the project root, or hover a folder to create a file inside it." }
                            li { "Hover any file and click + to attach it to the prompt context, or click the trash icon to move it safely to .uneven/obsolete/." }
                            li { "Click Undo in the Explorer header or press Ctrl+Z inside the tree to restore deleted files or folders." }
                        }
                    }
                    div { class: "p-3.5 rounded-lg bg-[#0e0e0e] border border-[#1d1d1d] flex flex-col gap-1.5",
                        span { class: "font-semibold text-neutral-100", "2. Code Editor & LSP" }
                        ul { class: "space-y-1 text-neutral-400 list-disc pl-4 leading-relaxed",
                            li { "Click any file in the Explorer to open it in tabs with syntax highlighting and line numbers." }
                            li { "Hover symbols in supported languages to inspect LSP documentation popups." }
                            li { "Saving (Ctrl+S) creates a pre-save snapshot automatically in .uneven/snapshots/ before writing to disk." }
                        }
                    }
                    div { class: "p-3.5 rounded-lg bg-[#0e0e0e] border border-[#1d1d1d] flex flex-col gap-1.5",
                        span { class: "font-semibold text-neutral-100", "3. Agent Chat, Pods & Voice Mode" }
                        ul { class: "space-y-1 text-neutral-400 list-disc pl-4 leading-relaxed",
                            li { "Select your AI provider, model, and reasoning tier from the prompt pill." }
                            li { "Toggle Voice Mode with the sound-wave button next to Send for continuous local speech-to-text and spoken responses." }
                            li { "Open Pods in the top bar to manage specialized subagents with scoped instructions." }
                        }
                    }
                    div { class: "p-3.5 rounded-lg bg-[#0e0e0e] border border-[#1d1d1d] flex flex-col gap-1.5",
                        span { class: "font-semibold text-neutral-100", "4. Security, Data, Git & Terminal" }
                        ul { class: "space-y-1 text-neutral-400 list-disc pl-4 leading-relaxed",
                            li { "Run /scan, /pentest, or /zeroday for security audits, and /analyze for read-only SQL and dataset inspection." }
                            li { "Use Git in the top bar to stage, commit, push, and create branches without leaving the workspace." }
                            li { "Use Terminal in the top bar for multi-tab shell sessions with command history." }
                        }
                    }
                }
            }

            // Keyboard Shortcuts
            HelpSectionCard { eyebrow: "Reference", title: "Keyboard Shortcuts",
                div { class: "grid grid-cols-1 md:grid-cols-2 gap-6",
                    div { class: "flex flex-col",
                        span { class: "text-[11px] font-mono uppercase tracking-wider text-neutral-400 mb-1.5",
                            "Code Editor"
                        }
                        ShortcutRow { keys: "Ctrl + S", description: "Save active tab (with snapshot backup)" }
                        ShortcutRow { keys: "Ctrl + Z", description: "Undo text edit" }
                        ShortcutRow { keys: "Ctrl + Shift + Z", description: "Redo text edit" }
                        ShortcutRow { keys: "Ctrl + Y", description: "Redo text edit (alternative)" }
                        ShortcutRow { keys: "Tab / Shift + Tab", description: "Indent or outdent by 4 spaces" }
                        ShortcutRow { keys: "Escape", description: "Close open editor tabs" }
                    }
                    div { class: "flex flex-col",
                        span { class: "text-[11px] font-mono uppercase tracking-wider text-neutral-400 mb-1.5",
                            "Explorer, Prompt & Terminal"
                        }
                        ShortcutRow { keys: "Ctrl + Z", description: "Restore last deleted file or folder (Explorer)" }
                        ShortcutRow { keys: "Enter / Escape", description: "Confirm or cancel new file/folder input" }
                        ShortcutRow { keys: "Enter", description: "Submit prompt or execute terminal command" }
                        ShortcutRow { keys: "Shift + Enter", description: "Insert newline in prompt input" }
                        ShortcutRow { keys: "Up / Down", description: "Navigate command history in Terminal" }
                        ShortcutRow { keys: "Ctrl + C", description: "Interrupt running process in Terminal" }
                    }
                }
            }

            // Maintainer & Support Footer
            div { class: "bg-[#111111] border border-[#222222] rounded-xl p-5 flex flex-col gap-2 text-xs",
                div { class: "flex items-center justify-between flex-wrap gap-2",
                    div { class: "flex items-center gap-2 flex-wrap",
                        span { class: "font-semibold text-neutral-100",
                            "Maintained by Kreive Tech"
                        }
                        a {
                            href: "https://kreive.com.br",
                            target: "_blank",
                            rel: "noopener noreferrer",
                            class: "px-2 py-0.5 rounded bg-[#181818] hover:bg-[#222222] border border-[#2a2a2a] font-mono text-[11px] text-neutral-300 hover:text-white transition-colors",
                            "kreive.com.br"
                        }
                    }
                    a {
                        href: "https://github.com/kreivetech/uneven-agent",
                        target: "_blank",
                        rel: "noopener noreferrer",
                        class: "px-2.5 py-0.5 rounded bg-[#181818] hover:bg-[#222222] border border-[#2a2a2a] font-mono text-[11px] text-cyan-300 hover:text-cyan-200 transition-colors",
                        "github.com/kreivetech/uneven-agent"
                    }
                }
                p { class: "text-neutral-400 leading-relaxed",
                    "If you encounter an issue, include the Uneven error code (for example, [UE-XXXXXXXX]) when reaching out on GitHub at "
                    a {
                        href: "https://github.com/kreivetech/uneven-agent",
                        target: "_blank",
                        rel: "noopener noreferrer",
                        class: "text-cyan-300 hover:text-cyan-200 underline underline-offset-2",
                        "github.com/kreivetech/uneven-agent"
                    }
                    " so our team can diagnose and ship a fix faster."
                }
            }
        }
    }
}
