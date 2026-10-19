use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum PodCategory {
    Database,
    Backend,
    Frontend,
    Auth,
    DevOps,
    Custom(String),
}

impl PodCategory {
    pub fn icon(&self) -> &'static str {
        match self {
            PodCategory::Database => "🗄️",
            PodCategory::Backend => "⚙️",
            PodCategory::Frontend => "🎨",
            PodCategory::Auth => "🔒",
            PodCategory::DevOps => "🚀",
            PodCategory::Custom(_) => "📦",
        }
    }

    pub fn as_str(&self) -> &str {
        match self {
            PodCategory::Database => "Database",
            PodCategory::Backend => "Backend",
            PodCategory::Frontend => "Frontend",
            PodCategory::Auth => "Auth & Security",
            PodCategory::DevOps => "DevOps & Deploy",
            PodCategory::Custom(s) => s.as_str(),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum PodStatus {
    Pending,
    Running,
    Completed,
    Failed,
}

impl PodStatus {
    pub fn label(&self) -> &'static str {
        match self {
            PodStatus::Pending => "Pending",
            PodStatus::Running => "Running",
            PodStatus::Completed => "Completed",
            PodStatus::Failed => "Failed",
        }
    }

    pub fn badge_class(&self) -> &'static str {
        match self {
            PodStatus::Pending => "bg-neutral-800 text-neutral-400 border-neutral-700",
            PodStatus::Running => "bg-cyan-950/80 text-cyan-300 border-cyan-800 animate-pulse",
            PodStatus::Completed => "bg-emerald-950/80 text-emerald-300 border-emerald-800",
            PodStatus::Failed => "bg-rose-950/80 text-rose-300 border-rose-800",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentPod {
    pub id: String,
    pub title: String,
    pub category: PodCategory,
    pub status: PodStatus,
    pub prime_name: String,
    pub prime_role: String,
    pub instructions: String,
    #[serde(default)]
    pub dependencies: Vec<String>,
    #[serde(default)]
    pub target_files: Vec<String>,
    #[serde(default)]
    pub multi_agent_enabled: bool,
    #[serde(default)]
    pub completed_tasks: usize,
    #[serde(default)]
    pub total_tasks: usize,
}

impl AgentPod {
    /// Generates canonical default architecture pods for a project.
    pub fn default_project_pods() -> Vec<Self> {
        vec![
            AgentPod {
                id: "pod-database".to_string(),
                title: "Database & Data Model".to_string(),
                category: PodCategory::Database,
                status: PodStatus::Completed,
                prime_name: "Data Architect Prime".to_string(),
                prime_role: "Manages migrations, relational schemas, ORM models and queries.".to_string(),
                instructions: "Define database schemas, migration files, and table relationships with zero data-loss risk.".to_string(),
                dependencies: Vec::new(),
                target_files: vec!["migrations/".to_string(), "schema.sql".to_string()],
                multi_agent_enabled: true,
                completed_tasks: 2,
                total_tasks: 2,
            },
            AgentPod {
                id: "pod-backend".to_string(),
                title: "Backend API & Logic".to_string(),
                category: PodCategory::Backend,
                status: PodStatus::Running,
                prime_name: "Backend Lead Prime".to_string(),
                prime_role: "Orchestrates API endpoints, business logic services, and middleware.".to_string(),
                instructions: "Implement robust endpoints, domain services, validation logic, and consume the database schema.".to_string(),
                dependencies: vec!["pod-database".to_string()],
                target_files: vec!["src/api/".to_string(), "src/services/".to_string()],
                multi_agent_enabled: true,
                completed_tasks: 1,
                total_tasks: 3,
            },
            AgentPod {
                id: "pod-frontend".to_string(),
                title: "Frontend UI & Client".to_string(),
                category: PodCategory::Frontend,
                status: PodStatus::Pending,
                prime_name: "Frontend Specialist Prime".to_string(),
                prime_role: "Constructs reactive UI views, state management, and API integration.".to_string(),
                instructions: "Create intuitive, responsive user interfaces and connect them cleanly with the backend endpoints.".to_string(),
                dependencies: vec!["pod-backend".to_string()],
                target_files: vec!["src/ui/".to_string(), "src/components/".to_string()],
                multi_agent_enabled: false,
                completed_tasks: 0,
                total_tasks: 2,
            },
        ]
    }

    /// Creates a new custom AgentPod with inferred category and unique ID.
    pub fn create_new(
        title: &str,
        role: Option<&str>,
        target_files: Vec<String>,
        instructions: Option<&str>,
    ) -> Self {
        let id_suffix: String = uuid::Uuid::new_v4().to_string().chars().take(8).collect();
        let id = format!("pod-{}", id_suffix);
        let lower = title.to_lowercase();
        let category = if lower.contains("db") || lower.contains("database") || lower.contains("sql") || lower.contains("data") {
            PodCategory::Database
        } else if lower.contains("back") || lower.contains("api") || lower.contains("server") {
            PodCategory::Backend
        } else if lower.contains("front") || lower.contains("ui") || lower.contains("client") || lower.contains("web") {
            PodCategory::Frontend
        } else if lower.contains("auth") || lower.contains("sec") || lower.contains("login") || lower.contains("jwt") {
            PodCategory::Auth
        } else if lower.contains("devops") || lower.contains("deploy") || lower.contains("ci") || lower.contains("docker") {
            PodCategory::DevOps
        } else {
            PodCategory::Custom("Custom".to_string())
        };

        AgentPod {
            id,
            category,
            title: title.trim().to_string(),
            instructions: instructions
                .unwrap_or("Coordinate domain-specific architecture tasks.")
                .trim()
                .to_string(),
            prime_name: format!("{} Prime", title.trim()),
            prime_role: role.unwrap_or("Domain Technical Specialist").trim().to_string(),
            dependencies: Vec::new(),
            target_files,
            status: PodStatus::Pending,
            completed_tasks: 0,
            total_tasks: 3,
            multi_agent_enabled: false,
        }
    }

    /// Loads pods from `.uneven/pods.json` if available, or initializes default project pods.
    pub fn load_project_pods(root: &std::path::Path) -> Vec<Self> {
        let pods_file = root.join(".uneven").join("pods.json");
        if pods_file.exists()
            && let Ok(content) = std::fs::read_to_string(&pods_file)
            && let Ok(pods) = serde_json::from_str::<Vec<Self>>(&content)
            && !pods.is_empty()
        {
            return pods;
        }
        let defaults = Self::default_project_pods();
        let _ = Self::save_project_pods(root, &defaults);
        defaults
    }

    /// Persists project pods to `.uneven/pods.json`.
    pub fn save_project_pods(root: &std::path::Path, pods: &[Self]) -> std::io::Result<()> {
        let dir = root.join(".uneven");
        if !dir.exists() {
            let _ = std::fs::create_dir_all(&dir);
        }
        let pods_file = dir.join("pods.json");
        let json = serde_json::to_string_pretty(pods)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
        std::fs::write(pods_file, json)
    }
}
