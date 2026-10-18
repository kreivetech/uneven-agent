use super::navbar::Navbar;
use super::sidebar::Sidebar;
use super::status_bar::StatusBar;
use crate::routes::Route;
use dioxus::prelude::*;

#[component]
pub fn AppLayout() -> Element {
    rsx! {
        div { class: "h-screen w-screen flex flex-col bg-neutral-950 text-neutral-100 overflow-hidden font-sans",
            Navbar {}
            div { class: "flex-1 flex overflow-hidden",
                Sidebar {}
                main { class: "flex-1 flex overflow-hidden",
                    Outlet::<Route> {}
                }
            }
            StatusBar {}
        }
    }
}
