use crate::routes::Route;
use crate::state::EditorState;
use dioxus::prelude::*;
use uneven_core::application::LspService;

#[component]
pub fn LspSection() -> Element {
    let mut editor_state = use_context::<Signal<EditorState>>();
    let nav = use_navigator();
    let mut lsp_error = use_signal(|| Option::<String>::None);

    rsx! {
        div { class: "p-6 rounded-2xl bg-[#111111] border border-[#222222] flex flex-col gap-3 shadow-xl",
            div { class: "flex items-center justify-between gap-4",
                div { class: "flex flex-col gap-1",
                    h2 { class: "text-sm font-semibold text-neutral-100",
                        "Language Servers (LSP)"
                    }
                    p { class: "text-xs text-neutral-500 font-sans",
                        "Map file extensions to installed language servers for hover documentation."
                    }
                }
                button {
                    class: "px-3.5 py-2 rounded-xl bg-[#1a1a1a] hover:bg-[#242424] border border-[#2e2e2e] text-xs font-mono text-neutral-200 cursor-pointer transition-colors shrink-0",
                    onclick: move |_| {
                        match LspService::ensure_config_path() {
                            Ok(lsp_path) => {
                                lsp_error.set(None);
                                editor_state.write().open_external_file_tab(lsp_path);
                                nav.push(Route::CockpitPage {});
                            }
                            Err(_) => {
                                lsp_error.set(Some("[UE-02000001] Failed to open LSP configuration.".to_string()));
                            }
                        }
                    },
                    "Edit lsp.json"
                }
            }
            if let Some(err) = lsp_error.read().as_ref() {
                div { class: "text-xs font-mono text-rose-400 bg-rose-950/30 border border-rose-800/40 rounded-lg px-3 py-2",
                    "{err}"
                }
            }
        }
    }
}
