//! Shared filesystem resource mount; Android archive extraction and iOS bundle
//! staging remain host-owned. Mobile discover never borrows developer checkouts.
use std::path::{Component, Path, PathBuf};

#[cfg(any(target_os = "android", target_os = "ios"))]
static PACKAGED_ROOT: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn install_packaged_root(root: PathBuf) -> Result<(), String> {
    AssetRoot::select(Some(&root), &root, None)?;
    if let Some(previous) = PACKAGED_ROOT.get() {
        return if previous == &root {
            Ok(())
        } else {
            Err("Packaged resource root already installed".into())
        };
    }
    PACKAGED_ROOT
        .set(root)
        .map_err(|_| "Packaged resource root initialization raced".into())
}

pub struct AssetRoot {
    root: PathBuf,
}

impl AssetRoot {
    #[cfg(any(target_os = "android", target_os = "ios", test))]
    fn packaged(root: Option<&Path>) -> Result<Self, String> {
        let root = root.ok_or("Mobile packaged resources were not prepared")?;
        Self::select(Some(root), root, None)
    }

    pub fn select(
        explicit: Option<&Path>,
        executable: &Path,
        development: Option<&Path>,
    ) -> Result<Self, String> {
        let mount = |root: &Path| -> Result<Self, String> {
            if !root.is_absolute() || !root.join("assets").is_dir() {
                return Err(format!(
                    "Resource root must be absolute and contain assets/: {}",
                    root.display()
                ));
            }
            Ok(Self {
                root: root.to_path_buf(),
            })
        };
        // A broken explicit deployment must not silently borrow a developer checkout.
        if let Some(root) = explicit {
            return mount(root);
        }
        if let Some(directory) = executable.parent() {
            if directory.join("assets").is_dir() {
                return mount(directory);
            }
            if directory.file_name().is_some_and(|name| name == "MacOS") {
                if let Some(contents) = directory.parent() {
                    let resources = contents.join("Resources");
                    if resources.join("assets").is_dir() {
                        return mount(&resources);
                    }
                }
            }
        }
        if let Some(root) = development {
            return mount(root);
        }
        Err(format!("No packaged assets found beside {}; set AIR_RESOURCE_ROOT to an absolute resource directory", executable.display()))
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn resolve(&self, relative: &str) -> Result<PathBuf, String> {
        let path = Path::new(relative);
        if relative.is_empty()
            || relative.contains(['\\', ':'])
            || relative
                .split('/')
                .any(|part| part.is_empty() || part == "." || part == "..")
            || !relative.starts_with("assets/")
            || path
                .components()
                .any(|part| !matches!(part, Component::Normal(_)))
        {
            return Err(format!("Invalid asset identifier: {relative:?}"));
        }
        Ok(self.root.join(path))
    }

    pub fn read(&self, relative: &str) -> Result<Vec<u8>, String> {
        let path = self.resolve(relative)?;
        std::fs::read(&path).map_err(|error| format!("Asset {}: {error}", path.display()))
    }
}

pub fn discover() -> Result<AssetRoot, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        // Mobile packages must not borrow an environment path or developer checkout.
        return AssetRoot::packaged(PACKAGED_ROOT.get().map(PathBuf::as_path));
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let executable =
            std::env::current_exe().map_err(|error| format!("Executable path: {error}"))?;
        let explicit = std::env::var_os("AIR_RESOURCE_ROOT").map(PathBuf::from);
        #[cfg(debug_assertions)]
        let development = Some(Path::new(env!("CARGO_MANIFEST_DIR")).join(".."));
        #[cfg(not(debug_assertions))]
        let development: Option<PathBuf> = None;
        AssetRoot::select(explicit.as_deref(), &executable, development.as_deref())
    }
}

#[cfg(test)]
#[path = "asset_root_tests.rs"]
mod tests;
