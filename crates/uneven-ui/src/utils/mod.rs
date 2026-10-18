pub mod diff;
pub mod formatters;

#[allow(unused_imports)]
pub use diff::{compute_patch_diff, DiffLine, DiffLineType, DiffStats};
#[allow(unused_imports)]
pub use formatters::*;
