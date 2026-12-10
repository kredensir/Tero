use crate::github;
use crate::models::{Config, GithubStatus, OpenCodeStatus};
use crate::opencode;
use crate::store;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

pub struct AppState {
    pub config_path: PathBuf,
    pub data_dir: PathBuf,
    pub opencode_dir: PathBuf,
    pub config: Mutex<Config>,
    pub github: Mutex<GithubStatus>,
    pub downloading: AtomicBool,
    pub download_error: Mutex<Option<String>>,
}

impl AppState {
    pub fn new() -> Result<Self, String> {
        store::ensure_dirs()?;
        let config_path = store::config_path();
        let config = store::load_config(&config_path);
        let data_dir = store::data_dir();
        let opencode_dir = store::opencode_dir();
        let github = github::load_saved_status(&data_dir);
        Ok(Self {
            config_path,
            data_dir,
            opencode_dir,
            config: Mutex::new(config),
            github: Mutex::new(github),
            downloading: AtomicBool::new(false),
            download_error: Mutex::new(None),
        })
    }

    pub fn config_snapshot(&self) -> Config {
        self.config
            .lock()
            .map(|c| c.clone())
            .unwrap_or_default()
    }

    pub fn github_snapshot(&self) -> GithubStatus {
        self.github
            .lock()
            .map(|status| status.clone())
            .unwrap_or_default()
    }

    pub fn set_github(&self, status: GithubStatus) {
        if let Ok(mut guard) = self.github.lock() {
            *guard = status;
        }
    }

    pub fn save(&self, config: &Config) -> Result<(), String> {
        store::save_config(&self.config_path, config)
    }

    pub fn opencode_status(&self) -> OpenCodeStatus {
        let error = self
            .download_error
            .lock()
            .ok()
            .and_then(|e| e.clone());
        opencode::status(
            &self.data_dir,
            self.downloading.load(Ordering::SeqCst),
            error,
        )
    }
}
