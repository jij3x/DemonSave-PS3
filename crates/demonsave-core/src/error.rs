use serde::Serialize;
use std::fmt;
use ts_rs::TS;

/// Stable classifications shared by the desktop commands and browser worker.
/// The message is for display and can change without changing the classification.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum ErrorCode {
    InvalidSave,
    InvalidEdit,
    InvalidRequest,
    StaleRevision,
    NoDocument,
    Busy,
    Conflict,
    VerificationFailed,
    RecoveryRequired,
    PermissionDenied,
    Io,
    Internal,
}

#[derive(Debug, Serialize, TS)]
pub struct EditorError {
    pub code: ErrorCode,
    pub message: String,
}

impl ErrorCode {
    pub fn error(self, message: impl Into<String>) -> EditorError {
        EditorError {
            code: self,
            message: message.into(),
        }
    }
}

impl fmt::Display for EditorError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for EditorError {}
