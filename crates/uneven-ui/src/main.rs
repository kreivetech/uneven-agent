use dioxus::prelude::*;

mod components;
mod pages;
mod routes;
mod state;
mod utils;

use routes::Route;
use state::AppState;

const FAVICON: Asset = asset!("/assets/favicon.ico");
const MAIN_CSS: Asset = asset!("/assets/main.css");
const TAILWIND_CSS: Asset = asset!("/assets/tailwind.css");
const BASE_STYLE: &str = "html, body { background-color: #0a0a0a !important; color: #ededed !important; margin: 0 !important; padding: 0 !important; overflow: hidden !important; }";

fn main() {
    #[cfg(feature = "desktop")]
    {
        use crate::utils::window::desktop_window::{create_fullscreen_config, get_monitor_dimensions};

        let dims = get_monitor_dimensions();
        println!("🚀 Launching Uneven IDE (Target Screen: {}x{}) in maximized window...", dims.width, dims.height);

        let cfg = create_fullscreen_config("Uneven").with_menu(None);
        dioxus::LaunchBuilder::desktop().with_cfg(cfg).launch(App);
    }
    #[cfg(not(feature = "desktop"))]
    dioxus::launch(App);
}

#[component]
fn App() -> Element {
    // Provide global reactive AppState context to all components
    use_context_provider(|| Signal::new(AppState::default()));

    rsx! {
        document::Link { rel: "icon", href: FAVICON }
        document::Style { "{BASE_STYLE}" }
        document::Link { rel: "stylesheet", href: MAIN_CSS }
        document::Link { rel: "stylesheet", href: TAILWIND_CSS }
        Router::<Route> {}
    }
}
