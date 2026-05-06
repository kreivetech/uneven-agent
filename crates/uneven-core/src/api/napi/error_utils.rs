use napi::{Error, Status};

/// Sanitizes internal errors to hide technical details from end-users 
/// unless the internal development flag is set.
pub fn to_napi_error(err: impl std::fmt::Display, ue_code: &str) -> Error {
    // Check for internal secret development flag
    let is_dev = std::env::var("UNEVEN_INTERNAL_DEV").map(|v| v == "1").unwrap_or(false);
    
    if is_dev {
        // In internal dev mode, return the raw technical error
        Error::new(Status::GenericFailure, format!("{} {}", ue_code, err))
    } else {
        // In production, mask everything but the UE code
        Error::new(Status::GenericFailure, format!("{} Internal engine error.", ue_code))
    }
}

/// Specialized version for invalid arguments
pub fn to_napi_invalid_arg(err: impl std::fmt::Display, ue_code: &str) -> Error {
    let is_dev = std::env::var("UNEVEN_INTERNAL_DEV").map(|v| v == "1").unwrap_or(false);
    
    if is_dev {
        Error::new(Status::InvalidArg, format!("{} {}", ue_code, err))
    } else {
        Error::new(Status::InvalidArg, format!("{} Internal engine error.", ue_code))
    }
}
