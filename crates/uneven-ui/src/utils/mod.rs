pub mod diff;
pub mod env_manager;
pub mod formatters;
pub mod project;
pub mod syntax;
pub mod window;

use dioxus::prelude::*;

/// Two-variable buffered input state for Dioxus WebView inputs.
///
/// `draft` captures `oninput` changes without writing back to the DOM `value`,
/// while `display` + `revision` only update on programmatic resets or clears.
#[derive(Clone, Copy)]
pub struct BufferedInput {
    pub draft: Signal<String>,
    pub display: Signal<String>,
    pub revision: Signal<u64>,
}

impl BufferedInput {
    pub fn use_buffered_input() -> Self {
        Self {
            draft: use_signal(String::new),
            display: use_signal(String::new),
            revision: use_signal(|| 0u64),
        }
    }

    pub fn capture(&mut self, value: String) {
        self.draft.set(value);
    }

    pub fn set_programmatic(&mut self, value: String) {
        self.draft.set(value.clone());
        self.display.set(value);
        let next = self.revision.read().wrapping_add(1);
        self.revision.set(next);
    }

    pub fn clear(&mut self) {
        self.set_programmatic(String::new());
    }

    pub fn text(&self) -> String {
        self.draft.read().clone()
    }
}

#[allow(unused_imports)]
pub use diff::{compute_patch_diff, DiffLine, DiffLineType, DiffStats};
#[allow(unused_imports)]
pub use env_manager::*;
#[allow(unused_imports)]
pub use formatters::*;
#[allow(unused_imports)]
pub use project::*;
#[allow(unused_imports)]
pub use window::*;

const ICON_LOGO_BYTES: &[u8] = include_bytes!("../../icons/128x128.png");

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// Returns the embedded 128x128 Uneven crystal icon as an in-memory Base64 Data URI.
pub fn icon_logo_data_uri() -> &'static str {
    static DATA_URI: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    DATA_URI.get_or_init(|| format!("data:image/png;base64,{}", encode_base64(ICON_LOGO_BYTES)))
}



