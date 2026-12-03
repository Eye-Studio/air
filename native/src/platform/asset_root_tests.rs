use super::AssetRoot;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

struct TempTree(PathBuf);

impl TempTree {
    fn new() -> Self {
        let base = fs::canonicalize(std::env::temp_dir()).expect("absolute temp directory");
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        loop {
            let sequence = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
            let path = base.join(format!(
                "air-asset-root-tests-{}-{stamp}-{sequence}",
                std::process::id()
            ));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("create owned temp directory: {}", error),
            }
        }
    }

    fn path(&self, relative: &str) -> PathBuf {
        self.0.join(relative)
    }

    fn root(&self, relative: &str) -> PathBuf {
        let root = self.path(relative);
        fs::create_dir_all(root.join("assets")).expect("create asset root");
        root
    }
}

impl Drop for TempTree {
    fn drop(&mut self) {
        // This path is owned only after create_dir succeeds; never remove its parent.
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn assert_root(selected: &AssetRoot, expected: &Path) {
    assert_eq!(
        fs::canonicalize(selected.root()).expect("selected root exists"),
        fs::canonicalize(expected).expect("expected root exists")
    );
}

#[test]
fn mobile_packaged_mount_requires_an_explicit_valid_root() {
    let tree = TempTree::new();
    // Matches the iOS host bundle layout: Resources/air-runtime/assets/...
    let root = tree.root("Ground.app/air-runtime");
    assert!(AssetRoot::packaged(None).is_err());
    assert!(AssetRoot::packaged(Some(Path::new("relative/assets"))).is_err());
    assert!(AssetRoot::packaged(Some(&tree.path("missing"))).is_err());
    let selected = AssetRoot::packaged(Some(&root)).expect("explicit bundled root");
    assert_root(&selected, &root);
}

#[test]
fn explicit_absolute_root_wins_over_all_fallbacks() {
    let tree = TempTree::new();
    let explicit = tree.root("explicit");
    let sibling = tree.root("Air.app/Contents/MacOS");
    tree.root("Air.app/Contents/Resources");
    let development = tree.root("development");
    let selected = AssetRoot::select(Some(&explicit), &sibling.join("air"), Some(&development))
        .expect("explicit root");
    assert_root(&selected, &explicit);
}

#[test]
fn missing_explicit_root_fails_without_fallback() {
    let tree = TempTree::new();
    let sibling = tree.root("installed");
    let development = tree.root("development");
    assert!(AssetRoot::select(
        Some(&tree.path("missing")),
        &sibling.join("air"),
        Some(&development),
    )
    .is_err());
}

#[test]
fn explicit_root_must_contain_an_assets_directory() {
    let tree = TempTree::new();
    let fallback = tree.root("fallback");
    let empty = tree.path("empty");
    fs::create_dir(&empty).unwrap();
    let file_assets = tree.path("file-assets");
    fs::create_dir(&file_assets).unwrap();
    fs::write(file_assets.join("assets"), b"not a directory").unwrap();
    let file = tree.path("file");
    fs::write(&file, b"not a root").unwrap();
    for invalid in [&empty, &file_assets, &file, &fallback.join("assets")] {
        assert!(
            AssetRoot::select(Some(invalid), &fallback.join("air"), Some(&fallback)).is_err(),
            "invalid explicit root: {:?}",
            invalid
        );
    }
}

#[test]
fn relative_explicit_roots_are_rejected_without_fallback() {
    let tree = TempTree::new();
    let fallback = tree.root("fallback");
    for relative in ["", ".", "assets", "relative/root", "../root"] {
        assert!(
            AssetRoot::select(
                Some(Path::new(relative)),
                &fallback.join("air"),
                Some(&fallback),
            )
            .is_err(),
            "relative explicit root: {:?}",
            relative
        );
    }
}

#[test]
fn executable_sibling_precedes_bundle_and_development_without_changing_cwd() {
    let cwd = std::env::current_dir().unwrap();
    let tree = TempTree::new();
    let sibling = tree.root("Air.app/Contents/MacOS");
    tree.root("Air.app/Contents/Resources");
    let development = tree.root("development");
    // Supply an absolute executable in a separate tree, not under the process cwd.
    let selected = AssetRoot::select(None, &sibling.join("air"), Some(&development))
        .expect("executable sibling assets");
    assert_root(&selected, &sibling);
    assert_eq!(std::env::current_dir().unwrap(), cwd);
}

#[test]
fn mac_bundle_resources_precede_development_on_every_host() {
    let tree = TempTree::new();
    let resources = tree.root("Air.app/Contents/Resources");
    let development = tree.root("development");
    let executable = tree.path("Air.app/Contents/MacOS/air");
    fs::create_dir_all(executable.parent().unwrap()).unwrap();
    let selected =
        AssetRoot::select(None, &executable, Some(&development)).expect("bundle Resources root");
    assert_root(&selected, &resources);
}

#[test]
fn development_root_is_last_fallback() {
    let tree = TempTree::new();
    let development = tree.root("development");
    let selected = AssetRoot::select(None, &tree.path("installed/air"), Some(&development))
        .expect("development root");
    assert_root(&selected, &development);
}

#[test]
fn no_valid_root_is_an_error() {
    let tree = TempTree::new();
    let executable = tree.path("installed/air");
    assert!(AssetRoot::select(None, &executable, None).is_err());
    assert!(AssetRoot::select(None, &executable, Some(&tree.path("missing"))).is_err());
    let development = tree.path("development");
    fs::create_dir(&development).unwrap();
    assert!(AssetRoot::select(None, &executable, Some(&development)).is_err());
}

#[test]
fn resolve_and_read_preserve_nested_path_and_exact_binary_bytes() {
    let tree = TempTree::new();
    let root = tree.root("explicit");
    fs::create_dir_all(root.join("assets/nested")).unwrap();
    let bytes = [0, 255, 13, 10, 128, 1, 0];
    let expected = root.join("assets/nested/data.bin");
    fs::write(&expected, bytes).unwrap();
    fs::write(root.join("assets/empty.bin"), []).unwrap();
    let selected = AssetRoot::select(Some(&root), &tree.path("unused/air"), None).unwrap();
    assert_eq!(
        selected.resolve("assets/nested/data.bin").unwrap(),
        expected
    );
    assert_eq!(selected.read("assets/nested/data.bin").unwrap(), bytes);
    assert!(selected.read("assets/empty.bin").unwrap().is_empty());
}

#[test]
fn unsafe_or_ambiguous_relative_paths_are_rejected_by_resolve_and_read() {
    let tree = TempTree::new();
    let root = tree.root("explicit");
    let selected = AssetRoot::select(Some(&root), &tree.path("unused/air"), None).unwrap();
    for relative in [
        "",
        "assets",
        ".",
        "./assets/data.bin",
        "other/data.bin",
        "assets-other/data.bin",
        "/assets/data.bin",
        "//server/assets/data.bin",
        "../assets/data.bin",
        "assets/../data.bin",
        "assets/nested/../../data.bin",
        "assets/./data.bin",
        "assets/nested/.",
        "assets/nested/..",
        "assets\\data.bin",
        "assets/nested\\data.bin",
        "\\assets\\data.bin",
        "C:/assets/data.bin",
        "C:assets/data.bin",
        "assets/C:/data.bin",
        "assets/data.bin:stream",
    ] {
        assert!(
            selected.resolve(relative).is_err(),
            "resolve accepted {:?}",
            relative
        );
        assert!(
            selected.read(relative).is_err(),
            "read accepted {:?}",
            relative
        );
    }
}

#[test]
fn valid_missing_path_resolves_but_read_fails() {
    let tree = TempTree::new();
    let root = tree.root("explicit");
    let selected = AssetRoot::select(Some(&root), &tree.path("unused/air"), None).unwrap();
    assert_eq!(
        selected.resolve("assets/missing.bin").unwrap(),
        root.join("assets/missing.bin")
    );
    assert!(selected.read("assets/missing.bin").is_err());
    assert!(selected.read("assets/missing/nested.bin").is_err());
}
