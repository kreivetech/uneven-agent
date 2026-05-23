use crate::domain::*;
use serde_json::json;

#[test]
fn test_config_deserialization_camel_case() {
    let json_data = json!({
        "projectRoot": "/path/to/project",
        "brain": {
            "provider": "openai",
            "model": "gpt-4",
            "apiKey": "sk-12345",
            "temperature": 0.5,
            "maxTokens": 500
        },
        "watch": {
            "terminal": "npm start",
            "autoFix": true,
            "confirmBeforeFix": false
        },
        "security": {
            "blockedColumns": ["password", "token"],
            "blockedTables": ["users"]
        }
    });

    let config: UnevenConfig = serde_json::from_value(json_data).unwrap();
    assert_eq!(config.project_root, "/path/to/project");
    assert_eq!(config.brain.provider, "openai");
    assert_eq!(config.brain.model, "gpt-4");
    assert_eq!(config.brain.api_key.unwrap(), "sk-12345");
    assert_eq!(config.brain.temperature, 0.5);
    assert_eq!(config.brain.max_tokens, 500);
    assert_eq!(config.watch.as_ref().unwrap().terminal.as_ref().unwrap(), "npm start");
    assert!(config.watch.as_ref().unwrap().auto_fix.unwrap());
    assert!(!config.watch.as_ref().unwrap().confirm_before_fix.unwrap());
    assert_eq!(config.security.blocked_columns, vec!["password", "token"]);
    assert_eq!(config.security.blocked_tables, vec!["users"]);
}

#[test]
fn test_config_deserialization_snake_case_alias() {
    let json_data = json!({
        "project_root": "/path/to/project",
        "brain": {
            "provider": "local",
            "model": "llama3",
            "api_key": "local-key",
            "temperature": 0.0,
            "max_tokens": 100
        },
        "watch": {
            "terminal": "npm run dev",
            "auto_fix": false,
            "confirm_before_fix": true
        },
        "security": {
            "blocked_columns": ["salt"],
            "blocked_tables": ["keys"]
        }
    });

    let config: UnevenConfig = serde_json::from_value(json_data).unwrap();
    assert_eq!(config.project_root, "/path/to/project");
    assert_eq!(config.brain.provider, "local");
    assert_eq!(config.brain.model, "llama3");
    assert_eq!(config.brain.api_key.unwrap(), "local-key");
    assert_eq!(config.brain.temperature, 0.0);
    assert_eq!(config.brain.max_tokens, 100);
    assert_eq!(config.watch.as_ref().unwrap().terminal.as_ref().unwrap(), "npm run dev");
    assert!(!config.watch.as_ref().unwrap().auto_fix.unwrap());
    assert!(config.watch.as_ref().unwrap().confirm_before_fix.unwrap());
    assert_eq!(config.security.blocked_columns, vec!["salt"]);
    assert_eq!(config.security.blocked_tables, vec!["keys"]);
}

#[test]
fn test_scope_check_deserialization() {
    // Violation case (blocked: true)
    let violation_json = json!({
        "blocked": "true",
        "target": "10.0.0.1",
        "reason": "Out of scope",
        "suggestion": "Use approved target"
    });
    let check: ScopeCheck = serde_json::from_value(violation_json).unwrap();
    match check {
        ScopeCheck::Violation(v) => {
            assert_eq!(v.target, "10.0.0.1");
            assert_eq!(v.reason, "Out of scope");
        }
        _ => panic!("Expected ScopeCheck::Violation"),
    }

    // Pass case (blocked: false)
    let pass_json = json!({
        "blocked": "false",
        "target": "192.168.1.1"
    });
    let check: ScopeCheck = serde_json::from_value(pass_json).unwrap();
    match check {
        ScopeCheck::Pass(p) => {
            assert_eq!(p.target, "192.168.1.1");
        }
        _ => panic!("Expected ScopeCheck::Pass"),
    }
}

#[test]
fn test_fix_available_deserialization() {
    // Boolean case
    let boolean_json = json!(true);
    let fix: FixAvailable = serde_json::from_value(boolean_json).unwrap();
    assert_eq!(fix, FixAvailable::Boolean(true));

    // Details case
    let details_json = json!({
        "name": "lodash",
        "version": "4.17.21",
        "isSemVerMajor": true
    });
    let fix: FixAvailable = serde_json::from_value(details_json).unwrap();
    match fix {
        FixAvailable::Details(d) => {
            assert_eq!(d.name, "lodash");
            assert_eq!(d.version, "4.17.21");
            assert!(d.is_sem_ver_major);
        }
        _ => panic!("Expected FixAvailable::Details"),
    }
}

#[test]
fn test_required_header_message_building() {
    let header = RequiredHeader {
        header: "Content-Security-Policy".to_string(),
        key: "csp".to_string(),
        severity: Severity::High,
        cvss: 7.5,
        static_keyword: None,
        message_template: Some("Header {header} is missing on {host}".to_string()),
        recommendation: "Add CSP header".to_string(),
    };
    let msg = header.build_message("localhost");
    assert_eq!(msg, "Header Content-Security-Policy is missing on localhost");
}
