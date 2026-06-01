use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use crate::infrastructure::agent::strategies::detector;
use regex::Regex;
use once_cell::sync::Lazy;

static RE_BEAN: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)for\s+bean\s+['"]?(\w+)['"]?"#).unwrap());

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if ext != "java" && ext != "kt" {
        return None;
    }

    let proj_root = detector::find_project_root(&error.file);
    let is_spring_project = proj_root.join("pom.xml").exists()
        || proj_root.join("build.gradle").exists()
        || proj_root.join("gradlew").exists();

    let has_spring_signature = error.message.contains("Spring")
        || error.message.contains("NoSuchBeanDefinitionException")
        || error.message.contains("CircularDependencyException")
        || error.message.contains("UnsatisfiedDependencyException")
        || error.message.contains("Autowired");

    if !is_spring_project && !has_spring_signature {
        return None;
    }

    // 1. NoSuchBeanDefinitionException (Autowired/Inject bean missing stereotype annotation)
    if error.message.contains("NoSuchBeanDefinitionException")
        || (error.message.contains("UnsatisfiedDependencyException") && error.message.contains("NoSuchBeanDefinition"))
    {
        let bean_name = RE_BEAN.captures(&error.message)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("MyService");

        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("@Service\npublic class {} {{\n}}", bean_name),
            confidence: 0.85,
            explanation: format!("Spring Boot: Dependency injection failed because the target bean '{}' is not registered in the Application Context.", bean_name),
            suggested_fix: format!("Add a stereotype annotation (@Service, @Component, @Repository, or @RestController) above the class definition of '{}'", bean_name),
        });
    }

    // 2. Circular Dependency / Unsatisfied Dependency due to cycles
    if error.message.contains("CircularDependencyException")
        || (error.message.contains("BeanCurrentlyInCreationException") && error.message.contains("circular"))
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "@Autowired\npublic MyConstructor(@Lazy ServiceB serviceB) {\n    this.serviceB = serviceB;\n}".to_string(),
            confidence: 0.85,
            explanation: "Spring Boot: Mutual circular dependency injection detected between beans in the application context.".to_string(),
            suggested_fix: "Use the @Lazy annotation on one of the autowired constructors/fields to break the cycle, or refactor dependency tree".to_string(),
        });
    }

    None
}
