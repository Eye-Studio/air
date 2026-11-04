use super::*;
use std::{cell::Cell, io::Cursor};

struct TempTree(PathBuf);
impl TempTree {
    fn new() -> Self {
        let base = fs::canonicalize(std::env::temp_dir()).unwrap();
        loop {
            let path = base.join(format!(
                "air-packaged-test-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
                Err(e) => panic!("{e}"),
            }
        }
    }
    fn empty(&self) {
        assert_eq!(fs::read_dir(&self.0).unwrap().count(), 0);
    }
}
impl Drop for TempTree {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn entry(path: &str, data: &[u8]) -> serde_json::Value {
    serde_json::json!({"path":path,"bytes":data.len(),"sha256":format!("{:x}",Sha256::digest(data))})
}
fn manifest(files: Vec<serde_json::Value>) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({"schemaVersion":1,"files":files})).unwrap()
}
fn reader(data: &[u8]) -> Box<dyn Read> {
    Box::new(Cursor::new(data.to_vec()))
}

#[test]
fn extracts_and_reuses_without_opening_archive() {
    let t = TempTree::new();
    let m = manifest(vec![
        entry("assets/nested/a", b"hello"),
        entry("assets/empty", b""),
    ]);
    let calls = Cell::new(0);
    let cache = materialize(&t.0, &m, |id| {
        calls.set(calls.get() + 1);
        Ok(reader(if id.ends_with("/a") { b"hello" } else { b"" }))
    })
    .unwrap();
    assert_eq!(calls.get(), 2);
    assert_eq!(fs::read(cache.join("assets/nested/a")).unwrap(), b"hello");
    assert_eq!(fs::read(cache.join(MARKER)).unwrap(), m);
    assert_eq!(
        materialize(&t.0, &m, |_| panic!("cache must not open archive")).unwrap(),
        cache
    );
    assert_eq!(fs::read_dir(&t.0).unwrap().count(), 1);
}

