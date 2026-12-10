use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub version: u32,
    pub theme: String,
    pub language: String,
    pub default_shell: String,
    pub scrollback: u32,
    pub onboarding_done: bool,
    pub start_with_windows: bool,
    pub projects: Vec<Project>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            version: 1,
            theme: "system".into(),
            language: "es".into(),
            default_shell: "powershell".into(),
            scrollback: 5000,
            onboarding_done: false,
            start_with_windows: false,
            projects: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub path: String,
    pub color: String,
    pub icon: String,
    pub pinned: bool,
    pub created_at: i64,
    pub last_opened_at: i64,
    pub shell: Option<String>,
}

impl Default for Project {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            path: String::new(),
            color: "#0A84FF".into(),
            icon: "folder".into(),
            pinned: false,
            created_at: 0,
            last_opened_at: 0,
            shell: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenCodeStatus {
    pub installed: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub source: String,
    pub managed: bool,
    pub downloading: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenCounts {
    pub input: u64,
    pub output: u64,
    pub reasoning: u64,
    pub cache_read: u64,
    pub cache_write: u64,
}

impl TokenCounts {
    pub fn add(&mut self, other: &TokenCounts) {
        self.input += other.input;
        self.output += other.output;
        self.reasoning += other.reasoning;
        self.cache_read += other.cache_read;
        self.cache_write += other.cache_write;
    }

    pub fn total(&self) -> u64 {
        self.input + self.output + self.reasoning + self.cache_read + self.cache_write
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRow {
    pub id: String,
    pub title: String,
    pub project_id: String,
    pub project_name: String,
    pub directory: String,
    pub model: String,
    pub provider: String,
    pub agent: String,
    pub cost: f64,
    pub tokens: TokenCounts,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageTotals {
    pub tokens: TokenCounts,
    pub cost: f64,
    pub sessions: u64,
}

impl UsageTotals {
    pub fn add(&mut self, tokens: &TokenCounts, cost: f64) {
        self.tokens.add(tokens);
        self.cost += cost;
        self.sessions += 1;
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyUsage {
    pub date: String,
    pub tokens: TokenCounts,
    pub cost: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectUsage {
    pub project_id: String,
    pub name: String,
    pub tokens: TokenCounts,
    pub cost: f64,
    pub sessions: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelUsage {
    pub model: String,
    pub provider: String,
    pub tokens: TokenCounts,
    pub cost: f64,
    pub sessions: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageSummary {
    pub available: bool,
    pub error: Option<String>,
    pub today: UsageTotals,
    pub last7: UsageTotals,
    pub last30: UsageTotals,
    pub all_time: UsageTotals,
    pub daily: Vec<DailyUsage>,
    pub by_project: Vec<ProjectUsage>,
    pub by_model: Vec<ModelUsage>,
}

impl UsageSummary {
    pub fn unavailable(error: String) -> Self {
        Self {
            available: false,
            error: Some(error),
            today: UsageTotals::default(),
            last7: UsageTotals::default(),
            last30: UsageTotals::default(),
            all_time: UsageTotals::default(),
            daily: Vec::new(),
            by_project: Vec::new(),
            by_model: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubStatus {
    pub connected: bool,
    pub login: Option<String>,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    pub config: Config,
    pub opencode: OpenCodeStatus,
    pub github: GithubStatus,
    pub usage: UsageSummary,
    pub sessions: Vec<SessionRow>,
    pub app_version: String,
    pub config_dir: String,
    pub data_dir: String,
    pub opencode_db: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsUpdate {
    pub theme: Option<String>,
    pub language: Option<String>,
    pub default_shell: Option<String>,
    pub scrollback: Option<u32>,
    pub onboarding_done: Option<bool>,
    pub start_with_windows: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectUpdate {
    pub name: Option<String>,
    pub color: Option<String>,
    pub icon: Option<String>,
    pub pinned: Option<bool>,
    pub shell: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsListing {
    pub path: String,
    pub entries: Vec<FsEntry>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TablePreview {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub delimiter: String,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePreview {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub modified: Option<i64>,
    pub kind: String,
    pub language: String,
    pub content: Option<String>,
    pub data_url: Option<String>,
    pub html: Option<String>,
    pub table: Option<TablePreview>,
    pub truncated: bool,
    pub read_only: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    pub path: String,
    pub old_path: Option<String>,
    pub status: String,
    pub staged: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub available: bool,
    pub repo: bool,
    pub root: Option<String>,
    pub remote: Option<String>,
    pub branch: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub staged: Vec<GitFile>,
    pub unstaged: Vec<GitFile>,
    pub untracked: Vec<GitFile>,
    pub truncated: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiff {
    pub path: String,
    pub staged: bool,
    pub untracked: bool,
    pub text: String,
    pub truncated: bool,
}
