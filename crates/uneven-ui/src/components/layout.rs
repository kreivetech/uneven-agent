use super::git_panel::GitPanel;
use super::navbar::Navbar;
use super::sidebar::Sidebar;
use super::status_bar::StatusBar;
use super::terminal::TerminalPanel;
use crate::routes::Route;
use crate::state::AppState;
use dioxus::prelude::*;

#[component]
pub fn AppLayout() -> Element {
    let state = use_context::<Signal<AppState>>();
    let current_state = state.read();
    let show_terminal = current_state.show_terminal;
    let show_git_panel = current_state.show_git_panel;
    let show_sidebar = current_state.show_sidebar;
    let is_terminal_expanded = show_terminal && current_state.terminal.is_expanded;
    let ui_theme = current_state.appearance.ui_theme.as_str();

    rsx! {
        div {
            "data-ui-theme": "{ui_theme}",
            class: "h-screen w-screen flex flex-col bg-neutral-950 text-neutral-100 overflow-hidden font-sans",
            Navbar {}
            div { class: "flex-1 flex overflow-hidden",
                if show_sidebar {
                    Sidebar {}
                }
                main { class: "flex-1 flex flex-col overflow-hidden min-w-0",
                    div {
                        class: if is_terminal_expanded {
                            "hidden"
                        } else {
                            "flex-1 flex overflow-hidden min-h-0"
                        },
                        Outlet::<Route> {}
                        if show_git_panel {
                            GitPanel {}
                        }
                    }
                    if show_terminal {
                        TerminalPanel {}
                    }
                }
            }
            StatusBar {}
        }
    }
}
