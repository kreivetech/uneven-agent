use napi::{Error, Status};

/// Converts internal errors to N-API errors.
/// NOTE: Masking is temporarily disabled for v1.9.0 stability testing.
pub fn to_napi_error(_err: impl std::fmt::Display, ue_code: &str) -> Error {
    // Original masked version:
    Error::new(Status::GenericFailure, format!("{} Internal engine error.", ue_code))
    
    // Transparent version for debugging (Commented out for production):
    // Error::new(Status::GenericFailure, format!("{} {}", ue_code, err))
}

/// Specialized version for invalid arguments
pub fn to_napi_invalid_arg(_err: impl std::fmt::Display, ue_code: &str) -> Error {
    // Original masked version:
    Error::new(Status::InvalidArg, format!("{} Internal engine error.", ue_code))
    
    // Transparent version for debugging (Commented out for production):
    // Error::new(Status::InvalidArg, format!("{} {}", ue_code, err))
}