#[test]
fn rejects_malformed_and_unsafe_manifests_before_open() {
    let t = TempTree::new();
    let mut cases = vec![
        b"{".to_vec(),
        vec![b' '; MANIFEST_LIMIT + 1],
        manifest(vec![]),
    ];
    for path in [
        "assets/../x",
        "assets//x",
        "assets/./x",
        "assets/",
        "/assets/x",
        "assets/a\\b",
        "assets/a:b",
        "assets/a\0b",
        "assets/a\nb",
    ] {
        cases.push(manifest(vec![entry(path, b"x")]));
    }
    cases.push(manifest(vec![
        entry("assets/a", b"x"),
        entry("assets/a", b"x"),
    ]));
    cases.push(manifest(vec![
        entry("assets/a/b", b"x"),
        entry("assets/a", b"x"),
    ]));
    cases.push(manifest(vec![entry("assets/a", b"x"); 2049]));
    let mut bad = entry("assets/a", b"x");
    bad["bytes"] = (FILE_LIMIT + 1).into();
    cases.push(manifest(vec![bad]));
    let mut big = entry("assets/a", b"x");
    big["bytes"] = FILE_LIMIT.into();
    let mut big2 = big.clone();
    big2["path"] = "assets/b".into();
    cases.push(manifest(vec![big, big2, entry("assets/c", b"x")]));
    let mut bad = entry("assets/a", b"x");
    bad["sha256"] = "A".repeat(64).into();
    cases.push(manifest(vec![bad]));
    cases.push(br#"{"schemaVersion":2,"files":[]}"#.to_vec());
    for m in cases {
        assert!(materialize(&t.0, &m, |_| panic!("invalid manifest opened archive")).is_err());
    }
    t.empty();
}

#[test]
fn rejects_portable_namespace_ambiguities_before_open() {
    let t = TempTree::new();
    for path in [
        "assets/name.",
        "assets/name ",
        "assets/dir./a",
        "assets/dir /a",
        "assets/CON",
        "assets/con.png",
        "assets/PrN",
        "assets/AUX.txt",
        "assets/nul.bin",
        "assets/CoM1.log",
        "assets/com9",
        "assets/LPT1.txt",
        "assets/lPt9",
        "assets/CON .txt",
        "assets/NUL/a",
        "assets/a?b",
        "assets/a*b",
        "assets/a<b",
        "assets/a>b",
        "assets/a\"b",
        "assets/a|b",
    ] {
        let m = manifest(vec![entry(path, b"x")]);
        assert!(
            materialize(&t.0, &m, |_| panic!("ambiguous ID opened archive")).is_err(),
            "{path}"
        );
    }
    for paths in [
        ["assets/File.PNG", "assets/file.png"],
        ["assets/Dir", "assets/dir/child"],
        ["assets/DIR/child", "assets/dir"],
    ] {
        let m = manifest(paths.iter().map(|p| entry(p, b"x")).collect());
        assert!(materialize(&t.0, &m, |_| panic!("case alias opened archive")).is_err());
    }
    t.empty();
}

#[test]
fn portable_namespace_preserves_actual_asset_names() {
    for path in [
        "assets/character/baked-v5/skinIndex.bin",
        "assets/character/textures/Normal.png",
        "assets/character/textures/spacesuit_3d_model_metallic.PNG",
        "assets/models/rocket/tripo_convert_c9d6735d-f4d1-4d25-98e6-b77bcef4dc24.fbm/tripo_rgb_d6b63b7f-db68-45e3-a299-1317a5c57829.png",
        "assets/COM0", "assets/COM10.txt", "assets/LPT0", "assets/console.png",
    ] {
        assert!(parse(&manifest(vec![entry(path, b"x")])).is_ok(), "{path}");
    }
}

#[test]
fn failed_streams_cleanup_only_owned_staging() {
    for data in [b"he".as_slice(), b"hello!".as_slice(), b"jello".as_slice()] {
        let t = TempTree::new();
        let sentinel = t.0.join(".staging-unrelated");
        fs::create_dir(&sentinel).unwrap();
        let m = manifest(vec![entry("assets/a", b"hello")]);
        assert!(materialize(&t.0, &m, |_| Ok(reader(data))).is_err());
        assert!(sentinel.is_dir());
        assert_eq!(fs::read_dir(&t.0).unwrap().count(), 1);
    }
    let t = TempTree::new();
    let m = manifest(vec![entry("assets/a", b"hello")]);
    assert!(materialize(&t.0, &m, |_| Err("archive failed".into())).is_err());
    t.empty();
}

#[test]
fn corrupt_cache_is_never_replaced_or_reopened() {
    for corruption in 0..4 {
        let t = TempTree::new();
        let m = manifest(vec![entry("assets/a", b"hello")]);
        let cache = materialize(&t.0, &m, |_| Ok(reader(b"hello"))).unwrap();
        match corruption {
            0 => fs::write(cache.join("assets/a"), b"jello").unwrap(),
            1 => fs::write(cache.join("assets/a"), b"he").unwrap(),
            2 => fs::write(cache.join(MARKER), b"invalid").unwrap(),
            _ => fs::remove_file(cache.join("assets/a")).unwrap(),
        }
        assert!(materialize(&t.0, &m, |_| panic!("corrupt cache must fail closed")).is_err());
        assert_eq!(fs::read_dir(&t.0).unwrap().count(), 1);
    }
}

#[test]
fn rejects_relative_root_and_existing_empty_cache() {
    let m = manifest(vec![entry("assets/a", b"x")]);
    assert!(materialize(Path::new("relative"), &m, |_| panic!()).is_err());
    let t = TempTree::new();
    let cache = t.0.join(format!("{:x}", Sha256::digest(&m)));
    fs::create_dir(&cache).unwrap();
    assert!(materialize(&t.0, &m, |_| panic!()).is_err());
    assert_eq!(fs::read_dir(cache).unwrap().count(), 0);
}

#[test]
fn streams_across_buffer_boundaries_and_creates_root() {
    let t = TempTree::new();
    let data = vec![123u8; 3 * 64 * 1024 + 17];
    let m = manifest(vec![entry("assets/large", &data)]);
    let root = t.0.join("private/nested");
    let cache = materialize(&root, &m, |_| Ok(reader(&data))).unwrap();
    assert_eq!(fs::read(cache.join("assets/large")).unwrap(), data);
}

#[test]
fn valid_racing_publisher_is_reverified_and_staging_cleaned() {
    let t = TempTree::new();
    let m = manifest(vec![entry("assets/a", b"hello")]);
    let cache = materialize(&t.0, &m, |_| {
        materialize(&t.0, &m, |_| Ok(reader(b"hello")))?;
        Ok(reader(b"hello"))
    })
    .unwrap();
    assert_eq!(fs::read(cache.join("assets/a")).unwrap(), b"hello");
    assert_eq!(fs::read_dir(&t.0).unwrap().count(), 1);
}

#[test]
fn corrupt_racing_destination_is_not_overwritten() {
    let t = TempTree::new();
    let m = manifest(vec![entry("assets/a", b"hello")]);
    let cache = t.0.join(format!("{:x}", Sha256::digest(&m)));
    assert!(materialize(&t.0, &m, |_| {
        fs::create_dir(&cache).map_err(io)?;
        Ok(reader(b"hello"))
    })
    .is_err());
    assert_eq!(fs::read_dir(&cache).unwrap().count(), 0);
    assert_eq!(fs::read_dir(&t.0).unwrap().count(), 1);
}

#[test]
fn archive_read_error_cleans_staging() {
    struct Broken;
    impl Read for Broken {
        fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
            Err(std::io::Error::other("archive read failed"))
        }
    }
    let t = TempTree::new();
    let m = manifest(vec![entry("assets/a", b"hello")]);
    assert!(materialize(&t.0, &m, |_| Ok(Box::new(Broken))).is_err());
    t.empty();
}

#[cfg(unix)]
#[test]
fn rejects_symlink_roots_and_cached_paths() {
    use std::os::unix::fs::symlink;
    let t = TempTree::new();
    let outside = TempTree::new();
    let m = manifest(vec![entry("assets/a", b"hello")]);
    symlink(&outside.0, t.0.join("link")).unwrap();
    assert!(materialize(&t.0.join("link"), &m, |_| panic!()).is_err());
    let cache = materialize(&t.0, &m, |_| Ok(reader(b"hello"))).unwrap();
    fs::remove_file(cache.join("assets/a")).unwrap();
    fs::write(outside.0.join("a"), b"hello").unwrap();
    symlink(outside.0.join("a"), cache.join("assets/a")).unwrap();
    assert!(materialize(&t.0, &m, |_| panic!()).is_err());
    assert_eq!(fs::read(outside.0.join("a")).unwrap(), b"hello");
}
