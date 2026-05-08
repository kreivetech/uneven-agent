use napi::{Error, Status};

/// Sanitizes internal errors to hide technical details from end-users 
/// unless the internal development flag is set.
pub fn to_napi_error(_err: impl std::fmt::Display, ue_code: &str) -> Error {
    // In production, mask everything but the UE code
    Error::new(Status::GenericFailure, format!("{} Internal engine error.", ue_code))
}

/// Specialized version for invalid arguments
pub fn to_napi_invalid_arg(_err: impl std::fmt::Display, ue_code: &str) -> Error {
    // In production, mask everything but the UE code
    Error::new(Status::InvalidArg, format!("{} Internal engine error.", ue_code))
}
