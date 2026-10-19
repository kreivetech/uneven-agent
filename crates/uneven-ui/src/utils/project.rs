use crate::state::AppState;
use dioxus::prelude::*;

/// Opens the native OS file explorer to select a project directory and connects Uneven to it.
pub fn pick_and_open_project(mut state: Signal<AppState>) {
    spawn(async move {
        if let Some(folder) = rfd::AsyncFileDialog::new()
            .set_title("Open Project Directory")
            .pick_folder()
            .await
        {
            let path = folder.path().to_path_buf();
            state.write().open_project(path);
        }
    });
}
